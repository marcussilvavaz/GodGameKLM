import {
  type Agent,
  type BanditCamp,
  type GoblinCamp,
  type NemesisDeed,
  type NemesisProfile,
  type NemesisStrengthId,
  type NemesisWeaknessId,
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
  applyAgentHpDelta,
  computeAgentArmorClass,
  computeAgentMaxHp,
  getAgentDamageReduction,
  getAgentEquipmentDefense,
  getStatModifier,
  isEquipmentSlotIntact,
  resolveAttackRoll,
  syncAgentHealthPct,
} from './combat';

export const NEMESIS_MAX_PER_SPECIES = 4;
export const NEMESIS_MAX_PER_CAMP = 2;
export const NEMESIS_MAX_DEEDS = 5;
export const NEMESIS_CHEATED_DEATH_CHANCE = 0.23;
export const NEMESIS_RECENT_DEAD_RETENTION_DAYS = 12;
export const NEMESIS_RECENT_DEAD_CAP = 6;
export const NEMESIS_CHALLENGE_COOLDOWN_DAYS = 4;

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

export function getNemesisSpeedMultiplier(agent: Pick<Agent, 'nemesis'>): number {
  return agent.nemesis?.strength === 'fleet_footed' ? 1.18 : 1.0;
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
  }

  // --- Fortes e fraquezas do DEFENSOR ---
  if (defenderNem) {
    if (defenderNem.strength === 'iron_skin') {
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

export function canPromoteToNemesis(world: WorldState, agent: Agent): boolean {
  if (!agent.alive || agent.lifeStage === 'child') return false;
  if (agent.species !== 'goblin' && agent.species !== 'bandit') return false;
  if (agent.nemesis) return true;

  // Teto global rígido por espécie: <= 4 Goblins + <= 4 Bandidos (8 no total)
  if (countAliveNemesesBySpecies(world, agent.species) >= NEMESIS_MAX_PER_SPECIES) {
    return false;
  }

  // Trava local de no máximo 2 Nêmesis por acampamento ativo (foragidos sem acampamento ativo ficam isentos)
  const campId = getAgentCampId(agent);
  if (campId && isAgentCampActive(world, agent)) {
    if (countAliveNemesesInCamp(world, agent.species, campId) >= NEMESIS_MAX_PER_CAMP) {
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
  options?: { notorietyDelta?: number; isKill?: boolean; isGuildEncounter?: boolean }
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
    if (!canPromoteToNemesis(world, agent)) return false;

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
    if (guildParty && guildParty.activeQuestId === quest.id) {
      guildParty.status = 'retreating';
      guildParty.history = [
        ...(guildParty.history ?? []).slice(-11),
        `Dia ${world.time.totalDays}: "${quest.title}" encerrado sem prova (alvo dado como morto).`,
      ];
    }

    emitEvent?.(
      'guild',
      `Sem provas nem corpo, o contrato "${quest.title}" foi encerrado sem recompensa — ${getNemesisDisplayName(nemesisAgent)} foi dado como morto.`,
      { x: nemesisAgent.x, y: nemesisAgent.y }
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

  // 3. Limpeza diária própria de Nêmesis mortos recentes (retém 12 dias, cap rígido de 6 mortos recentes)
  cleanupRecentDeadNemesesDaily(world);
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

