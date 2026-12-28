import type {
  ActiveDungeonRun,
  Agent,
  BiomeMaterialId,
  DungeonRoomKind,
  DungeonRoomMonster,
  DungeonSite,
  DungeonTheme,
  GuildParty,
  MonsterSpecies,
  SpecialItem,
  Vec2,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import {
  applyAgentHpDelta,
  computeAgentArmorClass,
  computeEffectiveTargetAc,
  enterUnconsciousState,
  getAgentDamageReduction,
  getAgentEquipmentDefense,
  getStatModifier,
  grantCharacterXp,
  isEquipmentSlotIntact,
  LOW_POP_PROTECTION_MAX_ALIVE,
  LOW_POP_SAFE_HP_FLOOR_PCT,
  prepareGuildClassSkillOnAttack,
  recoverFromUnconscious,
  resolveAttackRoll,
  resolveHeroAttackMetrics,
  rollDie,
  stepUnconsciousAgent,
  tryCastClericHealingPrayer,
  tryConsumeHealingPotion,
  wearEquipmentDurability,
  type RollAdvantageMode,
} from './combat';
import {
  emitDungeonCombatEvent,
  emitDungeonRoomMilestone,
  isDungeonRunWatched,
  type DungeonVfxKind,
} from './dungeonFeed';
import { buildCraftedItemFromRecipe, rollSpecialItem } from './economy';
import { FORGE_RECIPES, MAX_DUNGEON_MONSTER_AC, MONSTER_DROP_TABLE } from './economyTable';
import {
  addDungeonLootToBag,
  addSpareCraftedItemToBag,
  addSpareRelicToBag,
  ensureAgentBag,
} from './inventory';
import { createRng, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { MONSTER_CATALOG, monsterHasTag } from './monsterCatalog';
import { notifyProtagonistEvent } from './protagonists';
import { recordDeceasedInMemorial } from './settlement6A';
import { handleAgentLoss } from './social';
import { addDiaryEntry } from './traits';
import { getAgentVillage, pushVillageHistory } from './villages';
import { addClanHistoryMilestone, getClanById } from './clans';
import { computeGuildRankForAgent, handleGuildPartyMemberLoss } from './guild';
import {
  isKingSlimeNaturalSpawnEligible,
  registerKingSlimeDefeatCooldown,
} from './monsters';
import {
  applyPoisonOrToxicResistance,
  resetRelentlessEndurance,
  tryTriggerRelentlessEndurance,
} from './races';
import { getWorldRules } from './worldRules';
import {
  emitBackstageEvent,
  recordBackstageAttachment,
  recordCoinDelta,
  withBackstageCause,
} from './backstageHistory';

export const DUNGEON_ROOM_WIDTH = 360;
export const DUNGEON_ROOM_HEIGHT = 220;
export const DUNGEON_EARLY_RETREAT_DEBUFF_DAYS = 2;

export const ALL_DUNGEON_THEMES: readonly DungeonTheme[] = [
  'spider_den',
  'cursed_crypt',
  'volcanic_cavern',
  'toxic_pit',
] as const;

export interface DungeonThemeSpec {
  theme: DungeonTheme;
  name: string;
  prepositionName: string;
  tier1Pool: readonly MonsterSpecies[];
  tier2Pool: readonly MonsterSpecies[];
  tier3Pool: readonly MonsterSpecies[];
  normalPool: readonly MonsterSpecies[];
  elitePool: readonly MonsterSpecies[];
  bossPool: readonly MonsterSpecies[];
  materials: readonly BiomeMaterialId[];
}

export const DUNGEON_THEME_CATALOG: Record<DungeonTheme, DungeonThemeSpec> = {
  spider_den: {
    theme: 'spider_den',
    name: 'Toca das Aranhas',
    prepositionName: 'da Toca das Aranhas',
    tier1Pool: ['spiderling', 'stirge', 'strangler_fungus'],
    tier2Pool: ['spider', 'giant_wasp', 'ettercap', 'slime_toxic'],
    tier3Pool: ['ankheg', 'spider_matriarch', 'drider'],
    normalPool: ['spiderling', 'stirge', 'spider', 'giant_wasp', 'ettercap', 'ankheg', 'slime_toxic'],
    elitePool: ['drider', 'spider_matriarch'],
    bossPool: ['spider_matriarch', 'ancient_troll'],
    materials: ['fiber', 'monsterPart', 'arcaneCrystal'],
  },
  cursed_crypt: {
    theme: 'cursed_crypt',
    name: 'Cripta Amaldiçoada',
    prepositionName: 'da Cripta Amaldiçoada',
    tier1Pool: ['zombie', 'skeleton'],
    tier2Pool: ['shadow', 'animated_armor', 'flameskull', 'skeleton'],
    tier3Pool: ['wraith', 'gargoyle', 'mummy', 'ghoul'],
    normalPool: ['skeleton', 'zombie', 'shadow', 'animated_armor', 'flameskull', 'wraith', 'gargoyle', 'mummy', 'ghoul'],
    elitePool: ['skeleton_knight', 'ghoul', 'mummy'],
    bossPool: ['lich', 'skeleton_knight'],
    materials: ['ironOre', 'monsterPart', 'arcaneCrystal'],
  },
  volcanic_cavern: {
    theme: 'volcanic_cavern',
    name: 'Caverna Vulcânica',
    prepositionName: 'da Caverna Vulcânica',
    tier1Pool: ['kobold', 'slime_fire'],
    tier2Pool: ['magmin', 'obsidian_gargoyle', 'slime_fire'],
    tier3Pool: ['xorn', 'hell_hound', 'earth_elemental', 'troll'],
    normalPool: ['kobold', 'magmin', 'obsidian_gargoyle', 'xorn', 'hell_hound', 'earth_elemental', 'slime_fire', 'troll'],
    elitePool: ['salamander', 'golem', 'ancient_troll'],
    bossPool: ['golem', 'dragon'],
    materials: ['ironOre', 'granite', 'arcaneCrystal'],
  },
  toxic_pit: {
    theme: 'toxic_pit',
    name: 'Fosso Tóxico',
    prepositionName: 'do Fosso Tóxico',
    tier1Pool: ['giant_leech', 'mud_mephit', 'bullywug'],
    tier2Pool: ['lizardfolk', 'slime_toxic', 'slime_ice'],
    tier3Pool: ['gelatinous_cube', 'troll', 'shambling_mound'],
    normalPool: ['giant_leech', 'mud_mephit', 'bullywug', 'lizardfolk', 'gelatinous_cube', 'slime_toxic', 'troll'],
    elitePool: ['shambling_mound', 'green_hag'],
    bossPool: ['green_hag', 'ancient_troll'],
    materials: ['fiber', 'granite', 'monsterPart'],
  },
};

export function pickPoolForFloor(themeSpec: DungeonThemeSpec, floor: number): readonly MonsterSpecies[] {
  if (floor <= 4) return themeSpec.tier1Pool;
  if (floor <= 9) return themeSpec.tier2Pool;
  return themeSpec.tier3Pool;
}

/**
 * Aplica imunidades/vulnerabilidades elementais de `MONSTER_CATALOG` (fogo, veneno e ácido).
 */
export function applyMonsterDamageImmunities(
  species: MonsterSpecies,
  dmg: { fire?: number; poison?: number; acid?: number }
): { fire: number; poison: number; acid: number; total: number } {
  const spec = MONSTER_CATALOG[species];
  const rawFire = Math.max(0, dmg.fire ?? 0);
  const fire =
    rawFire > 0 && spec.fireVulnerabilityMult
      ? Math.round(rawFire * spec.fireVulnerabilityMult)
      : rawFire;
  const poison = spec.immuneToPoison ? 0 : Math.max(0, dmg.poison ?? 0);
  const acid = spec.immuneToAcid ? 0 : Math.max(0, dmg.acid ?? 0);
  return { fire, poison, acid, total: fire + poison + acid };
}

function pickBossForThemeAndFloor(
  themeSpec: DungeonThemeSpec,
  floor: number,
  rng: () => number
): MonsterSpecies {
  if (themeSpec.theme === 'volcanic_cavern') {
    if (floor === 10) return 'golem';
    if (floor >= 20 && floor % 10 === 0) {
      return floor % 20 === 0 ? 'dragon' : 'golem';
    }
  }
  return themeSpec.bossPool[Math.floor(rng() * themeSpec.bossPool.length)];
}

function pickEliteForThemeAndFloor(
  themeSpec: DungeonThemeSpec,
  floor: number,
  rng: () => number,
  allowKingSlime = true
): MonsterSpecies {
  const filteredPool = allowKingSlime
    ? themeSpec.elitePool
    : themeSpec.elitePool.filter((sp) => sp !== 'king_slime');
  const safePool = filteredPool.length > 0 ? filteredPool : themeSpec.elitePool;

  let picked: MonsterSpecies;
  if (themeSpec.theme === 'toxic_pit') {
    picked = floor >= 15 && rng() < 0.5 ? 'green_hag' : 'shambling_mound';
  } else if (themeSpec.theme === 'spider_den' && floor % 5 === 0) {
    picked = rng() < 0.65 ? 'drider' : 'spider_matriarch';
  } else if (themeSpec.theme === 'volcanic_cavern' && floor % 5 === 0) {
    picked = rng() < 0.65 ? 'salamander' : 'golem';
  } else {
    picked = safePool[Math.floor(rng() * safePool.length)];
  }
  if (!allowKingSlime && picked === 'king_slime') {
    return safePool[Math.floor(rng() * safePool.length)];
  }
  return picked;
}

export type DungeonEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export function createDefaultDeepestFloorByTheme(): Record<DungeonTheme, number> {
  return {
    spider_den: 0,
    cursed_crypt: 0,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
}

/**
 * v0.36.13: Registra o maior andar efetivamente visitado por tema e no portal,
 * sem alterar `world.deepestFloorByTheme` (que permanece exclusivo dos marcos 5/10/15 para atalhos).
 */
export function recordDungeonFloorVisited(
  world: WorldState,
  theme: DungeonTheme,
  floor: number,
  dungeon?: DungeonSite
): void {
  const safeFloor = Math.max(0, Math.floor(Number.isFinite(floor) ? floor : 0));
  if (safeFloor <= 0) return;
  if (!world.highestVisitedFloorByTheme) {
    world.highestVisitedFloorByTheme = createDefaultDeepestFloorByTheme();
  }
  const prevTheme = Math.max(0, Math.floor(world.highestVisitedFloorByTheme[theme] ?? 0));
  if (safeFloor > prevTheme) {
    world.highestVisitedFloorByTheme[theme] = safeFloor;
    emitBackstageEvent('dungeon', 'dungeon_new_deepest_floor', {
      summary: `Novo andar recorde (${theme}): Andar ${safeFloor}`,
      data: { theme, prevFloor: prevTheme, floor: safeFloor, dungeonId: dungeon?.id ?? null },
      time: world.time,
    });
  }
  if (dungeon) {
    const prevDungeon = Math.max(0, Math.floor(dungeon.deepestReachedFloor ?? 0));
    if (safeFloor > prevDungeon) {
      dungeon.deepestReachedFloor = safeFloor;
    }
  }
}

/**
 * v0.36.13: Retorna o maior andar visitado conhecido para um tema/portal,
 * combinando `highestVisitedFloorByTheme`, marco consolidado, `dungeon.deepestReachedFloor` e run ativa.
 */
export function getDungeonHighestVisitedFloor(
  world: WorldState | null | undefined,
  theme: DungeonTheme | undefined,
  dungeon?: DungeonSite | null
): number {
  let maxFloor = Math.max(0, Math.floor(dungeon?.deepestReachedFloor ?? 0));
  if (!world) return maxFloor;
  if (theme) {
    maxFloor = Math.max(
      maxFloor,
      Math.floor(world.highestVisitedFloorByTheme?.[theme] ?? 0),
      Math.floor(world.deepestFloorByTheme?.[theme] ?? 0)
    );
  }
  const activeRuns = world.dungeonRuns ?? [];
  for (let i = 0; i < activeRuns.length; i++) {
    const r = activeRuns[i];
    if ((dungeon && r.dungeonId === dungeon.id) || (theme && r.theme === theme)) {
      maxFloor = Math.max(maxFloor, Math.floor(r.floor));
    }
  }
  return Math.max(0, maxFloor);
}

export function inferDungeonTheme(dungeon: Pick<DungeonSite, 'theme' | 'name' | 'biomeTheme' | 'guardianSpecies'>): DungeonTheme {
  if (
    dungeon.theme === 'spider_den' ||
    dungeon.theme === 'cursed_crypt' ||
    dungeon.theme === 'volcanic_cavern' ||
    dungeon.theme === 'toxic_pit'
  ) {
    return dungeon.theme;
  }
  const lower = (dungeon.name ?? '').toLowerCase();
  if (lower.includes('aranha') || dungeon.guardianSpecies === 'spider' || dungeon.guardianSpecies === 'spider_matriarch') {
    return 'spider_den';
  }
  if (
    lower.includes('cripta') ||
    dungeon.guardianSpecies === 'skeleton' ||
    dungeon.guardianSpecies === 'skeleton_knight' ||
    dungeon.guardianSpecies === 'lich' ||
    dungeon.guardianSpecies === 'ghoul'
  ) {
    return 'cursed_crypt';
  }
  if (
    lower.includes('vulc') ||
    lower.includes('drag') ||
    lower.includes('golem') ||
    dungeon.guardianSpecies === 'dragon' ||
    dungeon.guardianSpecies === 'golem' ||
    dungeon.guardianSpecies === 'slime_fire' ||
    dungeon.biomeTheme === 'northern_mountains'
  ) {
    return 'volcanic_cavern';
  }
  return 'toxic_pit';
}

/**
 * Calcula o andar inicial via atalho de `deepestFloorByTheme`:
 * inicia no último marco múltiplo de 5 alcançado (5, 10, 15...) ou no Andar 1 se < 5.
 * v0.28.2: Se `world.rules.shortcutRankLockEnabled` estiver ativo, limita pelo Rank da party
 * (`Bronze`: máx. 5, `Prata`: máx. 10, `Ouro`: livre).
 */
export function getDungeonShortcutStartFloor(
  world: WorldState,
  theme: DungeonTheme,
  partyRank?: 'Bronze' | 'Prata' | 'Ouro'
): number {
  const deepest = Math.max(0, Math.floor(world.deepestFloorByTheme?.[theme] ?? 0));
  if (deepest < 5) return 1;
  const rawShortcut = Math.floor(deepest / 5) * 5;
  if (!partyRank || !getWorldRules(world).shortcutRankLockEnabled) {
    return rawShortcut;
  }
  const maxByRank = partyRank === 'Ouro' ? Infinity : partyRank === 'Prata' ? 10 : 5;
  return Math.max(1, Math.min(rawShortcut, maxByRank));
}

function getEffectivePartyRank(members: Agent[]): 'Bronze' | 'Prata' | 'Ouro' {
  let rankScore = 0;
  for (const m of members) {
    const r = computeGuildRankForAgent(m);
    if (r === 'Ouro') rankScore = Math.max(rankScore, 2);
    else if (r === 'Prata') rankScore = Math.max(rankScore, 1);
  }
  return rankScore >= 2 ? 'Ouro' : rankScore >= 1 ? 'Prata' : 'Bronze';
}

/**
 * Escalada infinita de atributos de monstros dentro das Dungeons Profundas:
 * - HP, dano e bônus de ataque escalam sem teto com o andar.
 * - CA respeita estritamente `MAX_DUNGEON_MONSTER_AC = 18` (sem alterar `humanArmorClassSoftCap = 16`).
 */
export function scaleDungeonMonsterStats(
  species: MonsterSpecies,
  floor: number,
  options?: { isElite?: boolean; isBoss?: boolean; enraged?: boolean; statMultiplier?: number }
): Omit<DungeonRoomMonster, 'id'> {
  const spec = MONSTER_CATALOG[species];
  const safeFloor = Math.max(1, Math.floor(floor));
  const floorSteps = safeFloor - 1;
  const roleHpMult = options?.isBoss ? 1.4 : options?.isElite ? 1.2 : 1.0;
  const furyHpMult = options?.enraged ? 1.25 : 1.0;
  const worldMult = Math.max(0.5, Math.min(2.0, options?.statMultiplier ?? 1));

  const maxHp = Math.max(
    10,
    Math.round(spec.maxHp * (1 + floorSteps * 0.14) * roleHpMult * furyHpMult * worldMult)
  );
  const rawAc =
    spec.armorClass +
    Math.floor(floorSteps / 5) +
    (options?.isBoss ? 1 : 0) +
    (options?.enraged ? 1 : 0);
  const ac = Math.min(MAX_DUNGEON_MONSTER_AC, rawAc);

  const attackBonus = Math.max(
    0,
    Math.round(
      (spec.attackBonus +
        Math.floor(floorSteps / 3) +
        (options?.isBoss ? 1 : 0) +
        (options?.enraged ? 1 : 0)) *
        (worldMult === 1 ? 1 : 0.65 + worldMult * 0.35)
    )
  );
  const damageBonus = Math.max(
    0,
    Math.round(
      (spec.damageBonus +
        Math.floor(floorSteps / 4) +
        (options?.isBoss ? 2 : 0) +
        (options?.enraged ? 2 : 0)) *
        worldMult
    )
  );

  return {
    species,
    hp: maxHp,
    maxHp,
    ac,
    attackBonus,
    damageDie: spec.damageDie,
    damageBonus,
    ...(options?.isElite ? { isElite: true } : {}),
    ...(options?.isBoss ? { isBoss: true } : {}),
    ...(options?.enraged ? { enraged: true } : {}),
    tags: [...spec.tags],
    archetype: spec.archetypes[0],
  };
}

export function getFloorTotalRooms(seed: number, floor: number): number {
  const hash = Math.abs((seed ^ (floor * 2654435761)) >>> 0);
  // 4 a 6 mini-salas por andar
  return 4 + (hash % 3);
}

/**
 * Reconstrói posições transitórias dentro da arena 2.5D lógica (`360×220`) de forma determinística.
 * Nunca é persistido no `localStorage`.
 */
export function buildTransientRoomPositions(run: ActiveDungeonRun): Record<string, Vec2> {
  const positions: Record<string, Vec2> = {};
  const members = run.memberIds;
  for (let i = 0; i < members.length; i++) {
    const rowY =
      members.length === 1
        ? DUNGEON_ROOM_HEIGHT * 0.54
        : 66 + (i * (DUNGEON_ROOM_HEIGHT - 112)) / Math.max(1, members.length - 1);
    positions[members[i]] = {
      x: Math.round(74 + (i % 2) * 26),
      y: Math.round(rowY),
    };
  }
  const monsters = run.roomMonsters ?? [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    const rowY =
      monsters.length === 1
        ? DUNGEON_ROOM_HEIGHT * 0.54
        : 62 + (i * (DUNGEON_ROOM_HEIGHT - 104)) / Math.max(1, monsters.length - 1);
    positions[m.id] = {
      x: Math.round(DUNGEON_ROOM_WIDTH - 86 - (i % 2) * 28),
      y: Math.round(rowY),
    };
  }
  return positions;
}

const DUNGEON_ROOM_MILESTONE_LABELS: Record<DungeonRoomKind, string> = {
  combat: 'Câmara de Combate',
  altar: 'Altar Antigo',
  chest: 'Câmara do Baú',
  fountain: 'Fonte Subterrânea',
  trap: 'Corredor de Armadilhas',
  elite: 'Guardião Elite',
  boss: 'Câmara do Chefe',
  rest: 'Santuário (Descanso)',
};

const DUNGEON_SKILL_DISPLAY: Record<
  'Cavaleiro' | 'Arqueiro' | 'Mago' | 'Paladino' | 'Ladrão',
  { label: string; vfx: DungeonVfxKind }
> = {
  Cavaleiro: { label: 'Golpe de Escudo', vfx: 'shield_bash' },
  Arqueiro: { label: 'Tiro Preciso', vfx: 'precise_shot' },
  Mago: { label: 'Raio Arcano', vfx: 'arcane_bolt' },
  Paladino: { label: 'Golpe Sagrado', vfx: 'holy_smite' },
  Ladrão: { label: 'Ataque Furtivo', vfx: 'backstab' },
};

function shortHeroName(agent: Agent): string {
  return agent.name.split(' ')[0] || agent.name;
}

function resolveMonsterAttackVfxKind(
  species: MonsterSpecies,
  theme: DungeonTheme,
  isCleave: boolean
): DungeonVfxKind {
  if (isCleave) return 'monster_cleave';
  if (monsterHasTag(species, 'fire') || theme === 'volcanic_cavern') return 'monster_fire';
  if (monsterHasTag(species, 'poison')) {
    return theme === 'spider_den' ? 'monster_web' : 'monster_acid';
  }
  if (monsterHasTag(species, 'undead') || theme === 'cursed_crypt') return 'monster_shadow';
  if (theme === 'toxic_pit') return 'monster_acid';
  return 'monster_hit';
}

function resolveDungeonRoomKindWithRng(
  floor: number,
  roomIndex: number,
  totalRooms: number,
  rng: () => number
): DungeonRoomKind {
  const isMilestoneFloor = floor % 5 === 0;
  const isBossMilestone = floor % 10 === 0;
  const isLastRoom = roomIndex >= totalRooms - 1;
  const isPenultimateRoom = roomIndex === totalRooms - 2;

  if (isMilestoneFloor && isLastRoom) {
    return 'rest';
  }
  if (isMilestoneFloor && isPenultimateRoom) {
    return isBossMilestone ? 'boss' : 'elite';
  }
  if (roomIndex > 0 && !isLastRoom) {
    const roll = rng();
    if (roll < 0.12) return 'altar';
    if (roll < 0.24) return 'chest';
    if (roll < 0.35) return 'fountain';
    if (roll < 0.45) return 'trap';
    return 'combat';
  }
  return 'combat';
}

/**
 * Resolve determinística e puramente o tipo de sala de qualquer slot do andar
 * (100% em paridade com `generateCurrentDungeonRoom`, sem mutar estado nem consumir RNG global).
 */
export function getDungeonRoomKindForSlot(
  seed: number,
  floor: number,
  roomIndex: number,
  totalRooms: number
): DungeonRoomKind {
  const roomSeed = (seed ^ (floor * 7919) ^ ((roomIndex + 1) * 104729)) >>> 0;
  const rng = createRng(roomSeed || 1337);
  return resolveDungeonRoomKindWithRng(floor, roomIndex, totalRooms, rng);
}

const potionUsedInRoomByRun = new WeakMap<ActiveDungeonRun, Set<string>>();

export function clearDungeonRoomPotionUsage(run: ActiveDungeonRun): void {
  potionUsedInRoomByRun.get(run)?.clear();
}

export function hasUsedPotionInRoom(run: ActiveDungeonRun, agentId: string): boolean {
  return Boolean(potionUsedInRoomByRun.get(run)?.has(agentId));
}

function markPotionUsedInRoom(run: ActiveDungeonRun, agentId: string): void {
  let set = potionUsedInRoomByRun.get(run);
  if (!set) {
    set = new Set<string>();
    potionUsedInRoomByRun.set(run, set);
  }
  set.add(agentId);
}

/**
 * Gera determinística e sob demanda apenas a sala atual (`roomIndex`) do andar atual (`floor`),
 * descartando completamente qualquer estado de salas anteriores.
 */
export function generateCurrentDungeonRoom(
  run: ActiveDungeonRun,
  preserveExistingMonsters = false,
  statMultiplier = 1,
  options?: { allowKingSlime?: boolean }
): void {
  const allowKingSlime = options?.allowKingSlime ?? true;
  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
  const roomSeed = (run.seed ^ (run.floor * 7919) ^ ((run.roomIndex + 1) * 104729)) >>> 0;
  const rng = createRng(roomSeed || 1337);
  const isLastRoom = run.roomIndex >= run.totalRooms - 1;
  const roomKind = resolveDungeonRoomKindWithRng(run.floor, run.roomIndex, run.totalRooms, rng);

  if (preserveExistingMonsters && run.roomKind) {
    const savedKind = run.roomKind;
    const isNonCombatKind =
      savedKind === 'rest' ||
      savedKind === 'altar' ||
      savedKind === 'chest' ||
      savedKind === 'fountain' ||
      savedKind === 'trap';
    if (
      run.roomEventResolved ||
      isNonCombatKind ||
      (Array.isArray(run.roomMonsters) && run.roomMonsters.length > 0)
    ) {
      run.roomPositions = buildTransientRoomPositions(run);
      return;
    }
  } else if (
    preserveExistingMonsters &&
    Array.isArray(run.roomMonsters) &&
    run.roomMonsters.length > 0
  ) {
    run.roomPositions = buildTransientRoomPositions(run);
    return;
  }

  run.roomKind = roomKind;

  run.roomEventResolved = false;
  clearDungeonRoomPotionUsage(run);

  if (roomKind === 'rest') {
    run.roomMonsters = [];
    run.phase = 'rest_choice';
    run.phaseTimerSec = 2.5;
    run.roomPositions = buildTransientRoomPositions(run);
    emitDungeonRoomMilestone(
      run,
      `Andar ${run.floor} · Sala ${run.roomIndex + 1}/${run.totalRooms}: Santuário de Descanso.`
    );
    return;
  }

  if (roomKind === 'altar' || roomKind === 'chest' || roomKind === 'fountain' || roomKind === 'trap') {
    // v0.28.2: Emboscada de Mímico em salas de baú nos andares 4–8 (chance moderada determinística)
    if (
      roomKind === 'chest' &&
      run.floor >= 4 &&
      run.floor <= 8 &&
      (run.theme === 'spider_den' || rng() < 0.25) &&
      rng() < 0.35
    ) {
      const scaled = scaleDungeonMonsterStats('mimic', run.floor, {
        enraged: Boolean(run.divineModifiers?.guardianFury),
        statMultiplier,
      });
      run.roomMonsters = [
        {
          id: `${run.id}_f${run.floor}_r${run.roomIndex}_mimic`,
          ...scaled,
          isMimicAmbush: true,
          attackCooldown: 0.75,
        },
      ];
      run.phase = 'combat';
      run.phaseTimerSec = 0;
      run.roomPositions = buildTransientRoomPositions(run);
      emitDungeonRoomMilestone(
        run,
        `Sala ${run.roomIndex + 1}/${run.totalRooms}: Emboscada! O baú era um Mímico!`,
        'monster'
      );
      return;
    }
    run.roomMonsters = [];
    run.phase = 'combat';
    run.phaseTimerSec = 1.6;
    run.roomPositions = buildTransientRoomPositions(run);
    emitDungeonRoomMilestone(
      run,
      `Andar ${run.floor} · Sala ${run.roomIndex + 1}/${run.totalRooms}: ${DUNGEON_ROOM_MILESTONE_LABELS[roomKind]}.`
    );
    return;
  }

  const monsters: DungeonRoomMonster[] = [];
  const enraged = Boolean(run.divineModifiers?.guardianFury);
  const floorPool = pickPoolForFloor(themeSpec, run.floor);

  if (roomKind === 'boss' || roomKind === 'elite') {
    const leaderSpecies =
      roomKind === 'boss'
        ? pickBossForThemeAndFloor(themeSpec, run.floor, rng)
        : pickEliteForThemeAndFloor(themeSpec, run.floor, rng, allowKingSlime);
    const scaled = scaleDungeonMonsterStats(leaderSpecies, run.floor, {
      isBoss: roomKind === 'boss',
      isElite: roomKind === 'elite',
      enraged,
      statMultiplier,
    });
    monsters.push({
      id: `${run.id}_f${run.floor}_r${run.roomIndex}_m0`,
      ...scaled,
      // Ataque escalonado (~0.65s de offset entre monstros)
      attackCooldown: 0.7 + rng() * 0.25,
    });
    // Acompanhantes adicionais escalam com a profundidade (1 extra a cada 10 andares, máx. 3 acompanhantes)
    const addCount = Math.min(3, 1 + Math.floor(run.floor / 10));
    for (let k = 0; k < addCount; k++) {
      const addSp = floorPool[Math.floor(rng() * floorPool.length)];
      const addScaled = scaleDungeonMonsterStats(addSp, run.floor, { statMultiplier });
      monsters.push({
        id: `${run.id}_f${run.floor}_r${run.roomIndex}_m${k + 1}`,
        ...addScaled,
        attackCooldown: 0.7 + (k + 1) * 0.65,
      });
    }
  } else {
    // Sala de combate comum: quantidade escala suavemente com o andar (2..5)
    const baseCount = 2 + Math.min(3, Math.floor(run.floor / 6) + (isLastRoom ? 1 : 0));
    for (let k = 0; k < baseCount; k++) {
      const sp = floorPool[Math.floor(rng() * floorPool.length)];
      const scaled = scaleDungeonMonsterStats(sp, run.floor, { statMultiplier });
      monsters.push({
        id: `${run.id}_f${run.floor}_r${run.roomIndex}_m${k}`,
        ...scaled,
        attackCooldown: 0.65 + k * 0.65,
      });
    }
  }

  run.roomMonsters = monsters;
  run.phase = 'combat';
  run.phaseTimerSec = 0;
  run.roomPositions = buildTransientRoomPositions(run);
  const leaderLabel = monsters[0] ? MONSTER_CATALOG[monsters[0].species].label : 'Inimigos';
  const entryText =
    roomKind === 'boss'
      ? `Andar ${run.floor} · Câmara do Chefe: ${leaderLabel}!`
      : roomKind === 'elite'
        ? `Andar ${run.floor} · Guardião Elite: ${leaderLabel}!`
        : `Andar ${run.floor} · Sala ${run.roomIndex + 1}/${run.totalRooms}: ${monsters.length} inimigo${monsters.length > 1 ? 's' : ''} (${leaderLabel}).`;
  emitDungeonRoomMilestone(run, entryText, roomKind === 'boss' || roomKind === 'elite' ? 'monster' : 'room');
}

function addMaterialsToRecord(
  target: Partial<Record<BiomeMaterialId, number>>,
  incoming: Partial<Record<BiomeMaterialId, number>>
): void {
  for (const [key, qty] of Object.entries(incoming) as Array<[BiomeMaterialId, number]>) {
    if (!qty || qty <= 0) continue;
    target[key] = (target[key] ?? 0) + qty;
  }
}

function appendGuildHistory(gp: GuildParty, line: string): void {
  gp.history = [line, ...(gp.history ?? [])].slice(0, 6);
  recordBackstageAttachment('guildParty.history', line, {
    actorId: gp.id,
    villageId: gp.villageId,
  });
}

/**
 * Inicia uma expedição instanciada em um dos 4 Portais Temáticos Infinitos.
 * Transiciona `guildParty.status = 'in_dungeon'`, vincula `activeDungeonRunId` e remove o
 * `AdventurerParty` de superfície para evitar destruição precoce ou dupla contagem de adultos civis.
 */
export function startDungeonRun(
  world: WorldState,
  dungeon: DungeonSite,
  members: Agent[],
  rng: () => number,
  options?: {
    guildParty?: GuildParty | null;
    startFloor?: number;
    emitEvent?: DungeonEventEmitter;
  }
): ActiveDungeonRun | null {
  const aliveMembers = members.filter((m) => m.alive && m.species === 'human' && !m.unconscious);
  if (aliveMembers.length === 0) return null;

  if (!Array.isArray(world.dungeonRuns)) {
    world.dungeonRuns = [];
  }
  if (!world.deepestFloorByTheme) {
    world.deepestFloorByTheme = createDefaultDeepestFloorByTheme();
  }

  // Evita duas expedições simultâneas no mesmo portal
  if (
    dungeon.activeRunId &&
    world.dungeonRuns.some((r) => r.id === dungeon.activeRunId)
  ) {
    return null;
  }

  const theme = inferDungeonTheme(dungeon);
  dungeon.theme = theme;
  dungeon.isInfinitePortal = true;

  const partyRank = getEffectivePartyRank(aliveMembers);
  const startFloor = Math.max(
    1,
    Math.floor(options?.startFloor ?? getDungeonShortcutStartFloor(world, theme, partyRank))
  );
  const village = getAgentVillage(world, aliveMembers[0]);
  const villageId = village?.id ?? aliveMembers[0].villageId;
  const guildParty =
    options?.guildParty ??
    (world.guildParties ?? []).find((gp) => gp.id === aliveMembers[0].partyId) ??
    null;

  const seed = Math.max(1, Math.floor(rng() * 0x7fffffff));
  const totalRooms = getFloorTotalRooms(seed, startFloor);
  const runId = `drun_${world.nextId++}`;

  const run: ActiveDungeonRun = {
    id: runId,
    dungeonId: dungeon.id,
    theme,
    villageId,
    guildPartyId: guildParty?.id ?? null,
    memberIds: aliveMembers.map((m) => m.id),
    floor: startFloor,
    startFloor,
    roomIndex: 0,
    totalRooms,
    seed,
    phase: 'entering',
    phaseTimerSec: 0.4,
    startedDay: world.time.totalDays,
    blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
    securedLoot: { coins: 0, materials: {}, items: [] },
    roomMonsters: [],
  };

  generateCurrentDungeonRoom(run, false, getWorldRules(world).monsterStatMultiplier, {
    allowKingSlime: isKingSlimeNaturalSpawnEligible(world),
  });

  dungeon.activeRunId = run.id;
  recordDungeonFloorVisited(world, theme, startFloor, dungeon);
  world.dungeonRuns.push(run);

  for (const m of aliveMembers) {
    m.inDungeonId = dungeon.id;
    m.dungeonFloor = startFloor;
    m.isInsideHouse = false;
    m.lastAttackerId = null;
    m.downedByAgentId = null;
    m.vx = 0;
    m.vy = 0;
    m.action = 'exploring';
    m.actionLabel = `Andar ${startFloor} · ${DUNGEON_THEME_CATALOG[theme].name}`;
    m.targetPos = null;
  }

  if (guildParty) {
    guildParty.status = 'in_dungeon';
    guildParty.inDungeonId = dungeon.id;
    guildParty.activeDungeonRunId = run.id;
    // Remove o AdventurerParty de deslocamento de superfície e libera `partyId` de membros atrasados/inconscientes
    if (Array.isArray(world.adventurerParties)) {
      const idx = world.adventurerParties.findIndex((p) => p.id === guildParty.id);
      if (idx >= 0) {
        const surfaceParty = world.adventurerParties[idx];
        const enteredIds = new Set(run.memberIds);
        for (const memberId of surfaceParty.memberIds) {
          if (enteredIds.has(memberId)) continue;
          const leftBehind = world.agents.find((a) => a.id === memberId);
          if (leftBehind && leftBehind.partyId === surfaceParty.id) {
            leftBehind.partyId = null;
            if (leftBehind.alive && !leftBehind.unconscious && !leftBehind.captiveInStructureId) {
              leftBehind.action = 'wandering';
              leftBehind.actionLabel = 'Retornando à vila';
            }
          }
        }
        world.adventurerParties.splice(idx, 1);
      }
    }
  }
  withBackstageCause(
    'dungeon',
    'dungeon_entered',
    {
      actorId: aliveMembers[0].id,
      targetId: dungeon.id,
      villageId: guildParty?.villageId ?? aliveMembers[0].villageId,
      time: world.time,
      summary: `${guildParty ? guildParty.name : aliveMembers[0].name} desceu ${DUNGEON_THEME_CATALOG[theme].prepositionName} (Andar ${startFloor})`,
      data: { theme, startFloor, memberCount: aliveMembers.length },
    },
    () => {
      if (guildParty) {
        appendGuildHistory(
          guildParty,
          `Dia ${world.time.totalDays}: Entrou ${DUNGEON_THEME_CATALOG[theme].prepositionName} (Andar ${startFloor}).`
        );
      }
      options?.emitEvent?.(
        'dungeon',
        `${guildParty ? guildParty.name : aliveMembers[0].name} desceu ${DUNGEON_THEME_CATALOG[theme].prepositionName} (Andar ${startFloor})!`,
        { agentId: aliveMembers[0].id, dungeonId: dungeon.id, x: dungeon.x, y: dungeon.y }
      );
    }
  );

  return run;
}

function releaseRunMembersToSurface(
  world: WorldState,
  run: ActiveDungeonRun,
  dungeon: DungeonSite | undefined,
  options: {
    deliverSecuredLoot: boolean;
    applyEarlyRetreatPenalty: boolean;
    retreatReason?: string;
    rng: () => number;
    emitEvent?: DungeonEventEmitter;
  }
): void {
  const members = run.memberIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a && a.alive));
  const guildParty = run.guildPartyId
    ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
    : null;
  const anchorX = dungeon?.x ?? members[0]?.x ?? world.map.width * 0.5;
  const anchorY = (dungeon?.y ?? members[0]?.y ?? world.map.height * 0.5) + 34;

  const village = members[0] ? getAgentVillage(world, members[0]) : world.villages.find((v) => v.id === run.villageId);

  if (options.deliverSecuredLoot && members.length > 0) {
    const coinShare = Math.floor(run.securedLoot.coins / members.length);
    let coinRemainder = run.securedLoot.coins - coinShare * members.length;
    for (const m of members) {
      const bonus = coinRemainder > 0 ? 1 : 0;
      if (bonus) coinRemainder--;
      m.coins = (m.coins ?? 0) + coinShare + bonus;
      recordCoinDelta('loot_and_dungeons', coinShare + bonus);
      addDungeonLootToBag(m, Math.max(1, Math.floor(run.floor / 5)));
      grantCharacterXp(m, 25 + run.floor * 6, world, options.emitEvent);
    }
    if (village) {
      village.materials = village.materials ?? {};
      addMaterialsToRecord(village.materials, run.securedLoot.materials);
    }
    for (let i = 0; i < run.securedLoot.items.length; i++) {
      const relic: SpecialItem = run.securedLoot.items[i];
      const receiver = members[i % members.length];
      if (receiver.equipment && !receiver.equipment.specialItem) {
        receiver.equipment.specialItem = relic;
      } else {
        addSpareRelicToBag(receiver, relic);
      }
    }
  }

  for (const m of members) {
    if (m.unconscious) {
      recoverFromUnconscious(m, world, options.rng, members.find((o) => !o.unconscious)?.name);
    }
    m.inDungeonId = null;
    m.dungeonFloor = undefined;
    m.partyId = null;
    let landingX = anchorX + Math.round((options.rng() - 0.5) * 28);
    let landingY = anchorY + Math.round((options.rng() - 0.5) * 18);
    if (isPointInWater(landingX, landingY, world.map, 12)) {
      if (village && !isPointInWater(village.centerX, village.centerY, world.map, 12)) {
        landingX = village.centerX + Math.round((options.rng() - 0.5) * 32);
        landingY = village.centerY + Math.round((options.rng() - 0.5) * 24);
      } else {
        for (let a = 0; a < 8; a++) {
          const ang = (a / 8) * Math.PI * 2;
          const cx = Math.max(96, Math.min(world.map.width - 96, anchorX + Math.cos(ang) * 72));
          const cy = Math.max(MOUNTAIN_BAND_Y + 48, Math.min(world.map.height - 96, anchorY + Math.sin(ang) * 72));
          if (!isPointInWater(cx, cy, world.map, 12)) {
            landingX = cx;
            landingY = cy;
            break;
          }
        }
      }
    }
    m.x = landingX;
    m.y = landingY;
    m.vx = 0;
    m.vy = 0;
    m.targetId = null;
    m.targetPos = village ? { x: village.centerX, y: village.centerY } : null;

    if (options.applyEarlyRetreatPenalty) {
      m.dungeonRetreatDebuffUntilDay = world.time.totalDays + DUNGEON_EARLY_RETREAT_DEBUFF_DAYS;
      m.defeatMarks = (m.defeatMarks ?? 0) + 1;
      m.action = 'retreating';
      m.actionLabel = 'Recuo de Dungeon (Abalado)';
    } else {
      m.action = 'wandering';
      m.actionLabel = 'Extraiu da Dungeon';
    }
  }

  if (guildParty) {
    const quest = guildParty.activeQuestId
      ? (world.guildQuests ?? []).find((q) => q.id === guildParty.activeQuestId)
      : null;

    if (options.applyEarlyRetreatPenalty) {
      guildParty.defeatMarks = (guildParty.defeatMarks ?? 0) + 1;
      guildParty.questsFailed = (guildParty.questsFailed ?? 0) + 1;
      guildParty.lastDefeatReason = options.retreatReason ?? 'recuo antes do marco 5/10/15';
      appendGuildHistory(
        guildParty,
        `Dia ${world.time.totalDays}: Recuou no Andar ${run.floor} (${guildParty.lastDefeatReason}).`
      );
      for (const m of members) {
        m.guildQuestsFailed = (m.guildQuestsFailed ?? 0) + 1;
      }
      if (quest && quest.status === 'active') {
        quest.status = 'open';
        quest.assignedPartyId = null;
      }
    } else {
      const fameGain = Math.max(2, Math.floor(run.floor / 5) * 2);
      guildParty.fame += fameGain;
      guildParty.deepestFloorReached = Math.max(guildParty.deepestFloorReached ?? 0, run.floor);
      if (run.floor >= 5 && run.floor % 5 === 0) {
        guildParty.deepestFloorByTheme = guildParty.deepestFloorByTheme ?? {};
        guildParty.deepestFloorByTheme[run.theme] = Math.max(
          guildParty.deepestFloorByTheme[run.theme] ?? 0,
          run.floor
        );
      }
      withBackstageCause(
        'dungeon',
        'dungeon_extraction',
        {
          actorId: guildParty.id,
          villageId: guildParty.villageId,
          summary: `Extração segura do Andar ${run.floor} (${run.theme})`,
          data: { floor: run.floor, theme: run.theme, fameGain, questCompleted: Boolean(quest && quest.status === 'active') },
          time: world.time,
        },
        () => {
          appendGuildHistory(
            guildParty,
            `Dia ${world.time.totalDays}: Extraiu do Andar ${run.floor} ${DUNGEON_THEME_CATALOG[run.theme].prepositionName} (+${fameGain} Fama).`
          );
          if (quest && quest.status === 'active') {
            quest.status = 'completed';
            guildParty.questsCompleted = (guildParty.questsCompleted ?? 0) + 1;
            if (members.length > 0) {
              const shareCoins = Math.round(quest.rewardCoins / Math.max(1, members.length));
              for (const m of members) {
                m.coins = (m.coins ?? 0) + shareCoins;
                recordCoinDelta('guild_contracts', shareCoins);
                m.guildQuestsCompleted = (m.guildQuestsCompleted ?? 0) + 1;
                grantCharacterXp(m, quest.rewardXp, world, options.emitEvent);
                m.guildRank = computeGuildRankForAgent(m);
              }
              options.emitEvent?.(
                'guild',
                `Contrato "${quest.title}" concluído na extração segura (+${quest.rewardCoins} moedas, +${quest.rewardXp} XP)!`,
                { x: anchorX, y: anchorY }
              );
            }
          } else if (run.floor >= 1 && members.length > 0) {
            // Extração segura sem contrato ativo ainda conta como incursão concluída para progressão orgânica
            guildParty.questsCompleted = (guildParty.questsCompleted ?? 0) + 1;
            for (const m of members) {
              m.guildQuestsCompleted = (m.guildQuestsCompleted ?? 0) + 1;
              m.guildRank = computeGuildRankForAgent(m);
            }
          }
        }
      );
    }

    guildParty.status = 'idle';
    guildParty.inDungeonId = null;
    guildParty.activeDungeonRunId = null;
    guildParty.activeQuestId = null;
    guildParty.contractorIds = [];
  }

  recordDungeonFloorVisited(world, run.theme, run.floor, dungeon);

  if (dungeon && dungeon.activeRunId === run.id) {
    dungeon.activeRunId = null;
  }

  if (Array.isArray(world.dungeonRuns)) {
    const idx = world.dungeonRuns.findIndex((r) => r.id === run.id);
    if (idx >= 0) world.dungeonRuns.splice(idx, 1);
  }
}

/**
 * Recuo precoce antes de atingir uma Sala de Descanso (marco 5/10/15):
 * perde todo o `blockLoot` acumulado no bloco atual, aplica debuff de 2 dias e incrementa `defeatMarks`.
 * Se `divineModifiers.safeRefuge` estiver ativo, converte em extração segura preservando o loot.
 */
export function retreatDungeonRunEarly(
  world: WorldState,
  run: ActiveDungeonRun,
  reason: string,
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);

  if (run.divineModifiers?.safeRefuge) {
    // Chama de Refúgio: protege contra perda do bloco e penalidades
    consolidateBlockLootAtMilestone(world, run, rng, false);
    extractDungeonRunSafely(world, run, rng, emitEvent);
    return;
  }

  // Perde todo o loot do bloco atual (preservando apenas securedLoot de marcos anteriores)
  run.blockLoot = { coins: 0, materials: {}, rarityBoost: 0 };

  const guildParty = run.guildPartyId
    ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
    : null;
  const leadAlive = run.memberIds
    .map((id) => world.agents.find((a) => a.id === id))
    .find((a) => a && a.alive);
  const groupLabel = guildParty?.name ?? leadAlive?.name ?? 'Expedição';

  emitEvent?.(
    'dungeon',
    `${groupLabel} recuou no Andar ${run.floor} ${DUNGEON_THEME_CATALOG[run.theme].prepositionName} (${reason}) e perdeu o saque do bloco.`,
    { dungeonId: run.dungeonId, x: dungeon?.x ?? world.map.width * 0.5, y: dungeon?.y ?? world.map.height * 0.5 }
  );

  releaseRunMembersToSurface(world, run, dungeon, {
    deliverSecuredLoot:
      run.securedLoot.coins > 0 ||
      run.securedLoot.items.length > 0 ||
      Object.values(run.securedLoot.materials ?? {}).some((qty) => (qty ?? 0) > 0),
    applyEarlyRetreatPenalty: true,
    retreatReason: reason,
    rng,
    emitEvent,
  });
}

