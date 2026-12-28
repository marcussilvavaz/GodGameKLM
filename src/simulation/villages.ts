import { getChunkKeyFromPoint } from '../types/world';
import type { MapGridSource } from '../types/world';
import type {
  Agent,
  AgentAppearance,
  AgentGender,
  BasePersonality,
  CivilizedRace,
  FarmPlot,
  LifeStage,
  ResourceNode,
  Structure,
  Vec2,
  Village,
  WorldMapData,
  WorldState,
  WorldTime,
} from '../types/world';
import { createRng, isBridgeActive, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import { createDefaultAgentPersistenceFields, createDefaultBag } from './inventory';
import {
  recordBackstageAttachment,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  buildVisibleTraits,
  ELDER_HAIR_COLORS,
  FEMALE_HAIR_STYLES,
  HAIR_COLORS,
  inheritAppearance,
  inheritPersonalityAndTraits,
  MALE_HAIR_STYLES,
  rollFounderPersonality,
  SKIN_TONES,
  TUNIC_PALETTES,
} from './traits';
import {
  computeAgentMaxHp,
  inheritAgentStats,
  rollAgentStats,
} from './combat';
import { createDefaultEquipment, FOUNDER_STARTING_COINS } from './economy';
import { getRaceProfile, rollRaceMaxAge } from './races';

export const HUT_WOOD_COST = 14;
export const HOUSE_WOOD_COST = 18;
export const UPGRADE_WOOD_COST = 14;
export const HOUSE_STONE_UPGRADE_WOOD_COST = 24;
export const HUT_CAPACITY = 3;
export const HOUSE_CAPACITY = 4;
export const STONE_HOUSE_CAPACITY = 5;
export const MAX_VILLAGE_HOUSES = 8;
export const FOUNDER_COUNT = 5;
export const MAX_VILLAGE_HISTORY = 16;
export const MAX_HISTORY_LINE_CHARS = 120;

const LEGACY_RACE_LABEL: Record<CivilizedRace, string> = {
  human: 'Humanos',
  elf: 'Elfos',
  dwarf: 'Anões',
  orc: 'Orcs',
};

/**
 * Sintetiza deterministicamente a entrada inicial [0] do Diário do Reino (sem consumir RNG).
 */
export function buildLegacyVillageFoundingEntry(
  village: Pick<Village, 'name' | 'foundedYear' | 'settlementOrigin' | 'race' | 'parentVillageId'>,
  parentVillageName?: string | null
): string {
  const year = Math.max(1, Math.floor(village.foundedYear ?? 1));
  let line: string;
  if (village.settlementOrigin === 'split' || village.parentVillageId) {
    line = parentVillageName
      ? `Ano ${year}: Fundação de ${village.name} por cisão de ${parentVillageName}.`
      : `Ano ${year}: Fundação de ${village.name} por cisão orgânica.`;
  } else if (
    village.settlementOrigin === 'racial' ||
    (village.race && village.race !== 'human')
  ) {
    const raceLabel = LEGACY_RACE_LABEL[village.race ?? 'human'] ?? 'Povo Livre';
    line = `Ano ${year}: Fundação de ${village.name} (${raceLabel}).`;
  } else {
    line = `Ano ${year}: Fundação de ${village.name}.`;
  }
  return line.slice(0, MAX_HISTORY_LINE_CHARS);
}

/**
 * Registra um marco cívico/político no Diário do Reino (`village.history`):
 * - Teto FIFO de `MAX_VILLAGE_HISTORY` (16), preservando sempre o índice `[0]` de fundação.
 * - Deduplicação consecutiva de linha idêntica e truncamento em `<= 120` chars.
 */
export function pushVillageHistory(
  village: Village | undefined | null,
  text: string
): void {
  if (!village) return;
  const clean = text.trim().slice(0, MAX_HISTORY_LINE_CHARS);
  if (!clean) return;
  if (!Array.isArray(village.history)) {
    village.history = [];
  }
  if (village.history[village.history.length - 1] === clean) return;
  village.history.push(clean);
  if (village.history.length > MAX_VILLAGE_HISTORY) {
    const first = village.history[0];
    village.history = [
      first,
      ...village.history.slice(village.history.length - (MAX_VILLAGE_HISTORY - 1)),
    ];
  }
  recordBackstageAttachment('village.history', clean, { villageId: village.id });
}

const VILLAGE_NAMES = [
  'Aldeia da Clareira',
  'Vila do Sol Nascente',
  'Recanto dos Pinheiros',
  'Povoado da Margem',
  'Aldeia do Carvalho',
];

export const FEMALE_HUMAN_NAMES = [
  'Clara',
  'Helena',
  'Sofia',
  'Lívia',
  'Aurora',
  'Beatriz',
  'Inês',
  'Mariana',
  'Cecília',
  'Olívia',
  'Diana',
  'Joana',
  'Teresa',
  'Mafalda',
  'Branca',
  'Leonor',
  'Catarina',
  'Mécia',
  'Constança',
  'Guiomar',
  'Aldonça',
  'Urraca',
  'Isabel',
  'Berengária',
];

export const MALE_HUMAN_NAMES = [
  'Mateus',
  'Bento',
  'Arthur',
  'Caio',
  'Vicente',
  'Tomás',
  'Rafael',
  'Henrique',
  'Gabriel',
  'Lourenço',
  'Estêvão',
  'Martim',
  'Afonso',
  'Brás',
  'Dinis',
  'Gil',
  'Nuno',
  'Sancho',
  'Rodrigo',
  'Fernão',
  'Gonçalo',
  'Pedro',
  'Simão',
  'Vasco',
];

export const HUMAN_NAMES = [...FEMALE_HUMAN_NAMES, ...MALE_HUMAN_NAMES];

const ROOF_COLORS = ['#C69750', '#B68845', '#BE7541', '#B3874A', '#B46A3C'];
const WOOD_TONES = ['#B28256', '#A5754B', '#BD8E61', '#976A43'];

export function getLifeStage(age: number): LifeStage {
  if (age < 8) return 'child';
  if (age < 14) return 'youth';
  if (age < 60) return 'adult';
  return 'elder';
}

/**
 * Gancho leve da Fase 5: resolve a vila dona do agente por `villageId` (com fallback por proximidade).
 */
export function getAgentVillage(
  world: Pick<WorldState, 'villages'>,
  agent?: Partial<Pick<Agent, 'villageId' | 'x' | 'y' | 'isUnsettled'>> | null
): Village | undefined {
  if (agent && (agent.isUnsettled || agent.villageId === '')) return undefined;
  const villages = world.villages;
  if (!villages || villages.length === 0) return undefined;
  if (agent?.villageId) {
    const direct = villages.find((v) => v.id === agent.villageId);
    if (direct) return direct;
  }
  if (
    agent &&
    typeof agent.x === 'number' &&
    typeof agent.y === 'number' &&
    Number.isFinite(agent.x) &&
    Number.isFinite(agent.y) &&
    villages.length > 1
  ) {
    let best = villages[0];
    let bestDist = Math.hypot(agent.x - best.centerX, agent.y - best.centerY);
    for (let i = 1; i < villages.length; i++) {
      const d = Math.hypot(agent.x - villages[i].centerX, agent.y - villages[i].centerY);
      if (d < bestDist) {
        best = villages[i];
        bestDist = d;
      }
    }
    return best;
  }
  return villages[0];
}

/**
 * Converte coordenadas do mundo na chave de chunk (`"col,row"`), respeitando a grade dinâmica do mapa.
 */
export function getChunkKeyFromPosition(
  x: number,
  y: number,
  map?: MapGridSource | null
): string {
  return getChunkKeyFromPoint(map, x, y);
}

/**
 * Ponto exato da porta da cabana/casa (usado para trilhas de terra batida e entrada real ao dormir).
 */
export function getHouseDoorPosition(structure: Pick<Structure, 'x' | 'y' | 'level'>): Vec2 {
  if (structure.level === 1) {
    return { x: structure.x - 16, y: structure.y + 18 };
  }
  if (structure.level >= 3) {
    return { x: structure.x - 18, y: structure.y + 24 };
  }
  return { x: structure.x - 22, y: structure.y + 22 };
}

export function createAppearance(
  rng: () => number,
  lifeStage: LifeStage,
  gender: AgentGender = 'male'
): AgentAppearance {
  const skinTone = SKIN_TONES[Math.floor(rng() * SKIN_TONES.length)];
  const originalHairColor = HAIR_COLORS[Math.floor(rng() * HAIR_COLORS.length)];
  const hairColor =
    lifeStage === 'elder'
      ? ELDER_HAIR_COLORS[Math.floor(rng() * ELDER_HAIR_COLORS.length)]
      : originalHairColor;
  const tunic = TUNIC_PALETTES[Math.floor(rng() * TUNIC_PALETTES.length)];
  const pool = gender === 'female' ? FEMALE_HAIR_STYLES : MALE_HAIR_STYLES;
  const hairStyle = pool[Math.floor(rng() * pool.length)];
  const outfitDetails: AgentAppearance['outfitDetail'][] =
    lifeStage === 'elder'
      ? ['shawl', 'vest', 'belt']
      : lifeStage === 'child' || lifeStage === 'youth'
        ? ['belt', 'apron']
        : ['vest', 'apron', 'belt', 'shawl'];

  // Barba permitida apenas para homens adultos e idosos (mulheres, crianças e jovens sempre 'none')
  const canHaveBeard = gender === 'male' && lifeStage !== 'child' && lifeStage !== 'youth';
  const beardStyle: AgentAppearance['beardStyle'] = canHaveBeard
    ? rollAdultBeardStyle(hairStyle, rng)
    : 'none';

  return {
    skinTone,
    hairColor,
    originalHairColor,
    tunicColor: tunic.main,
    tunicAccent: tunic.accent,
    hairStyle,
    beardStyle,
    outfitDetail: outfitDetails[Math.floor(rng() * outfitDetails.length)],
  };
}

export function rollAdultBeardStyle(
  hairStyle: AgentAppearance['hairStyle'],
  rng: () => number
): AgentAppearance['beardStyle'] {
  const beardChance =
    hairStyle === 'short' || hairStyle === 'curly' || hairStyle === 'male_spiky'
      ? 0.52
      : hairStyle === 'male_swept' || hairStyle === 'male_undercut'
        ? 0.38
        : 0.15;
  return rng() < beardChance ? 'short' : 'none';
}

export interface InitialVillageBundle {
  village: Village;
  structures: Structure[];
  agents: Agent[];
  nextId: number;
}

/**
 * Era Primitiva: cria o Bando Fundador de 5 humanos (todos Sobreviventes no Dia 1)
 * com Personalidades Base variadas (garantindo ao menos 1 Curioso e 1 Sociável),
 * equilíbrio de gênero (2 homens e 3 mulheres, com os 2 adultos centrais de gêneros opostos)
 * e ~10% de chance de Afinidade Mágica por fundador.
 */
export function createInitialVillage(
  seed: number,
  center: { x: number; y: number },
  startingNextId: number,
  map?: MapGridSource | null
): InitialVillageBundle {
  const rng = createRng(seed ^ 0x517cc1b7);
  let nextId = startingNextId;

  const villageId = `vil_${nextId++}`;
  const villageName = VILLAGE_NAMES[Math.floor(rng() * VILLAGE_NAMES.length)];

  const village: Village = {
    id: villageId,
    name: villageName,
    centerX: center.x,
    centerY: center.y,
    food: 10,
    wood: 4,
    pelts: 0,
    nextHouseNumber: 1,
    race: 'human',
    settlementOrigin: 'founding',
    parentVillageId: null,
    foundedYear: 1,
    foundedDay: 1,
    influence: 0,
    claimedChunks: [getChunkKeyFromPosition(center.x, center.y, map)],
    history: [`Ano 1: Fundação de ${villageName}.`],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: 2,
      rulingFocus: 'balanced',
    },
  };

  const shuffledFemales = [...FEMALE_HUMAN_NAMES];
  for (let i = shuffledFemales.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffledFemales[i], shuffledFemales[j]] = [shuffledFemales[j], shuffledFemales[i]];
  }

  const shuffledMales = [...MALE_HUMAN_NAMES];
  for (let i = shuffledMales.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [shuffledMales[i], shuffledMales[j]] = [shuffledMales[j], shuffledMales[i]];
  }

  const founderAges = [6, 24, 27, 34, 61];
  const founderGenders: AgentGender[] = ['female', 'male', 'female', 'male', 'female'];
  let femaleIdx = 0;
  let maleIdx = 0;

  const presetPersonalities: Array<BasePersonality | undefined> = [
    undefined,
    'Curioso',
    'Sociável',
    'Ambicioso',
    undefined,
  ];
  const agents: Agent[] = [];

  for (let i = 0; i < FOUNDER_COUNT; i++) {
    const gender = founderGenders[i];
    const name = gender === 'female' ? shuffledFemales[femaleIdx++] : shuffledMales[maleIdx++];
    const age = founderAges[i] + rng() * 1.6;
    const lifeStage = getLifeStage(age);
    const angle = (i / FOUNDER_COUNT) * Math.PI * 2 + 0.35;
    const radius = 36 + rng() * 36;
    const x = center.x + Math.cos(angle) * radius;
    const y = center.y + Math.sin(angle) * radius * 0.72;

    const { personality, innateTraits } = rollFounderPersonality(
      rng,
      presetPersonalities[i],
      0.1
    );
    // Evita bloquear o 1º casal orgânico com choque imediato Generoso vs Ganancioso entre os 2 adultos centrais
    if (i === 2 && agents[1]) {
      const f1Generous = agents[1].innateTraits.includes('Generoso');
      const f1Greedy = agents[1].innateTraits.includes('Ganancioso');
      if (f1Generous && innateTraits.includes('Ganancioso')) {
        const idx = innateTraits.indexOf('Ganancioso');
        innateTraits.splice(idx, 1);
      } else if (f1Greedy && innateTraits.includes('Generoso')) {
        const idx = innateTraits.indexOf('Generoso');
        innateTraits.splice(idx, 1);
      }
    }
    const visibleTraits = buildVisibleTraits(personality, innateTraits, []);
    const agentId = `agt_${nextId++}`;
    const stats = rollAgentStats(personality, innateTraits, lifeStage, rng, 'human');
    const maxHp = computeAgentMaxHp({ stats, level: 1, innateTraits, lifeStage, race: 'human' });
    const initialHealthPct = 96 + rng() * 4;
    const hp = (initialHealthPct / 100) * maxHp;

    agents.push({
      ...createDefaultAgentPersistenceFields(),
      id: agentId,
      name,
      gender,
      species: 'human',
      race: 'human',
      isProtagonist: false,
      traits: visibleTraits,
      personality,
      innateTraits,
      acquiredTraits: [],
      profession: 'Sobrevivente',
      mastery: 'Aprendiz',
      masteryXp: 0,
      careerHistory: ['Sobrevivente'],
      tasksCompleted: 0,
      villageId,
      councilRole: null,
      homeId: null,
      isInsideHouse: false,
      age,
      lifeStage,
      maxAge: 76 + rng() * 14,
      alive: true,

      clanId: null,
      parents: null,
      partnerId: null,
      childrenIds: [],
      relationships: {},
      fertilityCooldown: 0,

      thought: 'Chegando à clareira ensolarada com o bando fundador.',
      speech: null,
      speechCooldown: 2 + rng() * 6,
      diary: [
        {
          id: `dia_${agentId}_1_0`,
          day: 1,
          year: 1,
          season: 'Primavera',
          category: 'milestone',
          text: `Chegou ao vale com o bando fundador de ${villageName}.`,
        },
      ],

      x,
      y,
      vx: 0,
      vy: 0,
      facing: Math.cos(angle) >= 0 ? -1 : 1,
      walkPhase: rng() * Math.PI * 2,
      actionProgress: 0,

      stats,
      level: 1,
      xp: 0,
      hp,
      maxHp,
      combatCooldown: 0,
      carryingMeat: false,

      coins: lifeStage === 'child' || lifeStage === 'youth' ? 0 : FOUNDER_STARTING_COINS,
      carryingPelts: 0,
      equipment: createDefaultEquipment('Sobrevivente', lifeStage),
      bag: createDefaultBag(),

      needs: {
        hunger: 16 + rng() * 20,
        energy: 78 + rng() * 20,
        health: initialHealthPct,
      },
      action: 'wandering',
      actionLabel: 'Observando a clareira',
      heldItem: 'none',
      targetPos: null,
      targetId: null,
      carryingFood: 0,
      carryingWood: 0,
      actionTimer: 0.5 + rng() * 1.2,
      thoughtCooldown: rng() * 0.6,

      appearance: createAppearance(rng, lifeStage, gender),
    });
  }

  // Fundadores já construíram familiaridade na travessia até o vale (ritmo fluido de casais nos dias 2–4)
  for (let i = 0; i < agents.length; i++) {
    for (let j = i + 1; j < agents.length; j++) {
      const bothAdults = agents[i].lifeStage === 'adult' && agents[j].lifeStage === 'adult';
      const baseAff = (bothAdults ? 20 : 14) + Math.floor(rng() * 10);
      agents[i].relationships[agents[j].id] = {
        targetId: agents[j].id,
        affinity: baseAff,
        relation: 'stranger',
      };
      agents[j].relationships[agents[i].id] = {
        targetId: agents[i].id,
        affinity: baseAff,
        relation: 'stranger',
      };
    }
  }

  return {
    village,
    structures: [],
    agents,
    nextId,
  };
}

