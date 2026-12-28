import {
  type Agent,
  type BanditCamp,
  type CraftedItem,
  type FactionPersonality,
  type GoblinCamp,
  type ItemRarity,
  type LootPouch,
  type NemesisDeed,
  type NemesisMountKind,
  type NemesisProfile,
  type NemesisStrengthId,
  type NemesisWeaknessId,
  type SpecialItem,
  type WorldEvent,
  type WorldEventTarget,
  type WorldState,
} from '../types/world';
import {
  MOUNTAIN_BAND_Y,
  isPointInAnyVillageChunk,
  isPointInWater,
} from './mapGenerator';
import {
  recordBackstageAttachment,
  recordCoinDelta,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  applyAgentHpDelta,
  computeAgentArmorClass,
  computeAgentMaxHp,
  getAgentDamageReduction,
  getAgentEquipmentDefense,
  getStatModifier,
  grantCharacterXp,
  isEquipmentSlotIntact,
  resolveAttackRoll,
  syncAgentHealthPct,
} from './combat';
import { FORGE_RECIPES } from './economyTable';
import { buildCraftedItemFromRecipe } from './economy';
import { addMoodMemory } from './mood';
import { addDiaryEntry } from './traits';

export const NEMESIS_MAX_PER_SPECIES = 4;
export const NEMESIS_MAX_PER_CAMP = 2;
export const NEMESIS_MAX_DEEDS = 5;
export const NEMESIS_CHEATED_DEATH_CHANCE = 0.23;
export const NEMESIS_RECENT_DEAD_RETENTION_DAYS = 12;
export const NEMESIS_RECENT_DEAD_CAP = 6;
export const NEMESIS_CHALLENGE_COOLDOWN_DAYS = 4;

// v0.41.5 (Corte 2 · Passo B): Constantes da hierarquia Chefe/Rival e montarias Nêmesis
export const NEMESIS_MAX_SPEED_MULTIPLIER = 1.3;
export const MOUNT_SPEED_BONUS = 0.2;
export const MOUNT_CHARGE_COOLDOWN_SEC = 12;
export const MOUNT_DISMOUNT_HP_RATIO = 0.25;
export const MOUNT_RECOVERY_COOLDOWN_DAYS = 3;
export const MOUNT_MAX_PER_CAMP = 1;
export const INTERNAL_DISPUTE_MIN_COOLDOWN_DAYS = 6;
export const INTERNAL_DISPUTE_MAX_COOLDOWN_DAYS = 8;
export const INTERNAL_DISPUTE_MIN_GOBLINS = 4;
export const INTERNAL_DISPUTE_MIN_BANDITS = 3;
export const INTERNAL_DISPUTE_MIN_HP_RATIO = 0.75;
export const INTERNAL_DISPUTE_STOP_HP_RATIO = 0.35;

/** Cooldown em memória (0 bytes no save) da investida montada (charge) por agente */
const mountChargeLastUsedSec = new WeakMap<Agent, number>();
/** Cooldown em memória (0 bytes no save) de recuperação de montaria após desmontagem */
const mountRecoveryUntilDayMap = new WeakMap<Agent, number>();

export interface NemesisTraitMeta<T extends string> {
  id: T;
  label: string;
  shortDesc: string;
}

export const NEMESIS_STRENGTH_CATALOG: Record<NemesisStrengthId, NemesisTraitMeta<NemesisStrengthId>> = {
  bloodthirsty: {
    id: 'bloodthirsty',
    label: 'Sanguinário',
    shortDesc: '+2 dano corpo-a-corpo contra alvos feridos (<70% HP).',
  },
  iron_skin: {
    id: 'iron_skin',
    label: 'Couro de Ferro',
    shortDesc: '+1 redução de dano fixa contra qualquer golpe.',
  },
  ambusher: {
    id: 'ambusher',
    label: 'Emboscador',
    shortDesc: '+2 acerto à distância ou contra alvo isolado (<=100px sem aliados).',
  },
  war_cry: {
    id: 'war_cry',
    label: 'Grito de Guerra',
    shortDesc: 'Aura passiva <=150px: +1 acerto e +1 dano para o bando (não empilha com Hobgoblin).',
  },
  fleet_footed: {
    id: 'fleet_footed',
    label: 'Passos Ligeiros',
    shortDesc: '+18% velocidade de movimento em perseguição e fuga.',
  },
  relic_hunter: {
    id: 'relic_hunter',
    label: 'Saqueador Nato',
    shortDesc: '+1 acerto e +1 dano enquanto empunha arma valiosa ou relíquia.',
  },
};

export const NEMESIS_WEAKNESS_CATALOG: Record<NemesisWeaknessId, NemesisTraitMeta<NemesisWeaknessId>> = {
  weak_to_ranged: {
    id: 'weak_to_ranged',
    label: 'Alvo Fácil',
    shortDesc: 'Sofre +2 de dano contra flechas e virotes.',
  },
  weak_to_magic: {
    id: 'weak_to_magic',
    label: 'Temor Arcano',
    shortDesc: 'Sofre +2 dano e -1 CA (piso 10) contra magia real e Golpe Sagrado.',
  },
  exposed_flank: {
    id: 'exposed_flank',
    label: 'Guarda Aberta',
    shortDesc: 'Sofre +2 dano adicional quando flanqueado.',
  },
  cowardly_alone: {
    id: 'cowardly_alone',
    label: 'Medo da Solidão',
    shortDesc: 'Sem aliados <=160px: -1 acerto e recua cedo (<=38% HP).',
  },
  brittle_guard: {
    id: 'brittle_guard',
    label: 'Fôlego Curto',
    shortDesc: 'Abaixo de 50% HP sofre -1 CA efetiva (piso 10).',
  },
  reckless: {
    id: 'reckless',
    label: 'Imprudente',
    shortDesc: '+1 dano próprio, mas concede +2 acerto a atacantes corpo-a-corpo.',
  },
};

export const NEMESIS_STRENGTH_IDS = Object.keys(NEMESIS_STRENGTH_CATALOG) as NemesisStrengthId[];
export const NEMESIS_WEAKNESS_IDS = Object.keys(NEMESIS_WEAKNESS_CATALOG) as NemesisWeaknessId[];

export type NemesisDeedKind =
  | 'hero_kill'
  | 'villager_kill'
  | 'guild_survived'
  | 'relic_loot'
  | 'raid_success'
  | 'caravan_raid'
  | 'duel_victory'
  | 'cheated_death_return';

export type NemesisEventEmitter = (
  type: WorldEvent['type'],
  message: string,
  target?: WorldEventTarget,
  options?: { isMilestone?: boolean }
) => void;

export interface NemesisCombatModifiers {
  attackBonusDelta: number;
  damageBonusDelta: number;
  targetAcDelta: number;
  flatDamageReductionBonus: number;
  extraIncomingDamage: number;
  warCryAuraActive: boolean;
}

export const ZERO_NEMESIS_COMBAT_MODS: NemesisCombatModifiers = {
  attackBonusDelta: 0,
  damageBonusDelta: 0,
  targetAcDelta: 0,
  flatDamageReductionBonus: 0,
  extraIncomingDamage: 0,
  warCryAuraActive: false,
};

/**
 * Predicado global de ocultação pós-Cheated Death.
 * Enquanto ativo, o vilão é ignorado por render, clique, Guilda, IA de bando,
 * aldeões, guardas, monstros, caravanas e ticks de fome/idade.
 */
export function isNemesisHidden(
  agent: Pick<Agent, 'alive' | 'nemesis'> | null | undefined,
  world: Pick<WorldState, 'time'>
): boolean {
  if (!agent || !agent.alive || !agent.nemesis) return false;
  const until = agent.nemesis.hiddenUntilDay;
  return typeof until === 'number' && Number.isFinite(until) && world.time.totalDays < until;
}

export function getNemesisDisplayName(agent: Pick<Agent, 'name' | 'nemesis'>): string {
  if (!agent.nemesis?.epithet) return agent.name;
  return `${agent.name}, ${agent.nemesis.epithet}`;
}

/**
 * Mapeamento canônico entre Rank do Nêmesis e Rank do Contrato/Badge:
 * Rank 1 (Notório) -> B | Rank 2 (Temido) -> A | Rank 3 (Flagelo) -> S
 */
export function getNemesisContractRank(rank: 1 | 2 | 3): 'B' | 'A' | 'S' {
  if (rank >= 3) return 'S';
  if (rank === 2) return 'A';
  return 'B';
}

/**
 * v0.41.1: Teto único de Fama da Guilda por abate/contrato de Nêmesis (1 -> +1, 2 -> +2, 3 -> +4).
 */
export function getNemesisFameCap(rank: 1 | 2 | 3): number {
  if (rank >= 3) return 4;
  if (rank === 2) return 2;
  return 1;
}

export const FACTION_PERSONALITY_IDS: readonly FactionPersonality[] = [
  'cowardly',
  'ambitious',
  'bloodthirsty',
  'cunning',
];

export const FACTION_PERSONALITY_LABELS: Record<FactionPersonality, string> = {
  cowardly: 'Covarde',
  ambitious: 'Ambicioso',
  bloodthirsty: 'Sanguinário',
  cunning: 'Astuto',
};

const VALID_FACTION_PERSONALITIES = new Set<string>(FACTION_PERSONALITY_IDS);

export function getFactionPersonalityLabel(p: FactionPersonality | undefined): string {
  if (!p) return 'Astuto';
  return FACTION_PERSONALITY_LABELS[p] ?? 'Astuto';
}

export function sanitizeFactionPersonality(
  raw: unknown,
  species: Agent['species'] | string
): FactionPersonality | undefined {
  if (species !== 'goblin' && species !== 'bandit') return undefined;
  if (typeof raw === 'string' && VALID_FACTION_PERSONALITIES.has(raw)) {
    return raw as FactionPersonality;
  }
  return undefined;
}

/**
 * Fallback 100% determinístico para goblins/bandidos de saves legados sem `factionPersonality`.
 * Não consome o RNG global.
 */
export function inferLegacyFactionPersonality(
  agentId: string,
  species: 'goblin' | 'bandit',
  role?: string
): FactionPersonality {
  let hash = 2166136261;
  for (let i = 0; i < agentId.length; i++) {
    hash = Math.imul(hash ^ agentId.charCodeAt(i), 16777619);
  }
  const bucket = Math.abs(hash) % 100;
  if (role === 'hobgoblin' || role === 'leader') {
    if (bucket < 45) return 'ambitious';
    if (bucket < 80) return 'bloodthirsty';
    return 'cunning';
  }
  if (role === 'archer' || role === 'scavenger' || role === 'shaman') {
    if (bucket < 48) return 'cunning';
    if (bucket < 76) return 'cowardly';
    if (bucket < 90) return 'ambitious';
    return 'bloodthirsty';
  }
  if (species === 'bandit') {
    if (bucket < 30) return 'cunning';
    if (bucket < 58) return 'ambitious';
    if (bucket < 84) return 'bloodthirsty';
    return 'cowardly';
  }
  if (bucket < 28) return 'cowardly';
  if (bucket < 54) return 'cunning';
  if (bucket < 78) return 'bloodthirsty';
  return 'ambitious';
}

/**
 * Sorteia personalidade tática para goblins/bandidos recém-criados usando pesos coerentes com o papel.
 */
export function rollFactionPersonality(
  species: 'goblin' | 'bandit',
  role: string | undefined,
  rng: () => number
): FactionPersonality {
  const r = rng();
  if (role === 'hobgoblin' || role === 'leader') {
    if (r < 0.44) return 'ambitious';
    if (r < 0.80) return 'bloodthirsty';
    return 'cunning';
  }
  if (role === 'archer' || role === 'scavenger' || role === 'shaman') {
    if (r < 0.46) return 'cunning';
    if (r < 0.74) return 'cowardly';
    if (r < 0.90) return 'ambitious';
    return 'bloodthirsty';
  }
  if (species === 'bandit') {
    if (r < 0.30) return 'cunning';
    if (r < 0.58) return 'ambitious';
    if (r < 0.84) return 'bloodthirsty';
    return 'cowardly';
  }
  if (r < 0.28) return 'cowardly';
  if (r < 0.54) return 'cunning';
  if (r < 0.78) return 'bloodthirsty';
  return 'ambitious';
}

/**
 * Limiar base de recuo de HP por personalidade tática:
 * - Covarde: < 45% | Astuto: < 30% | Ambicioso: < 26% | Sanguinário: < 18%
 */
export function getFactionRetreatHpRatio(agent: Pick<Agent, 'factionPersonality'>): number {
  switch (agent.factionPersonality) {
    case 'cowardly':
      return 0.45;
    case 'bloodthirsty':
      return 0.18;
    case 'cunning':
      return 0.30;
    case 'ambitious':
    default:
      return 0.26;
  }
}

/**
 * Avalia recuo tático por personalidade (`cowardly`, `cunning`, `bloodthirsty`, `ambitious`)
 * combinado com a fraqueza Nêmesis `cowardly_alone`.
 */