/**
 * Consolida `blockLoot` em `securedLoot` ao alcançar uma Sala de Descanso (marco 5/10/15)
 * e atualiza `world.deepestFloorByTheme[theme]`.
 */
export function consolidateBlockLootAtMilestone(
  world: WorldState,
  run: ActiveDungeonRun,
  rng: () => number,
  updateDeepest = true
): void {
  run.securedLoot.coins += run.blockLoot.coins;
  addMaterialsToRecord(run.securedLoot.materials, run.blockLoot.materials);

  // Chance de relíquia garantida nos marcos 10/20/30 ou amplificada por Fúria do Guardião (`rarityBoost`)
  const relicRollChance =
    run.floor % 10 === 0
      ? 1.0
      : Math.min(0.95, 0.35 + run.blockLoot.rarityBoost * 0.3);
  if (rng() < relicRollChance) {
    const relic = rollSpecialItem(world, rng);
    if (relic) {
      run.securedLoot.items.push(relic);
    }
  }

  // v0.28.2+: Marcos 10/20/30 também podem premiar CraftedItem Raro/Lendário (incluindo receitas 6C)
  if (run.floor % 10 === 0 && rng() < 0.75) {
    const candidates = FORGE_RECIPES.filter(
      (r) => r.stage === '5A' || r.stage === '5B' || r.stage === '6C'
    );
    const recipient = run.memberIds
      .map((id) => world.agents.find((a) => a.id === id))
      .find((a) => a && a.alive);
    if (candidates.length > 0 && recipient) {
      const recipe = candidates[Math.floor(rng() * candidates.length)];
      const rarity = run.floor >= 20 && rng() < 0.35 ? 'Lendário' : 'Raro';
      const crafted = buildCraftedItemFromRecipe(world, recipe, rarity, undefined, rng);
      if (crafted) {
        addSpareCraftedItemToBag(recipient, crafted);
      }
    }
  }

  run.blockLoot = { coins: 0, materials: {}, rarityBoost: 0 };

  const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
  recordDungeonFloorVisited(world, run.theme, run.floor, dungeon);

  if (updateDeepest) {
    if (!world.deepestFloorByTheme) {
      world.deepestFloorByTheme = createDefaultDeepestFloorByTheme();
    }
    world.deepestFloorByTheme[run.theme] = Math.max(
      world.deepestFloorByTheme[run.theme] ?? 0,
      run.floor
    );
  }
}