export interface NewbornGeneticsOptions {
  gender?: AgentGender;
  father?: Agent;
  mother?: Agent;
  time?: Pick<WorldTime, 'totalDays' | 'year' | 'season'>;
  race?: CivilizedRace;
}

export function createNewbornAgent(
  id: string,
  villageId: string,
  homeId: string | null,
  x: number,
  y: number,
  existingNames: Set<string>,
  rng: () => number,
  options?: NewbornGeneticsOptions
): Agent {
  const father = options?.father;
  const mother = options?.mother;
  const race: CivilizedRace = options?.race ?? father?.race ?? mother?.race ?? 'human';

  const gender: AgentGender = options?.gender ?? (rng() < 0.5 ? 'male' : 'female');
  const raceProfile = race !== 'human' ? getRaceProfile(race) : null;
  const poolBase = raceProfile
    ? gender === 'female'
      ? raceProfile.femaleNames
      : raceProfile.maleNames
    : gender === 'female'
      ? FEMALE_HUMAN_NAMES
      : MALE_HUMAN_NAMES;
  const available = poolBase.filter((n) => !existingNames.has(n));
  const pool = available.length > 0 ? available : poolBase;
  const name = pool[Math.floor(rng() * pool.length)];

  const { personality, innateTraits } =
    father && mother
      ? inheritPersonalityAndTraits(father, mother, rng)
      : rollFounderPersonality(rng, undefined, 0.1);

  const appearance =
    father && mother
      ? inheritAppearance(father, mother, rng, 'child', gender)
      : createAppearance(rng, 'child', gender);
  if ((!father || !mother) && raceProfile) {
    appearance.skinTone = raceProfile.skinTones[Math.floor(rng() * raceProfile.skinTones.length)];
    appearance.hairColor = raceProfile.hairColors[Math.floor(rng() * raceProfile.hairColors.length)];
    appearance.originalHairColor = appearance.hairColor;
  }

  const birthDay = options?.time?.totalDays ?? 1;
  const birthYear = options?.time?.year ?? 1;
  const birthSeason = options?.time?.season ?? 'Primavera';
  const birthText =
    father && mother
      ? `Nasceu na aldeia, filho de ${father.name} e ${mother.name}.`
      : 'Nasceu na aldeia sob o calor da comunidade.';

  const stats = inheritAgentStats(father, mother, personality, innateTraits, 'child', rng, race);
  const maxHp = computeAgentMaxHp({ stats, level: 1, innateTraits, lifeStage: 'child', race });

  return {
    ...createDefaultAgentPersistenceFields(),
    id,
    name,
    gender,
    species: 'human',
    race,
    isProtagonist: false,
    traits: buildVisibleTraits(personality, innateTraits, []),
    personality,
    innateTraits,
    acquiredTraits: [],
    profession: 'Sobrevivente',
    mastery: 'Aprendiz',
    masteryXp: 0,
    careerHistory: ['Sobrevivente'],
    tasksCompleted: 0,
    villageId,
    councilRole: null,
    homeId,
    isInsideHouse: false,
    age: 3,
    lifeStage: 'child',
    maxAge: rollRaceMaxAge(race, rng),
    alive: true,

    clanId: null,
    parents: father && mother ? [father.id, mother.id] : null,
    partnerId: null,
    childrenIds: [],
    relationships: {},
    fertilityCooldown: 0,

    thought: 'Descobrindo a aldeia com olhos cheios de curiosidade.',
    speech: null,
    speechCooldown: 4 + rng() * 6,
    diary: [
      {
        id: `dia_${id}_birth`,
        day: birthDay,
        year: birthYear,
        season: birthSeason,
        category: 'birth',
        text: birthText,
      },
    ],

    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    actionProgress: 0,
    stats,
    level: 1,
    xp: 0,
    hp: maxHp,
    maxHp,
    combatCooldown: 0,
    carryingMeat: false,
    coins: 0,
    carryingPelts: 0,
    equipment: createDefaultEquipment('Sobrevivente', 'child'),
    bag: createDefaultBag(),
    needs: {
      hunger: 15,
      energy: 95,
      health: 100,
    },
    action: 'wandering',
    actionLabel: 'Brincando perto de casa',
    heldItem: 'none',
    targetPos: null,
    targetId: null,
    carryingFood: 0,
    carryingWood: 0,
    actionTimer: 1.5,
    thoughtCooldown: 0.5,
    appearance,
  };
}