export function shouldFactionPersonalityRetreat(
  world: WorldState,
  agent: Agent,
  nearbyEnemies = 0,
  nearbyAllies = 0
): boolean {
  if (shouldNemesisRetreatEarly(world, agent)) return true;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;
  const hpRatio = agent.hp / Math.max(1, agent.maxHp);
  const p = agent.factionPersonality;
  if (p === 'cowardly') {
    if (hpRatio < 0.45) return true;
    if (nearbyEnemies > nearbyAllies + 1 && hpRatio < 0.75) return true;
    return false;
  }
  if (p === 'cunning') {
    if (hpRatio < 0.30) return true;
    // Recuo tático quando flanqueado sozinho por múltiplos inimigos
    if (nearbyEnemies >= 2 && nearbyAllies === 0 && hpRatio < 0.55) return true;
    return false;
  }
  if (p === 'bloodthirsty') {
    return hpRatio < 0.18;
  }
  if (p === 'ambitious') {
    return hpRatio < 0.26;
  }
  return false;
}

/**
 * Modificadores táticos contidos da personalidade de facção em combate real
 * (separado de `getNemesisCombatModifiers` para preservar 100% o catálogo 6×6 e testes v0.41.0).
 */
export function getFactionPersonalityCombatInitiative(
  attacker: Agent,
  defender: Agent,
  world: WorldState,
  ctx: { isRanged: boolean; isMagic: boolean }
): { attackBonusDelta: number; damageBonusDelta: number } {
  if (attacker.species !== 'goblin' && attacker.species !== 'bandit') {
    return { attackBonusDelta: 0, damageBonusDelta: 0 };
  }
  const p = attacker.factionPersonality;
  if (!p) return { attackBonusDelta: 0, damageBonusDelta: 0 };

  if (p === 'bloodthirsty' && !ctx.isRanged && !ctx.isMagic && attacker.hp >= attacker.maxHp * 0.5) {
    // Leve bônus de iniciativa/fúria no engajamento corpo a corpo
    return { attackBonusDelta: 1, damageBonusDelta: 0 };
  }
  if (p === 'cunning') {
    // Prioriza emboscada contra alvos isolados/desprotegidos
    const defenderIsolated = !hasSameFactionAllyNearby(world, defender, 100);
    if (defenderIsolated) {
      return { attackBonusDelta: 1, damageBonusDelta: 0 };
    }
  }
  if (p === 'cowardly') {
    const hasAlly = hasSameFactionAllyNearby(world, attacker, 130);
    return { attackBonusDelta: hasAlly ? 1 : -1, damageBonusDelta: 0 };
  }
  if (p === 'ambitious') {
    // Busca glória contra heróis da Guilda, líderes ou Nêmesis
    const highValueTarget =
      Boolean(defender.guildMember) ||
      Boolean(defender.nemesis) ||
      defender.goblinRole === 'hobgoblin' ||
      defender.banditRole === 'leader';
    if (highValueTarget) {
      return { attackBonusDelta: 1, damageBonusDelta: 0 };
    }
  }
  return { attackBonusDelta: 0, damageBonusDelta: 0 };
}

export const NEMESIS_MOUNT_KINDS: readonly NemesisMountKind[] = ['warg', 'warhorse'];

/**
 * Sanitiza `mountKind` por espécie:
 * - `goblin` aceita apenas `'warg'`
 * - `bandit` aceita apenas `'warhorse'`
 * - qualquer outra combinação (incluindo `human`, valores arbitrários ou ausentes) retorna `undefined`.
 */
export function sanitizeNemesisMountKind(
  raw: unknown,
  species: Agent['species'] | string
): NemesisMountKind | undefined {
  if (species === 'goblin' && raw === 'warg') return 'warg';
  if (species === 'bandit' && raw === 'warhorse') return 'warhorse';
  return undefined;
}

/**
 * Retorna a montaria válida ativa de um Nêmesis (ou `undefined` se desmontado / espécie incompatível).
 */
export function getValidNemesisMountKind(
  agent: Pick<Agent, 'species' | 'nemesis'> | null | undefined
): NemesisMountKind | undefined {
  if (!agent?.nemesis) return undefined;
  return sanitizeNemesisMountKind(agent.nemesis.mountKind, agent.species);
}

/**
 * Velocidade combinada de Nêmesis (`fleet_footed` +18% e montaria +20%) com teto rígido de `1.30×`.
 */
export function getNemesisSpeedMultiplier(
  agent: Pick<Agent, 'nemesis'> & { species?: Agent['species'] }
): number {
  let mult = 1.0;
  if (agent.nemesis?.strength === 'fleet_footed') {
    mult += 0.18;
  }
  const hasMount = agent.species
    ? Boolean(getValidNemesisMountKind({ species: agent.species, nemesis: agent.nemesis }))
    : Boolean(agent.nemesis?.mountKind);
  if (hasMount) {
    mult += MOUNT_SPEED_BONUS;
  }
  return Math.min(NEMESIS_MAX_SPEED_MULTIPLIER, Math.round(mult * 100) / 100);
}

export function canUseMountedCharge(attacker: Agent, world: WorldState): boolean {
  if (!getValidNemesisMountKind(attacker)) return false;
  if (attacker.isInsideHouse || attacker.inDungeonId || attacker.unconscious) return false;
  const lastSec = mountChargeLastUsedSec.get(attacker);
  if (lastSec == null) return true;
  return world.elapsedRealSeconds - lastSec >= MOUNT_CHARGE_COOLDOWN_SEC;
}

export function consumeMountedCharge(attacker: Agent, world: WorldState): boolean {
  if (!canUseMountedCharge(attacker, world)) return false;
  mountChargeLastUsedSec.set(attacker, world.elapsedRealSeconds);
  return true;
}

export function resetMountedChargeForTests(attacker: Agent): void {
  mountChargeLastUsedSec.delete(attacker);
  mountRecoveryUntilDayMap.delete(attacker);
}

/**
 * Desmonta um Nêmesis quando cai para <= 25% HP, sofre crítico pesado, entra em interiores/masmorra
 * ou morre. A montaria foge sem gerar cadáver extra no `corpseManager.ts`.
 */
export function checkAndTriggerMountDismount(
  agent: Agent,
  world: WorldState,
  options?: { isHeavyCrit?: boolean; force?: boolean }
): boolean {
  if (!agent.nemesis || !getValidNemesisMountKind(agent)) return false;
  const hpRatio = agent.hp / Math.max(1, agent.maxHp);
  const shouldDismount =
    Boolean(options?.force) ||
    !agent.alive ||
    agent.hp <= 0 ||
    hpRatio <= MOUNT_DISMOUNT_HP_RATIO ||
    Boolean(options?.isHeavyCrit) ||
    Boolean(agent.isInsideHouse) ||
    Boolean(agent.inDungeonId) ||
    Boolean(agent.unconscious);
  if (!shouldDismount) return false;

  delete agent.nemesis.mountKind;
  mountChargeLastUsedSec.delete(agent);
  mountRecoveryUntilDayMap.set(agent, world.time.totalDays + MOUNT_RECOVERY_COOLDOWN_DAYS);
  if (agent.alive && !agent.unconscious) {
    agent.speech = {
      text: agent.species === 'goblin' ? 'O warg fugiu!' : 'O cavalo disparou!',
      timer: 2.6,
      priority: 7,
    };
  }
  return true;
}

export function countMountedNemesesInCamp(
  world: WorldState,
  species: 'goblin' | 'bandit',
  campId: string
): number {
  return world.agents.filter(
    (a) =>
      a.alive &&
      a.species === species &&
      getAgentCampId(a) === campId &&
      Boolean(getValidNemesisMountKind(a))
  ).length;
}

export function isEligibleForNemesisMount(world: WorldState, agent: Agent): boolean {
  if (!agent.alive || !agent.nemesis || agent.lifeStage === 'child') return false;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;
  if (getValidNemesisMountKind(agent)) return false;
  if (isNemesisHidden(agent, world) || agent.isInsideHouse || agent.inDungeonId) return false;
  // Bloqueio explícito: xamã e arqueiro goblin nunca montam warg
  if (agent.species === 'goblin' && (agent.goblinRole === 'shaman' || agent.goblinRole === 'archer')) {
    return false;
  }
  const cooldownUntil = mountRecoveryUntilDayMap.get(agent);
  if (typeof cooldownUntil === 'number' && world.time.totalDays < cooldownUntil) {
    return false;
  }

  const campId = getAgentCampId(agent);
  if (campId && isAgentCampActive(world, agent)) {
    if (countMountedNemesesInCamp(world, agent.species, campId) >= MOUNT_MAX_PER_CAMP) {
      return false;
    }
  }

  // Elegível em Rank 2+ OU Chefe Rank 1 no Ano 2+ com mérito de raid/saque
  if (agent.nemesis.rank >= 2) return true;
  if (world.time.year >= 2) {
    const isChief =
      (agent.species === 'goblin' &&
        agent.goblinRole === 'hobgoblin' &&
        !agent.goblinRelicAscended) ||
      (agent.species === 'bandit' && agent.banditRole === 'leader');
    if (!isChief) return false;
    const campPlunder =
      agent.species === 'goblin'
        ? ((world.goblinCamps ?? []).find((c) => c.id === campId)?.plunder ?? 0)
        : ((world.banditCamps ?? []).find((c) => c.id === campId)?.plunder ?? 0);
    return campPlunder >= 20 || agent.nemesis.notoriety >= 30 || agent.nemesis.killsCount >= 1;
  }
  return false;
}

export function tryAssignNemesisMount(
  world: WorldState,
  agent: Agent,
  rng: () => number,
  options?: { force?: boolean }
): boolean {
  if (!isEligibleForNemesisMount(world, agent) || !agent.nemesis) return false;
  if (!options?.force) {
    const chance = agent.nemesis.rank >= 3 ? 0.55 : agent.nemesis.rank === 2 ? 0.35 : 0.25;
    if (rng() >= chance) return false;
  }
  const mountKind: NemesisMountKind = agent.species === 'goblin' ? 'warg' : 'warhorse';
  agent.nemesis.mountKind = mountKind;
  return true;
}

export function getAgentCampId(agent: Pick<Agent, 'species' | 'goblinCampId' | 'banditCampId'>): string | null {
  if (agent.species === 'goblin') return agent.goblinCampId ?? null;
  if (agent.species === 'bandit') return agent.banditCampId ?? null;
  return null;
}

export function getAgentCampName(world: WorldState, agent: Agent): string {
  if (agent.species === 'goblin' && agent.goblinCampId) {
    const camp = (world.goblinCamps ?? []).find((c) => c.id === agent.goblinCampId);
    if (camp) return camp.name;
  }
  if (agent.species === 'bandit' && agent.banditCampId) {
    const camp = (world.banditCamps ?? []).find((c) => c.id === agent.banditCampId);
    if (camp) return camp.name;
  }
  if (agent.nemesis?.fugitive) return 'Foragido Solitário';
  return agent.nemesis?.lastCampName ?? (agent.species === 'goblin' ? 'Clã Disperso' : 'Bando Disperso');
}

export function isAgentCampActive(world: WorldState, agent: Agent): boolean {
  if (agent.species === 'goblin' && agent.goblinCampId) {
    return (world.goblinCamps ?? []).some((c) => c.id === agent.goblinCampId && c.state === 'active');
  }
  if (agent.species === 'bandit' && agent.banditCampId) {
    return (world.banditCamps ?? []).some((c) => c.id === agent.banditCampId && c.state === 'active');
  }
  return false;
}

export function hasNemesisEquippedValuableWeaponOrRelic(agent: Agent): boolean {
  const hasValuableWeapon = Boolean(
    agent.equippedValuableItems?.weapon && isEquipmentSlotIntact(agent, 'weapon')
  );
  const hasRelic = Boolean(
    agent.equipment?.specialItem &&
      !agent.equipment.specialItem.id.startsWith('eff_') &&
      isEquipmentSlotIntact(agent, 'weapon')
  );
  return hasValuableWeapon || hasRelic;
}

export function hasSameFactionAllyNearby(
  world: WorldState,
  agent: Agent,
  radius: number
): boolean {
  const myCampId = getAgentCampId(agent);
  for (const other of world.agents) {
    if (
      other.id === agent.id ||
      !other.alive ||
      other.unconscious ||
      other.isInsideHouse ||
      other.captiveInStructureId ||
      other.inDungeonId ||
      isNemesisHidden(other, world)
    ) {
      continue;
    }
    if (other.species !== agent.species) continue;
    if (agent.species === 'human') {
      if (agent.villageId && other.villageId && other.villageId !== agent.villageId) {
        const allied = Boolean(
          world.diplomacy &&
            Object.values(world.diplomacy).some(
              (rel) =>
                rel.state === 'defensive_alliance' &&
                ((rel.villageAId === other.villageId && rel.villageBId === agent.villageId) ||
                  (rel.villageBId === other.villageId && rel.villageAId === agent.villageId))
            )
        );
        if (!allied) continue;
      }
    } else if (myCampId) {
      if (getAgentCampId(other) !== myCampId) continue;
    } else {
      // Foragido solitário sem acampamento nunca conta outro acampamento como aliado
      continue;
    }
    if (Math.hypot(other.x - agent.x, other.y - agent.y) <= radius) {
      return true;
    }
  }
  return false;
}