/**
 * Extração segura a partir de uma Sala de Descanso (5/10/15): preserva todo `securedLoot`,
 * sem debuff e sem `defeatMarks`.
 */
export function extractDungeonRunSafely(
  world: WorldState,
  run: ActiveDungeonRun,
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
  const aliveMembers = run.memberIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a && a.alive));
  const guildParty = run.guildPartyId
    ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
    : null;
  const village =
    world.villages.find((v) => v.id === (guildParty?.villageId ?? aliveMembers[0]?.villageId)) ??
    world.villages[0] ??
    null;
  const groupLabel = guildParty?.name ?? aliveMembers[0]?.name ?? 'Expedição';
  const survivors = aliveMembers.length;
  const casualties = Math.max(0, run.casualtyCount ?? 0);
  const relicCount = run.securedLoot.items.length;
  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];

  const survivalPart =
    casualties > 0
      ? `${survivors} sobrevivente${survivors === 1 ? '' : 's'}, ${casualties} baixa${casualties === 1 ? '' : 's'}`
      : `${survivors} sobrevivente${survivors === 1 ? '' : 's'}`;
  const lootPart =
    relicCount > 0
      ? `${run.securedLoot.coins} moedas e ${relicCount} relíquia${relicCount === 1 ? '' : 's'}`
      : `${run.securedLoot.coins} moedas`;

  withBackstageCause(
    'dungeon',
    'dungeon_extraction_complete',
    {
      actorId: aliveMembers[0]?.id,
      targetId: run.dungeonId,
      villageId: village?.id,
      time: world.time,
      summary: `${groupLabel} extraiu do Andar ${run.floor} ${themeSpec.prepositionName}`,
      data: { floor: run.floor, theme: run.theme, relicCount, lootCoins: run.securedLoot.coins },
    },
    () => {
      emitEvent?.(
        'dungeon',
        `${groupLabel} extraiu do Andar ${run.floor} ${themeSpec.prepositionName} (${survivalPart}) com ${lootPart}!`,
        {
          ...(aliveMembers[0] ? { agentId: aliveMembers[0].id } : {}),
          dungeonId: run.dungeonId,
          x: dungeon?.x ?? world.map.width * 0.5,
          y: dungeon?.y ?? world.map.height * 0.5,
        }
      );

      if (run.floor >= 5 || relicCount > 0) {
        pushVillageHistory(
          village,
          `Ano ${world.time.year}: ${groupLabel} extraiu do Andar ${run.floor} (${themeSpec.name}) com ${lootPart}.`
        );
        const recordedClanIds = new Set<string>();
        for (const hero of aliveMembers) {
          if (!hero.clanId || recordedClanIds.has(hero.clanId)) continue;
          const clan = getClanById(world, hero.clanId);
          if (!clan) continue;
          recordedClanIds.add(clan.id);
          addClanHistoryMilestone(
            clan,
            `${hero.name} triunfou no Andar ${run.floor} ${themeSpec.prepositionName} no Ano ${world.time.year}`
          );
        }
      }
    }
  );

  releaseRunMembersToSurface(world, run, dungeon, {
    deliverSecuredLoot: true,
    applyEarlyRetreatPenalty: false,
    rng,
    emitEvent,
  });
}