/**
 * Encontra um lote espaçoso ao redor da fogueira para casas em escala natural (~2.8x altura do habitante),
 * garantindo espaço para cercas, hortinhas e trilhas orgânicas sem sobreposição.
 */
export function findNextHouseSite(
  village: Village,
  structures: Structure[],
  resources: ResourceNode[],
  map: WorldMapData,
  rng: () => number,
  farmPlots: FarmPlot[] = []
): { x: number; y: number } | null {
  const isValidHouseSpot = (x: number, y: number, waterPad: number): boolean => {
    if (x < 135 || x > map.width - 135) return false;
    if (y < MOUNTAIN_BAND_Y + 105 || y > map.height - 135) return false;
    if (isPointInWater(x, y, map, waterPad)) return false;
    if (isBridgeActive(map.bridge) && Math.hypot(x - map.bridge.x, y - map.bridge.y) < 135) return false;
    if (overlapsBuiltObjects(x, y, 'house', structures, farmPlots)) return false;
    return true;
  };

  // Passos 1 e 2 (preferenciais): busca lote 100% livre de obstáculos naturais e de objetos construídos
  const cleanPasses = [
    { rings: [215, 295, 385, 475, 565], waterPad: 92 },
    { rings: [215, 295, 385, 475, 565, 650, 735], waterPad: 68 },
  ];

  for (const pass of cleanPasses) {
    for (const radius of pass.rings) {
      const candidates: Array<{ x: number; y: number }> = [];
      const slots = 16;
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.2;
        const x = village.centerX + Math.cos(angle) * radius;
        const y = village.centerY + Math.sin(angle) * radius * 0.78;
        if (!isValidHouseSpot(x, y, pass.waterPad)) continue;

        const obs = evaluateNaturalObstacles(x, y, 'house', resources, map.decor);
        if (obs.count === 0) {
          candidates.push({ x, y });
        }
      }
      if (candidates.length > 0) {
        return candidates[Math.floor(rng() * candidates.length)];
      }
    }
  }

  // Passo 3 (fallback): sem lote limpo, escolhe o melhor terreno sem sobreposição construída
  // e com menor custo de limpeza (o chamador executará clearNaturalObstaclesInFootprint)
  let best: { x: number; y: number; costScore: number; dist: number } | null = null;
  const fallbackRings = [215, 295, 385, 475, 565, 650, 735];
  const slots = 16;
  for (const radius of fallbackRings) {
    for (let i = 0; i < slots; i++) {
      const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.14;
      const x = village.centerX + Math.cos(angle) * radius;
      const y = village.centerY + Math.sin(angle) * radius * 0.78;
      if (!isValidHouseSpot(x, y, 68)) continue;

      const obs = evaluateNaturalObstacles(x, y, 'house', resources, map.decor);
      const dist = Math.hypot(x - village.centerX, y - village.centerY);
      if (
        !best ||
        obs.costScore < best.costScore ||
        (obs.costScore === best.costScore && dist < best.dist)
      ) {
        best = { x, y, costScore: obs.costScore, dist };
      }
    }
  }

  return best ? { x: best.x, y: best.y } : null;
}