export function hasWarCryAuraFromFaction(world: WorldState, attacker: Agent): boolean {
  if (attacker.species !== 'goblin' && attacker.species !== 'bandit') return false;
  const myCampId = getAgentCampId(attacker);
  for (const other of world.agents) {
    if (
      !other.alive ||
      other.unconscious ||
      other.species !== attacker.species ||
      other.nemesis?.strength !== 'war_cry' ||
      isNemesisHidden(other, world)
    ) {
      continue;
    }
    if (other.id !== attacker.id) {
      const otherCampId = getAgentCampId(other);
      if (!myCampId || otherCampId !== myCampId) continue;
    }
    if (Math.hypot(other.x - attacker.x, other.y - attacker.y) <= 150) {
      return true;
    }
  }
  return false;
}

export function shouldNemesisRetreatEarly(world: WorldState, agent: Agent): boolean {
  if (!agent.nemesis || agent.nemesis.weakness !== 'cowardly_alone') return false;
  if (agent.hp > agent.maxHp * 0.38) return false;
  return !hasSameFactionAllyNearby(world, agent, 160);
}

/**
 * Calcula modificadores táticos puros do catálogo 6×6 para combate.
 * Alcança combates agente × agente, monstro × agente e caravana × agente.
 */
export function getNemesisCombatModifiers(
  attacker: Agent | null,
  defender: Agent,
  world: WorldState,
  ctx: {
    isRanged: boolean;
    isMagic: boolean;
    isHolySmite?: boolean;
    flankingAllies?: number;
    hasHobgoblinAura?: boolean;
    isIsolatedDuel?: boolean;
    consumeMountedCharge?: boolean;
  }
): NemesisCombatModifiers {
  const attackerNem = attacker?.nemesis ?? null;
  const defenderNem = defender.nemesis ?? null;
  const warCryAura =
    !ctx.isIsolatedDuel &&
    attacker != null &&
    !ctx.hasHobgoblinAura &&
    (attacker.species === 'goblin' || attacker.species === 'bandit') &&
    hasWarCryAuraFromFaction(world, attacker);

  if (!attackerNem && !defenderNem && !warCryAura) {
    return ZERO_NEMESIS_COMBAT_MODS;
  }

  let attackBonusDelta = 0;
  let damageBonusDelta = 0;
  let targetAcDelta = 0;
  let flatDamageReductionBonus = 0;
  let extraIncomingDamage = 0;

  // --- Bônus e penalidades do ATACANTE ---
  if (warCryAura) {
    attackBonusDelta += 1;
    damageBonusDelta += 1;
  }

  if (attacker && attackerNem) {
    if (
      attackerNem.strength === 'bloodthirsty' &&
      !ctx.isRanged &&
      !ctx.isMagic &&
      defender.hp < defender.maxHp * 0.7
    ) {
      damageBonusDelta += 2;
    }

    if (attackerNem.strength === 'ambusher') {
      const defenderIsolated = !hasSameFactionAllyNearby(world, defender, 100);
      if (ctx.isRanged || defenderIsolated) {
        attackBonusDelta += 2;
      }
    }

    if (
      attackerNem.strength === 'relic_hunter' &&
      hasNemesisEquippedValuableWeaponOrRelic(attacker)
    ) {
      attackBonusDelta += 1;
      damageBonusDelta += 1;
    }

    if (attackerNem.weakness === 'cowardly_alone' && !hasSameFactionAllyNearby(world, attacker, 160)) {
      attackBonusDelta -= 1;
    }

    if (attackerNem.weakness === 'reckless') {
      damageBonusDelta += 1;
    }

    // v0.41.5: Investida montada (charge) — +1 ataque / +2 dano no 1º golpe corpo a corpo (CD 12s em WeakMap)
    if (
      !ctx.isRanged &&
      !ctx.isMagic &&
      !ctx.isIsolatedDuel &&
      canUseMountedCharge(attacker, world)
    ) {
      attackBonusDelta += 1;
      damageBonusDelta += 2;
      if (ctx.consumeMountedCharge) {
        consumeMountedCharge(attacker, world);
      }
    }
  }

  // --- Fortes e fraquezas do DEFENSOR ---
  if (defenderNem) {
    if (defenderNem.strength === 'iron_skin') {
      flatDamageReductionBonus += 1;
    }

    // v0.41.5: Montaria concede +0 CA (nunca fura CA <= 16) e +1 RD físico corpo a corpo
    if (!ctx.isRanged && !ctx.isMagic && getValidNemesisMountKind(defender)) {
      flatDamageReductionBonus += 1;
    }

    if (defenderNem.weakness === 'weak_to_ranged' && ctx.isRanged && !ctx.isMagic) {
      extraIncomingDamage += 2;
    }

    if (defenderNem.weakness === 'weak_to_magic' && (ctx.isMagic || Boolean(ctx.isHolySmite))) {
      extraIncomingDamage += 2;
      targetAcDelta -= 1;
    }

    if (defenderNem.weakness === 'exposed_flank' && (ctx.flankingAllies ?? 0) >= 1) {
      extraIncomingDamage += 2;
    }

    if (defenderNem.weakness === 'brittle_guard' && defender.hp < defender.maxHp * 0.5) {
      targetAcDelta -= 1;
    }

    if (defenderNem.weakness === 'reckless' && !ctx.isRanged && !ctx.isMagic) {
      attackBonusDelta += 2;
    }
  }

  return {
    attackBonusDelta,
    damageBonusDelta,
    targetAcDelta,
    flatDamageReductionBonus,
    extraIncomingDamage,
    warCryAuraActive: warCryAura,
  };
}

export function clampNemesisTargetAc(rawAc: number, targetAcDelta: number): number {
  if (targetAcDelta === 0) return rawAc;
  const adjusted = rawAc + targetAcDelta;
  return Math.max(10, Math.min(16, adjusted));
}

function appendNemesisDeed(profile: NemesisProfile, day: number, rawText: string): void {
  const clean = rawText.trim().slice(0, 90);
  if (!clean) return;
  if (profile.deeds.some((d) => d.day === day && d.text === clean)) return;
  profile.deeds.push({ day, text: clean });
  if (profile.deeds.length > NEMESIS_MAX_DEEDS) {
    profile.deeds = profile.deeds.slice(-NEMESIS_MAX_DEEDS);
  }
}

function computeNemesisRank(notoriety: number, scarred?: boolean): 1 | 2 | 3 {
  if (notoriety >= 85 || (scarred && notoriety >= 65)) return 3;
  if (notoriety >= 45 || scarred) return 2;
  return 1;
}

function pickEpithetForDeed(agent: Agent, deedKind: NemesisDeedKind, rng: () => number): string {
  const isGob = agent.species === 'goblin';
  const pools: Record<NemesisDeedKind, string[]> = {
    hero_kill: isGob
      ? ['o Matador de Heróis', 'o Algoz da Guilda', 'Presa Sangrenta']
      : ['o Carrasco da Estrada', 'o Ceifador de Heróis', 'Lâmina Rubra'],
    villager_kill: isGob
      ? ['o Carniceiro', 'o Flagelo das Aldeias', 'Garra Cruel']
      : ['o Sanguinário', 'o Terror do Vale', 'Mão Pesada'],
    guild_survived: isGob
      ? ['o Inquebrável', 'o Sobrevivente', 'Casca Dura']
      : ['o Teimoso', 'o Indomável', 'Escudo Quebrado'],
    relic_loot: isGob
      ? ['o Portador da Relíquia', 'Lâmina Roubada', 'o Afortunado']
      : ['o Ladrão de Relíquias', 'Dedo de Ouro', 'Lâmina Furtada'],
    raid_success: isGob
      ? ['o Incendiário', 'o Saqueador', 'Estandarte Negro']
      : ['o Pilhador', 'o Saqueador', 'Sombra do Fogo'],
    caravan_raid: isGob
      ? ['o Flagelo da Estrada', 'Rato de Caravana']
      : ['o Lobo da Estrada', 'o Cobrador Implacável'],
    duel_victory: isGob
      ? ['o Usurpador', 'Punho de Ferro']
      : ['o Capitão Cruel', 'o Usurpador'],
    cheated_death_return: ['o Imortal', 'Cicatriz de Ferro', 'o Retornado'],
  };
  const list = pools[deedKind];
  return list[Math.floor(rng() * list.length) % list.length];
}

function pickStrengthForDeed(agent: Agent, deedKind: NemesisDeedKind, rng: () => number): NemesisStrengthId {
  const isRangedRole = agent.goblinRole === 'archer' || agent.banditRole === 'archer';
  switch (deedKind) {
    case 'hero_kill':
    case 'villager_kill':
      return isRangedRole ? 'ambusher' : 'bloodthirsty';
    case 'guild_survived':
      return 'iron_skin';
    case 'relic_loot':
      return 'relic_hunter';
    case 'raid_success':
      return 'war_cry';
    case 'caravan_raid':
      return 'ambusher';
    case 'duel_victory':
      return rng() < 0.5 ? 'bloodthirsty' : 'iron_skin';
    case 'cheated_death_return':
      return 'fleet_footed';
  }
}

function pickWeaknessForAgent(agent: Agent, strength: NemesisStrengthId, rng: () => number): NemesisWeaknessId {
  const isRangedRole = agent.goblinRole === 'archer' || agent.banditRole === 'archer';
  const candidates = NEMESIS_WEAKNESS_IDS.filter((w) => {
    if (isRangedRole && w === 'reckless') return false;
    if (strength === 'iron_skin' && w === 'brittle_guard') return false;
    return true;
  });
  return candidates[Math.floor(rng() * candidates.length) % candidates.length];
}

export function countAliveNemesesBySpecies(
  world: WorldState,
  species: 'goblin' | 'bandit'
): number {
  return world.agents.filter(
    (a) => a.alive && a.species === species && Boolean(a.nemesis)
  ).length;
}

export function countAliveNemesesInCamp(
  world: WorldState,
  species: 'goblin' | 'bandit',
  campId: string
): number {
  return world.agents.filter(
    (a) =>
      a.alive &&
      a.species === species &&
      Boolean(a.nemesis) &&
      getAgentCampId(a) === campId
  ).length;
}

export function canPromoteToNemesis(
  world: WorldState,
  agent: Agent,
  options?: { organicMerit?: boolean }
): boolean {
  if (!agent.alive || agent.lifeStage === 'child') return false;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;
  if (agent.nemesis) return true;

  // Teto global rígido por espécie: <= 4 Goblins + <= 4 Bandidos (8 no total)
  if (countAliveNemesesBySpecies(world, agent.species) >= NEMESIS_MAX_PER_SPECIES) {
    return false;
  }

  // Trava local de no máximo 2 Nêmesis por acampamento ativo (foragidos sem acampamento ativo ficam isentos)
  // v0.41.5 (Opção A): promoção orgânica por mérito interno/rivalidade libera o 2º Nêmesis apenas no Ano 2+,
  // preservando integralmente o Ano 1, v0.11.5 e abates diretos de herói (v0410.test.ts).
  const campId = getAgentCampId(agent);
  if (campId && isAgentCampActive(world, agent)) {
    const campNemeses = countAliveNemesesInCamp(world, agent.species, campId);
    const campLimit =
      options?.organicMerit && world.time.year < 2 ? 1 : NEMESIS_MAX_PER_CAMP;
    if (campNemeses >= campLimit) {
      return false;
    }
  }

  return true;
}

/**
 * Registra um feito real para um goblin ou bandido. Se ainda não for Nêmesis e
 * respeitar os tetos (4+4 global e <=2 por acampamento ativo), promove com epíteto,
 * 1 Forte, 1 Fraqueza e histórico compacto. Se já for Nêmesis, escala notoriedade/rank.
 */