/**
 * Decisão autônoma na Sala de Descanso (marco 5/10/15): `'extract'` ou `'descend'`.
 */
export function decideRestRoomAction(
  run: ActiveDungeonRun,
  aliveMembers: Agent[]
): 'extract' | 'descend' {
  if (aliveMembers.length === 0) return 'extract';
  const conscious = aliveMembers.filter((m) => !m.unconscious);
  if (conscious.length === 0 || conscious.length < aliveMembers.length) {
    return 'extract';
  }
  const avgHpRatio =
    conscious.reduce((acc, m) => acc + m.hp / Math.max(1, m.maxHp), 0) / conscious.length;
  const avgEnergy =
    conscious.reduce((acc, m) => acc + m.needs.energy, 0) / conscious.length;
  const someoneStarving = conscious.some(
    (m) => m.needs.hunger >= 72 && (m.bag?.travelRations ?? 0) <= 0
  );
  const floorsClearedThisRun = run.floor - run.startFloor + 1;

  if (avgHpRatio < 0.65 || avgEnergy < 42 || someoneStarving || floorsClearedThisRun >= 10) {
    return 'extract';
  }
  return 'descend';
}

/**
 * Aplica recuperação da Sala de Descanso (5/10/15): consome rações se com fome e recupera HP/energia.
 */
function applyRestRoomRecovery(members: Agent[]): void {
  for (const m of members) {
    if (!m.alive) continue;
    if (m.unconscious) {
      m.unconscious = false;
      m.deathSaves = null;
      m.hp = Math.max(1, Math.round(m.maxHp * 0.45));
      m.needs.health = Math.round((m.hp / Math.max(1, m.maxHp)) * 100);
    } else {
      applyAgentHpDelta(m, Math.max(4, Math.round(m.maxHp * 0.3)));
    }
    const bag = ensureAgentBag(m);
    if (m.needs.hunger >= 40 && bag.travelRations > 0) {
      bag.travelRations -= 1;
      m.needs.hunger = Math.max(0, m.needs.hunger - 52);
    } else {
      m.needs.hunger = Math.max(0, m.needs.hunger - 12);
    }
    m.needs.energy = Math.min(100, m.needs.energy + 38);
    m.disadvantageTimer = 0;
    resetRelentlessEndurance(m);
  }
}

/**
 * Registra morte de aventureiro dentro da Dungeon no Jazigo da Família / Lápide Comum
 * com o nome do algoz, andar e nome do tema da dungeon.
 */
export function recordDungeonMemberDeath(
  world: WorldState,
  run: ActiveDungeonRun,
  deadAgent: Agent,
  killerName: string,
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
  const cause = `Abatido por ${killerName} no Andar ${run.floor} ${themeSpec.prepositionName}`;
  const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);

  deadAgent.alive = false;
  deadAgent.unconscious = false;
  deadAgent.deathSaves = undefined;
  deadAgent.inDungeonId = null;
  deadAgent.dungeonFloor = undefined;
  deadAgent.partyId = null;
  deadAgent.deathYear = world.time.year;
  deadAgent.downedByLabel = cause;
  deadAgent.downedByAgentId = null;
  deadAgent.lastAttackerId = null;
  deadAgent.vx = 0;
  deadAgent.vy = 0;

  // Remove o membro caído de run.memberIds para não forçar extração automática em descansos futuros
  run.memberIds = run.memberIds.filter((id) => id !== deadAgent.id);
  run.casualtyCount = (run.casualtyCount ?? 0) + 1;

  const deathMsg = `${deadAgent.name} foi ${cause.toLowerCase()} aos ${Math.floor(deadAgent.age)} anos.`;
  withBackstageCause(
    'dungeon',
    'dungeon_member_death',
    {
      actorId: deadAgent.id,
      targetId: run.dungeonId,
      villageId: deadAgent.villageId,
      time: world.time,
      summary: deathMsg,
      data: { floor: run.floor, theme: run.theme, killerName },
    },
    () => {
      addDiaryEntry(deadAgent, world.time, deathMsg, 'loss');
      notifyProtagonistEvent(world, deadAgent, 'death', deathMsg);

      // Grava causa detalhada diretamente no Jazigo/Lápide antes de handleAgentLoss (que respeita dedup por nome)
      recordDeceasedInMemorial(world, deadAgent, cause, rng);
      handleAgentLoss(deadAgent, world, (type, msg, target) => emitEvent?.(type, msg, target), {
        deathCause: 'monster',
        rng,
      });
      handleGuildPartyMemberLoss(world, deadAgent.id, cause, emitEvent);

      emitEvent?.('death', deathMsg, {
        agentId: deadAgent.id,
        dungeonId: run.dungeonId,
        x: dungeon?.x ?? deadAgent.x,
        y: dungeon?.y ?? deadAgent.y,
      });
    }
  );
}