export function pickHouseStyle(index: number): { roofColor: string; woodTone: string } {
  return {
    roofColor: ROOF_COLORS[index % ROOF_COLORS.length],
    woodTone: WOOD_TONES[index % WOOD_TONES.length],
  };
}

const DIVINE_FOUNDED_VILLAGE_NAMES: Record<CivilizedRace, string[]> = {
  human: [
    'Aldeia da Alvorada',
    'Vila do Horizonte',
    'Recanto da Esperança',
    'Povoado da Clareira',
    'Porto da Colina',
    'Vila Nova do Sul',
  ],
  elf: [
    'Bosque de Prata',
    'Clareira das Brumas',
    'Refúgio Silvestre',
    'Santuário das Folhas',
    'Vale do Orvalho',
  ],
  dwarf: [
    'Fortaleza de Ferro',
    'Forja Ancestral',
    'Pico Cinzento',
    'Salão da Bigorna',
    'Bastilha de Granito',
  ],
  orc: [
    'Acampamento Presa Negra',
    'Fronteira Selvagem',
    'Posto do Machado',
    'Reduto do Trovão',
    'Clã da Pedra Bruta',
  ],
};

/**
 * Cria um habitante adulto civilizado invocado diretamente pela mão divina (v0.40.8).
 * Pode nascer já vinculado a uma vila existente (`isUnsettled: false`) ou como
 * habitante provisório sem vila (`villageId: ''`, `isUnsettled: true`).
 */