export function recordNemesisDeed(
  world: WorldState,
  agent: Agent,
  deedKind: NemesisDeedKind,
  deedText: string,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  options?: {
    notorietyDelta?: number;
    isKill?: boolean;
    isGuildEncounter?: boolean;
    organicMerit?: boolean;
  }
): boolean {
  if (!agent.alive || agent.lifeStage === 'child') return false;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;

  const day = world.time.totalDays;
  const baseNotoriety: Record<NemesisDeedKind, number> = {
    hero_kill: 32,
    villager_kill: 18,
    guild_survived: 22,
    relic_loot: 26,
    raid_success: 20,
    caravan_raid: 22,
    duel_victory: 24,
    cheated_death_return: 25,
  };
  const gain = options?.notorietyDelta ?? baseNotoriety[deedKind];

  if (!agent.nemesis) {
    if (!canPromoteToNemesis(world, agent, { organicMerit: options?.organicMerit })) return false;

    const strength = pickStrengthForDeed(agent, deedKind, rng);
    const weakness = pickWeaknessForAgent(agent, strength, rng);
    const epithet = pickEpithetForDeed(agent, deedKind, rng);
    const killsCount = options?.isKill ? Math.max(1, agent.nemesisKills ?? 1) : (agent.nemesisKills ?? 0);
    const campActive = isAgentCampActive(world, agent);

    agent.nemesis = {
      rank: computeNemesisRank(gain, false),
      epithet,
      strength,
      weakness,
      promotedDay: day,
      notoriety: gain,
      killsCount,
      guildEncountersSurvived: options?.isGuildEncounter ? 1 : 0,
      cheatedDeathUsed: false,
      scarred: false,
      hiddenUntilDay: null,
      fugitive: !campActive,
      lastChallengeDay: null,
      lastCampName: campActive ? getAgentCampName(world, agent) : undefined,
      deathDay: null,
      deeds: [],
    };
    appendNemesisDeed(agent.nemesis, day, deedText);

    // Pequeno reforço de porte ao ascender (respeitando CA <= 16)
    const prevMax = agent.maxHp;
    agent.level = Math.max(agent.level, 3);
    agent.maxHp = Math.max(prevMax + 6, Math.round(computeAgentMaxHp(agent) * 1.1));
    agent.hp = Math.min(agent.maxHp, agent.hp + Math.max(4, agent.maxHp - prevMax));
    syncAgentHealthPct(agent);

    emitEvent?.(
      'raid',
      `Um novo Nêmesis emergiu nas fronteiras: ${getNemesisDisplayName(agent)} (${NEMESIS_STRENGTH_CATALOG[strength].label})!`,
      { agentId: agent.id, x: agent.x, y: agent.y },
      { isMilestone: true }
    );
    return true;
  }

  // Já é Nêmesis: evolui notoriedade, rank e histórico
  const profile = agent.nemesis;
  profile.notoriety = Math.min(200, profile.notoriety + gain);
  if (options?.isKill) profile.killsCount += 1;
  if (options?.isGuildEncounter) profile.guildEncountersSurvived += 1;
  profile.rank = computeNemesisRank(profile.notoriety, profile.scarred);
  if (isAgentCampActive(world, agent)) {
    profile.lastCampName = getAgentCampName(world, agent);
    profile.fugitive = false;
  }
  appendNemesisDeed(profile, day, deedText);
  return true;
}

/**
 * Credita um abate de humano a um goblin ou bandido (seja imediato, tardio ou em cativeiro).
 * - Herói/aventureiro (guildMember, partyId ou nível >= 3): promove imediatamente.
 * - Aldeão comum: promove a partir do 2º abate acumulado (ou evolui Nêmesis já promovido).
 */
export function creditNemesisHumanKill(
  world: WorldState,
  killer: Agent,
  victim: Agent,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  contextLabel?: string
): boolean {
  if (!killer.alive || (killer.species !== 'goblin' && killer.species !== 'bandit')) return false;
  if (victim.species !== 'human') return false;

  killer.nemesisKills = (killer.nemesisKills ?? 0) + 1;
  const isHero = Boolean(victim.guildMember || victim.partyId || (victim.level ?? 1) >= 3);
  const deedLabel = contextLabel
    ? `${contextLabel}: ${victim.name}`
    : isHero
      ? `Abateu o aventureiro ${victim.name}`
      : `Abateu ${victim.name}`;

  if (killer.nemesis) {
    return recordNemesisDeed(
      world,
      killer,
      isHero ? 'hero_kill' : 'villager_kill',
      deedLabel,
      rng,
      emitEvent,
      { isKill: true }
    );
  }

  if (isHero) {
    return recordNemesisDeed(world, killer, 'hero_kill', deedLabel, rng, emitEvent, {
      isKill: true,
    });
  }

  if (killer.nemesisKills >= 2) {
    return recordNemesisDeed(
      world,
      killer,
      'villager_kill',
      `Abateu ${victim.name} (${killer.nemesisKills} vítimas)`,
      rng,
      emitEvent,
      { isKill: true }
    );
  }

  return false;
}

/**
 * Encerra contratos ativos contra um Nêmesis que enganou a morte (descoberta tardia):
 * fecha como 'expired' SEM recompensa e SEM penalizar defeatMarks/questsFailed.
 */
export function expireHuntQuestsOnNemesisEscape(
  world: WorldState,
  nemesisAgent: Agent,
  emitEvent?: NemesisEventEmitter
): void {
  const quests = world.guildQuests;
  if (!quests || quests.length === 0) return;

  for (const quest of quests) {
    if (quest.kind !== 'hunt' || quest.targetId !== nemesisAgent.id) continue;
    if (quest.status === 'completed' || quest.status === 'expired') continue;

    quest.status = 'expired';
    const assignedId = quest.assignedPartyId;
    quest.assignedPartyId = null;

    const party = (world.adventurerParties ?? []).find(
      (p) => p.questId === quest.id || (assignedId && p.id === assignedId)
    );
    const guildParty = (world.guildParties ?? []).find(
      (gp) => gp.activeQuestId === quest.id || (party && gp.id === party.id)
    );

    if (party && party.state !== 'returning' && party.state !== 'retreating') {
      party.state = 'returning';
      party.retreatReason = 'alvo desapareceu sem deixar provas';
    }
    const contractExpireMsg = `Sem provas nem corpo, o contrato "${quest.title}" foi encerrado sem recompensa — ${getNemesisDisplayName(nemesisAgent)} foi dado como morto.`;
    withBackstageCause(
      'nemesis',
      'nemesis_contract_expired_unproven',
      {
        actorId: nemesisAgent.id,
        targetId: guildParty?.id ?? quest.id,
        time: world.time,
        summary: contractExpireMsg,
        data: { questId: quest.id },
      },
      () => {
        if (guildParty && guildParty.activeQuestId === quest.id) {
          guildParty.status = 'retreating';
          const histLine = `Dia ${world.time.totalDays}: "${quest.title}" encerrado sem prova (alvo dado como morto).`;
          guildParty.history = [
            ...(guildParty.history ?? []).slice(-11),
            histLine,
          ];
          recordBackstageAttachment('guildParty.history', histLine, {
            actorId: nemesisAgent.id,
            targetId: guildParty.id,
            time: world.time,
          });
        }

        emitEvent?.(
          'guild',
          contractExpireMsg,
          { x: nemesisAgent.x, y: nemesisAgent.y }
        );
      }
    );
  }
}

/**
 * Limpa travas de alvo/aggro de todos os agentes e monstros apontando para um Nêmesis oculto.
 */
export function clearAllTargetLocksOnAgent(world: WorldState, hiddenAgentId: string): void {
  for (const ag of world.agents) {
    if (ag.targetId === hiddenAgentId) {
      ag.targetId = null;
      ag.targetPos = null;
    }
  }
  for (const mon of world.monsters ?? []) {
    if (mon.aggroTargetId === hiddenAgentId) {
      mon.aggroTargetId = null;
      if (mon.state === 'fighting') mon.state = 'patrolling';
    }
  }
}

/**
 * Intercepta uma morte letal ANTES de `alive = false`, XP, loot, contrato ou sucessão.
 * - Exclusivo para Nêmesis já promovidos (`agent.nemesis != null`).
 * - Máximo 1× na vida (`cheatedDeathUsed === false`).
 * - NUNCA dispara quando `isDivineKill === true` (Liberdade Divina).
 * - Se disparar em duelo de liderança (`isLeadershipDuel === true`), desvincula o perdedor do bando
 *   como foragido (`fugitive = true`, limpando `goblinCampId`/`banditCampId`) para nunca haver 2 líderes.
 */
export function tryTriggerNemesisCheatedDeath(
  defender: Agent,
  world: WorldState,
  rng: () => number,
  options?: {
    isDivineKill?: boolean;
    isLeadershipDuel?: boolean;
    emitEvent?: NemesisEventEmitter;
    forceTrigger?: boolean;
  }
): boolean {
  if (!defender.alive || !defender.nemesis) return false;
  if (defender.species !== 'goblin' && defender.species !== 'bandit') return false;
  if (options?.isDivineKill) return false;
  if (defender.nemesis.cheatedDeathUsed) return false;

  const chance = options?.forceTrigger ? 1 : NEMESIS_CHEATED_DEATH_CHANCE;
  if (rng() >= chance) return false;

  const hideDays = 2 + Math.floor(rng() * 3); // 2–4 dias
  defender.nemesis.cheatedDeathUsed = true;
  defender.nemesis.hiddenUntilDay = world.time.totalDays + hideDays;
  defender.nemesis.deathDay = null;
  // Montaria foge ao escapar da morte (sem cadáver extra)
  checkAndTriggerMountDismount(defender, world, { force: true });

  // Encerra contratos ativos sem recompensa/penalidade ANTES de ocultar
  expireHuntQuestsOnNemesisEscape(world, defender, options?.emitEvent);

  // Sobrevive ferido nas sombras (HP será restaurado para 60–75% no retorno)
  defender.alive = true;
  defender.unconscious = false;
  defender.deathSaves = null;
  defender.isInsideHouse = false;
  defender.hp = Math.max(2, Math.round(defender.maxHp * 0.25));
  syncAgentHealthPct(defender);
  defender.vx = 0;
  defender.vy = 0;
  defender.targetId = null;
  defender.targetPos = null;
  defender.speech = null;
  defender.action = 'retreating';
  defender.actionLabel = 'Desaparecido nas sombras';

  // Em duelo de liderança, o perdedor que escapou da morte perde o comando e vira foragido solitário
  if (options?.isLeadershipDuel) {
    defender.nemesis.fugitive = true;
    defender.nemesis.lastCampName = getAgentCampName(world, defender);
    if (defender.species === 'goblin') {
      defender.goblinCampId = undefined;
      defender.villageId = '';
      defender.homeId = null;
      defender.goblinRaidState = 'idle';
      if (defender.goblinRole === 'hobgoblin' && !defender.goblinRelicAscended) {
        defender.goblinRole = 'warrior';
      }
    } else {
      defender.banditCampId = undefined;
      defender.villageId = '';
      defender.homeId = null;
      defender.banditState = 'patrolling';
      if (defender.banditRole === 'leader') {
        defender.banditRole = 'raider';
      }
    }
  } else {
    if (defender.species === 'goblin') {
      defender.goblinRaidState = 'idle';
    } else {
      defender.banditState = 'patrolling';
    }
  }

  clearAllTargetLocksOnAgent(world, defender.id);
  return true;
}

function findSafeReturnSpot(
  world: WorldState,
  agent: Agent,
  rng: () => number
): { x: number; y: number; joinedCamp: boolean } {
  // Se o acampamento de origem ainda estiver ativo e o vilão não for foragido, retorna perto do bando
  if (!agent.nemesis?.fugitive) {
    if (agent.species === 'goblin' && agent.goblinCampId) {
      const camp = (world.goblinCamps ?? []).find(
        (c) => c.id === agent.goblinCampId && c.state === 'active'
      );
      if (camp) {
        for (let t = 0; t < 10; t++) {
          const ang = rng() * Math.PI * 2;
          const dist = 36 + rng() * 54;
          const cx = Math.round(camp.centerX + Math.cos(ang) * dist);
          const cy = Math.round(camp.centerY + Math.sin(ang) * dist);
          if (!isPointInWater(cx, cy, world.map, 20)) {
            return { x: cx, y: cy, joinedCamp: true };
          }
        }
        if (!isPointInWater(camp.centerX, camp.centerY, world.map, 16)) {
          return { x: camp.centerX, y: camp.centerY, joinedCamp: true };
        }
      }
    } else if (agent.species === 'bandit' && agent.banditCampId) {
      const camp = (world.banditCamps ?? []).find(
        (c) => c.id === agent.banditCampId && c.state === 'active'
      );
      if (camp) {
        for (let t = 0; t < 10; t++) {
          const ang = rng() * Math.PI * 2;
          const dist = 36 + rng() * 54;
          const cx = Math.round(camp.centerX + Math.cos(ang) * dist);
          const cy = Math.round(camp.centerY + Math.sin(ang) * dist);
          if (!isPointInWater(cx, cy, world.map, 20)) {
            return { x: cx, y: cy, joinedCamp: true };
          }
        }
        if (!isPointInWater(camp.centerX, camp.centerY, world.map, 16)) {
          return { x: camp.centerX, y: camp.centerY, joinedCamp: true };
        }
      }
    }
  }

  // Sem acampamento ativo ou foragido: busca terreno seco válido fora das vilas
  for (const minVillageDist of [720, 420, 180]) {
    for (let attempt = 0; attempt < 40; attempt++) {
      const x = Math.round(220 + rng() * Math.max(100, world.map.width - 440));
      const y = Math.round(
        MOUNTAIN_BAND_Y + 140 + rng() * Math.max(100, world.map.height - MOUNTAIN_BAND_Y - 360)
      );
      if (isPointInWater(x, y, world.map, 24)) continue;
      if (minVillageDist >= 420 && isPointInAnyVillageChunk(world, x, y, 80)) continue;
      const farEnough = world.villages.every(
        (v) => Math.hypot(x - v.centerX, y - v.centerY) >= minVillageDist
      );
      if (farEnough) {
        return { x, y, joinedCamp: false };
      }
    }
  }

  // Último fallback seguro em solo seco próximo à borda/posição atual
  for (let r = 0; r <= 400; r += 40) {
    for (let k = 0; k < 8; k++) {
      const ang = (k / 8) * Math.PI * 2;
      const x = Math.max(160, Math.min(world.map.width - 160, Math.round(agent.x + Math.cos(ang) * r)));
      const y = Math.max(
        MOUNTAIN_BAND_Y + 100,
        Math.min(world.map.height - 160, Math.round(agent.y + Math.sin(ang) * r))
      );
      if (!isPointInWater(x, y, world.map, 18)) {
        return { x, y, joinedCamp: false };
      }
    }
  }

  return { x: Math.round(world.map.width * 0.5), y: Math.round(world.map.height * 0.5), joinedCamp: false };
}

