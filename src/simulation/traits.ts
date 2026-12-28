import type {
  AcquiredTrait,
  Agent,
  AgentAppearance,
  AgentGender,
  AgentHairStyle,
  BasePersonality,
  DiaryCategory,
  DiaryEntry,
  InnateTrait,
  LifeStage,
  Season,
  WorldTime,
} from '../types/world';
import { recordBackstageAttachment } from './backstageHistory';

export const BASE_PERSONALITIES: BasePersonality[] = [
  'Corajoso',
  'Cauteloso',
  'Curioso',
  'Sociável',
  'Ambicioso',
  'Pacífico',
];

export const COMMON_INNATE_TRAITS: InnateTrait[] = [
  'Trabalhador',
  'Preguiçoso',
  'Generoso',
  'Ganancioso',
  'Vigoroso',
];

const OPPOSING_TRAITS: Partial<Record<InnateTrait, InnateTrait>> = {
  Trabalhador: 'Preguiçoso',
  Preguiçoso: 'Trabalhador',
  Generoso: 'Ganancioso',
  Ganancioso: 'Generoso',
};

export const SKIN_TONES = ['#F0C6A2', '#E2B088', '#D1976E', '#B67852', '#8D5A3B'];

export const MALE_HAIR_STYLES: readonly AgentHairStyle[] = [
  'short',
  'curly',
  'male_spiky',
  'male_undercut',
  'male_swept',
] as const;

export const FEMALE_HAIR_STYLES: readonly AgentHairStyle[] = [
  'long',
  'braids',
  'bun',
  'female_ponytail',
  'female_bob',
  'female_sidebraid',
] as const;

export const HAIR_COLORS: readonly string[] = [
  '#1F1A17', // Preto quente
  '#2B1F18', // Café escuro
  '#3B281E', // Castanho escuro
  '#4A3324', // Castanho chocolate
  '#5D3B24', // Castanho médio
  '#6E472A', // Noz / Avelã
  '#8B5A2B', // Castanho claro
  '#A67438', // Âmbar dourado
  '#BC8640', // Loiro trigo
  '#CF9B4E', // Loiro mel dourado
  '#DFC27A', // Loiro cinzento claro
  '#E8D196', // Loiro palha nórdico
  '#7A3420', // Ruivo escuro / Castanho acobreado
  '#9C4325', // Ruivo acobreado
  '#BA592E', // Ruivo terracota
  '#5C3122', // Mogno avermelhado
] as const;

export const ELDER_HAIR_COLORS: readonly string[] = [
  '#D6CFC4', // Cinza claro prata
  '#C4BCB0', // Cinza pérola
  '#E3DDD3', // Branco geada
  '#ABA398', // Cinza ardósia suave
  '#ECE6DC', // Branco platina
] as const;

export function getGenderAppropriateHairStyle(
  style?: string,
  gender: AgentGender = 'male',
  seedOrId?: string | number
): AgentHairStyle {
  if (gender === 'female') {
    if (
      style === 'long' ||
      style === 'braids' ||
      style === 'bun' ||
      style === 'female_ponytail' ||
      style === 'female_bob' ||
      style === 'female_sidebraid'
    ) {
      return style;
    }
    // Mapeamento semântico de estilos masculinos/legados para femininos equivalentes
    if (style === 'short') return 'female_bob';
    if (style === 'curly') return 'bun';
    if (style === 'male_spiky') return 'female_ponytail';
    if (style === 'male_undercut') return 'female_bob';
    if (style === 'male_swept') return 'female_sidebraid';

    // Fallback determinístico por seed ou id
    let hash = 0;
    const str = String(seedOrId ?? style ?? 'female');
    for (let i = 0; i < str.length; i++) {
      hash = (hash * 31 + str.charCodeAt(i)) | 0;
    }
    const idx = Math.abs(hash) % FEMALE_HAIR_STYLES.length;
    return FEMALE_HAIR_STYLES[idx];
  }

  // Masculino
  if (
    style === 'short' ||
    style === 'curly' ||
    style === 'male_spiky' ||
    style === 'male_undercut' ||
    style === 'male_swept'
  ) {
    return style;
  }
  // Mapeamento semântico de estilos femininos/legados para masculinos equivalentes
  if (style === 'long') return 'male_swept';
  if (style === 'braids') return 'male_undercut';
  if (style === 'bun') return 'curly';
  if (style === 'female_ponytail') return 'male_spiky';
  if (style === 'female_bob') return 'short';
  if (style === 'female_sidebraid') return 'male_swept';

  // Fallback determinístico por seed ou id
  let hash = 0;
  const str = String(seedOrId ?? style ?? 'male');
  for (let i = 0; i < str.length; i++) {
    hash = (hash * 31 + str.charCodeAt(i)) | 0;
  }
  const idx = Math.abs(hash) % MALE_HAIR_STYLES.length;
  return MALE_HAIR_STYLES[idx];
}

