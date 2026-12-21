import type {
  Agent,
  AgentStats,
  ChunkBiomeRegion,
  CivilizedRace,
  HealthConditionKind,
  WorldState,
} from '../types/world';

export type RaceAgentLike = Partial<Pick<Agent, 'race' | 'species'>>;

export interface RaceStatBonuses {
  vig: number;
  agi: number;
  ast: number;
  cor: number;
}

export interface RaceProfile {
  race: CivilizedRace;
  label: string;
  badgeColor: string;
  preferredBiomeThemes: ChunkBiomeRegion['theme'][];
  tradeSpecialty: 'wood' | 'stone' | 'iron' | 'herbs' | 'food';
  bonusDescription: string;
  traitName: string;
  traitSummary: string;
  statBonuses: RaceStatBonuses;
  /** Viés cultural inicial na confiança diplomática ao fundar assentamento (sempre inicia 'neutral') */
  initialTrustBias: number;
  femaleNames: string[];
  maleNames: string[];
  skinTones: string[];
  hairColors: string[];
}

export const RACE_PROFILES: Record<CivilizedRace, RaceProfile> = {
  human: {
    race: 'human',
    label: 'Humano',
    badgeColor: '#E4B588',
    preferredBiomeThemes: ['settled_valley', 'south_coast'],
    tradeSpecialty: 'wood',
    bonusDescription: 'Versatilidade, aprendizado rápido e diplomacia flexível',
    traitName: 'Versatilidade Humana',
    traitSummary: '+1 atributos gerais · +15% XP e promoção rápida · menor atrito diplomático',
    statBonuses: { vig: 1, agi: 1, ast: 1, cor: 1 },
    initialTrustBias: 0,
    femaleNames: ['Alena', 'Bruna', 'Cora', 'Diana', 'Elena', 'Freya', 'Gisela', 'Helena'],
    maleNames: ['Aldo', 'Breno', 'Cedric', 'Dario', 'Edgar', 'Falk', 'Garret', 'Hugo'],
    skinTones: ['#F5D6B8', '#ECC49D', '#D9A574', '#B47A4A', '#7D512D'],
    hairColors: ['#3A2312', '#704822', '#B88B4A', '#8F3418', '#333333'],
  },
  elf: {
    race: 'elf',
    label: 'Elfo',
    badgeColor: '#72B582',
    preferredBiomeThemes: ['whispering_woods'],
    tradeSpecialty: 'herbs',
    bonusDescription: 'Visão no Escuro, maestria no arco e colheita silvestre',
    traitName: 'Visão no Escuro & Graça Élfica',
    traitSummary: '+2 AGI · Visão no Escuro (sem penalidade à noite/subsolo) · +1 Arco · +1 ervas/madeira',
    statBonuses: { vig: 0, agi: 2, ast: 0, cor: 0 },
    initialTrustBias: -10,
    femaleNames: ['Aerin', 'Lariel', 'Morwen', 'Tariel', 'Aredhel', 'Elwing', 'Nimloth', 'Finduilas'],
    maleNames: ['Faelar', 'Eldrin', 'Sylas', 'Celeb', 'Ithil', 'Lindir', 'Voronwe', 'Galdor'],
    skinTones: ['#F7EDE2', '#F0E2D0', '#E5D6C5'],
    hairColors: ['#F2DE8B', '#D9C896', '#735238', '#E6E6E6'],
  },
  dwarf: {
    race: 'dwarf',
    label: 'Anão',
    badgeColor: '#C48D52',
    preferredBiomeThemes: ['northern_mountains', 'rocky_ridges', 'pine_highlands'],
    tradeSpecialty: 'iron',
    bonusDescription: 'Resiliência contra venenos, mineração farta e forja mestra',
    traitName: 'Resiliência Anã',
    traitSummary: '+2 VIG · +HP · metade do dano de veneno/tóxicos · bônus em mineração e forja',
    statBonuses: { vig: 2, agi: 0, ast: 0, cor: 0 },
    initialTrustBias: -10,
    femaleNames: ['Dis', 'Hilda', 'Verna', 'Dagna', 'Bera', 'Torra', 'Kari', 'Thora'],
    maleNames: ['Thorin', 'Gimli', 'Balin', 'Dwalin', 'Bofur', 'Dain', 'Thrain', 'Kili'],
    skinTones: ['#E2B38A', '#D09E74', '#BE8860'],
    hairColors: ['#A64B2A', '#803418', '#4A2E1B', '#8C8C8C', '#261B14'],
  },
  orc: {
    race: 'orc',
    label: 'Orc',
    badgeColor: '#87A96B',
    preferredBiomeThemes: ['beast_plains', 'sunken_marshes'],
    tradeSpecialty: 'stone',
    bonusDescription: 'Vigor Implacável, fúria corpo a corpo e carga ampliada',
    traitName: 'Vigor Implacável',
    traitSummary: '+2 VIG · +2 dano corpo a corpo · fica a 1 HP 1×/descanso · +2 bolsa e caça',
    statBonuses: { vig: 2, agi: 0, ast: 0, cor: 0 },
    initialTrustBias: -15,
    femaleNames: ['Draka', 'Valka', 'Gashna', 'Brakka', 'Azka', 'Morka', 'Raza', 'Ugra'],
    maleNames: ['Grom', 'Garrosh', 'Throm', 'Mogor', 'Kragh', 'Nazg', 'Urzog', 'Borg'],
    skinTones: ['#7A9A64', '#85A66E', '#6E8A5A'],
    hairColors: ['#1C1C1C', '#2B1F17', '#3D3128'],
  },
};