function resolveNonCombatRoomEvent(
  world: WorldState,
  run: ActiveDungeonRun,
  members: Agent[],
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const conscious = members.filter((m) => m.alive && !m.unconscious);
  if (conscious.length === 0) return;

  const hasRogue = conscious.some((m) => m.guildClass === 'Ladrão');
  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];

  switch (run.roomKind) {
    case 'altar': {
      world.divineFaith = Math.min(100, (world.divineFaith ?? 100) + 3);
      for (const m of conscious) {
        applyAgentHpDelta(m, 6);
        m.needs.energy = Math.min(100, m.needs.energy + 10);
      }
      emitDungeonRoomMilestone(run, 'Altar Antigo abençoou o grupo (+6 HP, +3 Fé).', 'heal', {
        vfxKind: 'room_event',
        floatText: '+6 HP',
        floatColor: '#4ADE80',
      });
      break;
    }
    case 'chest': {
      const baseCoins = 8 + run.floor * 3 + Math.floor(rng() * 8);
      const gained = hasRogue ? Math.round(baseCoins * 1.15) : baseCoins;
      run.blockLoot.coins += gained;
      const mat = themeSpec.materials[Math.floor(rng() * themeSpec.materials.length)];
      addMaterialsToRecord(run.blockLoot.materials, { [mat]: 1 });
      emitDungeonRoomMilestone(
        run,
        `Baú saqueado: +${gained} moedas e 1 material raro.`,
        'room',
        { vfxKind: 'room_event', floatText: `+${gained}m`, floatColor: '#FDE047' }
      );
      break;
    }
    case 'fountain': {
      for (const m of conscious) {
        applyAgentHpDelta(m, 8);
        m.needs.energy = Math.min(100, m.needs.energy + 22);
        m.disadvantageTimer = 0;
      }
      emitDungeonRoomMilestone(run, 'Fonte Subterrânea restaurou +8 HP e removeu fadiga.', 'heal', {
        vfxKind: 'room_event',
        floatText: '+8 HP',
        floatColor: '#38BDF8',
      });
      break;
    }
    case 'trap': {
      const smartDisarmer = conscious.find((m) => m.guildClass === 'Ladrão' || m.stats.ast >= 7);
      if (smartDisarmer) {
        const bonus = 5 + run.floor;
        run.blockLoot.coins += bonus;
        emitDungeonRoomMilestone(
          run,
          `${shortHeroName(smartDisarmer)} desarmou a armadilha (+${bonus}m)!`,
          'skill',
          {
            vfxKind: 'room_event',
            targetId: smartDisarmer.id,
            floatText: 'Desarmada!',
            floatColor: '#38BDF8',
          }
        );
      } else {
        const victim = conscious[Math.floor(rng() * conscious.length)];
        const trapDie = run.floor >= 15 ? 10 : run.floor >= 8 ? 8 : 6;
        const floorBonus = Math.floor(run.floor / 5);
        let dmg = Math.max(1, rollDie(trapDie, rng) + floorBonus - getAgentDamageReduction(victim));
        if (run.theme === 'toxic_pit' || run.theme === 'spider_den') {
          dmg = applyPoisonOrToxicResistance(victim, dmg);
        }
        victim.lastAttackerId = null;
        applyAgentHpDelta(victim, -dmg);
        if (victim.hp <= 0 && !tryTriggerRelentlessEndurance(victim, world)) {
          enterUnconsciousState(victim, world, `Armadilha (${themeSpec.name})`);
        }
        emitDungeonRoomMilestone(
          run,
          `Armadilha disparou em ${shortHeroName(victim)} (-${dmg} HP)!`,
          'monster',
          {
            vfxKind: 'room_event',
            targetId: victim.id,
            floatText: `-${dmg}`,
            floatColor: '#FCA5A5',
          }
        );
      }
      break;
    }
    default:
      break;
  }

  run.roomEventResolved = true;
}

function awardRoomMonsterKillLoot(
  run: ActiveDungeonRun,
  monster: DungeonRoomMonster,
  killer: Agent,
  rng: () => number
): void {
  const drop = MONSTER_DROP_TABLE[monster.species];
  const floorMult = 1 + (run.floor - 1) * 0.12;
  const rawCoins =
    (drop.coinsMin + Math.floor(rng() * Math.max(1, drop.coinsMax - drop.coinsMin + 1))) *
    floorMult;
  const rogueBonus = killer.guildClass === 'Ladrão' ? 1.15 : 1.0;
  run.blockLoot.coins += Math.max(1, Math.round(rawCoins * rogueBonus));
  addMaterialsToRecord(run.blockLoot.materials, drop.materials);
  if (monster.enraged) {
    run.blockLoot.rarityBoost += 1;
  }
}

function advanceDungeonRoomOrFloor(
  world: WorldState,
  run: ActiveDungeonRun,
  members: Agent[],
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const statMult = getWorldRules(world).monsterStatMultiplier;
  const allowKingSlime = isKingSlimeNaturalSpawnEligible(world);
  if (run.roomIndex + 1 < run.totalRooms) {
    run.roomIndex += 1;
    generateCurrentDungeonRoom(run, false, statMult, { allowKingSlime });
    return;
  }

  // Chegou ao fim de um andar não-marco: desce automaticamente para o próximo andar
  run.floor += 1;
  run.roomIndex = 0;
  run.totalRooms = getFloorTotalRooms(run.seed, run.floor);
  const nextFloorDungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
  recordDungeonFloorVisited(world, run.theme, run.floor, nextFloorDungeon);
  if (run.divineModifiers) {
    run.divineModifiers.guardianFury = false;
  }
  for (const m of members) {
    if (m.alive) {
      m.dungeonFloor = run.floor;
      m.actionLabel = `Andar ${run.floor} · ${DUNGEON_THEME_CATALOG[run.theme].name}`;
    }
  }
  generateCurrentDungeonRoom(run, false, statMult, { allowKingSlime });

  const prevThemeRecord = world.deepestFloorByTheme?.[run.theme] ?? 0;
  const isMilestoneFive = run.floor % 5 === 0;
  const brokeExistingRecord = prevThemeRecord >= 5 && run.floor === prevThemeRecord + 1;
  if (isMilestoneFive || brokeExistingRecord) {
    const guildParty = run.guildPartyId
      ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
      : null;
    const leadAlive = members.find((m) => m.alive);
    const groupLabel = guildParty?.name ?? leadAlive?.name ?? 'Expedição';
    const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
    const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
    const recordSuffix = run.floor > prevThemeRecord ? ' — novo recorde do vale!' : '.';
    emitEvent?.(
      'dungeon',
      `${groupLabel} alcançou o Andar ${run.floor} ${themeSpec.prepositionName}${recordSuffix}`,
      {
        ...(leadAlive ? { agentId: leadAlive.id } : {}),
        dungeonId: run.dungeonId,
        x: dungeon?.x ?? world.map.width * 0.5,
        y: dungeon?.y ?? world.map.height * 0.5,
      }
    );
  }
}

/**
 * Passo contínuo de simulação das Dungeons Profundas (`world.dungeonRuns`).
 * - Totalmente isolado da superfície: só toca em `world.dungeonRuns` (nunca em `world.monsters`).
 * - Tolerante a agentes que tenham `inDungeonId` sem run ativa (preservando Teste 102).
 * - Drena explicitamente timers dos membros no subsolo (cooldowns, deathSaves, fome/energia).
 */