export function createSummonedCivilizedAgent(
  world: WorldState,
  race: CivilizedRace,
  x: number,
  y: number,
  gender: AgentGender,
  villageId: string,
  isUnsettled: boolean,
  rng: () => number
): Agent {
  const profile = getRaceProfile(race);
  const existingNames = new Set(world.agents.map((a) => a.name));
  const poolBase =
    race === 'human'
      ? gender === 'female'
        ? FEMALE_HUMAN_NAMES
        : MALE_HUMAN_NAMES
      : gender === 'female'
        ? profile.femaleNames
        : profile.maleNames;
  const available = poolBase.filter((n) => !existingNames.has(n));
  const pool = available.length > 0 ? available : poolBase;
  const name = pool[Math.floor(rng() * pool.length)];

  const magicChanceByRace: Record<CivilizedRace, number> = {
    human: 0.1,
    elf: 0.25,
    dwarf: 0.08,
    orc: 0.08,
  };
  const { personality, innateTraits } = rollFounderPersonality(
    rng,
    undefined,
    magicChanceByRace[race]
  );
  const visibleTraits = buildVisibleTraits(personality, innateTraits, []);
  const stats = rollAgentStats(personality, innateTraits, 'adult', rng, race);
  const maxHp = computeAgentMaxHp({
    stats,
    level: 1,
    innateTraits,
    lifeStage: 'adult',
    race,
  });

  const appearance = createAppearance(rng, 'adult', gender);
  if (race !== 'human') {
    appearance.skinTone = profile.skinTones[Math.floor(rng() * profile.skinTones.length)];
    appearance.hairColor = profile.hairColors[Math.floor(rng() * profile.hairColors.length)];
    appearance.originalHairColor = appearance.hairColor;
  }

  const id = `agt_${world.nextId++}`;
  const age = 20 + Math.floor(rng() * 12);

  return {
    ...createDefaultAgentPersistenceFields(),
    id,
    name,
    gender,
    species: 'human',
    race,
    isProtagonist: false,
    isUnsettled: isUnsettled || undefined,
    traits: visibleTraits,
    personality,
    innateTraits,
    acquiredTraits: [],
    profession: 'Sobrevivente',
    mastery: 'Aprendiz',
    masteryXp: 0,
    careerHistory: ['Sobrevivente'],
    tasksCompleted: 0,
    villageId: isUnsettled ? '' : villageId,
    councilRole: null,
    homeId: null,
    isInsideHouse: false,
    age,
    lifeStage: 'adult',
    maxAge: rollRaceMaxAge(race, rng),
    alive: true,

    clanId: null,
    parents: null,
    partnerId: null,
    childrenIds: [],
    relationships: {},
    fertilityCooldown: 0,

    thought: isUnsettled
      ? 'Explorando estas terras ermas em busca de companhia e abrigo.'
      : 'Chegou ao assentamento pronto para ajudar na sobrevivência.',
    speech: null,
    speechCooldown: 4 + rng() * 6,
    diary: [
      {
        id: `dia_${id}_summon`,
        day: world.time.dayOfSeason,
        year: world.time.year,
        season: world.time.season,
        category: 'milestone',
        text: isUnsettled
          ? 'Despertou nos ermos sob o olhar divino, buscando outros de seu povo.'
          : 'Despertou sob o olhar divino e juntou-se ao assentamento próximo.',
      },
    ],

    x: Math.round(x),
    y: Math.round(y),
    vx: 0,
    vy: 0,
    facing: rng() > 0.5 ? 1 : -1,
    walkPhase: rng() * Math.PI * 2,
    actionProgress: 0,
    stats,
    level: 1,
    xp: 0,
    hp: maxHp,
    maxHp,
    combatCooldown: 0,
    carryingMeat: false,
    coins: FOUNDER_STARTING_COINS,
    carryingPelts: 0,
    equipment: createDefaultEquipment('Sobrevivente', 'adult'),
    bag: createDefaultBag(),

    needs: {
      hunger: 14 + rng() * 14,
      energy: 82 + rng() * 16,
      health: 100,
    },
    action: 'wandering',
    actionLabel: isUnsettled ? 'Explorando os ermos' : 'Observando a aldeia',
    heldItem: 'none',
    targetPos: null,
    targetId: null,
    carryingFood: 0,
    carryingWood: 0,
    actionTimer: 0.4 + rng() * 0.8,
    thoughtCooldown: 2 + rng() * 4,

    appearance,
  };
}