export const TUNIC_PALETTES: Array<{ main: string; accent: string }> = [
  { main: '#BA5A3D', accent: '#E5B47A' },
  { main: '#4A745E', accent: '#C6D4B4' },
  { main: '#4A6992', accent: '#C4D4E4' },
  { main: '#B07D35', accent: '#ECD5A0' },
  { main: '#844B5D', accent: '#D9BAC3' },
  { main: '#68794A', accent: '#CFD8BC' },
  { main: '#9E5E47', accent: '#E6CAB6' },
  { main: '#546F84', accent: '#CBD8E0' },
];

export const MAX_VISIBLE_TRAITS = 4;
export const MAX_DIARY_ENTRIES = 30;

export function hasInnateTrait(agent: Pick<Agent, 'innateTraits'>, trait: InnateTrait): boolean {
  return agent.innateTraits.includes(trait);
}

export function hasAcquiredTrait(
  agent: Pick<Agent, 'acquiredTraits'>,
  trait: AcquiredTrait
): boolean {
  return agent.acquiredTraits.includes(trait);
}

export function hasMagicAffinity(agent: Pick<Agent, 'innateTraits'>): boolean {
  return agent.innateTraits.includes('Afinidade Mágica');
}

/**
 * Mantém o campo legado `agent.traits` sincronizado com teto enxuto (~4 itens totais),
 * preservando compatibilidade com descobertas e evitando excesso visual na ficha.
 */
export function buildVisibleTraits(
  personality: BasePersonality,
  innateTraits: InnateTrait[],
  acquiredTraits: AcquiredTrait[]
): string[] {
  const combined: string[] = [personality];
  if (acquiredTraits.includes('Iluminado')) {
    combined.push('Iluminado');
  }
  for (const t of innateTraits) {
    if (combined.length >= MAX_VISIBLE_TRAITS) break;
    if (!combined.includes(t)) combined.push(t);
  }
  for (const t of acquiredTraits) {
    if (combined.length >= MAX_VISIBLE_TRAITS) break;
    if (!combined.includes(t)) combined.push(t);
  }
  return combined;
}

export function syncVisibleTraits(agent: Agent): void {
  agent.traits = buildVisibleTraits(agent.personality, agent.innateTraits, agent.acquiredTraits);
}

function addInnateSafe(list: InnateTrait[], candidate: InnateTrait): boolean {
  if (list.length >= 2) return false;
  if (list.includes(candidate)) return false;
  const opposing = OPPOSING_TRAITS[candidate];
  if (opposing && list.includes(opposing)) return false;
  list.push(candidate);
  return true;
}

/**
 * Gera 1 Personalidade Base e 0 a 2 Traços Inatos coerentes (~10% Afinidade Mágica nos fundadores).
 */
export function rollFounderPersonality(
  rng: () => number,
  forcedPersonality?: BasePersonality,
  magicChance = 0.1
): { personality: BasePersonality; innateTraits: InnateTrait[] } {
  const personality =
    forcedPersonality ?? BASE_PERSONALITIES[Math.floor(rng() * BASE_PERSONALITIES.length)];

  const innateTraits: InnateTrait[] = [];

  if (rng() < magicChance) {
    addInnateSafe(innateTraits, 'Afinidade Mágica');
  }

  // 0 a 2 traços inatos no total (maioria nasce com 1 ou 2 traços legíveis)
  const targetCount = rng() < 0.2 ? 0 : rng() < 0.65 ? 1 : 2;
  let guard = 0;
  while (innateTraits.length < targetCount && guard < 12) {
    guard++;
    const pick = COMMON_INNATE_TRAITS[Math.floor(rng() * COMMON_INNATE_TRAITS.length)];
    addInnateSafe(innateTraits, pick);
  }

  return { personality, innateTraits };
}

