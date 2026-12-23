import type {
  Agent,
  AiChatterDuetEntry,
  AiChatterSoloEntry,
  BasePersonality,
  ChatterCategory,
  ChatterRelationTag,
  ChatterTone,
  Season,
  WorldEventTarget,
  WorldEventType,
  WorldRumor,
  WorldRumorKind,
  WorldState,
} from '../types/world';
import { getAgentRace } from './races';
import { getAgentVillage } from './villages';
import { MONSTER_CATALOG } from './monsterCatalog';
import { ALL_DUNGEON_THEMES, getDungeonHighestVisitedFloor } from './dungeons';
import { createRng } from './mapGenerator';
import {
  createDailyLifeRng,
  findBondMemoryBetween,
  getBondDialogueSnippet,
} from './lifeMilestones';
import {
  getAgentActiveFarewell,
  getAgentActiveHobby,
  getAgentActiveQuarrel,
} from './dailyLife';

export type DialogueContextKind =
  | 'raid_alert'
  | 'defending'
  | 'ally_death'
  | 'boss_sighted'
  | 'severe_hunger'
  | 'critical_health'
  | 'extreme_weather'
  | 'treasure_found'
  | 'dungeon_discovered'
  | 'spontaneous_prayer';

export interface DialogueContext {
  kind: DialogueContextKind;
  targetName?: string;
  detail?: string;
}

const CONTEXT_PRIORITIES: Record<DialogueContextKind, number> = {
  raid_alert: 10,
  defending: 10,
  ally_death: 10,
  boss_sighted: 9,
  critical_health: 8,
  severe_hunger: 8,
  extreme_weather: 7,
  treasure_found: 7,
  dungeon_discovered: 7,
  spontaneous_prayer: 5.5,
};

const PERSONALITY_IDLE_LINES: Record<BasePersonality, string[]> = {
  Corajoso: [
    'Vou explorar além da clareira.',
    'Nenhum cervo escapa do meu olhar!',
    'Firme e alerta pelo nosso povo.',
  ],
  Cauteloso: [
    'Melhor manter o estoque bem seguro.',
    'Cada passo firme evita problemas.',
    'Fico de olho nas nuvens e na margem.',
  ],
  Curioso: [
    'E se testarmos um jeito novo de fazer isso?',
    'A natureza sempre guarda segredos.',
    'Preciso observar cada detalhe deste vale.',
  ],
  Sociável: [
    'Nada melhor do que conversar perto do fogo!',
    'Como está todo mundo hoje?',
    'Trabalhar junto deixa o dia mais leve.',
  ],
  Ambicioso: [
    'Nossa aldeia ainda vai crescer muito.',
    'Quero dominar meu ofício com perfeição.',
    'Mais uma obra erguida, mais orgulho!',
  ],
  Pacífico: [
    'A brisa do vale acalma a alma.',
    'Cuidar da terra traz paz ao coração.',
    'Tudo floresce no seu tempo certo.',
  ],
};

const SEASON_LINES: Record<Season, string[]> = {
  Primavera: [
    'Os brotos da primavera perfumam o vale!',
    'Dia perfeito para plantar e caminhar.',
  ],
  Verão: [
    'Sol forte hoje, ótimo para a colheita.',
    'Que calor bom nas margens do rio!',
  ],
  Outono: [
    'As folhas douradas anunciam o frio.',
    'Hora de guardar lenha e comida antes da geada.',
  ],
  Inverno: [
    'Que frio! Este casaco de pele salva a gente.',
    'A fogueira aquece o corpo e o espírito.',
  ],
};

export const RECENT_SPEECH_RING_SIZE = 14;
export const MAX_WORLD_RUMORS = 6;
export const DUET_MAX_DISTANCE_PX = 180;
export const DUET_REPLY_DELAY_MIN_SEC = 1.6;
export const DUET_REPLY_DELAY_MAX_SEC = 2.2;

export const COMBAT_SPEECH_COOLDOWN_SEC = 14;
const COOLDOWN_GATED_CONTEXTS = new Set<DialogueContextKind>([
  'defending',
  'raid_alert',
  'boss_sighted',
  'critical_health',
  'severe_hunger',
  'spontaneous_prayer',
]);

/** Buffer circular transitório por mundo (0 bytes no localStorage). */
const recentSpeechRingByWorld = new WeakMap<WorldState, string[]>();
/** Cooldown real por agente e categoria de fala contextual (0 bytes no localStorage). */
const contextualCooldownByAgent = new WeakMap<Agent, Partial<Record<DialogueContextKind, number>>>();

export function getRecentSpeechLines(world: WorldState): string[] {
  return [...(recentSpeechRingByWorld.get(world) ?? [])];
}

export function clearRecentSpeechRingForTests(world: WorldState): void {
  recentSpeechRingByWorld.delete(world);
}

export function clearContextualSpeechCooldownForTests(agent: Agent): void {
  contextualCooldownByAgent.delete(agent);
}

export function recordShownSpeechLine(world: WorldState, text: string): void {
  const normalized = text.trim();
  if (!normalized) return;
  let ring = recentSpeechRingByWorld.get(world);
  if (!ring) {
    ring = [];
    recentSpeechRingByWorld.set(world, ring);
  }
  const existingIdx = ring.indexOf(normalized);
  if (existingIdx >= 0) {
    ring.splice(existingIdx, 1);
  }
  ring.push(normalized);
  while (ring.length > RECENT_SPEECH_RING_SIZE) {
    ring.shift();
  }
}

export function wasLineRecentlyShown(world: WorldState, text: string): boolean {
  const ring = recentSpeechRingByWorld.get(world);
  if (!ring || ring.length === 0) return false;
  return ring.includes(text.trim());
}

export interface DialogueWorldFacts {
  heroName: string;
  neighborVillage: string;
  recentMonster: string;
  deepestFloor: number;
  legendaryItem: string;
  partnerName: string;
  rivalName: string;
}

export function extractDialogueFacts(
  world: WorldState,
  agent: Agent,
  nearby?: Agent | null
): DialogueWorldFacts {
  const ownVillage = getAgentVillage(world, agent);
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');

  const hero =
    aliveHumans.find((a) => a.isProtagonist && a.id !== agent.id) ??
    aliveHumans.find((a) => a.isProtagonist) ??
    [...aliveHumans].sort((a, b) => (b.level ?? 1) - (a.level ?? 1))[0] ??
    agent;

  const otherVillage = world.villages.find((v) => v.id !== ownVillage?.id) ?? null;

  const aliveMonster = (world.monsters ?? []).find((m) => m.state !== 'dead');
  const bossSpecies = world.activeBossThreat && world.activeBossThreat.state !== 'defeated'
    ? 'lich'
    : null;
  const monsterSpecies = bossSpecies ?? aliveMonster?.species ?? null;
  const recentMonster = monsterSpecies && monsterSpecies in MONSTER_CATALOG
    ? MONSTER_CATALOG[monsterSpecies].label
    : 'fera da névoa';

  const deepestFloor = Math.max(
    0,
    ...ALL_DUNGEON_THEMES.map((theme) => getDungeonHighestVisitedFloor(world, theme))
  );

  let legendaryItem = 'Lâmina Solar';
  let foundLegendary = false;
  for (const a of aliveHumans) {
    const eq = a.equipment;
    if (eq?.specialItem?.name) {
      legendaryItem = eq.specialItem.name;
      foundLegendary = true;
      break;
    }
    const candidates: Array<{ name?: string; rarity?: string }> = [
      { name: eq?.weaponName, rarity: eq?.weaponRarity },
      { name: eq?.armorName, rarity: eq?.armorRarity },
      { name: eq?.shieldName, rarity: eq?.shieldRarity },
    ];
    for (const item of candidates) {
      if (item.name && (item.rarity === 'Lendário' || item.rarity === 'Único')) {
        legendaryItem = item.name;
        foundLegendary = true;
        break;
      }
    }
    if (foundLegendary) break;
  }
  if (!foundLegendary && !(world.uniqueItemsSpawned ?? []).includes('unique_sunblade')) {
    const rareHuman = aliveHumans.find(
      (a) =>
        (a.equipment?.weaponName && a.equipment?.weaponRarity === 'Raro') ||
        (a.equipment?.armorName && a.equipment?.armorRarity === 'Raro')
    );
    const rareName =
      rareHuman?.equipment?.weaponRarity === 'Raro'
        ? rareHuman.equipment.weaponName
        : rareHuman?.equipment?.armorName;
    if (rareName) legendaryItem = rareName;
  }

  const partner = agent.partnerId
    ? world.agents.find((a) => a.id === agent.partnerId && a.alive)
    : null;

  let rival: Agent | null = null;
  if (nearby && agent.relationships[nearby.id]?.relation === 'rival') {
    rival = nearby;
  } else {
    const rivalEntry = Object.values(agent.relationships).find((r) => r.relation === 'rival');
    if (rivalEntry) {
      rival = world.agents.find((a) => a.id === rivalEntry.targetId && a.alive) ?? null;
    }
  }

  return {
    heroName: hero.name,
    neighborVillage: otherVillage?.name ?? ownVillage?.name ?? world.valleyName,
    recentMonster,
    deepestFloor,
    legendaryItem: sanitizeItemNameForSpeech(legendaryItem, 28),
    partnerName: partner?.name ?? nearby?.name ?? hero.name,
    rivalName: rival?.name ?? nearby?.name ?? 'aquele rival',
  };
}