export function stepDungeonRuns(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent?: DungeonEventEmitter
): void {
  const runs = world.dungeonRuns;
  if (!runs || runs.length === 0) return;

  for (let i = runs.length - 1; i >= 0; i--) {
    const run = runs[i];
    const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
    const members = run.memberIds
      .map((id) => world.agents.find((a) => a.id === id))
      .filter((a): a is Agent => Boolean(a && a.alive));

    if (members.length === 0) {
      const guildParty = run.guildPartyId
        ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
        : null;
      const groupLabel = guildParty?.name ?? 'Expedição';
      const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
      const runVillage = world.villages.find((v) => v.id === run.villageId);
      withBackstageCause(
        'dungeon',
        'dungeon_party_wipe',
        {
          targetId: run.dungeonId,
          villageId: runVillage?.id,
          time: world.time,
          summary: `${groupLabel} foi aniquilado no Andar ${run.floor} (${themeSpec.name})`,
          data: { floor: run.floor, theme: run.theme },
        },
        () => {
          emitEvent?.(
            'dungeon',
            `${groupLabel} foi aniquilado no Andar ${run.floor} ${themeSpec.prepositionName} — nenhum sobrevivente retornou.`,
            { dungeonId: run.dungeonId, x: dungeon?.x ?? world.map.width * 0.5, y: dungeon?.y ?? world.map.height * 0.5 }
          );
          pushVillageHistory(
            runVillage,
            `Ano ${world.time.year}: ${groupLabel} foi aniquilado no Andar ${run.floor} (${themeSpec.name}).`
          );
        }
      );
      releaseRunMembersToSurface(world, run, dungeon, {
        deliverSecuredLoot: false,
        applyEarlyRetreatPenalty: true,
        retreatReason: 'todos os membros caíram na expedição',
        rng,
        emitEvent,
      });
      continue;
    }

    // Garante posições transitórias em memória (ex.: logo após carregar um save enxuto)
    if (!run.roomPositions) {
      run.roomPositions = buildTransientRoomPositions(run);
    }
    if (!run.roomKind) {
      generateCurrentDungeonRoom(run, true, getWorldRules(world).monsterStatMultiplier, {
        allowKingSlime: isKingSlimeNaturalSpawnEligible(world),
      });
    }

    // Drena timers divinos transitórios
    if (run.divineModifiers) {
      if ((run.divineModifiers.valorUntilSec ?? 0) > 0) {
        run.divineModifiers.valorUntilSec = Math.max(0, (run.divineModifiers.valorUntilSec ?? 0) - simDt);
      }
      if ((run.divineModifiers.curseUntilSec ?? 0) > 0) {
        run.divineModifiers.curseUntilSec = Math.max(0, (run.divineModifiers.curseUntilSec ?? 0) - simDt);
      }
    }

    // 1. Drena explicitamente timers dos membros no subsolo (pois `updateAgent` pula `inDungeonId`)
    const hasValor = (run.divineModifiers?.valorUntilSec ?? 0) > 0;
    const hasCurse = (run.divineModifiers?.curseUntilSec ?? 0) > 0;

    for (const m of members) {
      if ((m.classSkillCooldown ?? 0) > 0) {
        m.classSkillCooldown = Math.max(0, (m.classSkillCooldown ?? 0) - simDt);
      }
      if ((m.combatCooldown ?? 0) > 0) {
        m.combatCooldown = Math.max(0, (m.combatCooldown ?? 0) - simDt);
      }
      if ((m.potionCooldownSec ?? 0) > 0) {
        m.potionCooldownSec = Math.max(0, (m.potionCooldownSec ?? 0) - simDt);
      }
      if ((m.disadvantageTimer ?? 0) > 0) {
        m.disadvantageTimer = Math.max(0, (m.disadvantageTimer ?? 0) - simDt);
      }
      if ((m.magicHealCooldown ?? 0) > 0) {
        m.magicHealCooldown = Math.max(0, (m.magicHealCooldown ?? 0) - simDt);
      }

      // Fome e energia leves no subsolo (consumindo rações automaticamente se necessário)
      m.needs.hunger = Math.min(100, m.needs.hunger + simDt * 0.14);
      m.needs.energy = Math.max(0, m.needs.energy - simDt * 0.12);
      if (m.needs.hunger >= 68 && (m.bag?.travelRations ?? 0) > 0 && m.bag) {
        m.bag.travelRations -= 1;
        m.needs.hunger = Math.max(0, m.needs.hunger - 48);
        m.needs.energy = Math.min(100, m.needs.energy + 10);
      }

      // Death Saves de inconscientes dentro da sala
      if (m.unconscious) {
        const outcome = stepUnconsciousAgent(m, simDt, world, rng);
        if (outcome === 'died') {
          const killer = m.downedByLabel || MONSTER_CATALOG[run.roomMonsters?.[0]?.species ?? 'spider'].label;
          recordDungeonMemberDeath(world, run, m, killer, rng, emitEvent);
        }
      }
    }

    const aliveNow = members.filter((m) => m.alive);
    const conscious = aliveNow.filter((m) => !m.unconscious);

    if (aliveNow.length === 0) {
      const guildParty = run.guildPartyId
        ? (world.guildParties ?? []).find((gp) => gp.id === run.guildPartyId) ?? null
        : null;
      const groupLabel = guildParty?.name ?? 'Expedição';
      const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
      const runVillage = world.villages.find((v) => v.id === run.villageId);
      withBackstageCause(
        'dungeon',
        'dungeon_party_wipe',
        {
          targetId: run.dungeonId,
          villageId: runVillage?.id,
          time: world.time,
          summary: `${groupLabel} foi aniquilado no Andar ${run.floor} (${themeSpec.name})`,
          data: { floor: run.floor, theme: run.theme },
        },
        () => {
          emitEvent?.(
            'dungeon',
            `${groupLabel} foi aniquilado no Andar ${run.floor} ${themeSpec.prepositionName} — nenhum sobrevivente retornou.`,
            { dungeonId: run.dungeonId, x: dungeon?.x ?? world.map.width * 0.5, y: dungeon?.y ?? world.map.height * 0.5 }
          );
          pushVillageHistory(
            runVillage,
            `Ano ${world.time.year}: ${groupLabel} foi aniquilado no Andar ${run.floor} (${themeSpec.name}).`
          );
        }
      );
      releaseRunMembersToSurface(world, run, dungeon, {
        deliverSecuredLoot: false,
        applyEarlyRetreatPenalty: true,
        retreatReason: 'grupo eliminado no subsolo',
        rng,
        emitEvent,
      });
      continue;
    }

    // 2. Clérigo cura aliados feridos dentro da mesma sala de dungeon (`allowSameDungeonRoom`)
    for (const cm of conscious) {
      if (cm.guildClass === 'Clérigo') {
        tryCastClericHealingPrayer(cm, world, rng, {
          allowSameDungeonRoom: true,
          roomMemberIds: run.memberIds,
          onHealed: (healedTarget, healAmount) => {
            if (!isDungeonRunWatched(run.id)) return;
            emitDungeonCombatEvent(run, {
              category: 'heal',
              text: `${shortHeroName(cm)} lançou Prece de Cura em ${shortHeroName(healedTarget)} (+${healAmount} HP).`,
              vfxKind: 'holy_heal',
              sourceId: cm.id,
              targetId: healedTarget.id,
              floatText: `+${healAmount}`,
              floatColor: '#4ADE80',
              skillLabel: 'Prece de Cura',
            });
          },
        });
      }
      // Estabilização rápida de companheiro caído respeitando cooldown de combate/cura
      const unstableDowned = aliveNow.find((a) => a.unconscious && a.deathSaves && !a.deathSaves.stable);
      if (
        unstableDowned &&
        (cm.guildClass === 'Clérigo' || cm.profession === 'Curandeiro') &&
        (cm.combatCooldown ?? 0) <= 0
      ) {
        unstableDowned.deathSaves!.stable = true;
        cm.combatCooldown = 2.0;
        if (isDungeonRunWatched(run.id)) {
          emitDungeonCombatEvent(run, {
            category: 'heal',
            text: `${shortHeroName(cm)} estabilizou ${shortHeroName(unstableDowned)}!`,
            vfxKind: 'holy_heal',
            sourceId: cm.id,
            targetId: unstableDowned.id,
            floatText: 'Estável!',
            floatColor: '#86EFAC',
          });
        }
      }
    }

    // 3. Fase de Sala de Descanso (Marco 5 / 10 / 15)
    if (run.phase === 'rest_choice' || run.roomKind === 'rest') {
      if (!run.roomEventResolved) {
        consolidateBlockLootAtMilestone(world, run, rng, true);
        applyRestRoomRecovery(aliveNow);
        run.roomEventResolved = true;
        emitDungeonRoomMilestone(
          run,
          `Santuário: saque consolidado e forças recuperadas no Andar ${run.floor}.`,
          'heal'
        );
      }

      run.phaseTimerSec = Math.max(0, run.phaseTimerSec - simDt);
      if (run.phaseTimerSec <= 0) {
        const decision = decideRestRoomAction(run, aliveNow);
        if (decision === 'extract') {
          extractDungeonRunSafely(world, run, rng, emitEvent);
        } else {
          // Desce para o próximo andar
          run.floor += 1;
          run.roomIndex = 0;
          run.totalRooms = getFloorTotalRooms(run.seed, run.floor);
          recordDungeonFloorVisited(world, run.theme, run.floor, dungeon);
          if (run.divineModifiers) {
            run.divineModifiers.guardianFury = false;
          }
          for (const m of aliveNow) {
            m.dungeonFloor = run.floor;
            m.actionLabel = `Andar ${run.floor} · ${DUNGEON_THEME_CATALOG[run.theme].name}`;
          }
          generateCurrentDungeonRoom(run, false, getWorldRules(world).monsterStatMultiplier, {
            allowKingSlime: isKingSlimeNaturalSpawnEligible(world),
          });
        }
      }
      continue;
    }

    // 4. Checagem de recuo precoce (antes do marco 5/10/15)
    const halfCount = Math.ceil(aliveNow.length * 0.5);
    const criticalCount = aliveNow.filter((m) => m.unconscious || m.hp <= m.maxHp * 0.25).length;
    if (conscious.length === 0 || criticalCount >= halfCount) {
      retreatDungeonRunEarly(world, run, 'vitalidade crítica antes do marco 5/10/15', rng, emitEvent);
      continue;
    }

    // 5. Salas de evento leve (Altar / Baú / Fonte / Armadilha)
    const activeMonsters = (run.roomMonsters ?? []).filter((m) => m.hp > 0);
    if (activeMonsters.length === 0) {
      if (
        !run.roomEventResolved &&
        (run.roomKind === 'altar' ||
          run.roomKind === 'chest' ||
          run.roomKind === 'fountain' ||
          run.roomKind === 'trap')
      ) {
        resolveNonCombatRoomEvent(world, run, aliveNow, rng, emitEvent);
      }
      run.phaseTimerSec = Math.max(0, run.phaseTimerSec - simDt);
      if (run.phaseTimerSec <= 0) {
        advanceDungeonRoomOrFloor(world, run, aliveNow, rng, emitEvent);
      }
      continue;
    }

    // 6. Combate tático na sala (reutilizando habilidades das 6 Classes + métricas unificadas + tags/arquétipos v0.28.2)
    // Drena flashes visuais e penalidades transitórias (Golpe de Escudo) dos monstros da sala
    for (const mon of activeMonsters) {
      if ((mon.attackFlashTimer ?? 0) > 0) mon.attackFlashTimer = Math.max(0, (mon.attackFlashTimer ?? 0) - simDt);
      if ((mon.hitFlashTimer ?? 0) > 0) mon.hitFlashTimer = Math.max(0, (mon.hitFlashTimer ?? 0) - simDt);
      if ((mon.disadvantageTimer ?? 0) > 0) mon.disadvantageTimer = Math.max(0, (mon.disadvantageTimer ?? 0) - simDt);
    }

    for (const hero of conscious) {
      if ((hero.combatCooldown ?? 0) > 0) continue;
      // v0.37.1: Poção automática de cura em masmorra (HP <= 45%, máx. 1/sala, consome a ação)
      if (!hasUsedPotionInRoom(run, hero.id)) {
        const pot = tryConsumeHealingPotion(hero, { ignoreSurfaceCooldown: true });
        if (pot.used) {
          markPotionUsedInRoom(run, hero.id);
          if (isDungeonRunWatched(run.id)) {
            emitDungeonCombatEvent(run, {
              category: 'heal',
              text: `${shortHeroName(hero)} bebeu Poção de Cura (+${pot.healed} HP, restam ${pot.remaining}).`,
              vfxKind: 'holy_heal',
              sourceId: hero.id,
              targetId: hero.id,
              floatText: `+${pot.healed} 🧪`,
              floatColor: '#4ADE80',
              selfHealAmount: pot.healed,
            });
          } else {
            emitDungeonRoomMilestone(
              run,
              `${shortHeroName(hero)} usou Poção de Cura (+${pot.healed} HP).`,
              'heal',
              {
                vfxKind: 'holy_heal',
                floatText: `+${pot.healed} 🧪`,
                floatColor: '#4ADE80',
                targetId: hero.id,
              }
            );
          }
          continue;
        }
      }
      const target = activeMonsters.find((m) => m.hp > 0);
      if (!target) break;

      const targetSpec = MONSTER_CATALOG[target.species];
      const isTargetUndead = monsterHasTag(target.species, 'undead');
      const hasRetreatDebuff = (hero.dungeonRetreatDebuffUntilDay ?? -1) >= world.time.totalDays;
      const baseAdv: RollAdvantageMode =
        hasCurse || hasRetreatDebuff || (hero.disadvantageTimer ?? 0) > 0
          ? hasValor
            ? 'normal'
            : 'disadvantage'
          : hasValor
            ? 'advantage'
            : 'normal';

      const skill = prepareGuildClassSkillOnAttack({
        attacker: hero,
        hasFlankingAlly: conscious.length >= 2,
        isTargetUndead,
        baseAdvantage: baseAdv,
        rng,
        deferCooldown: true,
      });

      const metrics = resolveHeroAttackMetrics(hero, {
        isTargetUndead,
        isDarkCombat: true,
      });

      const atkMod = metrics.attackBonus + metrics.levelBonus + (hasValor ? 2 : 0);
      const damageBonus = metrics.damageBonus + skill.physicalBonusDamage + (hasValor ? 2 : 0);
      const effectiveTargetAc = computeEffectiveTargetAc({
        rawTargetAc: target.ac,
        weaponArmorPiercing: metrics.armorPiercing,
        isArcaneBolt: skill.arcaneMagicDamage > 0,
        capPhysicalPiercingAtAc15: false,
      });

      const roll = resolveAttackRoll(
        {
          attackBonus: atkMod,
          damageDie: metrics.baseDie,
          damageBonus,
          targetAc: effectiveTargetAc,
          advantage: skill.effectiveAdvantage,
          critMinRoll: metrics.critMinRoll,
        },
        rng
      );
      wearEquipmentDurability(hero, 'weapon', 1, world, { weaponKind: metrics.weapon });

      const swiftBonus = metrics.specialEffect === 'swift' ? 0.15 : 0;
      hero.combatCooldown = Math.max(0.85, (hero.guildClass === 'Arqueiro' ? 1.35 : 1.45) - swiftBonus);

      const landed = roll.outcome === 'hit' || roll.outcome === 'crit';
      let physicalDmg = landed ? roll.damage : 0;
      const weaponIntact = isEquipmentSlotIntact(hero, 'weapon');
      let fireBonusDmg = 0;
      let poisonBonusDmg = 0;
      const acidBonusDmg = 0;
      if (physicalDmg > 0) {
        if (metrics.sunbladeEquipped && isTargetUndead) {
          physicalDmg += rollDie(4, rng);
        }
        if (weaponIntact && metrics.specialEffect === 'fire_damage') {
          fireBonusDmg = rollDie(4, rng);
        }
        if (weaponIntact && hero.equipment?.weaponKind === 'dagger' && hero.guildClass === 'Ladrão') {
          poisonBonusDmg = 1;
        }
        // Reduções físicas/cortantes data-driven (gargoyle -1, golem -2, earth_elemental -2 slashing)
        if (targetSpec.physicalDamageReduction) {
          physicalDmg = Math.max(1, physicalDmg - targetSpec.physicalDamageReduction);
        }
        const wk = hero.equipment?.weaponKind;
        if (
          targetSpec.slashingDamageReduction &&
          (wk === 'sword' || wk === 'greataxe' || wk === 'dagger')
        ) {
          physicalDmg = Math.max(1, physicalDmg - targetSpec.slashingDamageReduction);
        }
      }
      // Vulnerabilidade a fogo (mummy +50%) e imunidades a veneno/ácido data-driven
      const elemental = applyMonsterDamageImmunities(target.species, {
        fire: fireBonusDmg,
        poison: poisonBonusDmg,
        acid: acidBonusDmg,
      });
      const rawElementalDmg = landed ? elemental.total + skill.arcaneMagicDamage : 0;
      const totalDmg = physicalDmg + rawElementalDmg;

      if (totalDmg > 0) {
        if (skill.cooldownSec > 0) {
          hero.classSkillCooldown = skill.cooldownSec;
        }
        if (skill.applyTargetDisadvantageSec > 0) {
          target.disadvantageTimer = Math.max(
            target.disadvantageTimer ?? 0,
            skill.applyTargetDisadvantageSec
          );
        }
        target.hp = Math.max(0, target.hp - totalDmg);
        target.hitFlashTimer = 0.22;

        if (skill.paladinSelfHeal > 0) {
          applyAgentHpDelta(hero, skill.paladinSelfHeal);
        }
        if (weaponIntact && metrics.specialEffect === 'lifesteal' && hero.hp < hero.maxHp) {
          applyAgentHpDelta(hero, 2);
        }

        if (isDungeonRunWatched(run.id)) {
          const skillMeta =
            skill.skillUsed && skill.skillUsed !== 'Clérigo'
              ? DUNGEON_SKILL_DISPLAY[skill.skillUsed]
              : null;
          const isCrit = roll.outcome === 'crit';
          const vfxKind: DungeonVfxKind = skillMeta
            ? skillMeta.vfx
            : metrics.isRanged
              ? 'arrow'
              : metrics.usesAst
                ? 'arcane_bolt'
                : 'slash';
          const healTag = skill.paladinSelfHeal > 0 ? ` (+${skill.paladinSelfHeal} HP)` : '';
          const killTag = target.hp <= 0 ? ' — derrotado!' : '';
          const text = isCrit
            ? `${shortHeroName(hero)} CRÍTICO${skillMeta ? ` (${skillMeta.label})` : ''} em ${targetSpec.label}: -${totalDmg}${healTag}${killTag}`
            : skillMeta
              ? `${shortHeroName(hero)} usou ${skillMeta.label} em ${targetSpec.label}: -${totalDmg}${healTag}${killTag}`
              : `${shortHeroName(hero)} atingiu ${targetSpec.label}: -${totalDmg}${killTag}`;
          emitDungeonCombatEvent(run, {
            category: isCrit ? 'crit' : skillMeta ? 'skill' : 'hit',
            text,
            vfxKind,
            sourceId: hero.id,
            targetId: target.id,
            floatText: isCrit ? `Crítico! -${totalDmg}` : `-${totalDmg}`,
            floatColor: isCrit ? '#FDE047' : skillMeta ? '#7DD3FC' : '#F8FAFC',
            skillLabel: skillMeta?.label,
            selfHealAmount: skill.paladinSelfHeal > 0 ? skill.paladinSelfHeal : undefined,
            isCrit,
          });
        }

        if (target.hp <= 0) {
          awardRoomMonsterKillLoot(run, target, hero, rng);
          if (target.species === 'king_slime') {
            registerKingSlimeDefeatCooldown(world);
          }
          // Arquétipo `explode_on_death` (ex.: Magmin explode em 1d4 de fogo ao morrer, respeitando DR e resistência)
          if (targetSpec.explodeDie && targetSpec.explodeDie > 0) {
            const rawExp = rollDie(targetSpec.explodeDie, rng);
            const fireResist = hero.equipment?.armorBonuses?.coldResist ?? 0;
            const expDmg = Math.max(
              1,
              Math.round((rawExp - getAgentDamageReduction(hero)) * (1 - Math.min(0.5, fireResist * 0.5)))
            );
            hero.lastAttackerId = null;
            applyAgentHpDelta(hero, -expDmg);
            if (hero.hp <= 0 && !tryTriggerRelentlessEndurance(hero, world)) {
              enterUnconsciousState(hero, world, `Explosão de ${targetSpec.label}`);
            }
            if (isDungeonRunWatched(run.id)) {
              emitDungeonCombatEvent(run, {
                category: 'monster',
                text: `${targetSpec.label} explodiu ao morrer em ${shortHeroName(hero)} (-${expDmg})!`,
                vfxKind: 'monster_explode',
                sourceId: target.id,
                targetId: hero.id,
                floatText: `-${expDmg}`,
                floatColor: '#FB923C',
              });
            }
          }
        }
      } else if (isDungeonRunWatched(run.id)) {
        const missText =
          roll.outcome === 'dodge'
            ? `${targetSpec.label} desviou de ${shortHeroName(hero)}.`
            : roll.outcome === 'block'
              ? `${targetSpec.label} bloqueou ${shortHeroName(hero)}.`
              : `${shortHeroName(hero)} errou ${targetSpec.label}.`;
        const missVfx: DungeonVfxKind = metrics.isRanged
          ? 'arrow'
          : metrics.usesAst
            ? 'arcane_bolt'
            : 'slash';
        emitDungeonCombatEvent(run, {
          category: 'defense',
          text: missText,
          vfxKind: missVfx,
          sourceId: hero.id,
          targetId: target.id,
          floatText:
            roll.outcome === 'dodge'
              ? 'Desviou!'
              : roll.outcome === 'block'
                ? 'Bloqueou!'
                : 'Errou',
          floatColor: '#CBD5E1',
        });
      }
    }

    // Contra-ataque escalonado dos monstros vivos na sala (~0.65s de cadência individual em vez de rajada simultânea)
    const livingMonsters = activeMonsters.filter((m) => m.hp > 0);
    run.roomMonsters = livingMonsters;
    if (livingMonsters.length === 0) {
      run.phaseTimerSec = 0.6;
      emitDungeonRoomMilestone(run, 'Sala limpa! Porta para a próxima câmara aberta.', 'room');
      continue;
    }

    // Assegura que todos tenham attackCooldown inicializado com stagger determinístico
    for (let mi = 0; mi < livingMonsters.length; mi++) {
      const m = livingMonsters[mi];
      if (m.attackCooldown === undefined) {
        m.attackCooldown = 0.65 + mi * 0.65;
      }
      m.attackCooldown = Math.max(0, m.attackCooldown - simDt);
    }

    const packAliveCount = livingMonsters.filter((m) =>
      MONSTER_CATALOG[m.species].archetypes.includes('pack')
    ).length;

    for (const mon of livingMonsters) {
      if ((mon.attackCooldown ?? 0) > 0) continue;
      const targets = aliveNow.filter((a) => !a.unconscious);
      if (targets.length === 0) break;

      const monSpec = MONSTER_CATALOG[mon.species];
      const baseCd = Math.max(1.1, monSpec.attackCooldown ?? 1.55);
      mon.attackCooldown = baseCd;
      mon.hitCount = (mon.hitCount ?? 0) + 1;
      mon.attackFlashTimer = 0.25;

      // Arquétipo `summoner` (ex.: Bruxa Verde invoca 1 lacaio uma única vez por sala)
      if (
        monSpec.archetypes.includes('summoner') &&
        monSpec.summonSpecies &&
        !mon.hasSummoned &&
        !mon.isSummonedMinion &&
        livingMonsters.length < 6
      ) {
        mon.hasSummoned = true;
        const summonScaled = scaleDungeonMonsterStats(monSpec.summonSpecies, run.floor, {
          statMultiplier: getWorldRules(world).monsterStatMultiplier,
        });
        run.roomMonsters.push({
          id: `${run.id}_sum_${world.nextId++}`,
          ...summonScaled,
          isSummonedMinion: true,
          attackCooldown: 1.25,
        });
        run.roomPositions = buildTransientRoomPositions(run);
        if (isDungeonRunWatched(run.id)) {
          emitDungeonCombatEvent(run, {
            category: 'monster',
            text: `${monSpec.label} invocou ${MONSTER_CATALOG[monSpec.summonSpecies].label}!`,
            vfxKind: 'monster_summon',
            sourceId: mon.id,
            floatText: 'Invocou!',
            floatColor: '#C084FC',
          });
        }
      }

      // Seleção de alvo data-driven:
      // - `targetsRichestHero` (Xorn): mais moedas
      // - `ranged_backline` (Ettercap, Flameskull, Drider): retaguarda (Arqueiro/Mago/Clérigo/Ladrão)
      // - padrão: linha de frente (Cavaleiro/Paladino)
      let hitTargets: Agent[] = [];
      let isCleaveStrike = false;
      if (
        monSpec.archetypes.includes('aoe_cleave') &&
        (!monSpec.cleaveEveryHits || mon.hitCount % monSpec.cleaveEveryHits === 0)
      ) {
        hitTargets = targets.slice(0, Math.min(2, targets.length));
        isCleaveStrike = hitTargets.length >= 2;
      } else if (monSpec.targetsRichestHero) {
        const sorted = [...targets].sort((a, b) => (b.coins ?? 0) - (a.coins ?? 0));
        hitTargets = [sorted[0]];
      } else if (monSpec.archetypes.includes('ranged_backline')) {
        const backline = targets.find(
          (t) =>
            t.guildClass === 'Arqueiro' ||
            t.guildClass === 'Mago' ||
            t.guildClass === 'Clérigo' ||
            t.guildClass === 'Ladrão'
        );
        hitTargets = [backline ?? targets[targets.length - 1]];
      } else {
        const frontline = targets.find(
          (t) => t.guildClass === 'Cavaleiro' || t.guildClass === 'Paladino'
        );
        hitTargets = [frontline ?? targets[Math.floor(rng() * targets.length)]];
      }

      const packBonus = monSpec.archetypes.includes('pack') && packAliveCount >= 2 ? 1 : 0;

      for (const targetHero of hitTargets) {
        if (targetHero.unconscious || !targetHero.alive) continue;
        const heroAc = Math.max(8, computeAgentArmorClass(targetHero) - (monSpec.ignoresAc ?? 0));
        const { armorBonus, shieldBonus } = getAgentEquipmentDefense(targetHero);
        const die = mon.damageDie ?? monSpec.damageDie;
        const monRoll = resolveAttackRoll(
          {
            attackBonus: (mon.attackBonus ?? 4) + packBonus,
            damageDie: die,
            damageBonus: mon.damageBonus ?? 1,
            targetAc: heroAc,
            targetArmorAndShield: armorBonus + shieldBonus,
            targetAgiMod: getStatModifier(targetHero.stats.agi),
            advantage: (mon.disadvantageTimer ?? 0) > 0 ? 'disadvantage' : 'normal',
          },
          rng
        );
        if (monRoll.outcome === 'hit' || monRoll.outcome === 'crit') {
          let reduced = Math.max(1, monRoll.damage - getAgentDamageReduction(targetHero));
          const armorWear =
            monSpec.archetypes.includes('armor_shred')
              ? monSpec.lightArmorShred
                ? 2
                : 3
              : 1;
          wearEquipmentDurability(targetHero, 'armor', armorWear, world);
          if (targetHero.equipment?.hasShield) {
            wearEquipmentDurability(targetHero, 'shield', 1, world);
          }
          const isPoisonHit = monsterHasTag(mon.species, 'poison') || monSpec.archetypes.includes('poison_dot');
          if (monsterHasTag(mon.species, 'poison')) {
            reduced = applyPoisonOrToxicResistance(targetHero, reduced);
          }
          if (monSpec.archetypes.includes('poison_dot')) {
            const dot = applyPoisonOrToxicResistance(targetHero, 1);
            reduced += dot;
          }
          if (monSpec.appliesMudPenaltySec || monSpec.appliesSlowSec) {
            targetHero.disadvantageTimer = Math.max(
              targetHero.disadvantageTimer ?? 0,
              Math.max(monSpec.appliesMudPenaltySec ?? 0, monSpec.appliesSlowSec ?? 0)
            );
          }
          if (monSpec.lifestealAmount && mon.hp < mon.maxHp) {
            mon.hp = Math.min(mon.maxHp, mon.hp + monSpec.lifestealAmount);
          }
          const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
          const lowPopProtected =
            getWorldRules(world).earlyDeathProtection &&
            targetHero.species === 'human' &&
            aliveHumans <= LOW_POP_PROTECTION_MAX_ALIVE;
          const minFloor = lowPopProtected
            ? Math.max(1, Math.ceil((targetHero.maxHp * LOW_POP_SAFE_HP_FLOOR_PCT) / 100))
            : 0;
          targetHero.lastAttackerId = null;
          applyAgentHpDelta(targetHero, -reduced, minFloor);
          if (
            targetHero.equipment?.specialItem?.effect === 'thorns' &&
            targetHero.equipment.hasShield &&
            isEquipmentSlotIntact(targetHero, 'shield') &&
            mon.hp > 0
          ) {
            const reflected = rollDie(2, rng);
            mon.hp = Math.max(0, mon.hp - reflected);
            mon.hitFlashTimer = 0.2;
          }
          let fellText = '';
          if (!lowPopProtected && targetHero.hp <= 0) {
            const monLabel = monSpec.label;
            if (!tryTriggerRelentlessEndurance(targetHero, world, lowPopProtected)) {
              if (mon.isBoss && reduced >= Math.ceil(targetHero.maxHp * 0.65)) {
                enterUnconsciousState(targetHero, world, monLabel);
                fellText = ' — golpe crítico, caiu à beira da morte!';
              } else {
                enterUnconsciousState(targetHero, world, monLabel);
                fellText = ' — caiu KO!';
              }
            }
          }
          if (isDungeonRunWatched(run.id)) {
            const isCrit = monRoll.outcome === 'crit';
            const tag = isCleaveStrike
              ? ' (Varredura)'
              : isPoisonHit
                ? ' (Veneno)'
                : monSpec.lifestealAmount
                  ? ' (Dreno)'
                  : '';
            emitDungeonCombatEvent(run, {
              category: isCrit ? 'crit' : 'monster',
              text: `${monSpec.label}${isCrit ? ' CRÍTICO' : ''} atingiu ${shortHeroName(targetHero)}${tag}: -${reduced}${fellText}`,
              vfxKind: resolveMonsterAttackVfxKind(mon.species, run.theme, isCleaveStrike),
              sourceId: mon.id,
              targetId: targetHero.id,
              floatText: isCrit ? `Crítico! -${reduced}` : isPoisonHit ? `Veneno! -${reduced}` : `-${reduced}`,
              floatColor: isCrit ? '#FDE047' : isPoisonHit ? '#86EFAC' : '#FCA5A5',
              isCrit,
            });
          }
        } else if (isDungeonRunWatched(run.id)) {
          const defLabel =
            monRoll.outcome === 'block'
              ? `${shortHeroName(targetHero)} bloqueou ${monSpec.label}!`
              : monRoll.outcome === 'dodge'
                ? `${shortHeroName(targetHero)} desviou de ${monSpec.label}!`
                : `${monSpec.label} errou ${shortHeroName(targetHero)}.`;
          emitDungeonCombatEvent(run, {
            category: 'defense',
            text: defLabel,
            vfxKind: 'monster_hit',
            sourceId: mon.id,
            targetId: targetHero.id,
            floatText:
              monRoll.outcome === 'block'
                ? 'Bloqueou!'
                : monRoll.outcome === 'dodge'
                  ? 'Desviou!'
                  : 'Errou',
            floatColor: monRoll.outcome === 'block' ? '#93C5FD' : '#CBD5E1',
          });
        }
      }
    }
  }
}