export function getAgentRace(agent?: RaceAgentLike | null): CivilizedRace {
  if (!agent) return 'human';
  return agent.race ?? 'human';
}

export function getRaceProfile(race?: CivilizedRace | null): RaceProfile {
  if (!race || !(race in RACE_PROFILES)) return RACE_PROFILES.human;
  return RACE_PROFILES[race];
}

export function getRaceLabel(race?: CivilizedRace | null): string {
  return getRaceProfile(race).label;
}

export function getRaceStatBonuses(race?: CivilizedRace | null): RaceStatBonuses {
  return getRaceProfile(race).statBonuses;
}

export function hasDarkvision(agent?: RaceAgentLike | null): boolean {
  if (!agent || (agent.species && agent.species !== 'human')) return false;
  const r = getAgentRace(agent);
  return r === 'elf' || r === 'dwarf' || r === 'orc';
}

/**
 * Modificador de Visão no Escuro em combate noturno ou no subsolo:
 * - Elfos possuem Visão no Escuro aguda: zero penalidade na escuridão e +1 precisão tática com arco/luta no escuro.
 * - Demais raças com Visão no Escuro não sofrem penalidade de escuridão (`0`).
 * - Humanos sem fonte de luz sofrem penalidade leve (`-1`) em escuridão profunda (noite longe da fogueira ou subsolo).
 */
export function getDarknessCombatAttackDelta(
  attacker: RaceAgentLike,
  isDarkContext: boolean
): number {
  if (!isDarkContext) return 0;
  if (attacker.species && attacker.species !== 'human') return 0;
  const r = getAgentRace(attacker);
  if (r === 'elf') return 1;
  if (r === 'dwarf' || r === 'orc') return 0;
  return -1;
}

export function hasDwarvenResilience(agent?: RaceAgentLike | null): boolean {
  if (!agent || (agent.species && agent.species !== 'human')) return false;
  return getAgentRace(agent) === 'dwarf';
}

/**
 * Reduz dano venenoso/tóxico pela metade (mín. 1) para Anões (Resiliência Anã).
 */
export function applyPoisonOrToxicResistance(
  defender: RaceAgentLike,
  rawDamage: number
): number {
  if (rawDamage <= 0) return 0;
  if (!hasDwarvenResilience(defender)) return rawDamage;
  return Math.max(1, Math.floor(rawDamage * 0.5));
}

export function getDiseaseSusceptibilityMultiplier(
  agent: RaceAgentLike,
  _kind: HealthConditionKind
): number {
  return hasDwarvenResilience(agent) ? 0.5 : 1.0;
}

export function getRaceXpMultiplier(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 1.0;
  return getAgentRace(agent) === 'human' ? 1.15 : 1.0;
}

export function getRaceBowAttackBonus(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'elf' ? 1 : 0;
}

export function getRaceBowDamageBonus(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'elf' ? 1 : 0;
}

export function getRaceMeleeDamageBonus(
  agent?: RaceAgentLike | null,
  isMelee = true
): number {
  if (!isMelee || !agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'orc' ? 2 : 0;
}

export function getRaceCarryBonus(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'orc' ? 2 : 0;
}

export function getRaceMaxHpBonus(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'dwarf' ? 2 : 0;
}

export function getRaceGatherBonus(
  agent: RaceAgentLike | null | undefined,
  activity: 'herbs' | 'wood' | 'mining' | 'hunting'
): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  const r = getAgentRace(agent);
  if (r === 'elf' && (activity === 'herbs' || activity === 'wood')) return 1;
  if (r === 'dwarf' && activity === 'mining') return 1;
  if (r === 'orc' && activity === 'hunting') return 1;
  return 0;
}