/**
 * Herança genética 40% pai / 40% mãe / 20% traço inédito (evita clones).
 * Afinidade Mágica tem chance elevada (~55%) quando ao menos um dos pais a possui.
 */
export function inheritPersonalityAndTraits(
  father: Pick<Agent, 'personality' | 'innateTraits'>,
  mother: Pick<Agent, 'personality' | 'innateTraits'>,
  rng: () => number
): { personality: BasePersonality; innateTraits: InnateTrait[] } {
  // 1. Personalidade Base: 40% pai / 40% mãe / 20% nova
  const pRoll = rng();
  let personality: BasePersonality;
  if (pRoll < 0.4) {
    personality = father.personality;
  } else if (pRoll < 0.8) {
    personality = mother.personality;
  } else {
    const novel = BASE_PERSONALITIES.filter(
      (p) => p !== father.personality && p !== mother.personality
    );
    const pool = novel.length > 0 ? novel : BASE_PERSONALITIES;
    personality = pool[Math.floor(rng() * pool.length)];
  }

  // 2. Traços Inatos: 0 a 2 traços com regra 40/40/20 e herança elevada de Afinidade Mágica
  const innateTraits: InnateTrait[] = [];
  const fatherMagic = father.innateTraits.includes('Afinidade Mágica');
  const motherMagic = mother.innateTraits.includes('Afinidade Mágica');

  if (fatherMagic || motherMagic) {
    const magicInheritChance = fatherMagic && motherMagic ? 0.8 : 0.55;
    if (rng() < magicInheritChance) {
      addInnateSafe(innateTraits, 'Afinidade Mágica');
    }
  } else if (rng() < 0.06) {
    // Despertar raro espontâneo
    addInnateSafe(innateTraits, 'Afinidade Mágica');
  }

  const fatherNonMagic: InnateTrait[] = father.innateTraits.filter((t) => t !== 'Afinidade Mágica');
  const motherNonMagic: InnateTrait[] = mother.innateTraits.filter((t) => t !== 'Afinidade Mágica');
  const desiredCount = rng() < 0.15 ? 0 : rng() < 0.62 ? 1 : 2;

  let guard = 0;
  while (innateTraits.length < desiredCount && guard < 10) {
    guard++;
    const roll = rng();
    let candidate: InnateTrait | null = null;
    if (roll < 0.4 && fatherNonMagic.length > 0) {
      candidate = fatherNonMagic[Math.floor(rng() * fatherNonMagic.length)];
    } else if (roll < 0.8 && motherNonMagic.length > 0) {
      candidate = motherNonMagic[Math.floor(rng() * motherNonMagic.length)];
    } else {
      const novelPool = COMMON_INNATE_TRAITS.filter(
        (t) => !fatherNonMagic.includes(t) && !motherNonMagic.includes(t)
      );
      const pool = novelPool.length > 0 ? novelPool : COMMON_INNATE_TRAITS;
      candidate = pool[Math.floor(rng() * pool.length)];
    }
    if (candidate) {
      addInnateSafe(innateTraits, candidate);
    }
  }

  return { personality, innateTraits };
}

/**
 * Herança visual de pele e cabelo (pai ou mãe com variação natural sutil).
 */