export function interpolateDialogueTemplate(
  template: string,
  facts: DialogueWorldFacts
): string | null {
  const map: Record<string, string> = {
    heroName: facts.heroName,
    neighborVillage: facts.neighborVillage,
    recentMonster: facts.recentMonster,
    deepestFloor: facts.deepestFloor > 0 ? String(facts.deepestFloor) : '1',
    legendaryItem: facts.legendaryItem,
    partnerName: facts.partnerName,
    rivalName: facts.rivalName,
  };
  let missing = false;
  const result = template.replace(/\{([a-zA-Z0-9_]+)\}/g, (_match, key: string) => {
    const val = map[key];
    if (!val) {
      missing = true;
      return '';
    }
    return val;
  });
  if (missing || /\{[a-zA-Z0-9_]+\}/.test(result)) return null;
  const cleaned = result.replace(/\s{2,}/g, ' ').trim();
  return cleaned || null;
}

const RACE_VOICE_TEMPLATES: Record<'human' | 'elf' | 'dwarf' | 'orc', string[]> = {
  human: [
    'Dizem que {heroName} está fazendo história no vale.',
    'Será que o povo de {neighborVillage} manda notícias?',
    'A fogueira mantém o ânimo firme neste vale.',
    'Com trabalho firme, a vila aguenta qualquer estação.',
  ],
  elf: [
    'As folhas sussurram sobre {recentMonster} além da mata.',
    'Vi estrelas calmas sobre {neighborVillage} esta noite.',
    'Cada flecha pede silêncio, vento leve e paciência.',
    'Ouvi falar do brilho de {legendaryItem} entre os pinheiros.',
  ],
  dwarf: [
    'A bigorna canta mais alto quando lembram de {legendaryItem}!',
    'Nenhuma pedra do andar {deepestFloor} barra um anão teimoso.',
    'Se vier {recentMonster}, que prove o peso do meu aço.',
    'O ferro de {neighborVillage} é bom, mas o nosso é melhor.',
  ],
  orc: [
    'Quero ver {recentMonster} encarar meu machado de frente!',
    'Se {heroName} aguenta o tranco, respeito essa força.',
    'Não fujo de briga nem do frio perto de {neighborVillage}.',
    'Barriga cheia e arma afiada: é assim que se vive!',
  ],
};

const AGE_VOICE_TEMPLATES: Partial<Record<Agent['lifeStage'], string[]>> = {
  child: [
    'Quando eu crescer, quero ser valente como {heroName}!',
    'Será que existe mesmo um {recentMonster} na caverna?',
    'Gosto de correr perto do fogo e ouvir histórias!',
    'Quero conhecer a vila de {neighborVillage} um dia!',
  ],
  elder: [
    'Já vi muitos invernos antes mesmo do andar {deepestFloor}.',
    'Jovens como {heroName} me lembram nossos primeiros dias.',
    'Respeitem as histórias de {neighborVillage}, filho.',
    'Guardei memórias demais para temer {recentMonster} agora.',
  ],
};

const DYNAMIC_WORLD_TEMPLATES: string[] = [
  'Soube que chegaram ao andar {deepestFloor} da masmorra!',
  'Falam por toda a praça de {legendaryItem}!',
  'Todo cuidado é pouco se {recentMonster} rondar por perto.',
  'O povo de {neighborVillage} anda comentando nosso progresso.',
  'Se {heroName} for à frente, sigo com mais coragem.',
];

interface DuetTemplate {
  relationTag: ChatterRelationTag;
  lineA: string;
  lineB: string;
}

const OFFLINE_DUET_TEMPLATES: DuetTemplate[] = [
  {
    relationTag: 'couple',
    lineA: 'O dia foi puxado, mas perto de você tudo acalma.',
    lineB: 'Fico em paz sabendo que temos nosso lar firme.',
  },
  {
    relationTag: 'couple',
    lineA: 'Ouviu as histórias sobre {heroName} hoje?',
    lineB: 'Ouvi! Só espero que a gente siga unido e seguro.',
  },
  {
    relationTag: 'friends',
    lineA: 'Aposto que já chegaram ao andar {deepestFloor}!',
    lineB: 'Nem brinca, prefiro ficar aqui perto da fogueira.',
  },
  {
    relationTag: 'friends',
    lineA: 'Que cheiro bom de comida hoje, não acha?',
    lineB: 'Merecemos! Foi um dia longo de trabalho no vale.',
  },
  {
    relationTag: 'friends',
    lineA: 'Dizem que {legendaryItem} brilha até no escuro!',
    lineB: 'Um dia quero ver uma relíquia dessas de perto.',
  },
  {
    relationTag: 'rivals',
    lineA: 'Vai dizer que deu conta do recado melhor que eu?',
    lineB: 'O trabalho bem feito fala sozinho, {rivalName}.',
  },
  {
    relationTag: 'rivals',
    lineA: 'Se {recentMonster} aparecer, não me atrapalhe.',
    lineB: 'Quem precisa ficar atento aqui não sou eu.',
  },
  {
    relationTag: 'veteran_rookie',
    lineA: 'No andar {deepestFloor} o segredo é manter a calma.',
    lineB: 'Anotado! Quero aprender a voltar inteiro como você.',
  },
  {
    relationTag: 'veteran_rookie',
    lineA: 'Nunca vire as costas para {recentMonster}.',
    lineB: 'Pode deixar, vou manter a guarda alta!',
  },
  {
    relationTag: 'any',
    lineA: 'Será que vem caravana de {neighborVillage} logo?',
    lineB: 'Tomara! Boas trocas deixam a vila animada.',
  },
  {
    relationTag: 'any',
    lineA: 'O clima virou depressa hoje no vale.',
    lineB: 'Verdade, melhor garantir lenha seca para a noite.',
  },
];

function getAgentTones(agent: Agent): ChatterTone[] {
  const tones: ChatterTone[] = [];
  const race = getAgentRace(agent);
  if (race === 'elf') tones.push('elfo');
  if (race === 'dwarf') tones.push('anao');
  if (race === 'orc') tones.push('orc');
  if (agent.lifeStage === 'elder') tones.push('elder');
  if (agent.lifeStage === 'child') tones.push('child');
  if (agent.personality === 'Corajoso') tones.push('corajoso');
  if (agent.personality === 'Cauteloso') tones.push('cauteloso');
  if (agent.innateTraits.includes('Ganancioso')) tones.push('ganancioso');
  if (agent.innateTraits.includes('Generoso')) tones.push('generoso');
  return tones;
}

/**
 * v0.29.2: Limpa tags de raridade entre colchetes (`[Único]`, `[Lendário]`, `[Raro]`, `[Comum]`)
 * e abrevia nomes longos de itens no limite de palavra para nunca cortar em `[L...`.
 */
export function sanitizeItemNameForSpeech(rawName: string, maxLen = 28): string {
  const withoutTags = rawName
    .replace(/\s*\[[^\]]*\]/g, '')
    .replace(/\s*\[[^\]]*$/g, '')
    .replace(/[★]/g, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  const base = withoutTags || rawName.trim() || 'relíquia';
  if (base.length <= maxLen) return base;
  const cut = base.slice(0, maxLen - 1);
  const lastSpace = cut.lastIndexOf(' ');
  const safe = lastSpace >= Math.floor(maxLen * 0.5) ? cut.slice(0, lastSpace) : cut;
  return `${safe.replace(/[,;:.\-–]+$/, '').trimEnd()}…`;
}