function getCampLeader(
  world: WorldState,
  species: 'goblin' | 'bandit',
  campId: string
): Agent | undefined {
  if (species === 'goblin') {
    return world.agents.find(
      (a) =>
        a.alive &&
        a.species === 'goblin' &&
        a.goblinCampId === campId &&
        a.goblinRole === 'hobgoblin' &&
        !a.goblinRelicAscended &&
        !isNemesisHidden(a, world)
    );
  }
  return world.agents.find(
    (a) =>
      a.alive &&
      a.species === 'bandit' &&
      a.banditCampId === campId &&
      a.banditRole === 'leader' &&
      !isNemesisHidden(a, world)
  );
}

function getFighterDuelScore(agent: Agent): number {
  return (
    (agent.nemesis?.notoriety ?? 0) * 1.4 +
    (agent.level ?? 1) * 12 +
    agent.maxHp * 0.6 +
    (agent.nemesis?.scarred ? 15 : 0)
  );
}

/**
 * Resolve um duelo isolado 1v1 de liderança entre um Nêmesis desafiante e o chefe do acampamento.
 * Sem retaliação do resto do acampamento; potencialmente letal; respeita Cheated Death (expulsando
 * o perdedor como foragido para nunca coexistirem 2 líderes no mesmo bando).
 */
export function resolveNemesisLeadershipDuel(
  world: WorldState,
  challenger: Agent,
  leader: Agent,
  camp: GoblinCamp | BanditCamp,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  onDefinitiveDeath?: (dead: Agent, killer: Agent) => void
): { winner: Agent; loser: Agent; loserCheatedDeath: boolean } {
  const day = world.time.totalDays;
  if (challenger.nemesis) {
    challenger.nemesis.lastChallengeDay = day;
  }
  if (leader.nemesis) {
    leader.nemesis.lastChallengeDay = day;
  }

  let loser: Agent | null = null;
  let winner: Agent | null = null;
  let loserCheatedDeath = false;

  const strike = (atk: Agent, def: Agent): boolean => {
    const mods = getNemesisCombatModifiers(atk, def, world, {
      isRanged: false,
      isMagic: false,
      flankingAllies: 0,
      hasHobgoblinAura: false,
      isIsolatedDuel: true,
    });
    const statMod = getStatModifier(atk.stats.vig);
    const atkBonus = 2 + statMod + Math.floor(((atk.level ?? 1) - 1) / 2) + mods.attackBonusDelta;
    const rawAc = computeAgentArmorClass(def);
    const targetAc = clampNemesisTargetAc(rawAc, mods.targetAcDelta);
    const { armorBonus, shieldBonus } = getAgentEquipmentDefense(def);
    const weaponTier = atk.equipment?.weaponTier ?? 'stone';
    const damageDie = weaponTier === 'iron' ? 8 : weaponTier === 'stone' ? 6 : 4;
    const roll = resolveAttackRoll(
      {
        attackBonus: atkBonus,
        damageDie,
        damageBonus: Math.max(0, statMod) + mods.damageBonusDelta,
        targetAc,
        targetArmorAndShield: armorBonus + shieldBonus,
        targetAgiMod: getStatModifier(def.stats.agi),
      },
      rng
    );
    if (roll.outcome !== 'hit' && roll.outcome !== 'crit') return false;
    const dr = getAgentDamageReduction(def) + mods.flatDamageReductionBonus;
    const dmg = Math.max(1, roll.damage + mods.extraIncomingDamage - dr);
    def.lastAttackerId = atk.id;
    applyAgentHpDelta(def, -dmg, 0);
    if (def.hp <= 0) {
      const cheated = tryTriggerNemesisCheatedDeath(def, world, rng, {
        isLeadershipDuel: true,
        emitEvent,
      });
      if (cheated) {
        loserCheatedDeath = true;
        return true;
      }
      def.alive = false;
      def.hp = 0;
      def.needs.health = 0;
      def.vx = 0;
      def.vy = 0;
      def.deathYear = world.time.year;
      if (def.nemesis) {
        def.nemesis.deathDay = world.time.totalDays;
      }
      onDefinitiveDeath?.(def, atk);
      return true;
    }
    return false;
  };

  for (let round = 0; round < 16; round++) {
    if (strike(challenger, leader)) {
      winner = challenger;
      loser = leader;
      break;
    }
    if (strike(leader, challenger)) {
      winner = leader;
      loser = challenger;
      break;
    }
  }

  // Desempate caso chegue ao limite de rounds sem queda (perdedor foge derrotado)
  if (!winner || !loser) {
    const chalRatio = challenger.hp / Math.max(1, challenger.maxHp);
    const leadRatio = leader.hp / Math.max(1, leader.maxHp);
    if (chalRatio >= leadRatio) {
      winner = challenger;
      loser = leader;
    } else {
      winner = leader;
      loser = challenger;
    }
    // Perdedor derrotado sem morrer é expulso como foragido para não deixar 2 líderes
    if (loser.species === 'goblin') {
      loser.goblinCampId = undefined;
      loser.villageId = '';
      loser.homeId = null;
      if (loser.goblinRole === 'hobgoblin' && !loser.goblinRelicAscended) {
        loser.goblinRole = 'warrior';
      }
    } else {
      loser.banditCampId = undefined;
      loser.villageId = '';
      loser.homeId = null;
      if (loser.banditRole === 'leader') {
        loser.banditRole = 'raider';
      }
    }
    if (loser.nemesis) {
      loser.nemesis.fugitive = true;
      loser.nemesis.lastCampName = camp.name;
    }
  }

  // Promove o vencedor à liderança do acampamento (preservando distinção Chefe de Guerra vs Relíquia)
  if (winner.id === challenger.id) {
    if (challenger.species === 'goblin') {
      challenger.goblinCampId = camp.id;
      challenger.villageId = camp.id;
      challenger.goblinRole = 'hobgoblin';
      // Assume o posto de Chefe de Guerra oficial do acampamento
      challenger.goblinRelicAscended = false;
      challenger.actionLabel = 'Comandando o acampamento';
    } else {
      challenger.banditCampId = camp.id;
      challenger.villageId = camp.id;
      challenger.banditRole = 'leader';
      challenger.actionLabel = 'Comandando o bando';
    }
    if (challenger.nemesis) {
      challenger.nemesis.fugitive = false;
      challenger.nemesis.lastCampName = camp.name;
    }
    recordNemesisDeed(
      world,
      challenger,
      'duel_victory',
      `Tomou a liderança do ${camp.name} ao derrotar ${loser.name}`,
      rng,
      emitEvent
    );
    emitEvent?.(
      'raid',
      `Duelo de liderança no ${camp.name}: ${getNemesisDisplayName(challenger)} derrotou ${loser.name} e assumiu o comando!`,
      { agentId: challenger.id, x: camp.centerX, y: camp.centerY }
    );
  } else {
    recordNemesisDeed(
      world,
      leader,
      'duel_victory',
      `Defendeu a liderança do ${camp.name} contra ${challenger.name}`,
      rng,
      emitEvent
    );
    emitEvent?.(
      'raid',
      `${getNemesisDisplayName(leader)} esmagou o desafio de ${challenger.name} e manteve o comando do ${camp.name}!`,
      { agentId: leader.id, x: camp.centerX, y: camp.centerY }
    );
  }

  return { winner, loser, loserCheatedDeath };
}

/**
 * Executa a rotina diária do Sistema Nêmesis:
 * 1. Retorno seguro de Nêmesis ocultos pós-Cheated Death (HP 60–75%, terreno seco, cicatriz, crônica).
 * 2. Reintegração / desafio de liderança de foragidos e subordinados mais fortes (cooldown 4 dias).
 * 3. Limpeza diária própria de Nêmesis mortos recentes (retém 12 dias, teto rígido de 6 mortos recentes).
 */
export function updateNemesisDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  onDefinitiveDeath?: (dead: Agent, killer: Agent) => void
): void {
  const today = world.time.totalDays;

  // 1. Retorno seguro pós-Cheated Death
  for (const agent of world.agents) {
    if (!agent.alive || !agent.nemesis) continue;
    const until = agent.nemesis.hiddenUntilDay;
    if (typeof until !== 'number' || today < until) continue;

    agent.nemesis.hiddenUntilDay = null;
    agent.nemesis.scarred = true;
    const spot = findSafeReturnSpot(world, agent, rng);
    agent.x = spot.x;
    agent.y = spot.y;
    agent.vx = 0;
    agent.vy = 0;
    agent.targetId = null;
    agent.targetPos = null;
    agent.isInsideHouse = false;
    if (!spot.joinedCamp) {
      agent.nemesis.fugitive = true;
      if (agent.species === 'goblin') {
        agent.goblinCampId = undefined;
        agent.villageId = '';
        agent.homeId = null;
      } else if (agent.species === 'bandit') {
        agent.banditCampId = undefined;
        agent.villageId = '';
        agent.homeId = null;
      }
    }

    const recoverPct = 0.6 + rng() * 0.15; // 60–75% HP
    agent.hp = Math.max(Math.round(agent.maxHp * recoverPct), agent.hp);
    syncAgentHealthPct(agent);
    agent.needs.hunger = Math.min(agent.needs.hunger, 35);
    agent.needs.energy = Math.max(agent.needs.energy, 75);
    agent.action = 'wandering';
    agent.actionLabel = agent.nemesis.fugitive ? 'Retornou foragido' : 'Retornou ao bando';

    if (!agent.nemesis.epithet.includes('Imortal') && !agent.nemesis.epithet.includes('Cicatriz')) {
      agent.nemesis.epithet = pickEpithetForDeed(agent, 'cheated_death_return', rng);
    }
    recordNemesisDeed(
      world,
      agent,
      'cheated_death_return',
      'Enganou a morte e retornou com cicatrizes',
      rng
    );

    emitEvent?.(
      'raid',
      `Os boatos estavam errados! ${getNemesisDisplayName(agent)} sobreviveu à morte e ressurgiu com cicatrizes — a Guilda aumentou sua recompensa!`,
      { agentId: agent.id, x: agent.x, y: agent.y },
      { isMilestone: true }
    );
  }

  // 2. Reintegração de foragidos & duelos 1v1 de liderança (cooldown 4 dias)
  const aliveNemeses = world.agents.filter(
    (a) =>
      a.alive &&
      (a.species === 'goblin' || a.species === 'bandit') &&
      Boolean(a.nemesis) &&
      !isNemesisHidden(a, world)
  );

  for (const nem of aliveNemeses) {
    if (!nem.alive || !nem.nemesis || isNemesisHidden(nem, world)) continue;
    const lastChal = nem.nemesis.lastChallengeDay;
    const canChallenge =
      lastChal == null || today - lastChal >= NEMESIS_CHALLENGE_COOLDOWN_DAYS;

    if (nem.species === 'goblin') {
      const activeCamps = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
      if (activeCamps.length === 0) continue;

      const currentCamp = activeCamps.find((c) => c.id === nem.goblinCampId) ?? null;
      if (!currentCamp) {
        // Foragido tenta juntar-se/desafiar o acampamento goblin mais próximo
        const nearest = [...activeCamps].sort(
          (a, b) =>
            Math.hypot(a.centerX - nem.x, a.centerY - nem.y) -
            Math.hypot(b.centerX - nem.x, b.centerY - nem.y)
        )[0];
        if (!nearest) continue;
        const leader = getCampLeader(world, 'goblin', nearest.id);
        if (leader && leader.id !== nem.id && canChallenge && getFighterDuelScore(nem) > getFighterDuelScore(leader) + 8) {
          nem.x = nearest.centerX + 24;
          nem.y = nearest.centerY;
          resolveNemesisLeadershipDuel(world, nem, leader, nearest, rng, emitEvent, onDefinitiveDeath);
        } else if (countAliveNemesesInCamp(world, 'goblin', nearest.id) < NEMESIS_MAX_PER_CAMP) {
          nem.goblinCampId = nearest.id;
          nem.villageId = nearest.id;
          nem.nemesis.fugitive = false;
          nem.nemesis.lastCampName = nearest.name;
          nem.x = nearest.centerX + 28;
          nem.y = nearest.centerY + 14;
          if (!leader) {
            nem.goblinRole = 'hobgoblin';
            nem.goblinRelicAscended = false;
          }
          emitEvent?.(
            'raid',
            `O foragido ${getNemesisDisplayName(nem)} juntou-se ao ${nearest.name}!`,
            { agentId: nem.id, x: nearest.centerX, y: nearest.centerY }
          );
        }
      } else if (
        canChallenge &&
        !(nem.goblinRole === 'hobgoblin' && !nem.goblinRelicAscended)
      ) {
        const leader = getCampLeader(world, 'goblin', currentCamp.id);
        if (leader && leader.id !== nem.id && getFighterDuelScore(nem) > getFighterDuelScore(leader) + 10) {
          resolveNemesisLeadershipDuel(world, nem, leader, currentCamp, rng, emitEvent, onDefinitiveDeath);
        }
      }
    } else if (nem.species === 'bandit') {
      const activeCamps = (world.banditCamps ?? []).filter((c) => c.state === 'active');
      if (activeCamps.length === 0) continue;

      const currentCamp = activeCamps.find((c) => c.id === nem.banditCampId) ?? null;
      if (!currentCamp) {
        const nearest = [...activeCamps].sort(
          (a, b) =>
            Math.hypot(a.centerX - nem.x, a.centerY - nem.y) -
            Math.hypot(b.centerX - nem.x, b.centerY - nem.y)
        )[0];
        if (!nearest) continue;
        const leader = getCampLeader(world, 'bandit', nearest.id);
        if (leader && leader.id !== nem.id && canChallenge && getFighterDuelScore(nem) > getFighterDuelScore(leader) + 8) {
          nem.x = nearest.centerX + 24;
          nem.y = nearest.centerY;
          resolveNemesisLeadershipDuel(world, nem, leader, nearest, rng, emitEvent, onDefinitiveDeath);
        } else if (countAliveNemesesInCamp(world, 'bandit', nearest.id) < NEMESIS_MAX_PER_CAMP) {
          nem.banditCampId = nearest.id;
          nem.villageId = nearest.id;
          nem.nemesis.fugitive = false;
          nem.nemesis.lastCampName = nearest.name;
          nem.x = nearest.centerX + 28;
          nem.y = nearest.centerY + 14;
          if (!leader) {
            nem.banditRole = 'leader';
          }
          emitEvent?.(
            'raid',
            `O foragido ${getNemesisDisplayName(nem)} assumiu posto no ${nearest.name}!`,
            { agentId: nem.id, x: nearest.centerX, y: nearest.centerY }
          );
        }
      } else if (canChallenge && nem.banditRole !== 'leader') {
        const leader = getCampLeader(world, 'bandit', currentCamp.id);
        if (leader && leader.id !== nem.id && getFighterDuelScore(nem) > getFighterDuelScore(leader) + 10) {
          resolveNemesisLeadershipDuel(world, nem, leader, currentCamp, rng, emitEvent, onDefinitiveDeath);
        }
      }
    }
  }

  // 2B. v0.41.5: Hierarquia Shadow of Mordor (Chefe + Rival interno, disputas não-letais e 2º Nêmesis Ano 2+)
  updateCampHierarchyDaily(world, rng, emitEvent, onDefinitiveDeath);

  // 2C. v0.41.5: Aquisição/recuperação diária de montarias Nêmesis (teto 1/acampamento)
  for (const agent of world.agents) {
    if (!agent.alive || !agent.nemesis) continue;
    if (agent.species !== 'goblin' && agent.species !== 'bandit') continue;
    tryAssignNemesisMount(world, agent, rng);
  }

  // 3. Limpeza diária própria de Nêmesis mortos recentes (retém 12 dias, cap rígido de 6 mortos recentes)
  cleanupRecentDeadNemesesDaily(world);
}