export function inheritAppearance(
  father: Pick<Agent, 'appearance'>,
  mother: Pick<Agent, 'appearance'>,
  rng: () => number,
  lifeStage: LifeStage = 'child',
  gender: AgentGender = 'male'
): AgentAppearance {
  // Tom de pele herdado de um dos pais com chance de passo vizinho na paleta natural
  const baseSkin = rng() < 0.5 ? father.appearance.skinTone : mother.appearance.skinTone;
  const skinIdx = SKIN_TONES.indexOf(baseSkin);
  let skinTone = baseSkin;
  if (skinIdx >= 0 && rng() < 0.2) {
    const delta = rng() < 0.5 ? -1 : 1;
    skinTone = SKIN_TONES[Math.max(0, Math.min(SKIN_TONES.length - 1, skinIdx + delta))];
  }

  // Cor original do cabelo herdada dos pais (45% pai / 45% mãe / 10% variação natural)
  const hairRoll = rng();
  const originalHairColor =
    hairRoll < 0.45
      ? father.appearance.originalHairColor
      : hairRoll < 0.9
        ? mother.appearance.originalHairColor
        : HAIR_COLORS[Math.floor(rng() * HAIR_COLORS.length)];

  // Estilo de cabelo por gênero: 40% pai / 40% mãe / 20% novo estilo do próprio gênero
  // Se o estilo herdado for do sexo oposto, converte via getGenderAppropriateHairStyle para manter coerência
  const styleRoll = rng();
  let hairStyle: AgentHairStyle;
  if (styleRoll < 0.4) {
    hairStyle = getGenderAppropriateHairStyle(father.appearance.hairStyle, gender, father.appearance.skinTone);
  } else if (styleRoll < 0.8) {
    hairStyle = getGenderAppropriateHairStyle(mother.appearance.hairStyle, gender, mother.appearance.skinTone);
  } else {
    const pool = gender === 'female' ? FEMALE_HAIR_STYLES : MALE_HAIR_STYLES;
    hairStyle = pool[Math.floor(rng() * pool.length)];
  }

  // Predisposição genética de barba (apenas homens adultos e idosos podem ostentar barba; mulheres, crianças e jovens sempre 'none')
  const canHaveBeard = gender === 'male' && lifeStage !== 'child' && lifeStage !== 'youth';
  const beardRoll = rng();
  const rawBeard =
    beardRoll < 0.4
      ? father.appearance.beardStyle
      : beardRoll < 0.8
        ? mother.appearance.beardStyle
        : rng() < 0.38
          ? 'short'
          : 'none';
  const beardStyle: AgentAppearance['beardStyle'] = canHaveBeard && rawBeard === 'short' ? 'short' : 'none';

  const tunic = TUNIC_PALETTES[Math.floor(rng() * TUNIC_PALETTES.length)];
  const outfitDetail: AgentAppearance['outfitDetail'] =
    lifeStage === 'child'
      ? rng() < 0.5
        ? 'belt'
        : 'apron'
      : (['vest', 'apron', 'belt', 'shawl'][Math.floor(rng() * 4)] as AgentAppearance['outfitDetail']);

  return {
    skinTone,
    hairColor: originalHairColor,
    originalHairColor,
    tunicColor: tunic.main,
    tunicAccent: tunic.accent,
    hairStyle,
    beardStyle,
    outfitDetail,
  };
}

/**
 * Concede um traço adquirido orgânico respeitando o teto visual enxuto (~4 traços totais).
 */
export function addAcquiredTrait(agent: Agent, trait: AcquiredTrait): boolean {
  if (agent.acquiredTraits.includes(trait)) return false;

  // Evita combinações contraditórias (Devoto vs Cético)
  if (trait === 'Devoto' && agent.acquiredTraits.includes('Cético')) return false;
  if (trait === 'Cético' && agent.acquiredTraits.includes('Devoto')) return false;

  const maxAcquired = Math.max(1, MAX_VISIBLE_TRAITS - 1 - agent.innateTraits.length);
  if (agent.acquiredTraits.length >= maxAcquired) {
    // Nunca remove o traço sagrado 'Iluminado' ao adicionar outros traços adquiridos
    const evictIdx = agent.acquiredTraits.findIndex((t) => t !== 'Iluminado');
    if (evictIdx >= 0) {
      agent.acquiredTraits.splice(evictIdx, 1);
    } else if (trait !== 'Iluminado') {
      return false;
    }
  }

  agent.acquiredTraits.push(trait);
  syncVisibleTraits(agent);
  return true;
}

/**
 * Desperta Afinidade Mágica respeitando o teto de 2 traços inatos e 4 visíveis.
 * Se o habitante já possuir 2 traços inatos comuns, substitui o mais recente.
 */