export function clampShortSpeech(text: string, maxLen = 78): string {
  const clean = text
    .replace(/[\r\n\t]+/g, ' ')
    .replace(/\s*\[(Único|Lendário|Raro|Comum)\]/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  if (clean.length <= maxLen) return clean;
  let cut = clean.slice(0, maxLen - 1);
  // Remove qualquer colchete aberto pendente no corte (ex.: "[L")
  const openBracket = cut.lastIndexOf('[');
  if (openBracket >= 0 && cut.indexOf(']', openBracket) === -1) {
    cut = cut.slice(0, openBracket).trimEnd();
  }
  const lastSpace = cut.lastIndexOf(' ');
  if (lastSpace >= Math.floor(maxLen * 0.55) && cut.length < clean.length) {
    cut = cut.slice(0, lastSpace);
  }
  return `${cut.replace(/[,;:.\-–\[\(]+$/, '').trimEnd()}…`;
}

function pickFreshLine(
  candidates: string[],
  world: WorldState,
  rng: () => number
): string | null {
  if (candidates.length === 0) return null;
  const fresh = candidates.filter((c) => c && !wasLineRecentlyShown(world, c));
  const pool = fresh.length > 0 ? fresh : candidates;
  return pool[Math.floor(rng() * pool.length)] ?? pool[0];
}

function pickLine<T>(arr: T[], rng: () => number): T {
  return arr[Math.floor(rng() * arr.length)];
}

/**
 * Registra um rumor/fofoca curta na fila circular do mundo (teto 6, TTL 2–4 dias).
 */
export function addWorldRumor(
  world: WorldState,
  kind: WorldRumorKind,
  text: string,
  options?: { ttlDays?: number; witnessIds?: string[] }
): WorldRumor | null {
  const clean = clampShortSpeech(text, 92);
  if (!clean) return null;
  if (!world.recentRumors) world.recentRumors = [];

  const lower = clean.toLowerCase();
  const duplicate = world.recentRumors.find(
    (r) => r.text.toLowerCase() === lower && r.expiresDay >= world.time.totalDays
  );
  if (duplicate) return duplicate;

  const ttl = Math.max(2, Math.min(4, Math.round(options?.ttlDays ?? 3)));
  const rumor: WorldRumor = {
    id: `rum_${world.nextId++}`,
    text: clean,
    day: world.time.totalDays,
    expiresDay: world.time.totalDays + ttl,
    kind,
    ...(options?.witnessIds && options.witnessIds.length > 0
      ? { witnessIds: options.witnessIds.slice(0, 6) }
      : {}),
  };

  world.recentRumors.unshift(rumor);
  if (world.recentRumors.length > MAX_WORLD_RUMORS) {
    world.recentRumors = world.recentRumors.slice(0, MAX_WORLD_RUMORS);
  }
  return rumor;
}

export function classifyAndRecordWorldRumor(
  world: WorldState,
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
): WorldRumor | null {
  const lower = message.toLowerCase();
  let kind: WorldRumorKind | null = null;
  let ttlDays = 3;

  if (lower.includes('pacto comercial') || lower.includes('aliança defensiva') || lower.includes('guerra') || lower.includes('paz selada') || lower.includes('trégua')) {
    kind = 'diplomacy';
    ttlDays = 4;
  } else if (lower.includes('lich') || lower.includes('dragão') || lower.includes('chefe derrot') || lower.includes('abateu o chefe')) {
    kind = 'boss';
    ttlDays = 4;
  } else if (lower.includes('recorde') || (lower.includes('andar') && (lower.includes('masmorra') || lower.includes('portal')))) {
    kind = 'dungeon';
    ttlDays = 3;
  } else if (lower.includes('lendári') || lower.includes('lâmina solar')) {
    kind = 'forge';
    ttlDays = 4;
  } else if (lower.includes('resgatad') || lower.includes('libertad') || lower.includes('jaula')) {
    kind = 'rescue';
    ttlDays = 3;
  } else if (type === 'settlement' && (lower.includes('élfic') || lower.includes('anã') || lower.includes('anão') || lower.includes('orc') || lower.includes('fundaram'))) {
    kind = 'settlement';
    ttlDays = 4;
  } else if (type === 'social' && lower.includes('formaram um casal')) {
    kind = 'marriage';
    ttlDays = 2;
  } else if (type === 'death' && (lower.includes('protagonista') || lower.includes('líder') || lower.includes('mestre'))) {
    kind = 'death';
    ttlDays = 3;
  }

  if (!kind) return null;
  return addWorldRumor(world, kind, message, {
    ttlDays,
    witnessIds: target?.agentId ? [target.agentId] : undefined,
  });
}

export function pruneExpiredRumors(world: WorldState): number {
  if (!world.recentRumors || world.recentRumors.length === 0) return 0;
  const before = world.recentRumors.length;
  world.recentRumors = world.recentRumors
    .filter((r) => r && r.expiresDay >= world.time.totalDays && r.text.trim().length > 0)
    .slice(0, MAX_WORLD_RUMORS);
  return before - world.recentRumors.length;
}

export function pickRumorForConversation(
  world: WorldState,
  speaker: Agent,
  listener: Agent | null,
  rng: () => number
): WorldRumor | null {
  const active = (world.recentRumors ?? []).filter(
    (r) => r.expiresDay >= world.time.totalDays && !wasLineRecentlyShown(world, r.text)
  );
  if (active.length === 0) return null;

  const witnessed = active.filter(
    (r) => !r.witnessIds || r.witnessIds.includes(speaker.id) || (listener && r.witnessIds.includes(listener.id))
  );
  const chosen = pickLine(witnessed.length > 0 ? witnessed : active, rng);
  if (chosen && listener) {
    const witnesses = new Set(chosen.witnessIds ?? []);
    if (witnesses.size < 8) {
      witnesses.add(speaker.id);
      witnesses.add(listener.id);
      chosen.witnessIds = [...witnesses].slice(0, 8);
    }
  }
  return chosen;
}

export function consumeAiSoloLine(
  world: WorldState,
  agent: Agent,
  rng: () => number,
  preferredCategory?: ChatterCategory
): AiChatterSoloEntry | null {
  const pool = world.liveChatterPool?.solo;
  if (!pool || pool.length === 0) return null;
  const tones = getAgentTones(agent);

  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    if (!entry?.text || wasLineRecentlyShown(world, entry.text)) continue;
    let score = 1;
    if (preferredCategory && entry.category === preferredCategory) score += 2;
    if (entry.tone && tones.includes(entry.tone)) score += 3;
    score += rng() * 0.5;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  const [picked] = pool.splice(bestIdx, 1);
  return picked ?? null;
}

export function consumeAiDuet(
  world: WorldState,
  relationTag: ChatterRelationTag,
  rng: () => number
): AiChatterDuetEntry | null {
  const pool = world.liveChatterPool?.duets;
  if (!pool || pool.length === 0) return null;

  let bestIdx = -1;
  let bestScore = -1;
  for (let i = 0; i < pool.length; i++) {
    const entry = pool[i];
    if (!entry?.lineA || !entry?.lineB) continue;
    if (wasLineRecentlyShown(world, entry.lineA)) continue;
    let score = 0;
    if (entry.relationTag === relationTag) score = 3;
    else if (!entry.relationTag || entry.relationTag === 'any') score = 1;
    else continue;
    score += rng() * 0.4;
    if (score > bestScore) {
      bestScore = score;
      bestIdx = i;
    }
  }

  if (bestIdx < 0) return null;
  const [picked] = pool.splice(bestIdx, 1);
  return picked ?? null;
}

export function classifyDuetRelation(a: Agent, b: Agent): ChatterRelationTag {
  if (a.partnerId === b.id) return 'couple';
  const rel = a.relationships[b.id];
  if (rel?.relation === 'rival') return 'rivals';
  if (rel?.relation === 'friend') return 'friends';
  const aVet = a.acquiredTraits.includes('Veterano') || a.mastery === 'Mestre' || a.lifeStage === 'elder';
  const bVet = b.acquiredTraits.includes('Veterano') || b.mastery === 'Mestre' || b.lifeStage === 'elder';
  if (aVet !== bVet) return 'veteran_rookie';
  return 'any';
}

export function schedulePendingReply(
  target: Agent,
  fromId: string,
  text: string,
  triggerAtSec: number,
  priority = 5
): void {
  if (!target.alive || !text.trim()) return;
  target.pendingReply = {
    text: clampShortSpeech(text, 78),
    fromId,
    triggerAtSec,
    priority,
  };
}

export function isAgentInSpeechCrisis(agent: Agent): boolean {
  return (
    !agent.alive ||
    agent.isInsideHouse ||
    Boolean(agent.unconscious) ||
    agent.action === 'defending' ||
    agent.action === 'fleeing' ||
    agent.needs.health <= 32 ||
    agent.needs.hunger >= 88
  );
}

/**
 * Avança ou cancela resposta pendente de mini-diálogo A -> B.
 * Cancela imediatamente em caso de crise, combate, morte ou afastamento.
 */
export function stepPendingReply(
  agent: Agent,
  world: WorldState,
  rng: () => number
): boolean {
  const pending = agent.pendingReply;
  if (!pending) return false;

  const sender = world.agents.find((a) => a.id === pending.fromId);
  const crisisOrInvalid =
    !sender ||
    isAgentInSpeechCrisis(agent) ||
    isAgentInSpeechCrisis(sender) ||
    Math.hypot(sender.x - agent.x, sender.y - agent.y) > DUET_MAX_DISTANCE_PX ||
    Boolean(agent.speech && agent.speech.priority >= 7 && agent.speech.priority > pending.priority);

  if (crisisOrInvalid) {
    agent.pendingReply = null;
    return false;
  }

  if (world.elapsedRealSeconds < pending.triggerAtSec) {
    return false;
  }

  agent.pendingReply = null;
  if (agent.speech && agent.speech.priority > pending.priority) {
    return false;
  }

  agent.speech = {
    text: pending.text,
    timer: 3.8 + rng() * 1.1,
    priority: pending.priority,
  };
  agent.speechCooldown = Math.max(agent.speechCooldown, 4.5);
  recordShownSpeechLine(world, pending.text);

  if (world.pendingVoices.length < 4) {
    world.pendingVoices.push({
      agentId: agent.id,
      lifeStage: agent.lifeStage,
      x: agent.x,
      y: agent.y,
    });
  }
  return true;
}

/**
 * Dispara um mini-diálogo em dupla sincronizado (A fala agora, B responde em ~1.6–2.2s).
 * Prioriza pool de IA -> rumor recente -> templates dinâmicos offline coerentes com a relação.
 */
export function triggerDuetDialogue(
  speaker: Agent,
  listener: Agent,
  world: WorldState,
  rng: () => number
): boolean {
  if (
    isAgentInSpeechCrisis(speaker) ||
    isAgentInSpeechCrisis(listener) ||
    speaker.id === listener.id ||
    listener.pendingReply ||
    (listener.speech && listener.speech.priority >= 7)
  ) {
    return false;
  }

  const relationTag = classifyDuetRelation(speaker, listener);
  const priority =
    relationTag === 'couple' ? 6 : relationTag === 'rivals' || relationTag === 'friends' ? 6 : 5;

  let lineA: string | null = null;
  let lineB: string | null = null;

  // 1. Pool da IA
  const aiDuet = consumeAiDuet(world, relationTag, rng);
  if (aiDuet) {
    lineA = aiDuet.lineA;
    lineB = aiDuet.lineB;
  }

  // 2. Rumor/fofoca real circulando no vale (35% de chance quando não usou IA)
  if (!lineA && rng() < 0.35) {
    const rumor = pickRumorForConversation(world, speaker, listener, rng);
    if (rumor) {
      const rumorPrefix =
        rumor.kind === 'diplomacy'
          ? 'Soube da novidade: '
          : rumor.kind === 'boss' || rumor.kind === 'dungeon'
            ? 'Ouvi um rumor: '
            : 'Já soube? ';
      lineA = clampShortSpeech(`${rumorPrefix}${rumor.text}`, 64);
      lineB =
        relationTag === 'rivals'
          ? 'Quero ver quanto tempo isso dura.'
          : pickLine(
              [
                'Sério mesmo? Que história!',
                'A vila inteira vai falar disso hoje.',
                'Que os tempos nos favoreçam.',
              ],
              rng
            );
    }
  }

  // 2b. v0.29.2: Memória real de vínculo entre os dois (25% quando offline)
  if (!lineA && rng() < 0.25) {
    const bond = findBondMemoryBetween(speaker, listener.id);
    if (bond) {
      lineA = clampShortSpeech(getBondDialogueSnippet(bond.k, listener.name), 72);
      lineB =
        bond.k === 'rivalry'
          ? `A disputa só está começando, ${speaker.name}.`
          : `Também guardo isso comigo, ${speaker.name}.`;
    }
  }

  // 3. Fallback determinístico offline com fatos reais do save
  if (!lineA || !lineB) {
    const facts = extractDialogueFacts(world, speaker, listener);
    const matching = OFFLINE_DUET_TEMPLATES.filter(
      (tpl) => tpl.relationTag === relationTag || tpl.relationTag === 'any'
    );
    const candidates: Array<{ a: string; b: string; exact: boolean }> = [];
    for (const tpl of matching) {
      const a = interpolateDialogueTemplate(tpl.lineA, facts);
      const b = interpolateDialogueTemplate(tpl.lineB, facts);
      if (a && b) {
        candidates.push({ a, b, exact: tpl.relationTag === relationTag });
      }
    }
    const exactFresh = candidates.filter((c) => c.exact && !wasLineRecentlyShown(world, c.a));
    const anyFresh = candidates.filter((c) => !wasLineRecentlyShown(world, c.a));
    const pickFrom = exactFresh.length > 0 ? exactFresh : anyFresh.length > 0 ? anyFresh : candidates;
    const chosen = pickFrom.length > 0 ? pickLine(pickFrom, rng) : null;
    if (!chosen) return false;
    lineA = chosen.a;
    lineB = chosen.b;
  }

  speaker.speech = {
    text: lineA,
    timer: 3.9 + rng() * 0.9,
    priority,
  };
  speaker.speechCooldown = 5.5 + rng() * 5.0;
  recordShownSpeechLine(world, lineA);

  const delaySec =
    DUET_REPLY_DELAY_MIN_SEC + rng() * (DUET_REPLY_DELAY_MAX_SEC - DUET_REPLY_DELAY_MIN_SEC);
  schedulePendingReply(listener, speaker.id, lineB, world.elapsedRealSeconds + delaySec, priority);

  if (world.pendingVoices.length < 4) {
    world.pendingVoices.push({
      agentId: speaker.id,
      lifeStage: speaker.lifeStage,
      x: speaker.x,
      y: speaker.y,
    });
  }
  return true;
}

/**
 * Gera uma fala dinâmica offline parametrizada por raça, idade, personalidade e fatos reais do vale.
 */
export function buildDynamicOfflineLine(
  agent: Agent,
  world: WorldState,
  rng: () => number,
  nearby?: Agent | null
): string {
  const facts = extractDialogueFacts(world, agent, nearby);
  const race = getAgentRace(agent);
  const templates: string[] = [];

  const ageTemplates = AGE_VOICE_TEMPLATES[agent.lifeStage];
  if (ageTemplates) templates.push(...ageTemplates);
  templates.push(...(RACE_VOICE_TEMPLATES[race] ?? RACE_VOICE_TEMPLATES.human));
  if (facts.deepestFloor > 0 || (world.villages?.length ?? 0) > 1) {
    templates.push(...DYNAMIC_WORLD_TEMPLATES);
  }

  const interpolated: string[] = [];
  for (const tpl of templates) {
    const out = interpolateDialogueTemplate(tpl, facts);
    if (out) interpolated.push(out);
  }

  // v0.29.3: Céticos rebatem milagres recentes como mera coincidência/clima perto da fogueira
  const recentMiracles = world.miracleMemories;
  if (
    recentMiracles &&
    recentMiracles.length > 0 &&
    !agent.acquiredTraits.includes('Devoto') &&
    (agent.personality === 'Cauteloso' || agent.personality === 'Curioso' || agent.personality === 'Ambicioso')
  ) {
    const latest = recentMiracles[0];
    if (world.time.totalDays - latest.day <= 14 && rng() < 0.32) {
      const skepticalPool = latest.positive
        ? [
            'Aquela chuva farta foi só mudança de vento, não milagre.',
            'Coincidência do clima... nada de sinais dos céus.',
            'Terra boa dá fruto sozinha, sem precisar de mistério.',
          ]
        : [
            'Tempestades acontecem todo ano, não foi castigo algum.',
            'Azar do clima... não acredito em presságios.',
          ];
      const sk = pickFreshLine(skepticalPool, world, rng) ?? skepticalPool[0];
      return clampShortSpeech(sk, 78);
    }
  }

  const fallback = [
    ...SEASON_LINES[world.time.season],
    ...PERSONALITY_IDLE_LINES[agent.personality],
  ];
  const chosen =
    pickFreshLine(interpolated, world, rng) ??
    pickFreshLine(fallback, world, rng) ??
    PERSONALITY_IDLE_LINES[agent.personality][0];

  return clampShortSpeech(chosen, 78);
}

export const SPONTANEOUS_PRAYER_PRIORITY = 5.5;
const SPONTANEOUS_PRAYER_COOLDOWN_SEC = 48;

/**
 * v0.29.3: Preces espontâneas ao jogador em provações reais (seca, luto, fome da vila, feridos).
 * Prioridade 5.5 (sempre abaixo de emergências 7–10) e sub-RNG isolado (zero deslocamento no RNG global).
 */
export function tryTriggerSpontaneousPrayer(
  agent: Agent,
  world: WorldState,
  options?: { bypassDayGuard?: boolean; bypassCooldown?: boolean }
): string | null {
  if (!agent.alive || agent.species !== 'human' || agent.isInsideHouse) return null;
  if (!options?.bypassDayGuard && world.time.totalDays <= 7) return null;
  if (agent.speech && agent.speech.priority >= SPONTANEOUS_PRAYER_PRIORITY && agent.speech.timer > 0) {
    return null;
  }

  const nowSec = world.elapsedRealSeconds ?? 0;
  let agentCooldowns = contextualCooldownByAgent.get(agent);
  if (!options?.bypassCooldown && agentCooldowns?.spontaneous_prayer !== undefined && nowSec < agentCooldowns.spontaneous_prayer) {
    return null;
  }

  const village = getAgentVillage(world, agent);
  const isDevout = agent.acquiredTraits.includes('Devoto');
  const isDrought = world.naturalWeather?.kind === 'heatwave_drought';
  const hasGrief = agent.acquiredTraits.includes('Luto');
  const foodCritical = Boolean(village && village.food < 6);
  const hasWoundedAlly =
    Boolean(village) &&
    world.agents.some(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        getAgentVillage(world, a)?.id === village?.id &&
        (a.needs.health < 55 || a.condition?.kind === 'wound_severe')
    );

  if (!isDrought && !hasGrief && !foodCritical && !hasWoundedAlly) return null;
  if (!isDevout && (agent.moodScore ?? 60) >= 52 && !hasGrief && !isDrought) return null;

  const prayerRng = createDailyLifeRng(world, agent.id, Math.floor(nowSec * 0.15) + 509);
  if (!options?.bypassCooldown && prayerRng() > (isDevout ? 0.38 : 0.18)) {
    return null;
  }

  let pool: string[];
  if (isDrought) {
    pool = [
      'Céus, mandai chuva para salvar nossas hortas...',
      'Se alguém nos ouve lá em cima, traga alívio a esta seca...',
    ];
  } else if (hasWoundedAlly) {
    pool = [
      'Dai força e cura aos nossos feridos que voltaram...',
      'Que uma brisa serena alivie a dor dos nossos guardas...',
    ];
  } else if (foodCritical) {
    pool = [
      'Que a terra volte a florescer antes que falte pão...',
      'Céus, abençoai nossas colheitas nestes dias difíceis...',
    ];
  } else {
    pool = [
      'Dai paz aos que partiram do nosso vale...',
      'Guardai a memória dos nossos entes queridos...',
    ];
  }

  const line = clampShortSpeech(pickFreshLine(pool, world, prayerRng) ?? pool[0], 78);
  agent.speech = {
    text: line,
    timer: 4.4,
    priority: SPONTANEOUS_PRAYER_PRIORITY,
  };
  recordShownSpeechLine(world, line);

  if (!agentCooldowns) {
    agentCooldowns = {};
    contextualCooldownByAgent.set(agent, agentCooldowns);
  }
  agentCooldowns.spontaneous_prayer = nowSec + SPONTANEOUS_PRAYER_COOLDOWN_SEC;
  return line;
}

/**
 * Dispara uma fala contextual imediata sobrepondo qualquer fala de menor prioridade,
 * ignorando o cooldown comum em situações de crise ou urgência.
 */
export function triggerContextualSpeech(
  agent: Agent,
  context: DialogueContext,
  world: WorldState,
  rng: () => number
): void {
  if (!agent.alive || agent.unconscious || agent.action === 'unconscious') return;

  const priority = CONTEXT_PRIORITIES[context.kind];
  if (agent.speech && agent.speech.priority >= priority) return;

  // Mantém preempção imediata na 1ª fala da categoria; bloqueia spam repetido por ~14s
  const nowSec = world.elapsedRealSeconds ?? 0;
  let agentCooldowns = contextualCooldownByAgent.get(agent);
  if (COOLDOWN_GATED_CONTEXTS.has(context.kind) && agentCooldowns) {
    const nextAllowed = agentCooldowns[context.kind];
    if (nextAllowed !== undefined && nowSec < nextAllowed) {
      return;
    }
  }

  let line = '';

  switch (context.kind) {
    case 'defending':
    case 'raid_alert': {
      let pool: string[];
      if (agent.personality === 'Corajoso' || agent.acquiredTraits.includes('Veterano')) {
        pool = [
          'Pelo vale e pelo nosso povo! Não recuem!',
          'Empunhem as armas, protejam a aldeia!',
          'Segurem a linha de combate!',
          'Fiquem firmes ao meu lado!',
          'Ninguém atravessa esta guarda!',
        ];
      } else if (agent.personality === 'Cauteloso') {
        pool = [
          'Crianças e feridos para dentro dos abrigos!',
          'Cuidado com os flancos, mantenham a guarda!',
          'Não avancem sozinhos — fechem o círculo!',
          'Protejam as costas uns dos outros!',
        ];
      } else if (agent.personality === 'Pacífico') {
        pool = [
          'Socorro! Preciso de abrigo agora!',
          'Por favor, que ninguém se fira gravemente!',
          'Recuem para longe da briga!',
        ];
      } else {
        pool = [
          'Invasores à vista! Defendam o vale!',
          'Todos aos seus postos de defesa!',
          'Protejam as casas e a fogueira!',
          'Atenção! Temos inimigos perto!',
        ];
      }
      line = pickFreshLine(pool, world, rng) ?? pool[0];
      break;
    }

    case 'ally_death': {
      const name = context.targetName ?? 'nosso companheiro';
      if (agent.personality === 'Corajoso') {
        line = `Eu honrarei sua memória em combate, ${name}!`;
      } else if (agent.personality === 'Pacífico' || agent.personality === 'Sociável') {
        line = `Não... ${name}... que tristeza sem fim para nossa gente.`;
      } else {
        line = `Adeus, ${name}... o vale sentirá sua falta.`;
      }
      break;
    }

    case 'boss_sighted': {
      if (agent.personality === 'Corajoso') {
        line = 'Um mal antigo emergiu! Precisamos reunir nossas armas!';
      } else if (agent.personality === 'Cauteloso') {
        line = 'Aquilo é uma abominação colossal! Ninguém vá sozinho!';
      } else if (agent.acquiredTraits.includes('Devoto')) {
        line = 'Que as forças divinas nos guardem dessa sombra terrível!';
      } else {
        line = 'Uma criatura nefasta foi avistada nos limites do vale!';
      }
      break;
    }

    case 'critical_health': {
      line = pickLine(
        [
          'Estou gravemente ferido... preciso de curativos!',
          'Minha visão está turva... socorro!',
        ],
        rng
      );
      break;
    }

    case 'severe_hunger': {
      line = pickLine(
        [
          'Minhas forças estão acabando... preciso de comida!',
          'A fome está insuportável... preciso me alimentar.',
        ],
        rng
      );
      break;
    }

    case 'extreme_weather': {
      const weatherKind = world.naturalWeather?.kind;
      if (weatherKind === 'heatwave_drought') {
        line = pickLine(
          [
            'Esse sol implacável está secando até a nossa alma...',
            'O calor está sufocante, precisamos de água do poço.',
          ],
          rng
        );
      } else {
        if (agent.acquiredTraits.includes('Devoto')) {
          line = 'Os deuses provam nossa têmpera com estes trovões!';
        } else if (agent.personality === 'Cauteloso') {
          line = 'Ventos perigosos lá fora! É loucura ficar desprotegido!';
        } else {
          line = 'Que vendaval terrível! O céu parece querer desabar!';
        }
      }
      break;
    }

    case 'treasure_found': {
      if (agent.personality === 'Ambicioso') {
        line = 'Vejam só esta relíquia! Um verdadeiro tesouro para nosso povo!';
      } else if (agent.personality === 'Curioso') {
        line = 'Incrível! Que artefato antigo estava guardado aqui!';
      } else {
        line = 'Encontrei algo valioso nos escombros!';
      }
      break;
    }

    case 'dungeon_discovered': {
      line = pickLine(
        [
          'Encontrei a entrada de um covil perigoso!',
          'Ruínas antigas adiante... perigo e glória nos aguardam.',
        ],
        rng
      );
      break;
    }

    case 'spontaneous_prayer': {
      line = 'Céus, olhai por nosso vale nestes tempos difíceis...';
      break;
    }
  }

  if (!line) return;

  // Crise/urgência sempre cancela resposta social pendente no mesmo agente
  if (priority >= 7 && agent.pendingReply) {
    agent.pendingReply = null;
  }

  if (COOLDOWN_GATED_CONTEXTS.has(context.kind)) {
    if (!agentCooldowns) {
      agentCooldowns = {};
      contextualCooldownByAgent.set(agent, agentCooldowns);
    }
    agentCooldowns[context.kind] = nowSec + COMBAT_SPEECH_COOLDOWN_SEC;
  }

  agent.speech = {
    text: line,
    timer: 4.2 + rng() * 1.2,
    priority,
  };
  agent.speechCooldown = Math.max(agent.speechCooldown, 4.0);
  recordShownSpeechLine(world, line);

  if (world.pendingVoices.length < 4) {
    world.pendingVoices.push({
      agentId: agent.id,
      lifeStage: agent.lifeStage,
      x: agent.x,
      y: agent.y,
    });
  }
}

export const LIVE_THOUGHT_THROTTLE_SEC = 2.0;
const THOUGHT_BUCKET_SEC = 14;

interface ThoughtThrottleState {
  nextUpdateSec: number;
  lastAction: Agent['action'];
}

/** Cache transitório de throttle de pensamento vivo (0 bytes no localStorage). */
const thoughtThrottleByAgent = new WeakMap<Agent, ThoughtThrottleState>();

export function clearThoughtThrottleForTests(agent: Agent): void {
  thoughtThrottleByAgent.delete(agent);
}

/**
 * Seleciona uma opção de pensamento de forma 100% determinística por bucket temporal (~14s)
 * sem consumir o RNG global da simulação e sem piscar enquanto o habitante caminha.
 */
function pickStableThought(
  options: readonly string[],
  world: WorldState,
  agent: Agent,
  salt: number
): string {
  if (options.length <= 1) return options[0] ?? '';
  const bucket = Math.floor((world.elapsedRealSeconds ?? 0) / THOUGHT_BUCKET_SEC);
  let h =
    ((world.seed >>> 0) ^
      Math.imul((world.time.totalDays | 0) + 1, 2654435761) ^
      Math.imul(bucket + 1, 0x9e3779b1) ^
      Math.imul(salt + 1, 2246822519)) >>>
    0;
  for (let i = 0; i < agent.id.length; i++) {
    h ^= agent.id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  return options[h % options.length];
}

function findAlivePartner(world: WorldState, agent: Agent): Agent | null {
  if (!agent.partnerId) return null;
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (other.id === agent.partnerId && other.alive) return other;
  }
  return null;
}

function findBestFriendName(world: WorldState, agent: Agent): string | null {
  let bestId: string | null = null;
  let bestAff = 35;
  for (const key in agent.relationships) {
    const rel = agent.relationships[key];
    if (rel && rel.relation === 'friend' && rel.affinity > bestAff) {
      bestAff = rel.affinity;
      bestId = rel.targetId;
    }
  }
  if (!bestId) return null;
  for (let i = 0; i < world.agents.length; i++) {
    const other = world.agents[i];
    if (other.id === bestId && other.alive) return other.name;
  }
  return null;
}

const RACE_IDLE_THOUGHTS: Record<'human' | 'elf' | 'dwarf' | 'orc', readonly string[]> = {
  human: [
    'Um dia de cada vez; nossa vila está ganhando alma própria.',
    'O cheiro da terra e da fumaça me lembra por que vale lutar por este vale.',
    'Espero deixar algo bom de pé para quem vier depois.',
  ],
  elf: [
    'O vento nas copas parece sussurrar histórias antigas deste vale.',
    'A pressa cega os olhos; prefiro ouvir o ritmo calmo da mata.',
    'Cada folha e cada estrela têm seu lugar certo sob este céu.',
  ],
  dwarf: [
    'Nada supera a firmeza de boa pedra, bom ferro e palavra cumprida.',
    'Mãos calejadas e coração teimoso: assim se constrói algo que dura.',
    'Se a fundação for sólida, nenhum inverno derruba nosso lar.',
  ],
  orc: [
    'Sangue quente, braço firme e barriga cheia — não peço muito mais.',
    'Quem protege o bando com coragem merece respeito na fogueira.',
    'O vale é duro, mas nós somos mais duros ainda.',
  ],
};

/**
 * Gera o pensamento vivo humano exibido na aba Ficha do Inspetor e no Modo "Seguir Vida".
 * 100% puro, sem consumo do RNG global e sem alocações pesadas (.filter/.sort).
 */
export function computeLiveThought(agent: Agent, world: WorldState): string {
  // 1. Estados críticos e especiais
  if (!agent.alive) return 'Em descanso eterno, guardado na memória do vale.';

  if (agent.inDungeonId) {
    return pickStableThought(
      [
        'Cada corredor deste subsolo pede ouvidos atentos e passo firme.',
        'Mantenho a arma pronta; o escuro aqui embaixo não perdoa distração.',
      ],
      world,
      agent,
      101
    );
  }

  if (agent.captiveInStructureId) {
    return pickStableThought(
      [
        'Preciso resistir... sei que o pessoal da vila não vai me abandonar.',
        'Conto os minutos nesta jaula esperando ouvir passos amigos.',
      ],
      world,
      agent,
      102
    );
  }

  if (agent.unconscious) {
    return agent.deathSaves?.stable
      ? 'Tudo está turvo, mas sinto a respiração voltar aos poucos...'
      : 'As forças estão escapando... preciso que alguém me alcance logo...';
  }

  if (agent.mentalBreak) {
    if (agent.mentalBreak.kind === 'hide_in_room') {
      return 'Preciso de silêncio e um canto só meu até o peito acalmar.';
    }
    if (agent.mentalBreak.kind === 'binge_eat') {
      return 'Minha cabeça não para... comer algo quente talvez alivie esse nó.';
    }
    return 'A mente está pesada demais agora; preciso caminhar sem rumo um pouco.';
  }

  if (agent.action === 'fleeing') {
    return pickStableThought(
      [
        'Preciso sair daqui depressa antes que o perigo me alcance!',
        'Não dá para encarar isso agora — melhor correr para um lugar seguro!',
      ],
      world,
      agent,
      103
    );
  }

  if (agent.action === 'defending') {
    // Todas as variantes preservam explicitamente "defender" (contrato dos testes).
    return pickStableThought(
      [
        'Em guarda firme para defender a aldeia e quem eu amo!',
        'Ninguém passa daqui enquanto eu puder defender nosso povo!',
        'Respirar fundo, firmar os pés e defender este lar até o fim!',
      ],
      world,
      agent,
      104
    );
  }

  if (agent.needs.hunger > 75) {
    return pickStableThought(
      [
        'Meu estômago aperta — preciso comer alguma coisa antes de perder o ritmo.',
        'Fome brava hoje... mal consigo pensar em outra coisa além de um prato quente.',
      ],
      world,
      agent,
      105
    );
  }

  if (agent.needs.health < 45) {
    return pickStableThought(
      [
        'O corpo dói bastante; preciso de cuidados e repouso logo.',
        'Estou bem debilitado... melhor poupar forças antes de piorar.',
      ],
      world,
      agent,
      106
    );
  }

  if (agent.needs.energy < 22) {
    return pickStableThought(
      [
        'As pálpebras pesam de sono; só quero encostar a cabeça no abrigo.',
        'Dia comprido demais... meus ombros pedem descanso.',
      ],
      world,
      agent,
      107
    );
  }

  // 2. Contexto imediato (abrigo, acampamento, dramas, despedidas, hobbies, ameaça, clima)
  if (agent.activeCamp) {
    return 'O estalar da fogueira portátil aquece a noite longe de casa.';
  }

  if (agent.isInsideHouse) {
    const partner = findAlivePartner(world, agent);
    if (partner && partner.isInsideHouse && partner.homeId && partner.homeId === agent.homeId) {
      return `Descansando aquecido em casa ao lado de ${partner.name}.`;
    }
    return agent.species === 'goblin'
      ? 'Recolhido na tenda tribal recuperando o fôlego.'
      : 'Dormindo aquecido dentro do abrigo enquanto o vale respira.';
  }

  const quarrel = getAgentActiveQuarrel(agent);
  if (quarrel) {
    return 'Aquele bate-boca perto do fogo ainda me deixou de cabeça quente...';
  }

  const farewell = getAgentActiveFarewell(agent);
  if (farewell) {
    if (farewell.kind === 'departure') {
      return 'Que voltem inteiros da expedição... já fico apertado só de ver partirem.';
    }
    if (farewell.kind === 'reunion_worry') {
      return 'Ainda bem que escaparam com vida; agora é cuidar dos feridos.';
    }
    return 'Que alívio vê-los de volta sãos e salvos na vila!';
  }

  const hobby = getAgentActiveHobby(agent);
  if (hobby) {
    switch (hobby.kind) {
      case 'children_play':
        return 'Haha, ninguém me alcança correndo pela clareira!';
      case 'memorial_visit':
        return 'Deixo um momento de silêncio e saudade para quem abriu caminho por nós.';
      case 'miracle_prayer':
        return 'Sinto uma paz rara neste chão tocado pelos céus...';
      case 'stargazing':
        return 'Sob um céu tão estrelado, os problemas do dia parecem menores.';
      case 'stance_training':
        return 'Base firme, guarda alta — treino hoje para não vacilar amanhã.';
    }
  }

  if (world.activeBossThreat && world.activeBossThreat.state !== 'defeated') {
    if (agent.personality === 'Corajoso' || agent.acquiredTraits.includes('Veterano')) {
      return 'Essa sombra nas ruínas não vai me dobrar; precisamos ficar prontos.';
    }
    if (agent.acquiredTraits.includes('Devoto')) {
      return 'Que a luz guarde nossas casas daquela presença sombria no vale.';
    }
    return 'Sinto um arrepio ruim só de pensar na ameaça que ronda as ruínas.';
  }

  if (world.naturalWeather) {
    if (world.naturalWeather.kind === 'heatwave_drought') {
      return 'Esse sol seco racha a terra e deixa a garganta em brasa.';
    }
    if (world.naturalWeather.kind === 'passing_hurricane') {
      return 'O vendaval quase arranca o chão dos pés — todo cuidado é pouco!';
    }
    return 'A chuva fria e os trovões não dão trégua lá fora hoje.';
  }

  if (world.divineWeather) {
    if (world.divineWeather.kind === 'fertile_rain') {
      return 'Que chuva mansa e abençoada! A terra já cheira a broto novo.';
    }
    if (world.divineWeather.kind === 'controlled_storm' || world.divineWeather.kind === 'severe_storm') {
      return 'O céu fechou de repente com raios — sinal forte lá no alto.';
    }
    if (world.divineWeather.kind === 'heatwave_drought') {
      return 'Um calor incomum tomou conta do vale inteiro.';
    }
  }

  // 3. Vida afetiva, inspirações, memórias recentes e milagres
  if (agent.inspiration) {
    return agent.inspiration.kind === 'forge_masterwork'
      ? 'Minhas mãos estão firmes hoje — sinto que posso forjar algo inesquecível!'
      : 'Tudo parece mais claro hoje; estou aprendendo num piscar de olhos.';
  }

  const currentDay = world.time.totalDays;
  const topMemory =
    agent.moodMemories && agent.moodMemories.length > 0 && agent.moodMemories[0].expiresDay >= currentDay
      ? agent.moodMemories[0]
      : null;

  if (topMemory && (agent.action === 'wandering' || agent.action === 'socializing' || topMemory.kind === 'lost_loved_one')) {
    switch (topMemory.kind) {
      case 'lost_loved_one':
        return 'O peito ainda aperta com a falta de quem se foi...';
      case 'festival':
        return 'A música e as risadas do festival ainda aquecem meu ânimo!';
      case 'goal_fulfilled':
        return 'Consegui cumprir o que tanto busquei — que orgulho bom!';
      case 'rescued':
        return 'Respirar em liberdade de novo vale mais que todo o ouro do vale.';
      case 'heirloom_broken':
        return 'Ainda dói ver aquela herança de família avariada em combate.';
      case 'care_comfort':
        return 'É bom saber que tenho gente por perto que cuida de mim.';
      case 'visitor_cheer':
        return 'As histórias daquele viajante me deixaram curioso sobre o que há além.';
      case 'miracle_awe':
        return 'Depois daquele sinal nos céus, meu coração ficou mais sereno.';
      case 'combat_victory':
        return 'Saímos por cima daquela luta — o braço ainda vibra de adrenalina!';
      case 'social_friction':
        return 'Talvez eu deva deixar a poeira baixar antes de conversar de novo.';
      default:
        break;
    }
  }

  // Reação pessoal a milagre recente (<= 7 dias) durante momentos calmos
  if (
    (agent.action === 'wandering' || agent.action === 'socializing') &&
    world.miracleMemories &&
    world.miracleMemories.length > 0
  ) {
    const latestMiracle = world.miracleMemories[0];
    if (currentDay - latestMiracle.day <= 7) {
      if (agent.acquiredTraits.includes('Devoto')) {
        return latestMiracle.positive
          ? 'Os céus realmente olharam por nós; meu coração transborda gratidão.'
          : 'Aquela provação nos lembra de permanecer humildes e unidos.';
      }
      if (
        agent.personality === 'Cauteloso' ||
        agent.personality === 'Curioso'
      ) {
        return 'Todos chamam de milagre, mas fico pensando se não foi só obra do vento.';
      }
    }
  }

  // 4. Ações ativas com tom humano
  if (agent.action === 'socializing') {
    const partner = findAlivePartner(world, agent);
    if (partner && Math.hypot(partner.x - agent.x, partner.y - agent.y) < 120) {
      return pickStableThought(
        [
          `O dia fica muito mais leve quando passo um tempo ao lado de ${partner.name}.`,
          `Gosto de ouvir ${partner.name} falar perto do calor do fogo.`,
        ],
        world,
        agent,
        201
      );
    }
    const friendName = findBestFriendName(world, agent);
    if (friendName) {
      return `Boa conversa perto da fogueira — sempre bom reencontrar gente como ${friendName}.`;
    }
    return 'Trocando histórias e risadas perto do calor da fogueira.';
  }

  if (agent.action === 'celebrating') return 'Hoje é dia de brindar, sorrir e celebrar com a vila!';
  if (agent.action === 'visiting_memorial') return 'Recordando com carinho quem deixou sua marca aqui.';
  if (agent.action === 'rescuing') return 'Aguente firme — estou indo tirar você de lá!';
  if (agent.action === 'exploring') {
    return pickStableThought(
      [
        'Olhos atentos além da clareira; nunca se sabe o que o vale esconde.',
        'Cada trilha nova revela um pedaço a mais do nosso mundo.',
      ],
      world,
      agent,
      202
    );
  }
  if (agent.action === 'discovering') return 'Espere... acho que encontrei um jeito muito melhor de fazer isso!';
  if (agent.action === 'fishing') return 'Linha na água, mente calma — só esperando a boia afundar.';
  if (agent.action === 'farming') {
    return world.time.season === 'Inverno'
      ? 'A terra dorme sob a geada; logo a primavera desperta os canteiros.'
      : 'Mãos na terra úmida — cuidando para que não falte comida na mesa.';
  }
  if (agent.action === 'hunting') return 'Passo leve na relva e olhos atentos nos rastros da mata.';
  if (agent.action === 'healing') return 'Concentrando calma e calor para devolver o fôlego a quem precisa.';
  if (agent.action === 'praying') {
    return agent.prophet
      ? 'Em silêncio diante do sagrado, escuto o pulso antigo deste vale.'
      : 'Elevo uma prece serena para que a paz e a proteção sigam com a nossa vila.';
  }
  if (agent.action === 'building') return 'Viga firme no lugar — mais um teto seguro para a nossa aldeia.';
  if (agent.action === 'chopping') return 'Boa madeira garante fogueira acesa e abrigos resistentes.';
  if (agent.action === 'mining') return 'Cada golpe na rocha aproxima a forja de armas melhores.';
  if (agent.action === 'forging') return 'O aço no ponto certo e o ritmo do martelo acalmam minha mente.';
  if (agent.action === 'trading') return 'Bons negócios mantêm a vila girando e as bolsas cheias.';

  // 5. Luto, Meta Pessoal, Idade, Raça, Estação e Personalidade
  if (agent.acquiredTraits.includes('Luto')) {
    return 'Sigo em frente, levando comigo as lembranças de quem partiu.';
  }

  if (agent.lifeGoal && agent.lifeStage === 'adult') {
    switch (agent.lifeGoal.k) {
      case 'master_craft':
        return 'Quero dominar a bigorna até meu nome ser lembrado em cada lâmina.';
      case 'build_home':
        return 'Sonho em ver um lar firme e aconchegante de pé para chamar de meu.';
      case 'raise_family':
        return 'Torço para encontrar calma, parceria e construir minha família neste vale.';
      case 'guild_glory':
        return 'Quero conquistar feitos dignos de serem cantados no salão da Guilda.';
      case 'protect_village':
        return 'Enquanto eu tiver forças, vou vigiar este povo e mantê-lo a salvo.';
      case 'wealth':
        return 'Juntando moeda por moeda — segurança se constrói com boa reserva.';
      case 'lore_seeker':
        return 'Há tantos segredos antigos neste vale que eu ainda quero desvendar.';
    }
  }

  if (agent.lifeStage === 'child') {
    return pickStableThought(
      [
        'Quando eu crescer, quero conhecer cada cantinho além das árvores!',
        'Os adultos trabalham sério, mas brincar na clareira é bem mais divertido.',
        'Adoro ouvir as histórias de monstros e heróis perto da fogueira.',
      ],
      world,
      agent,
      301
    );
  }

  if (agent.lifeStage === 'elder') {
    return pickStableThought(
      [
        'Já vi muitas estações passarem... dá gosto ver os jovens mantendo a vila viva.',
        'O passo ficou mais calmo, mas a memória guarda cada rosto deste vale.',
        'Paciência e união sempre salvaram a aldeia nos anos difíceis.',
      ],
      world,
      agent,
      302
    );
  }

  const race = getAgentRace(agent);
  const racePool = RACE_IDLE_THOUGHTS[race] ?? RACE_IDLE_THOUGHTS.human;
  const seasonPool = SEASON_LINES[world.time.season];
  const personalityPool = PERSONALITY_IDLE_LINES[agent.personality];

  // Mistura determinística sem criar arrays extras no hot path
  const totalCount = racePool.length + seasonPool.length + personalityPool.length;
  const bucket = Math.floor((world.elapsedRealSeconds ?? 0) / THOUGHT_BUCKET_SEC);
  let h =
    ((world.seed >>> 0) ^
      Math.imul((world.time.totalDays | 0) + 1, 2654435761) ^
      Math.imul(bucket + 1, 0x9e3779b1) ^
      409) >>>
    0;
  for (let i = 0; i < agent.id.length; i++) {
    h ^= agent.id.charCodeAt(i);
    h = Math.imul(h, 16777619) >>> 0;
  }
  const slot = h % totalCount;
  if (slot < racePool.length) return racePool[slot];
  if (slot < racePool.length + seasonPool.length) return seasonPool[slot - racePool.length];
  return personalityPool[slot - racePool.length - seasonPool.length];
}

/**
 * Emite falas dinâmicas curtas e enfileira voz murmurada suave (Web Audio)
 * de acordo com ação, estação, personalidade e proximidade social.
 */
export function updateAgentDialogue(
  agent: Agent,
  world: WorldState,
  simDt: number,
  rng: () => number
): void {
  if (!agent.alive) {
    agent.speech = null;
    agent.pendingReply = null;
    return;
  }

  // Atualiza pensamento ao vivo com throttle (~2s) ou imediatamente ao trocar de ação (0 bytes no save)
  const nowSec = world.elapsedRealSeconds ?? 0;
  const cached = thoughtThrottleByAgent.get(agent);
  if (
    !cached ||
    cached.lastAction !== agent.action ||
    nowSec >= cached.nextUpdateSec ||
    !agent.thought
  ) {
    agent.thought = computeLiveThought(agent, world);
    thoughtThrottleByAgent.set(agent, {
      nextUpdateSec: nowSec + LIVE_THOUGHT_THROTTLE_SEC,
      lastAction: agent.action,
    });
  }

  if (agent.unconscious || agent.action === 'unconscious') {
    agent.speech = null;
    agent.pendingReply = null;
    return;
  }

  if (agent.speech) {
    agent.speech.timer -= simDt;
    if (agent.speech.timer <= 0) {
      agent.speech = null;
    }
  }

  // 1. Verificações contínuas de crise/urgência que furam o cooldown ordinário
  if (agent.action === 'defending' && (!agent.speech || agent.speech.priority < 10)) {
    agent.pendingReply = null;
    triggerContextualSpeech(agent, { kind: 'defending' }, world, rng);
    return;
  }
  if (agent.needs.hunger >= 88 && (!agent.speech || agent.speech.priority < 8)) {
    agent.pendingReply = null;
    triggerContextualSpeech(agent, { kind: 'severe_hunger' }, world, rng);
    return;
  }
  if (agent.needs.health <= 32 && (!agent.speech || agent.speech.priority < 8)) {
    agent.pendingReply = null;
    triggerContextualSpeech(agent, { kind: 'critical_health' }, world, rng);
    return;
  }

  // 1b. Processa resposta agendada de mini-diálogo A -> B (cancela em crise/afastamento)
  if (agent.pendingReply) {
    const replyRng = createRng(
      (world.seed ^
        Math.floor(world.elapsedRealSeconds * 10) ^
        (agent.id.length * 2654435761) ^
        Math.floor(world.time.totalDays * 131)) >>>
        0
    );
    if (stepPendingReply(agent, world, replyRng)) {
      return;
    }
  }
  if (
    world.naturalWeather &&
    !agent.isInsideHouse &&
    (!agent.speech || agent.speech.priority < 7) &&
    rng() < 0.06 * simDt
  ) {
    triggerContextualSpeech(agent, { kind: 'extreme_weather' }, world, rng);
    return;
  }

  if (agent.needs.hunger >= 80 || agent.hp / Math.max(1, agent.maxHp) < 0.5) {
    return;
  }

  if (agent.speechCooldown > 0) {
    agent.speechCooldown -= simDt;
    return;
  }

  if (agent.isInsideHouse || agent.action === 'resting') return;

  // Chance controlada para manter falas naturais e nunca poluídas
  const talkChance =
    agent.action === 'socializing'
      ? 0.56
      : agent.personality === 'Sociável'
        ? 0.28
        : 0.16;

  if (rng() > talkChance * simDt) {
    // v0.29.3: Prece espontânea ao jogador (sub-RNG isolado, prioridade 5.5, zero deslocamento do RNG global)
    if (world.time.totalDays > 7) {
      tryTriggerSpontaneousPrayer(agent, world);
    }
    return;
  }

  const nearby = world.agents.find(
    (other) =>
      other.alive &&
      other.id !== agent.id &&
      !other.isInsideHouse &&
      Math.hypot(other.x - agent.x, other.y - agent.y) < 130
  );

  let text = '';
  let priority = 3;

  const dialogueRng = createRng(
    (world.seed ^
      Math.floor(world.elapsedRealSeconds * 10) ^
      (agent.id.length * 2654435761) ^
      (agent.id.charCodeAt(agent.id.length - 1) || 0) * 97 ^
      Math.floor(world.time.totalDays * 131)) >>>
      0
  );

  if (nearby && (agent.action === 'socializing' || dialogueRng() < 0.48)) {
    // Mini-diálogo em dupla (A -> B) quando ambos estão livres e próximos
    if (
      !nearby.pendingReply &&
      !isAgentInSpeechCrisis(nearby) &&
      (!nearby.speech || nearby.speech.priority < 6) &&
      dialogueRng() < (agent.action === 'socializing' ? 0.72 : 0.45)
    ) {
      if (triggerDuetDialogue(agent, nearby, world, dialogueRng)) {
        return;
      }
    }

    const isPartner = agent.partnerId === nearby.id;
    const rel = agent.relationships[nearby.id];
    if (isPartner) {
      text =
        pickFreshLine(
          [
            `${nearby.name}, como foi seu dia?`,
            `Fico tranquilo com você por perto, ${nearby.name}.`,
            `Nosso lar está ficando acolhedor, ${nearby.name}!`,
          ],
          world,
          dialogueRng
        ) ?? `${nearby.name}, como foi seu dia?`;
      priority = 7;
    } else if (rel?.relation === 'rival') {
      text =
        pickFreshLine(
          [
            `Não concordo com seu jeito, ${nearby.name}.`,
            `Cada um cuida do seu, ${nearby.name}.`,
          ],
          world,
          dialogueRng
        ) ?? `Cada um cuida do seu, ${nearby.name}.`;
      priority = 6;
    } else if (rel?.relation === 'friend') {
      text =
        pickFreshLine(
          [
            `Bom te ver, ${nearby.name}!`,
            `Vamos dar conta disso juntos, ${nearby.name}.`,
            `A fogueira está ótima hoje, né ${nearby.name}?`,
          ],
          world,
          dialogueRng
        ) ?? `Bom te ver, ${nearby.name}!`;
      priority = 6;
    } else {
      text =
        pickFreshLine(
          [
            `Olá, ${nearby.name}! Tudo bem por aí?`,
            `O dia está rendendo bem, ${nearby.name}.`,
          ],
          world,
          dialogueRng
        ) ?? `Olá, ${nearby.name}!`;
      priority = 5;
    }
  } else {
    // Primeiro tenta consumir uma fala fresca da IA coerente com categoria/tom
    const preferredCategory: ChatterCategory | undefined =
      agent.action === 'fishing' || agent.action === 'farming' || agent.action === 'building' || agent.action === 'hunting'
        ? 'work'
        : agent.action === 'exploring'
          ? 'dungeon_rumor'
          : undefined;
    const aiSolo = consumeAiSoloLine(world, agent, dialogueRng, preferredCategory);
    if (aiSolo) {
      text = aiSolo.text;
      priority = aiSolo.category === 'world_news' ? 5 : 4;
    } else if (agent.action === 'fishing') {
      text = pickFreshLine(['Paciência... senti um puxão na linha!', 'O rio está cheio de peixes hoje.'], world, dialogueRng) ?? 'O rio está cheio de peixes hoje.';
      priority = 4;
    } else if (agent.action === 'farming') {
      text = pickFreshLine(['Terra fofa e brotos fortes!', 'Logo teremos boa colheita na horta.'], world, dialogueRng) ?? 'Logo teremos boa colheita na horta.';
      priority = 4;
    } else if (agent.action === 'healing') {
      text = pickFreshLine(['Respire fundo, a força já está voltando.', 'Que o calor sereno renove seu vigor.'], world, dialogueRng) ?? 'Respire fundo, a força já está voltando.';
      priority = 6;
    } else if (agent.action === 'hunting') {
      text = pickFreshLine(['Silêncio... avistei movimento ali.', 'Firme com a lança!'], world, dialogueRng) ?? 'Firme com a lança!';
      priority = 4;
    } else if (agent.action === 'building') {
      text = pickFreshLine(['Mais uma viga bem firme!', 'Essa casa vai resistir ao inverno.'], world, dialogueRng) ?? 'Mais uma viga bem firme!';
      priority = 4;
    } else if (dialogueRng() < 0.55) {
      text = buildDynamicOfflineLine(agent, world, dialogueRng, nearby);
      priority = 3;
    } else if (dialogueRng() < 0.5) {
      text = pickFreshLine(SEASON_LINES[world.time.season], world, dialogueRng) ?? SEASON_LINES[world.time.season][0];
      priority = 3;
    } else {
      text = pickFreshLine(PERSONALITY_IDLE_LINES[agent.personality], world, dialogueRng) ?? PERSONALITY_IDLE_LINES[agent.personality][0];
      priority = 2;
    }
  }

  if (!text) return;

  agent.speech = {
    text,
    timer: 4.0 + rng() * 1.4,
    priority,
  };
  agent.speechCooldown = 5.5 + rng() * 6.0;
  recordShownSpeechLine(world, text);

  if (world.pendingVoices.length < 4) {
    world.pendingVoices.push({
      agentId: agent.id,
      lifeStage: agent.lifeStage,
      x: agent.x,
      y: agent.y,
    });
  }
}