/**
 * Promove um combatente de facção a Nêmesis por mérito orgânico interno (rivalidade, raids ou saque),
 * travando a ascensão de um 2º Nêmesis no mesmo acampamento para `world.time.year >= 2` (Opção A).
 */
export function tryPromoteOrganicMeritNemesis(
  world: WorldState,
  agent: Agent,
  deedKind: NemesisDeedKind,
  deedText: string,
  rng: () => number,
  emitEvent?: NemesisEventEmitter
): boolean {
  if (!canPromoteToNemesis(world, agent, { organicMerit: true })) return false;
  return recordNemesisDeed(world, agent, deedKind, deedText, rng, emitEvent, {
    organicMerit: true,
  });
}

function getEligibleCampCombatants(
  world: WorldState,
  species: 'goblin' | 'bandit',
  campId: string
): Agent[] {
  return world.agents.filter((a) => {
    if (!a.alive || a.unconscious || a.lifeStage === 'child') return false;
    if (a.species !== species) return false;
    if (getAgentCampId(a) !== campId) return false;
    if (isNemesisHidden(a, world)) return false;
    if (species === 'goblin') {
      if (a.goblinRole === 'shaman' || a.goblinRole === 'scavenger') return false;
      if (a.goblinRaidState === 'raiding' || a.goblinRaidState === 'retreating') return false;
    } else {
      if (a.banditState === 'fighting' || a.banditState === 'retreating') return false;
    }
    return true;
  });
}

function computeRivalCandidateScore(agent: Agent): number {
  const personalityBonus =
    agent.factionPersonality === 'ambitious'
      ? 35
      : agent.factionPersonality === 'bloodthirsty'
        ? 20
        : agent.factionPersonality === 'cunning'
          ? 10
          : -25;
  return (
    personalityBonus +
    (agent.level ?? 1) * 10 +
    (agent.nemesis?.notoriety ?? 0) * 1.2 +
    (agent.xp ?? 0) * 0.08 +
    agent.maxHp * 0.4
  );
}

/**
 * Seleciona ou valida o Rival interno de um acampamento (combatente adulto vivo, nunca Chefe/criança/xamã,
 * priorizando `ambitious` e `bloodthirsty`).
 */
export function selectOrRefreshCampRival(
  world: WorldState,
  camp: GoblinCamp | BanditCamp,
  species: 'goblin' | 'bandit'
): Agent | null {
  if (camp.state !== 'active') {
    camp.rivalAgentId = null;
    return null;
  }
  const leader = getCampLeader(world, species, camp.id);
  const candidates = getEligibleCampCombatants(world, species, camp.id).filter(
    (a) => !leader || a.id !== leader.id
  );
  if (candidates.length === 0) {
    camp.rivalAgentId = null;
    return null;
  }

  candidates.sort((a, b) => computeRivalCandidateScore(b) - computeRivalCandidateScore(a));
  const best = candidates[0];

  if (camp.rivalAgentId) {
    const existing = candidates.find((c) => c.id === camp.rivalAgentId);
    if (existing && computeRivalCandidateScore(best) <= computeRivalCandidateScore(existing) + 18) {
      return existing;
    }
  }
  camp.rivalAgentId = best.id;
  return best;
}

export function getCampInternalDisputeCooldownDays(camp: Pick<GoblinCamp | BanditCamp, 'id'>): number {
  let hash = 0;
  for (let i = 0; i < camp.id.length; i++) {
    hash = (hash * 31 + camp.id.charCodeAt(i)) | 0;
  }
  const span = INTERNAL_DISPUTE_MAX_COOLDOWN_DAYS - INTERNAL_DISPUTE_MIN_COOLDOWN_DAYS + 1;
  return INTERNAL_DISPUTE_MIN_COOLDOWN_DAYS + (Math.abs(hash) % span);
}

export interface InternalCampDisputeResult {
  executed: boolean;
  reason?: string;
  winner?: Agent;
  loser?: Agent;
  tookLeadership: boolean;
  delegatedToNemesisDuel?: boolean;
}

/**
 * Resolve uma disputa interna de respeito/XP entre o Rival e o Chefe do mesmo acampamento.
 * - Não-letal por padrão (para em ~35% HP, sem genocídio interno).
 * - Se ambos já forem Nêmesis, delega para `resolveNemesisLeadershipDuel`.
 * - Só emite entrada na Crônica quando há troca real de liderança (zero spam em disputas comuns).
 */
export function resolveInternalCampDispute(
  world: WorldState,
  rival: Agent,
  leader: Agent,
  camp: GoblinCamp | BanditCamp,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  onDefinitiveDeath?: (dead: Agent, killer: Agent) => void,
  options?: { ignoreCooldown?: boolean; ignorePopulationGuard?: boolean }
): InternalCampDisputeResult {
  if (camp.state !== 'active') {
    return { executed: false, reason: 'inactive_camp', tookLeadership: false };
  }
  if (
    !rival.alive ||
    !leader.alive ||
    rival.id === leader.id ||
    rival.unconscious ||
    leader.unconscious ||
    isNemesisHidden(rival, world) ||
    isNemesisHidden(leader, world)
  ) {
    return { executed: false, reason: 'invalid_combatants', tookLeadership: false };
  }
  if (rival.species !== leader.species || (rival.species !== 'goblin' && rival.species !== 'bandit')) {
    return { executed: false, reason: 'species_mismatch', tookLeadership: false };
  }
  // Covarde nunca desafia o chefe sozinho
  if (rival.factionPersonality === 'cowardly') {
    return { executed: false, reason: 'cowardly_rival', tookLeadership: false };
  }

  const today = world.time.totalDays;
  const cdDays = getCampInternalDisputeCooldownDays(camp);
  if (
    !options?.ignoreCooldown &&
    camp.lastInternalDisputeDay != null &&
    today - camp.lastInternalDisputeDay < cdDays
  ) {
    return { executed: false, reason: 'cooldown', tookLeadership: false };
  }

  const combatants = getEligibleCampCombatants(world, rival.species, camp.id);
  const minCombatants =
    rival.species === 'goblin' ? INTERNAL_DISPUTE_MIN_GOBLINS : INTERNAL_DISPUTE_MIN_BANDITS;
  if (!options?.ignorePopulationGuard && combatants.length < minCombatants) {
    return { executed: false, reason: 'low_population', tookLeadership: false };
  }

  if (
    rival.hp < rival.maxHp * INTERNAL_DISPUTE_MIN_HP_RATIO ||
    leader.hp < leader.maxHp * INTERNAL_DISPUTE_MIN_HP_RATIO
  ) {
    return { executed: false, reason: 'low_hp', tookLeadership: false };
  }

  camp.lastInternalDisputeDay = today;

  // Duelo entre dois Nêmesis já promovidos segue o fluxo letal/Cheated Death existente
  if (rival.nemesis && leader.nemesis) {
    const duelRes = resolveNemesisLeadershipDuel(
      world,
      rival,
      leader,
      camp,
      rng,
      emitEvent,
      onDefinitiveDeath
    );
    return {
      executed: true,
      winner: duelRes.winner,
      loser: duelRes.loser,
      tookLeadership: duelRes.winner.id === rival.id,
      delegatedToNemesisDuel: true,
    };
  }

  // Briga brutal não-letal: para assim que qualquer lado atingir ~35% HP
  const rivalFloor = Math.max(4, Math.round(rival.maxHp * INTERNAL_DISPUTE_STOP_HP_RATIO));
  const leaderFloor = Math.max(4, Math.round(leader.maxHp * INTERNAL_DISPUTE_STOP_HP_RATIO));

  const strikeNonLethal = (atk: Agent, def: Agent, defFloor: number): boolean => {
    const statMod = getStatModifier(atk.stats.vig);
    const atkBonus = 2 + statMod + Math.floor(((atk.level ?? 1) - 1) / 2);
    const targetAc = clampNemesisTargetAc(computeAgentArmorClass(def), 0);
    const { armorBonus, shieldBonus } = getAgentEquipmentDefense(def);
    const weaponTier = atk.equipment?.weaponTier ?? 'stone';
    const damageDie = weaponTier === 'iron' ? 8 : weaponTier === 'stone' ? 6 : 4;
    const roll = resolveAttackRoll(
      {
        attackBonus: atkBonus,
        damageDie,
        damageBonus: Math.max(0, statMod),
        targetAc,
        targetArmorAndShield: armorBonus + shieldBonus,
        targetAgiMod: getStatModifier(def.stats.agi),
      },
      rng
    );
    if (roll.outcome !== 'hit' && roll.outcome !== 'crit') return false;
    const dr = getAgentDamageReduction(def);
    const dmg = Math.max(1, roll.damage - dr);
    const nextHp = Math.max(defFloor, def.hp - dmg);
    def.hp = nextHp;
    syncAgentHealthPct(def);
    return def.hp <= defFloor;
  };

  let winner: Agent | null = null;
  let loser: Agent | null = null;
  for (let round = 0; round < 10; round++) {
    if (strikeNonLethal(rival, leader, leaderFloor)) {
      winner = rival;
      loser = leader;
      break;
    }
    if (strikeNonLethal(leader, rival, rivalFloor)) {
      winner = leader;
      loser = rival;
      break;
    }
  }

  if (!winner || !loser) {
    const rivalRatio = rival.hp / Math.max(1, rival.maxHp);
    const leaderRatio = leader.hp / Math.max(1, leader.maxHp);
    if (rivalRatio > leaderRatio) {
      winner = rival;
      loser = leader;
    } else {
      winner = leader;
      loser = rival;
    }
  }

  // Garantia estrita de não-letalidade
  winner.alive = true;
  loser.alive = true;
  winner.hp = Math.max(winner.id === rival.id ? rivalFloor : leaderFloor, winner.hp);
  loser.hp = Math.max(loser.id === rival.id ? rivalFloor : leaderFloor, loser.hp);
  syncAgentHealthPct(winner);
  syncAgentHealthPct(loser);

  // XP de disputa interna para ambos (vencedor ganha mais respeito/XP)
  grantCharacterXp(winner, 24, world);
  grantCharacterXp(loser, 10, world);
  if (winner.nemesis) {
    winner.nemesis.notoriety = Math.min(200, winner.nemesis.notoriety + 10);
    winner.nemesis.rank = computeNemesisRank(winner.nemesis.notoriety, winner.nemesis.scarred);
  }

  const winnerRatio = winner.hp / Math.max(1, winner.maxHp);
  const loserRatio = loser.hp / Math.max(1, loser.maxHp);
  const clearMargin = winnerRatio - loserRatio >= 0.12;
  const strongDrivenRival =
    getFighterDuelScore(rival) >= getFighterDuelScore(leader) &&
    (rival.factionPersonality === 'ambitious' || rival.factionPersonality === 'bloodthirsty');
  const tookLeadership = winner.id === rival.id && (clearMargin || strongDrivenRival);

  if (tookLeadership) {
    if (rival.species === 'goblin') {
      rival.goblinRole = 'hobgoblin';
      rival.goblinRelicAscended = false;
      rival.actionLabel = 'Tomou a liderança do acampamento';
      if (leader.nemesis) {
        // Ex-chefe Nêmesis foge como foragido para manter 1 único líder
        leader.goblinCampId = undefined;
        leader.villageId = '';
        leader.homeId = null;
        leader.goblinRole = 'warrior';
        leader.nemesis.fugitive = true;
        leader.nemesis.lastCampName = camp.name;
        camp.rivalAgentId = null;
      } else {
        leader.goblinRole = 'warrior';
        leader.actionLabel = 'Rebaixado após disputa';
        camp.rivalAgentId = leader.id;
      }
    } else {
      rival.banditRole = 'leader';
      rival.actionLabel = 'Tomou o comando do bando';
      if (leader.nemesis) {
        leader.banditCampId = undefined;
        leader.villageId = '';
        leader.homeId = null;
        leader.banditRole = 'raider';
        leader.nemesis.fugitive = true;
        leader.nemesis.lastCampName = camp.name;
        camp.rivalAgentId = null;
      } else {
        leader.banditRole = 'raider';
        leader.actionLabel = 'Rebaixado após disputa';
        camp.rivalAgentId = leader.id;
      }
    }

    // Crônica apenas quando há troca efetiva de liderança
    emitEvent?.(
      'raid',
      `Troca de liderança no ${camp.name}: ${getNemesisDisplayName(rival)} derrubou ${leader.name} na disputa interna e assumiu o comando!`,
      { agentId: rival.id, x: camp.centerX, y: camp.centerY }
    );

    // Oportunidade orgânica de ascensão a Nêmesis (2º Nêmesis no acampamento travado para Ano 2+)
    tryPromoteOrganicMeritNemesis(
      world,
      rival,
      'duel_victory',
      `Tomou a liderança do ${camp.name} ao derrotar ${leader.name}`,
      rng,
      emitEvent
    );
  } else {
    // Disputa sem troca de liderança: zero spam na Crônica, apenas balão/actionLabel local
    winner.actionLabel = 'Impôs respeito no acampamento';
    winner.speech = {
      text: winner.id === leader.id ? 'Ainda mando aqui!' : 'Da próxima vez o comando é meu!',
      timer: 2.8,
      priority: 5,
    };
    loser.actionLabel = 'Recuando da disputa';
    loser.speech = {
      text: 'Recuando por ora...',
      timer: 2.4,
      priority: 4,
    };
  }

  return { executed: true, winner, loser, tookLeadership };
}