export function grantMagicAffinity(agent: Agent): 'granted' | 'already_has' {
  if (agent.innateTraits.includes('Afinidade Mágica')) return 'already_has';

  if (agent.innateTraits.length >= 2) {
    agent.innateTraits[agent.innateTraits.length - 1] = 'Afinidade Mágica';
  } else {
    agent.innateTraits.push('Afinidade Mágica');
  }

  // Garante espaço legível na lista visível respeitando teto de 4, sem remover 'Iluminado'
  const maxAcquired = Math.max(1, MAX_VISIBLE_TRAITS - 1 - agent.innateTraits.length);
  while (agent.acquiredTraits.length > maxAcquired) {
    const evictIdx = agent.acquiredTraits.findIndex((t) => t !== 'Iluminado');
    if (evictIdx < 0) break;
    agent.acquiredTraits.splice(evictIdx, 1);
  }

  syncVisibleTraits(agent);
  return 'granted';
}

/**
 * Remove Afinidade Mágica apenas se o habitante ainda não atuar como Curandeiro.
 */
export function removeMagicAffinity(
  agent: Agent
): 'removed' | 'not_present' | 'healer_locked' {
  if (!agent.innateTraits.includes('Afinidade Mágica')) return 'not_present';
  if (agent.profession === 'Curandeiro') return 'healer_locked';

  agent.innateTraits = agent.innateTraits.filter((t) => t !== 'Afinidade Mágica');
  syncVisibleTraits(agent);
  return 'removed';
}

/**
 * Registra marco biográfico no Diário Vivo (mais recente primeiro, sem spam).
 */
export function addDiaryEntry(
  agent: Agent,
  time: Pick<WorldTime, 'totalDays' | 'year' | 'season'>,
  text: string,
  category: DiaryCategory,
  entryId?: string
): void {
  const entry: DiaryEntry = {
    id: entryId ?? `dia_${agent.id}_${time.totalDays}_${agent.diary.length}`,
    day: time.totalDays,
    year: time.year,
    season: time.season,
    category,
    text,
  };

  // Evita duplicata imediata no mesmo dia
  if (agent.diary.length > 0 && agent.diary[0].text === text && agent.diary[0].day === time.totalDays) {
    return;
  }

  agent.diary.unshift(entry);
  if (agent.diary.length > MAX_DIARY_ENTRIES) {
    agent.diary.length = MAX_DIARY_ENTRIES;
  }
  recordBackstageAttachment('agent.diary', text, {
    actorId: agent.id,
    data: { category },
    time: { ...time, dayOfSeason: time.totalDays },
  });
}

export interface EquipmentSummary {
  attire: string;
  headgear: string;
  backGear: string;
  mainHand: string;
}

/**
 * Descreve as 4 camadas de vestimenta e equipamento sempre visíveis do habitante
 * (usado no Inspetor em total sincronia com `drawAgents.ts`).
 */