export function getRaceForgeSpeedMultiplier(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 1.0;
  return getAgentRace(agent) === 'dwarf' ? 1.25 : 1.0;
}

export function getRaceForgeRarityBonus(agent?: RaceAgentLike | null): number {
  if (!agent || (agent.species && agent.species !== 'human')) return 0;
  return getAgentRace(agent) === 'dwarf' ? 0.1 : 0;
}

/**
 * Traço D&D Orc: Vigor Implacável (Relentless Endurance).
 * 1× por descanso, se cairia a <= 0 HP sem estar inconsciente, permanece em 1 HP!
 */
export function tryTriggerRelentlessEndurance(
  agent: Agent,
  world: WorldState,
  lowPopProtected = false
): boolean {
  if (
    !agent.alive ||
    agent.species !== 'human' ||
    agent.unconscious ||
    lowPopProtected ||
    getAgentRace(agent) !== 'orc' ||
    agent.relentlessEnduranceUsed
  ) {
    return false;
  }

  agent.relentlessEnduranceUsed = true;
  agent.hp = 1;
  agent.needs.health = Math.max(1, Math.round((1 / Math.max(1, agent.maxHp)) * 100));

  if (world.pendingCombatTexts) {
    world.pendingCombatTexts.push({
      id: world.nextId++,
      x: agent.x,
      y: agent.y - 40,
      text: '1 HP! Implacável!',
      outcome: 'crit',
      targetAgentId: agent.id,
    });
    if (world.pendingCombatTexts.length > 24) {
      world.pendingCombatTexts.splice(0, world.pendingCombatTexts.length - 24);
    }
  }

  if (world.pendingEffects) {
    world.pendingEffects.push({
      kind: 'mastery_glow',
      x: agent.x,
      y: agent.y - 24,
    });
    if (world.pendingEffects.length > 60) {
      world.pendingEffects.splice(0, world.pendingEffects.length - 60);
    }
  }

  return true;
}

export function resetRelentlessEndurance(agent: Agent): void {
  if (agent.relentlessEnduranceUsed) {
    agent.relentlessEnduranceUsed = false;
  }
}

export function getInitialCulturalTrust(raceA?: CivilizedRace | null, raceB?: CivilizedRace | null): number {
  const a = raceA ?? 'human';
  const b = raceB ?? 'human';
  if (a === b) return 10;
  const biasA = getRaceProfile(a).initialTrustBias;
  const biasB = getRaceProfile(b).initialTrustBias;
  return Math.min(biasA, biasB);
}

export function getRaceBorderTensionCost(raceA?: CivilizedRace | null, raceB?: CivilizedRace | null): number {
  const a = raceA ?? 'human';
  const b = raceB ?? 'human';
  if (a === 'human' || b === 'human') return 0;
  return 1;
}

export function applyRacialStatBonuses(stats: AgentStats, race?: CivilizedRace | null): AgentStats {
  const b = getRaceStatBonuses(race);
  const clamp = (v: number) => Math.max(1, Math.min(10, Math.round(v)));
  return {
    vig: clamp(stats.vig + b.vig),
    agi: clamp(stats.agi + b.agi),
    ast: clamp(stats.ast + b.ast),
    cor: clamp(stats.cor + b.cor),
  };
}

export function removeRacialStatBonuses(stats: AgentStats, race?: CivilizedRace | null): AgentStats {
  const b = getRaceStatBonuses(race);
  const clamp = (v: number) => Math.max(1, Math.min(10, Math.round(v)));
  return {
    vig: clamp(stats.vig - b.vig),
    agi: clamp(stats.agi - b.agi),
    ast: clamp(stats.ast - b.ast),
    cor: clamp(stats.cor - b.cor),
  };
}

/**
 * Longevidade racial coerente:
 * - Humano preserva exatamente `76 + rng() * 14` (sem alteração de RNG/baseline)
 * - Elfo vive muito mais (`115..140`), Anão é longevo (`92..110`), Orc tem vida mais curta (`56..70`)
 */
export function rollRaceMaxAge(race: CivilizedRace | null | undefined, rng: () => number): number {
  switch (race) {
    case 'elf':
      return 115 + rng() * 25;
    case 'dwarf':
      return 92 + rng() * 18;
    case 'orc':
      return 56 + rng() * 14;
    case 'human':
    default:
      return 76 + rng() * 14;
  }
}