/**
 * Atualiza diariamente a hierarquia Chefe + Rival interno em todos os acampamentos ativos
 * (goblins e bandidos) e avalia promoção orgânica por mérito de saque no Ano 2+.
 */
export function updateCampHierarchyDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: NemesisEventEmitter,
  onDefinitiveDeath?: (dead: Agent, killer: Agent) => void
): void {
  const processCamp = (camp: GoblinCamp | BanditCamp, species: 'goblin' | 'bandit') => {
    if (camp.state !== 'active') return;
    const leader = getCampLeader(world, species, camp.id);
    const rival = selectOrRefreshCampRival(world, camp, species);

    if (leader && rival && rival.factionPersonality !== 'cowardly') {
      const eagerness =
        rival.factionPersonality === 'ambitious'
          ? 0.52
          : rival.factionPersonality === 'bloodthirsty'
            ? 0.42
            : 0.24;
      if (rng() < eagerness) {
        resolveInternalCampDispute(world, rival, leader, camp, rng, emitEvent, onDefinitiveDeath);
      }
    }

    // Promoção orgânica por mérito de saque/raids (Ano 2+ para o 2º Nêmesis do acampamento)
    if (world.time.year >= 2 && camp.plunder >= 35) {
      const meritCandidates = getEligibleCampCombatants(world, species, camp.id)
        .filter((a) => !a.nemesis && (a.level >= 2 || a.factionPersonality === 'ambitious'))
        .sort((a, b) => computeRivalCandidateScore(b) - computeRivalCandidateScore(a));
      const topMerit = meritCandidates[0];
      if (topMerit && rng() < 0.22) {
        tryPromoteOrganicMeritNemesis(
          world,
          topMerit,
          species === 'goblin' ? 'raid_success' : 'caravan_raid',
          `Ganhou fama pelos saques do ${camp.name}`,
          rng,
          emitEvent
        );
      }
    }
  };

  for (const camp of world.goblinCamps ?? []) {
    processCamp(camp, 'goblin');
  }
  for (const camp of world.banditCamps ?? []) {
    processCamp(camp, 'bandit');
  }
}

export function getProtectedRecentDeadNemesisIds(world: WorldState): Set<string> {
  const today = world.time.totalDays;
  const recentDead = world.agents
    .filter((a) => {
      if (a.alive || !a.nemesis) return false;
      const deathDay = a.nemesis.deathDay ?? today;
      return today - deathDay <= NEMESIS_RECENT_DEAD_RETENTION_DAYS;
    })
    .sort((a, b) => (b.nemesis?.deathDay ?? 0) - (a.nemesis?.deathDay ?? 0))
    .slice(0, NEMESIS_RECENT_DEAD_CAP);
  return new Set(recentDead.map((a) => a.id));
}

export function cleanupRecentDeadNemesesDaily(world: WorldState): number {
  const keepDeadNemesisIds = getProtectedRecentDeadNemesisIds(world);
  const activeCorpseIds = new Set((world.corpses ?? []).map((c) => c.entityId));
  const protagonistSet = new Set(world.protagonistIds ?? []);

  const before = world.agents.length;
  world.agents = world.agents.filter((a) => {
    if (a.alive) return true;
    if (!a.nemesis) return true;
    if (protagonistSet.has(a.id) || a.isProtagonist) return true;
    if (activeCorpseIds.has(a.id)) return true;
    return keepDeadNemesisIds.has(a.id);
  });
  return before - world.agents.length;
}

export interface RivalListEntry {
  agent: Agent;
  displayName: string;
  speciesLabel: 'Goblin' | 'Bandido';
  campName: string;
  status: 'active' | 'fugitive' | 'presumed_dead' | 'dead';
  statusLabel: string;
  canFocusCamera: boolean;
  headlineDeed: string;
  strengthMeta: NemesisTraitMeta<NemesisStrengthId>;
  weaknessMeta: NemesisTraitMeta<NemesisWeaknessId>;
}

/**
 * Leitura pura para a UI de Rivais / Procurados.
 * Nêmesis ocultos pós-Cheated Death aparecem na aba Mortos como "Dado como morto"
 * SEM spoiler e SEM botão de câmera até a redescoberta.
 */
export function getRivalsSnapshot(world: WorldState): {
  active: RivalListEntry[];
  dead: RivalListEntry[];
} {
  const active: RivalListEntry[] = [];
  const dead: RivalListEntry[] = [];

  for (const agent of world.agents) {
    if (!agent.nemesis) continue;
    if (agent.species !== 'goblin' && agent.species !== 'bandit') continue;

    const nem = agent.nemesis;
    const speciesLabel = agent.species === 'goblin' ? 'Goblin' : 'Bandido';
    const campName = getAgentCampName(world, agent);
    const headlineDeed =
      nem.deeds[nem.deeds.length - 1]?.text ??
      (nem.killsCount > 0 ? `${nem.killsCount} abate(s) confirmado(s)` : 'Temido nas fronteiras');
    const strengthMeta = NEMESIS_STRENGTH_CATALOG[nem.strength];
    const weaknessMeta = NEMESIS_WEAKNESS_CATALOG[nem.weakness];

    if (agent.alive && isNemesisHidden(agent, world)) {
      dead.push({
        agent,
        displayName: getNemesisDisplayName(agent),
        speciesLabel,
        campName,
        status: 'presumed_dead',
        statusLabel: 'Dado como morto',
        canFocusCamera: false,
        headlineDeed,
        strengthMeta,
        weaknessMeta,
      });
    } else if (agent.alive) {
      const isFugitive = Boolean(nem.fugitive || !isAgentCampActive(world, agent));
      active.push({
        agent,
        displayName: getNemesisDisplayName(agent),
        speciesLabel,
        campName: isFugitive ? 'Foragido Solitário' : campName,
        status: isFugitive ? 'fugitive' : 'active',
        statusLabel: isFugitive ? 'Foragido' : nem.scarred ? 'Retornado' : 'Ativo',
        canFocusCamera: true,
        headlineDeed,
        strengthMeta,
        weaknessMeta,
      });
    } else {
      dead.push({
        agent,
        displayName: getNemesisDisplayName(agent),
        speciesLabel,
        campName,
        status: 'dead',
        statusLabel: 'Morto',
        canFocusCamera: false,
        headlineDeed,
        strengthMeta,
        weaknessMeta,
      });
    }
  }

  active.sort((a, b) => (b.agent.nemesis?.notoriety ?? 0) - (a.agent.nemesis?.notoriety ?? 0));
  dead.sort((a, b) => (b.agent.nemesis?.deathDay ?? b.agent.nemesis?.promotedDay ?? 0) - (a.agent.nemesis?.deathDay ?? a.agent.nemesis?.promotedDay ?? 0));

  return { active, dead };
}

/**
 * Resolve se um agente selecionado continua visível/inspecionável no HUD.
 * Retorna `null` assim que um Nêmesis entra em ocultação pós-Cheated Death
 * para fechar o InspectorPanel imediatamente sem spoiler.
 */
export function resolveInspectableAgentSelection(
  world: WorldState,
  selectedAgentId: string | null | undefined
): Agent | null {
  if (!selectedAgentId) return null;
  const found = world.agents.find((a) => a.id === selectedAgentId);
  if (!found) return null;
  if (isNemesisHidden(found, world)) return null;
  if (!found.alive && !(world.protagonistIds ?? []).includes(found.id)) return null;
  return found;
}

function isRareOrBetterCrafted(item?: CraftedItem | null): boolean {
  if (!item) return false;
  return item.rarity === 'Raro' || item.rarity === 'Lendário' || item.rarity === 'Único';
}

function isRealRelic(relic?: SpecialItem | null): boolean {
  return Boolean(relic && !relic.id.startsWith('eff_'));
}

/**
 * Inspeciona TODOS os slots que o Nêmesis pode carregar (equipados, guardados e mochila)
 * para saber se ele já carrega algum item Raro, Lendário ou Único/Relíquia.
 */
export function hasNemesisRareOrBetterCarriedItem(agent: Agent): boolean {
  if (
    isRareOrBetterCrafted(agent.equippedValuableItems?.weapon) ||
    isRareOrBetterCrafted(agent.equippedValuableItems?.armor) ||
    isRareOrBetterCrafted(agent.equippedValuableItems?.shield)
  ) {
    return true;
  }
  if (Array.isArray(agent.storedValuableItems)) {
    if (agent.storedValuableItems.some((item) => isRareOrBetterCrafted(item))) {
      return true;
    }
  }
  if (isRareOrBetterCrafted(agent.bag?.spareCraftedItem)) {
    return true;
  }
  if (isRealRelic(agent.equipment?.specialItem)) {
    return true;
  }
  if (Array.isArray(agent.storedRelics) && agent.storedRelics.some((r) => isRealRelic(r))) {
    return true;
  }
  if (isRealRelic(agent.bag?.spareRelic)) {
    return true;
  }
  return false;
}