/**
 * Funda organicamente uma nova vila a partir de 2 habitantes civilizados da mesma raça
 * invocados próximos entre si longe de vilas existentes (v0.40.8).
 */
export function foundVillageFromCouple(
  world: WorldState,
  founderA: Agent,
  founderB: Agent,
  centerX: number,
  centerY: number,
  rng: () => number
): { village: Village; campfire: Structure } {
  const race: CivilizedRace = founderA.race ?? founderB.race ?? 'human';
  const profile = getRaceProfile(race);
  const existingNames = new Set(world.villages.map((v) => v.name));
  const pool = DIVINE_FOUNDED_VILLAGE_NAMES[race];
  const available = pool.filter((n) => !existingNames.has(n));
  const finalPool = available.length > 0 ? available : pool;
  const baseName = finalPool[Math.floor(rng() * finalPool.length)];
  const name = existingNames.has(baseName)
    ? `${baseName} ${world.villages.length + 1}`
    : baseName;

  const cx = Math.round(centerX);
  const cy = Math.round(centerY);
  const chunkKey = getChunkKeyFromPosition(cx, cy, world.map);
  const villageId = `vil_${race}_${world.nextId++}`;
  const origin: Village['settlementOrigin'] = race === 'human' ? 'founding' : 'racial';

  const village: Village = {
    id: villageId,
    name,
    centerX: cx,
    centerY: cy,
    food: 35,
    wood: 35,
    pelts: 4,
    materials: { [profile.tradeSpecialty]: 10 },
    nextHouseNumber: 1,
    race,
    settlementOrigin: origin,
    parentVillageId: null,
    foundedYear: world.time.year,
    foundedDay: world.time.totalDays,
    influence: 10,
    claimedChunks: [chunkKey],
    history: [
      buildLegacyVillageFoundingEntry({
        name,
        foundedYear: world.time.year,
        settlementOrigin: origin,
        race,
        parentVillageId: null,
      }),
    ],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: Math.max(2, world.time.year + 1),
      rulingFocus: race === 'orc' ? 'defense' : 'balanced',
    },
  };

  world.villages.push(village);
  if (world.firstVillageFoundedDay == null) {
    world.firstVillageFoundedDay = world.time.totalDays;
    for (const m of world.monsters ?? []) {
      if (m.species === 'lich' && m.state !== 'dead' && m.hp > 0) {
        m.lichVillageCursor = 0;
      }
    }
  }

  // Acende a fogueira inaugural e garante descoberta do fogo no mundo
  if (!world.discoveries.fire) {
    world.discoveries.fire = true;
  }

  clearNaturalObstaclesInFootprint(world, cx, cy, 'campfire', village);
  const campfire: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'campfire',
    name: `Fogueira de ${village.name}`,
    villageId: village.id,
    x: cx,
    y: cy,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C25934',
    woodTone: '#8C5B32',
    variant: 0,
  };
  world.structures.push(campfire);

  // Vincula ambos fundadores à nova vila com afinidade amigável inicial (~35)
  const founders: [Agent, Agent] = [founderA, founderB];
  withBackstageCause(
    'social',
    'village_founded_by_couple',
    {
      actorId: founderA.id,
      targetId: founderB.id,
      villageId: village.id,
      summary: `Fundou ${village.name}`,
    },
    () => {
      if (village.food > 0) {
        recordLedgerFlow('food', 'created', 'external', 'village_stock', village.food, 'initial_stock', {
          villageId: village.id,
          time: world.time,
        });
      }
      if (village.wood > 0) {
        recordLedgerFlow('wood', 'created', 'external', 'village_stock', village.wood, 'initial_stock', {
          villageId: village.id,
          time: world.time,
        });
      }
      if ((village.pelts ?? 0) > 0) {
        recordLedgerFlow('pelts', 'created', 'external', 'village_stock', village.pelts ?? 0, 'initial_stock', {
          villageId: village.id,
          time: world.time,
        });
      }
      for (const founder of founders) {
        founder.villageId = village.id;
        founder.isUnsettled = false;
        founder.action = 'wandering';
        founder.actionLabel = `Fundando ${village.name}`;
        founder.targetPos = null;
        founder.targetId = null;
        founder.thought = `Acendemos a fogueira de ${village.name}!`;
        const diaryText = `Fundou ${village.name} junto de ${founder.id === founderA.id ? founderB.name : founderA.name}.`;
        founder.diary.push({
          id: `dia_${world.nextId++}`,
          day: world.time.dayOfSeason,
          year: world.time.year,
          season: world.time.season,
          category: 'milestone',
          text: diaryText,
        });
        recordBackstageAttachment('agent.diary', diaryText, {
          actorId: founder.id,
          villageId: village.id,
          data: { category: 'milestone' },
          time: world.time,
        });
      }
    }
  );

  const baseAffinity = 35;
  const relA = founderA.relationships[founderB.id];
  founderA.relationships[founderB.id] = {
    targetId: founderB.id,
    affinity: Math.max(baseAffinity, relA?.affinity ?? 0),
    relation: relA && relA.relation !== 'stranger' ? relA.relation : 'friend',
  };
  const relB = founderB.relationships[founderA.id];
  founderB.relationships[founderA.id] = {
    targetId: founderA.id,
    affinity: Math.max(baseAffinity, relB?.affinity ?? 0),
    relation: relB && relB.relation !== 'stranger' ? relB.relation : 'friend',
  };

  return { village, campfire };
}