// ============================================================================
// v0.27.0b: 6 Poderes Divinos de Dungeon (Ajudar vs. Modo Caos) & Modal Watch
// ============================================================================

export type DungeonDivinePowerId =
  | 'healing_light'
  | 'valor_blessing'
  | 'refuge_flame'
  | 'shadow_ambush'
  | 'trap_curse'
  | 'guardian_fury';

export interface DungeonDivinePowerSpec {
  id: DungeonDivinePowerId;
  name: string;
  shortLabel: string;
  category: 'help' | 'chaos';
  faithCost: number;
  cooldownMs: number;
  shortDesc: string;
  fxKind: 'heal' | 'valor' | 'refuge' | 'ambush' | 'curse' | 'fury';
}

export const DUNGEON_DIVINE_POWER_CATALOG: Record<DungeonDivinePowerId, DungeonDivinePowerSpec> = {
  healing_light: {
    id: 'healing_light',
    name: 'Luz de Cura',
    shortLabel: 'Cura',
    category: 'help',
    faithCost: 10,
    cooldownMs: 5000,
    shortDesc: 'Recupera HP, estabiliza Inconscientes e limpa debuffs.',
    fxKind: 'heal',
  },
  valor_blessing: {
    id: 'valor_blessing',
    name: 'Bênção de Valor',
    shortLabel: 'Bênção',
    category: 'help',
    faithCost: 12,
    cooldownMs: 6000,
    shortDesc: 'Vantagem e +2 acerto/dano temporário na sala.',
    fxKind: 'valor',
  },
  refuge_flame: {
    id: 'refuge_flame',
    name: 'Chama de Refúgio',
    shortLabel: 'Refúgio',
    category: 'help',
    faithCost: 12,
    cooldownMs: 7000,
    shortDesc: 'Descanso rápido e extração segura sem penalidade.',
    fxKind: 'refuge',
  },
  shadow_ambush: {
    id: 'shadow_ambush',
    name: 'Emboscada Sombria',
    shortLabel: 'Emboscada',
    category: 'chaos',
    faithCost: 10,
    cooldownMs: 6000,
    shortDesc: 'Invoca 1–2 reforços temáticos direto na sala.',
    fxKind: 'ambush',
  },
  trap_curse: {
    id: 'trap_curse',
    name: 'Armadilha / Maldição',
    shortLabel: 'Armadilha',
    category: 'chaos',
    faithCost: 10,
    cooldownMs: 6000,
    shortDesc: 'Dano ambiental leve e Desvantagem no grupo.',
    fxKind: 'curse',
  },
  guardian_fury: {
    id: 'guardian_fury',
    name: 'Fúria do Guardião',
    shortLabel: 'Fúria',
    category: 'chaos',
    faithCost: 14,
    cooldownMs: 7000,
    shortDesc: 'Enfurece inimigos da sala, mas eleva +1 raridade do saque.',
    fxKind: 'fury',
  },
};