export interface NemesisKillRewardSummary {
  granted: boolean;
  coinsAwarded: number;
  xpAwarded: number;
  fameTopUpTotal: number;
  extraLootRarity: 'Raro' | 'Lendário' | null;
  moodBoostedCount: number;
  chronicleHighlighted: boolean;
}

export interface NemesisKillRewardOptions {
  isCombatDeath?: boolean;
  alreadyCarriedRareOrBetter?: boolean;
  contractFameByPartyId?: ReadonlyMap<string, number>;
  involvedPartyIds?: readonly string[];
  emitEvent?: NemesisEventEmitter;
  spawnPouch?: (
    world: WorldState,
    params: {
      x: number;
      y: number;
      coins: number;
      dungeonLoot?: number;
      craftedItem?: CraftedItem | null;
      rarity?: ItemRarity;
      isHighRarity?: boolean;
      sourceName?: string;
    }
  ) => LootPouch;
}

const EMPTY_NEMESIS_REWARD: NemesisKillRewardSummary = {
  granted: false,
  coinsAwarded: 0,
  xpAwarded: 0,
  fameTopUpTotal: 0,
  extraLootRarity: null,
  moodBoostedCount: 0,
  chronicleHighlighted: false,
};

/**
 * v0.41.1: Recompensas por abate definitivo de um Nêmesis em combate.
 * - Estritamente idempotente via `nemesis.rewardGranted` (persistido em save/load).
 * - NUNCA dispara em Cheated Death (oculto/vivo) nem em morte natural/fome/doença/divina.
 * - Moedas + XP pagos 1x ao algoz humano confirmado; teto de Fama da Guilda (+1/+2/+4)
 *   descontando Fama já paga em contrato concluído; loot Raro/Lendário extra apenas se o
 *   Nêmesis não carregar nenhum item Raro/Lendário/Único/Relíquia; diário "Algoz de [Nome]";
 *   leve boost de humor/moral (Ranks 2 e 3) e destaque na Crônica (Rank 3).
 */
export function grantNemesisKillRewards(
  world: WorldState,
  deadNemesis: Agent,
  slayer: Agent | null | undefined,
  rng: () => number,
  options?: NemesisKillRewardOptions
): NemesisKillRewardSummary {
  const profile = deadNemesis.nemesis;
  if (!profile) return EMPTY_NEMESIS_REWARD;
  if (deadNemesis.alive || isNemesisHidden(deadNemesis, world)) return EMPTY_NEMESIS_REWARD;
  if (options?.isCombatDeath === false) return EMPTY_NEMESIS_REWARD;
  if (profile.rewardGranted) return EMPTY_NEMESIS_REWARD;

  profile.rewardGranted = true;

  const rank = profile.rank;
  const rankCfg =
    rank >= 3
      ? { minCoins: 45, maxCoins: 60, xp: 100, fameCap: getNemesisFameCap(rank) }
      : rank === 2
        ? { minCoins: 24, maxCoins: 35, xp: 60, fameCap: getNemesisFameCap(rank) }
        : { minCoins: 12, maxCoins: 18, xp: 30, fameCap: getNemesisFameCap(rank) };

  const validSlayer =
    slayer && slayer.alive && slayer.species === 'human' ? slayer : null;

  let coinsAwarded = 0;
  let xpAwarded = 0;
  if (validSlayer) {
    coinsAwarded =
      rankCfg.minCoins +
      Math.floor(rng() * (rankCfg.maxCoins - rankCfg.minCoins + 1));
    xpAwarded = rankCfg.xp;
    validSlayer.coins += coinsAwarded;
    recordCoinDelta('loot_and_dungeons', coinsAwarded);
    grantCharacterXp(
      validSlayer,
      xpAwarded,
      world,
      options?.emitEvent
        ? (type, msg, target) => options.emitEvent?.(type, msg, target)
        : undefined
    );
    withBackstageCause(
      'nemesis',
      'nemesis_slain',
      {
        actorId: validSlayer.id,
        targetId: deadNemesis.id,
        villageId: validSlayer.villageId,
        time: world.time,
        summary: `Algoz de ${getNemesisDisplayName(deadNemesis)}`,
        data: { rank, coinsAwarded, xpAwarded },
      },
      () => {
        addDiaryEntry(
          validSlayer,
          world.time,
          `Algoz de ${getNemesisDisplayName(deadNemesis)}: pôs fim definitivo à ameaça em combate.`,
          'milestone'
        );
      }
    );
  }

  // Fama da Guilda respeitando teto por rank (+1 / +2 / +4) apenas quando grupo da Guilda participou
  const involvedPartySet = new Set<string>(options?.involvedPartyIds ?? []);
  if (validSlayer) {
    const slayerParty = (world.guildParties ?? []).find(
      (gp) =>
        (validSlayer.partyId && gp.id === validSlayer.partyId) ||
        gp.leaderId === validSlayer.id ||
        gp.viceLeaderId === validSlayer.id ||
        gp.contractorIds.includes(validSlayer.id)
    );
    if (slayerParty) {
      involvedPartySet.add(slayerParty.id);
    }
  }

  let fameTopUpTotal = 0;
  for (const gpId of involvedPartySet) {
    const gp = (world.guildParties ?? []).find((p) => p.id === gpId);
    if (!gp) continue;
    const alreadyGrantedByContract = options?.contractFameByPartyId?.get(gp.id) ?? 0;
    const topUp = Math.max(0, rankCfg.fameCap - alreadyGrantedByContract);
    if (topUp > 0) {
      gp.fame += topUp;
      fameTopUpTotal += topUp;
      const histLine = `Dia ${world.time.totalDays}: Abate do Nêmesis ${getNemesisDisplayName(deadNemesis)} (+${topUp} Fama).`;
      gp.history = [
        ...(gp.history ?? []).slice(-11),
        histLine,
      ];
      withBackstageCause(
        'nemesis',
        'nemesis_fame_awarded',
        {
          actorId: validSlayer?.id ?? deadNemesis.id,
          targetId: gp.id,
          time: world.time,
          summary: histLine,
          data: { rank, topUp },
        },
        () => {
          recordBackstageAttachment('guildParty.history', histLine, {
            actorId: validSlayer?.id ?? deadNemesis.id,
            targetId: gp.id,
            time: world.time,
          });
        }
      );
    }
  }

  // Loot Raro/Lendário extra em bolsinha normal apenas se o Nêmesis não carregar nenhum item Raro/Lendário/Único/Relíquia
  const alreadyHasRare =
    options?.alreadyCarriedRareOrBetter ?? hasNemesisRareOrBetterCarriedItem(deadNemesis);
  let extraLootRarity: 'Raro' | 'Lendário' | null = null;
  if (!alreadyHasRare && rank >= 2) {
    if (rank >= 3) {
      extraLootRarity = rng() < 0.15 ? 'Lendário' : 'Raro';
    } else if (rng() < 0.4) {
      extraLootRarity = 'Raro';
    }
  }

  if (extraLootRarity) {
    const preferredTier = rank >= 3 ? 2 : 1;
    let eligibleRecipes = FORGE_RECIPES.filter(
      (r) => r.stage === '5A' && r.forgeLevelRequired === preferredTier
    );
    if (eligibleRecipes.length === 0) {
      eligibleRecipes = FORGE_RECIPES.filter((r) => r.stage === '5A');
    }
    const chosenRecipe =
      eligibleRecipes[Math.floor(rng() * eligibleRecipes.length)] ?? FORGE_RECIPES[0];
    if (chosenRecipe) {
      const baseCrafted = buildCraftedItemFromRecipe(
        world,
        chosenRecipe,
        extraLootRarity,
        undefined,
        () => 0
      );
      const droppedItem: CraftedItem = {
        ...baseCrafted,
        id: `nemdrop_${world.nextId++}`,
        name:
          extraLootRarity === 'Lendário'
            ? `${chosenRecipe.name} Ancestral`
            : `${chosenRecipe.name} Fina`,
      };
      const pouchParams = {
        x: deadNemesis.x,
        y: deadNemesis.y,
        coins: 0,
        dungeonLoot: 0,
        craftedItem: droppedItem,
        rarity: extraLootRarity as ItemRarity,
        isHighRarity: extraLootRarity === 'Lendário',
        sourceName: getNemesisDisplayName(deadNemesis),
      };
      if (options?.spawnPouch) {
        options.spawnPouch(world, pouchParams);
      } else {
        if (!Array.isArray(world.lootPouches)) {
          world.lootPouches = [];
        }
        world.lootPouches.push({
          id: `pouch_${world.nextId++}`,
          x: Math.round(pouchParams.x),
          y: Math.round(pouchParams.y),
          coins: 0,
          dungeonLoot: 0,
          craftedItem: droppedItem,
          rarity: extraLootRarity,
          isHighRarity: extraLootRarity === 'Lendário',
          createdDay: world.time.totalDays,
          expiresDay: world.time.totalDays + 5,
          claimed: false,
          sourceName: pouchParams.sourceName,
        });
        recordLedgerFlow('pouch_count', 'created', 'external', 'loot_pouch', 1, 'nemesis_direct_pouch', {
          time: world.time,
        });
      }
    }
  }

  // Boost leve e direto de humor/moral para Ranks 2 e 3 (abatedor + aldeões próximos/parentes de vítimas)
  let moodBoostedCount = 0;
  if (rank >= 2) {
    const today = world.time.totalDays;
    if (validSlayer) {
      addMoodMemory(validSlayer, 'combat_victory', today, {
        label: `Algoz de ${deadNemesis.name}`,
        delta: rank >= 3 ? 14 : 10,
        durationDays: rank >= 3 ? 4 : 3,
      });
      moodBoostedCount++;
    }

    // Identifica vítimas conhecidas para beneficiar parentes vivos + aldeões próximos ao abate
    const victimIds = new Set<string>();
    for (const ag of world.agents) {
      if (!ag.alive && ag.species === 'human') {
        if (
          ag.downedByAgentId === deadNemesis.id ||
          (ag.downedByLabel && ag.downedByLabel.includes(deadNemesis.name))
        ) {
          victimIds.add(ag.id);
        }
      }
    }

    for (const other of world.agents) {
      if (!other.alive || other.species !== 'human') continue;
      if (validSlayer && other.id === validSlayer.id) continue;

      const isNearby = Math.hypot(other.x - deadNemesis.x, other.y - deadNemesis.y) <= 280;
      const isVictimRelative =
        (other.partnerId != null && victimIds.has(other.partnerId)) ||
        other.childrenIds.some((cid) => victimIds.has(cid)) ||
        (other.parents != null &&
          (victimIds.has(other.parents[0]) || victimIds.has(other.parents[1])));
      const isSlayerVillageMourner =
        Boolean(validSlayer?.villageId && other.villageId === validSlayer.villageId) &&
        other.acquiredTraits.includes('Luto');

      if (isNearby || isVictimRelative || isSlayerVillageMourner) {
        addMoodMemory(other, 'vengeance_settled', today, {
          label: `Queda de ${deadNemesis.name}`,
          delta: rank >= 3 ? 8 : 6,
          durationDays: rank >= 3 ? 3 : 2,
        });
        moodBoostedCount++;
      }
    }
  }

  // Evento destacado na Crônica para abate de Rank 3 (Flagelo)
  let chronicleHighlighted = false;
  if (rank >= 3) {
    const msg = `Feito Lendário: ${
      validSlayer ? validSlayer.name : 'a defesa do vale'
    } abateu definitivamente o Flagelo ${getNemesisDisplayName(deadNemesis)}!`;
    withBackstageCause(
      'nemesis',
      'nemesis_kill_rewards',
      {
        actorId: validSlayer?.id ?? deadNemesis.id,
        targetId: deadNemesis.id,
        summary: msg,
        data: { rank, coinsAwarded, xpAwarded, isMilestone: true },
        time: world.time,
      },
      () => {
        if (options?.emitEvent) {
          options.emitEvent(
            'raid',
            msg,
            { agentId: validSlayer?.id ?? deadNemesis.id, x: deadNemesis.x, y: deadNemesis.y },
            { isMilestone: true }
          );
          if (world.events[0] && world.events[0].message === msg) {
            world.events[0].isMilestone = true;
          }
        } else {
          world.events.unshift({
            id: `evt_${world.nextId++}`,
            day: world.time.dayOfSeason,
            year: world.time.year,
            season: world.time.season,
            type: 'raid',
            message: msg,
            isMilestone: true,
            target: { agentId: validSlayer?.id ?? deadNemesis.id, x: deadNemesis.x, y: deadNemesis.y },
          });
          recordBackstageAttachment('world.events', msg, {
            actorId: validSlayer?.id ?? deadNemesis.id,
            data: { type: 'raid', isMilestone: true },
            time: world.time,
          });
        }
      }
    );
    chronicleHighlighted = true;
  }

  return {
    granted: true,
    coinsAwarded,
    xpAwarded,
    fameTopUpTotal,
    extraLootRarity,
    moodBoostedCount,
    chronicleHighlighted,
  };
}