export function getEquipmentSummary(
  agent: Pick<
    Agent,
    'profession' | 'innateTraits' | 'heldItem' | 'lifeStage' | 'action'
  > &
    Partial<Pick<Agent, 'mastery' | 'stats' | 'equipment' | 'prophet' | 'species'>>,
  season: Season,
  isClanLeader = false
): EquipmentSummary {
  const isWinter = season === 'Inverno';
  const isAutumn = season === 'Outono';
  const isAdultLike = agent.lifeStage !== 'child';
  const isProphet =
    isAdultLike &&
    agent.species !== 'goblin' &&
    agent.species !== 'bandit' &&
    Boolean(agent.prophet);
  const wearsHealerHood =
    !isProphet && (agent.profession === 'Curandeiro' || agent.action === 'healing');
  const eq = agent.equipment;
  const armorTier = isAdultLike ? (eq?.armorTier ?? 'none') : 'none';
  const armorCategory =
    armorTier === 'none'
      ? 'none'
      : eq?.armorCategory && eq.armorCategory !== 'none'
        ? eq.armorCategory
        : eq?.armorSpriteKey === 'armor_elven_cloak'
          ? 'light'
          : eq?.armorSpriteKey === 'armor_chainmail' || eq?.armorSpriteKey === 'armor_orc_hide'
            ? 'medium'
            : armorTier === 'iron'
              ? 'heavy'
              : 'light';
  const isMage = isAdultLike && hasMagicAffinity(agent) && !wearsHealerHood;
  const usesCrossbow =
    agent.heldItem === 'crossbow' || (agent.heldItem === 'none' && eq?.weaponKind === 'crossbow');
  const usesGreataxe =
    agent.heldItem === 'greataxe' || (agent.heldItem === 'none' && eq?.weaponKind === 'greataxe');
  const usesBow =
    !usesCrossbow &&
    !usesGreataxe &&
    (agent.heldItem === 'bow' ||
      eq?.weaponKind === 'bow' ||
      (agent.profession === 'Caçador' &&
        agent.lifeStage !== 'child' &&
        (agent.mastery === 'Experiente' ||
          agent.mastery === 'Mestre' ||
          (agent.stats?.agi ?? 4) >= 6)));
  const isTwoHanded =
    Boolean(eq?.weaponTwoHanded) ||
    eq?.weaponKind === 'bow' ||
    eq?.weaponKind === 'crossbow' ||
    eq?.weaponKind === 'greataxe' ||
    usesBow ||
    usesCrossbow ||
    usesGreataxe;

  const tierLabel =
    eq?.weaponTier === 'iron'
      ? 'Ferro'
      : eq?.weaponTier === 'stone'
        ? 'Pedra'
        : 'Madeira';

  let attire = isWinter
    ? 'Casaco de pele e cachecol quente'
    : isAutumn
      ? 'Túnica fechada em tons quentes'
      : season === 'Verão'
        ? 'Túnica leve de linho'
        : 'Túnica leve de primavera';
  if (isProphet && agent.prophet) {
    attire =
      agent.prophet.aspect === 'light'
        ? 'Manto Sacerdotal da Luz'
        : agent.prophet.aspect === 'flame'
          ? 'Manto Sacerdotal da Chama'
          : agent.prophet.aspect === 'nature'
            ? 'Manto Sacerdotal da Natureza'
            : 'Manto Sacerdotal da Sombra';
  } else if (armorTier !== 'none' && eq?.armorSpriteKey === 'armor_elven_cloak') {
    attire = eq.armorName ?? 'Gibão Élfico';
  } else if (armorTier !== 'none' && eq?.armorSpriteKey === 'armor_chainmail') {
    attire = eq.armorName ?? 'Cota de Malha';
  } else if (armorTier !== 'none' && eq?.armorSpriteKey === 'armor_orc_hide') {
    attire = eq.armorName ?? 'Peitoral de Peles & Ossos';
  } else if (armorTier === 'iron') {
    attire = eq?.armorName ?? 'Armadura de Placas';
  } else if (armorTier === 'wood' || armorTier === 'stone') {
    attire =
      eq?.armorName ??
      (armorTier === 'stone' ? 'Armadura de Couro Reforçada' : 'Armadura de Couro');
  } else if (isAdultLike && wearsHealerHood) {
    attire = 'Manto de Curandeiro';
  } else if (isMage) {
    attire = 'Veste Arcana';
  }

  let headgear = 'Descoberto';
  if (isAdultLike && isClanLeader) {
    headgear = 'Coroa de Líder de Clã';
  } else if (isProphet) {
    headgear = 'Descoberto';
  } else if (armorTier === 'iron' && armorCategory === 'heavy') {
    headgear = 'Elmo de Ferro';
  } else if (wearsHealerHood) {
    headgear = isWinter ? 'Capuz místico forrado' : 'Capuz místico';
  } else if (isMage) {
    headgear = 'Chapéu Arcano';
  } else if (isWinter) {
    headgear = 'Gorro quente de inverno';
  } else if (agent.profession === 'Fazendeiro') {
    headgear = 'Chapéu de palha';
  }

  let backGear = 'Sem carga';
  const hasCape =
    isAdultLike && (isClanLeader || armorTier === 'iron' || agent.mastery === 'Mestre');
  if (hasCape) {
    backGear =
      agent.profession === 'Caçador'
        ? 'Capa e aljava de flechas'
        : isClanLeader
          ? 'Capa de Liderança'
          : 'Capa de Veterano';
  } else if (isWinter) {
    backGear = agent.profession === 'Caçador' ? 'Manto quente e aljava' : 'Manto de lã';
  } else if (agent.profession === 'Caçador') {
    backGear = 'Aljava de flechas';
  } else if (agent.profession === 'Construtor' || agent.profession === 'Sobrevivente') {
    backGear = 'Mochila de coleta';
  } else if (agent.profession === 'Pescador') {
    backGear = 'Cesto de pesca';
  } else if (agent.profession === 'Fazendeiro') {
    backGear = 'Bolsa de sementes';
  } else if (agent.profession === 'Curandeiro') {
    backGear = 'Bolsa de ervas';
  } else if (agent.profession === 'Mercador') {
    backGear = 'Bolsa de moedas e peles';
  }

  let mainHand = 'Mãos livres';
  if (agent.heldItem === 'torch') {
    mainHand = 'Tocha acesa';
  } else if (agent.heldItem === 'meat') {
    mainHand = 'Carne de caça';
  } else if (usesCrossbow) {
    mainHand = eq?.weaponName ?? `Besta Leve (${tierLabel})`;
  } else if (usesGreataxe) {
    mainHand = eq?.weaponName ?? `Machado de Batalha (${tierLabel})`;
  } else if (agent.heldItem === 'bow' || (agent.heldItem === 'none' && usesBow)) {
    mainHand =
      eq?.weaponTier && eq.weaponTier !== 'wood' ? `Arco de caça (${tierLabel})` : 'Arco de caça';
  } else if (agent.heldItem === 'sword' || (agent.heldItem === 'none' && eq?.weaponKind === 'sword')) {
    mainHand = `Espada (${tierLabel})`;
  } else if (
    agent.heldItem === 'dagger' ||
    (agent.heldItem === 'none' && (eq?.weaponKind === 'dagger' || agent.profession === 'Mercador'))
  ) {
    mainHand = `Adaga (${tierLabel})`;
  } else if (agent.heldItem === 'mace' || (agent.heldItem === 'none' && eq?.weaponKind === 'mace')) {
    mainHand = `Maça (${tierLabel})`;
  } else if (agent.heldItem === 'staff' || (agent.heldItem === 'none' && eq?.weaponKind === 'staff')) {
    mainHand = eq?.weaponKind === 'staff' ? (eq.weaponName ?? 'Cajado Arcano') : 'Cajado simples';
  } else if (agent.heldItem === 'spear' || (agent.heldItem === 'none' && eq?.weaponKind === 'spear') || agent.profession === 'Caçador') {
    mainHand = usesBow
      ? 'Arco de caça'
      : eq?.weaponTier === 'iron'
        ? (eq.weaponName ?? 'Lança de Infantaria')
        : eq?.weaponTier && eq.weaponTier !== 'wood'
          ? `Lança de caça (${tierLabel})`
          : 'Lança de caça';
  } else if (agent.heldItem === 'fishing_rod' || agent.profession === 'Pescador') {
    mainHand = 'Vara de pesca';
  } else if (agent.heldItem === 'hoe' || agent.profession === 'Fazendeiro') {
    mainHand = 'Enxada de madeira';
  } else if (agent.profession === 'Curandeiro') {
    mainHand = 'Cajado simples';
  } else if (agent.heldItem === 'axe' || agent.heldItem === 'hammer' || agent.profession === 'Construtor') {
    mainHand =
      agent.action === 'building' || agent.action === 'defending'
        ? 'Martelo de carpinteiro'
        : 'Machado de madeira';
  } else if (agent.heldItem === 'basket') {
    mainHand = 'Cesta de coleta';
  } else if (agent.heldItem === 'wood') {
    mainHand = 'Feixe de lenha';
  } else if (agent.heldItem === 'food') {
    mainHand = 'Provisões';
  } else if (agent.lifeStage === 'child') {
    mainHand = 'Galho de brincar';
  }

  if (eq?.hasShield && !isTwoHanded && agent.lifeStage !== 'child' && agent.lifeStage !== 'youth') {
    const shieldLabel =
      eq.shieldKind === 'buckler' || eq.shieldSpriteKey === 'offhand_buckler' ? 'Broquel' : 'Escudo';
    mainHand = `${mainHand} + ${shieldLabel}`;
  }

  return { attire, headgear, backGear, mainHand };
}

/**
 * Rótulo curto da profissão com nível de maestria (ocultando maestria para crianças e jovens).
 */
export function getProfessionBadge(agent: Pick<Agent, 'profession' | 'mastery' | 'lifeStage'>): string {
  if (agent.lifeStage === 'child') return 'Criança da Aldeia';
  if (agent.lifeStage === 'youth') return 'Jovem Aprendiz';
  if (agent.profession === 'Sobrevivente') return 'Sobrevivente';
  return `${agent.profession} · ${agent.mastery}`;
}