export interface DungeonDivinePowerResult {
  ok: boolean;
  powerId: DungeonDivinePowerId;
  category: 'help' | 'chaos';
  faithSpent: number;
  message: string;
  fxKind?: DungeonDivinePowerSpec['fxKind'];
  blockedReason?: 'run_not_found' | 'insufficient_faith' | 'cooldown' | 'no_monsters' | 'no_members' | 'invalid_room';
}

// Cooldowns transitórios por expedição e poder (0 bytes no localStorage)
const dungeonPowerCooldowns = new WeakMap<
  ActiveDungeonRun,
  Partial<Record<DungeonDivinePowerId, number>>
>();

export function getDungeonPowerCooldownRemainingMs(
  run: ActiveDungeonRun | null | undefined,
  powerId: DungeonDivinePowerId,
  nowMs = Date.now()
): number {
  if (!run) return 0;
  const map = dungeonPowerCooldowns.get(run);
  const until = map?.[powerId] ?? 0;
  return Math.max(0, until - nowMs);
}

/**
 * Resolve com segurança uma expedição observada no `DungeonWatchModal`:
 * retorna a `ActiveDungeonRun` ativa ou `null` quando a expedição já terminou/foi limpa (zero crash/órfão).
 */
export function resolveWatchedDungeonRun(
  world: WorldState | null | undefined,
  runId: string | null | undefined
): ActiveDungeonRun | null {
  if (!world || !runId || !Array.isArray(world.dungeonRuns)) return null;
  const run = world.dungeonRuns.find((r) => r.id === runId);
  if (!run) return null;
  const memberIdSet = new Set(run.memberIds);
  let hasAliveMember = false;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.inDungeonId === run.dungeonId && memberIdSet.has(a.id)) {
      hasAliveMember = true;
      break;
    }
  }
  if (!hasAliveMember) return null;
  return run;
}

/**
 * Handler único dos 6 Poderes Divinos de Dungeon (v0.27.0b):
 * - Respeita custo em Fé (`0` quando `world.freeFaithMode` está ativo) e cooldown curto por poder.
 * - Ajudar: `healing_light`, `valor_blessing`, `refuge_flame`.
 * - Atrapalhar (Modo Caos): `shadow_ambush`, `trap_curse`, `guardian_fury`.
 */
export function castDungeonDivinePower(
  world: WorldState,
  runId: string,
  powerId: DungeonDivinePowerId,
  options?: {
    rng?: () => number;
    nowMs?: number;
    emitEvent?: DungeonEventEmitter;
  }
): DungeonDivinePowerResult {
  const spec = DUNGEON_DIVINE_POWER_CATALOG[powerId];
  const run = (world.dungeonRuns ?? []).find((r) => r.id === runId);
  if (!run) {
    return {
      ok: false,
      powerId,
      category: spec.category,
      faithSpent: 0,
      blockedReason: 'run_not_found',
      message: 'Expedição já encerrada ou indisponível.',
    };
  }

  const members = run.memberIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a && a.alive));
  if (members.length === 0) {
    return {
      ok: false,
      powerId,
      category: spec.category,
      faithSpent: 0,
      blockedReason: 'no_members',
      message: 'Nenhum aventureiro ativo na sala.',
    };
  }

  const nowMs = options?.nowMs ?? Date.now();
  const remainingCooldown = getDungeonPowerCooldownRemainingMs(run, powerId, nowMs);
  if (remainingCooldown > 0) {
    return {
      ok: false,
      powerId,
      category: spec.category,
      faithSpent: 0,
      blockedReason: 'cooldown',
      message: `${spec.name} em recarga (${Math.ceil(remainingCooldown / 1000)}s).`,
    };
  }

  const isFree = Boolean(world.freeFaithMode);
  const cost = isFree ? 0 : spec.faithCost;
  const currentFaith = world.divineFaith ?? 0;
  if (!isFree && currentFaith < cost) {
    return {
      ok: false,
      powerId,
      category: spec.category,
      faithSpent: 0,
      blockedReason: 'insufficient_faith',
      message: `Fé insuficiente (${Math.floor(currentFaith)}/${spec.faithCost}).`,
    };
  }

  const rng =
    options?.rng ??
    createRng((world.seed ^ Math.imul(world.nextId + 17, 2654435761) ^ run.floor) >>> 0);
  const dungeon = (world.dungeons ?? []).find((d) => d.id === run.dungeonId);
  const themeSpec = DUNGEON_THEME_CATALOG[run.theme];
  run.divineModifiers = run.divineModifiers ?? {};

  if (powerId === 'shadow_ambush') {
    const isResolvedNonCombat =
      run.roomEventResolved &&
      (run.roomKind === 'altar' ||
        run.roomKind === 'chest' ||
        run.roomKind === 'fountain' ||
        run.roomKind === 'trap');
    if (run.phase === 'rest_choice' || run.roomKind === 'rest' || isResolvedNonCombat) {
      return {
        ok: false,
        powerId,
        category: spec.category,
        faithSpent: 0,
        blockedReason: 'invalid_room',
        message: 'Não é possível invocar emboscada em santuário ou sala já resolvida.',
      };
    }
  }

  if (powerId === 'guardian_fury') {
    const living = (run.roomMonsters ?? []).filter((m) => m.hp > 0);
    if (living.length === 0) {
      return {
        ok: false,
        powerId,
        category: spec.category,
        faithSpent: 0,
        blockedReason: 'no_monsters',
        message: 'Nenhum inimigo vivo na sala para enfurecer.',
      };
    }
  }

  // Deduz Fé e registra cooldown curto por poder
  if (!isFree) {
    world.divineFaith = Math.max(0, currentFaith - cost);
  }
  const cdMap = dungeonPowerCooldowns.get(run) ?? {};
  cdMap[powerId] = nowMs + spec.cooldownMs;
  dungeonPowerCooldowns.set(run, cdMap);

  let feedbackMsg = '';

  switch (powerId) {
    case 'healing_light': {
      for (const m of members) {
        if (m.unconscious) {
          if (m.deathSaves) {
            m.deathSaves.stable = true;
          }
          recoverFromUnconscious(m, world, rng, 'Luz Divina');
        }
        const healAmt = Math.max(8, Math.round(m.maxHp * 0.35));
        applyAgentHpDelta(m, healAmt);
        m.needs.energy = Math.min(100, m.needs.energy + 15);
        m.disadvantageTimer = 0;
        if ((m.dungeonRetreatDebuffUntilDay ?? -1) >= world.time.totalDays) {
          m.dungeonRetreatDebuffUntilDay = undefined;
        }
      }
      if ((run.divineModifiers.curseUntilSec ?? 0) > 0) {
        run.divineModifiers.curseUntilSec = 0;
      }
      world.pendingSounds.push('heal');
      feedbackMsg = `Luz de Cura restaurou a vitalidade do grupo no Andar ${run.floor}.`;
      break;
    }

    case 'valor_blessing': {
      run.divineModifiers.valorUntilSec = Math.max(run.divineModifiers.valorUntilSec ?? 0, 18);
      world.pendingSounds.push('discovery');
      feedbackMsg = `Bênção de Valor concedeu Vantagem e +2 acerto/dano por 18s.`;
      break;
    }

    case 'refuge_flame': {
      run.divineModifiers.safeRefuge = true;
      for (const m of members) {
        if (!m.unconscious) {
          applyAgentHpDelta(m, Math.max(5, Math.round(m.maxHp * 0.2)));
          m.needs.energy = Math.min(100, m.needs.energy + 25);
        }
      }
      world.pendingSounds.push('heal');
      feedbackMsg = `Chama de Refúgio acesa: descanso rápido e extração segura garantida.`;
      break;
    }

    case 'shadow_ambush': {
      const count = 1 + (rng() < 0.55 ? 1 : 0);
      run.roomMonsters = run.roomMonsters ?? [];
      const ambushPool = pickPoolForFloor(themeSpec, run.floor);
      const statMult = getWorldRules(world).monsterStatMultiplier;
      for (let i = 0; i < count; i++) {
        const sp = ambushPool[Math.floor(rng() * ambushPool.length)];
        const stats = scaleDungeonMonsterStats(sp, run.floor, {
          enraged: Boolean(run.divineModifiers.guardianFury),
          statMultiplier: statMult,
        });
        run.roomMonsters.push({
          id: `dmon_ambush_${world.nextId++}`,
          ...stats,
        });
      }
      run.roomPositions = buildTransientRoomPositions(run);
      if (run.phase === 'entering') {
        run.phase = 'combat';
      }
      world.pendingSounds.push('storm');
      feedbackMsg = `Emboscada Sombria invocou ${count} reforço${count > 1 ? 's' : ''} direto na sala!`;
      break;
    }

    case 'trap_curse': {
      run.divineModifiers.curseUntilSec = Math.max(run.divineModifiers.curseUntilSec ?? 0, 16);
      for (const m of members) {
        if (!m.unconscious) {
          let dmg = Math.max(2, Math.round(m.maxHp * 0.12));
          if (run.theme === 'toxic_pit' || run.theme === 'spider_den') {
            dmg = applyPoisonOrToxicResistance(m, dmg);
          }
          const safeDelta = Math.min(dmg, Math.max(0, m.hp - 1));
          if (safeDelta > 0) {
            applyAgentHpDelta(m, -safeDelta);
          }
        }
        m.disadvantageTimer = Math.max(m.disadvantageTimer ?? 0, 10);
      }
      world.pendingSounds.push('storm');
      feedbackMsg = `Armadilha / Maldição atingiu o grupo com Desvantagem por 16s!`;
      break;
    }

    case 'guardian_fury': {
      run.divineModifiers.guardianFury = true;
      const living = (run.roomMonsters ?? []).filter((m) => m.hp > 0);
      for (const mon of living) {
        if (!mon.enraged) {
          mon.enraged = true;
          const hpBoost = Math.max(4, Math.round(mon.maxHp * 0.2));
          mon.maxHp += hpBoost;
          mon.hp += hpBoost;
          mon.ac = Math.min(MAX_DUNGEON_MONSTER_AC, mon.ac + 1);
          mon.attackBonus = (mon.attackBonus ?? 4) + 2;
          mon.damageBonus = (mon.damageBonus ?? 1) + 2;
        }
      }
      run.blockLoot.rarityBoost = (run.blockLoot.rarityBoost ?? 0) + 1;
      world.pendingSounds.push('storm');
      feedbackMsg = `Fúria do Guardião enfureceu os inimigos (+1 degrau de raridade no saque)!`;
      break;
    }
  }

  const divineVfxByFx: Record<DungeonDivinePowerSpec['fxKind'], { vfx: DungeonVfxKind; floatText: string; color: string }> = {
    heal: { vfx: 'divine_heal', floatText: 'Luz Curativa!', color: '#4ADE80' },
    valor: { vfx: 'divine_valor', floatText: 'Valor +2!', color: '#FDE047' },
    refuge: { vfx: 'divine_refuge', floatText: 'Refúgio!', color: '#FDBA74' },
    ambush: { vfx: 'divine_ambush', floatText: 'Emboscada!', color: '#A5B4FC' },
    curse: { vfx: 'divine_curse', floatText: 'Maldição!', color: '#D8B4FE' },
    fury: { vfx: 'divine_fury', floatText: 'Fúria!', color: '#FCA5A5' },
  };
  const divineFxMeta = divineVfxByFx[spec.fxKind];

  emitDungeonRoomMilestone(run, feedbackMsg, 'divine', {
    vfxKind: divineFxMeta.vfx,
    floatText: divineFxMeta.floatText,
    floatColor: divineFxMeta.color,
    nowMs,
  });

  options?.emitEvent?.('divine', `${spec.name} atuou no Andar ${run.floor} ${themeSpec.prepositionName}.`, {
    dungeonId: run.dungeonId,
    x: dungeon?.x ?? world.map.width * 0.5,
    y: dungeon?.y ?? world.map.height * 0.5,
  });

  return {
    ok: true,
    powerId,
    category: spec.category,
    faithSpent: cost,
    fxKind: spec.fxKind,
    message: feedbackMsg,
  };
}

