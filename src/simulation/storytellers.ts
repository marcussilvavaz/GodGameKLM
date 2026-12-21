import type { ChronicleChapter, StorytellerId, WorldState } from '../types/world';

export interface StorytellerProfile {
  id: StorytellerId;
  name: string;
  subtitle: string;
  description: string;
  globalCooldownMinDays: number;
  globalCooldownMaxDays: number;
  ignoresGlobalCooldown: boolean;
  crisisChanceMultiplier: number;
  positiveEventMultiplier: number;
  yearTensionStep: number;
}

export const STORYTELLER_PROFILES: Record<StorytellerId, StorytellerProfile> = {
  classic: {
    id: 'classic',
    name: 'Crônica Clássica',
    subtitle: 'Estilo Cassandra',
    description:
      'Tensão progressiva equilibrada: no máximo 1 grande crise por vez, com respiro de 4 a 6 dias.',
    globalCooldownMinDays: 4,
    globalCooldownMaxDays: 6,
    ignoresGlobalCooldown: false,
    crisisChanceMultiplier: 1.0,
    positiveEventMultiplier: 1.0,
    yearTensionStep: 0.05,
  },
  serene: {
    id: 'serene',
    name: 'Vale Sereno',
    subtitle: 'Estilo Phoebe',
    description:
      'Longos períodos de paz (respiro de 8 a 12 dias), menos crises severas e mais eventos benignos.',
    globalCooldownMinDays: 8,
    globalCooldownMaxDays: 12,
    ignoresGlobalCooldown: false,
    crisisChanceMultiplier: 0.5,
    positiveEventMultiplier: 1.65,
    yearTensionStep: 0.02,
  },
  chaos: {
    id: 'chaos',
    name: 'Caos Selvagem',
    subtitle: 'Estilo Randy',
    description:
      'Imprevisível e sem respiro global entre crises após o início seguro (Dia 8+ e > 6 humanos).',
    globalCooldownMinDays: 0,
    globalCooldownMaxDays: 0,
    ignoresGlobalCooldown: true,
    crisisChanceMultiplier: 1.35,
    positiveEventMultiplier: 1.35,
    yearTensionStep: 0.07,
  },
};

export const STORYTELLER_LIST: StorytellerProfile[] = [
  STORYTELLER_PROFILES.classic,
  STORYTELLER_PROFILES.serene,
  STORYTELLER_PROFILES.chaos,
];

export function sanitizeStorytellerId(raw: unknown): StorytellerId {
  if (raw === 'classic' || raw === 'serene' || raw === 'chaos') return raw;
  return 'classic';
}

export function getStorytellerId(world: WorldState): StorytellerId {
  return sanitizeStorytellerId(world.storytellerId);
}

export function getStorytellerProfile(world: WorldState): StorytellerProfile {
  return STORYTELLER_PROFILES[getStorytellerId(world)];
}

export function hasActiveMajorCrisis(world: WorldState): boolean {
  const activeBoss = Boolean(
    world.activeBossThreat && world.activeBossThreat.state !== 'defeated'
  );
  const activeCrisisEvent = Boolean(
    world.activeWorldEvent &&
      world.activeWorldEvent.kind !== 'bountiful_season' &&
      world.time.totalDays < world.activeWorldEvent.expiresDay
  );
  return Boolean(
    world.activeGoblinRaid || world.naturalWeather || activeBoss || activeCrisisEvent
  );
}

/**
 * Avalia se o Narrador permite o início de uma nova grande crise hoje
 * (Raid Goblin, Fenda do Lich ou Clima Extremo Natural).
 * Sempre preserva a proteção inicial contra extermínio nos Dias 1-7 ou com <= 6 humanos.
 */
export function canStartMajorCrisis(world: WorldState): boolean {
  if (world.time.totalDays < 8) return false;
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
  if (aliveHumans <= 6) return false;

  const profile = getStorytellerProfile(world);
  if (profile.ignoresGlobalCooldown) {
    return true;
  }

  if (hasActiveMajorCrisis(world)) {
    return false;
  }

  const cooldownUntil = world.globalCrisisCooldownUntilDay ?? -999;
  return world.time.totalDays >= cooldownUntil;
}

/**
 * Registra o respiro global após o início de uma grande crise
 * (em Caos Selvagem, o respiro global não é aplicado).
 */
export function markMajorCrisisTriggered(world: WorldState, rng: () => number): void {
  const profile = getStorytellerProfile(world);
  if (profile.ignoresGlobalCooldown) return;

  const span = Math.max(1, profile.globalCooldownMaxDays - profile.globalCooldownMinDays + 1);
  const offset = profile.globalCooldownMinDays + Math.floor(rng() * span);
  const nextCooldown = world.time.totalDays + offset;
  world.globalCrisisCooldownUntilDay = Math.max(
    world.globalCrisisCooldownUntilDay ?? -999,
    nextCooldown
  );
}

export function getCrisisProbabilityMultiplier(world: WorldState): number {
  const profile = getStorytellerProfile(world);
  const yearBonus = Math.max(0, world.time.year - 1) * profile.yearTensionStep;
  return Math.min(2.0, profile.crisisChanceMultiplier + yearBonus);
}

export function getPositiveEventProbabilityMultiplier(world: WorldState): number {
  return getStorytellerProfile(world).positiveEventMultiplier;
}

export const MAX_DETAILED_CHRONICLES = 40;
export const MAX_ERA_SUMMARIES = 5;

function mergeIntoEraSummary(
  base: ChronicleChapter | undefined,
  chapters: ChronicleChapter[],
  id: string,
  title: string,
  startYear: number,
  endYear: number
): ChronicleChapter {
  let births = base?.statsSnapshot.birthsOrNewcomers ?? 0;
  let deaths = base?.statsSnapshot.deaths ?? 0;
  let lastPop = base?.statsSnapshot.population ?? 0;
  let lastHouses = base?.statsSnapshot.houses ?? 0;
  let lastClans = base?.statsSnapshot.clans ?? 0;
  let eraLabel = base?.eraLabel ?? 'Eras Antigas';
  const highlights: string[] = base ? [...base.highlights] : [];
  const seen = new Set(highlights);

  for (const ch of chapters) {
    births += ch.statsSnapshot?.birthsOrNewcomers ?? 0;
    deaths += ch.statsSnapshot?.deaths ?? 0;
    lastPop = ch.statsSnapshot?.population ?? lastPop;
    lastHouses = ch.statsSnapshot?.houses ?? lastHouses;
    lastClans = ch.statsSnapshot?.clans ?? lastClans;
    if (ch.eraLabel) eraLabel = ch.eraLabel;
    for (const h of ch.highlights ?? []) {
      if (highlights.length >= 8) break;
      if (!seen.has(h)) {
        seen.add(h);
        highlights.push(h);
      }
    }
    if (highlights.length < 8 && !ch.id.startsWith('era_archive_')) {
      const line = `Ano ${ch.year}: ${ch.title}`;
      if (!seen.has(line)) {
        seen.add(line);
        highlights.push(line);
      }
    }
  }

  return {
    id,
    year: startYear,
    eraLabel,
    title,
    summary: `Síntese histórica dos Anos ${startYear} a ${endYear}: ${births} nascimentos ou chegadas e ${deaths} partidas registradas no período, encerrado com ${lastPop} moradores, ${lastHouses} moradias e ${lastClans} clãs ativos.`,
    highlights: highlights.slice(0, 8),
    vignetteKind: base?.vignetteKind ?? chapters[chapters.length - 1]?.vignetteKind ?? 'season',
    statsSnapshot: {
      population: lastPop,
      birthsOrNewcomers: births,
      deaths,
      houses: lastHouses,
      clans: lastClans,
    },
  };
}

/**
 * Mantém os últimos `MAX_DETAILED_CHRONICLES` (40) capítulos anuais detalhados e compila
 * capítulos mais antigos em resumos de era (`era_archive_*`), garantindo teto estável <= 45.
 */
export function compactChroniclesHistory(chronicles: ChronicleChapter[]): {
  chronicles: ChronicleChapter[];
  compactedCount: number;
} {
  if (!Array.isArray(chronicles) || chronicles.length <= MAX_DETAILED_CHRONICLES) {
    return { chronicles: Array.isArray(chronicles) ? chronicles : [], compactedCount: 0 };
  }

  const before = chronicles.length;
  const archiveMap = new Map<string, ChronicleChapter>();
  const yearly: ChronicleChapter[] = [];

  for (const ch of chronicles) {
    if (ch.id.startsWith('era_archive_')) {
      archiveMap.set(ch.id, ch);
    } else {
      yearly.push(ch);
    }
  }

  yearly.sort((a, b) => a.year - b.year);
  let detailed = yearly;
  if (yearly.length > MAX_DETAILED_CHRONICLES) {
    const overflowCount = yearly.length - MAX_DETAILED_CHRONICLES;
    const overflow = yearly.slice(0, overflowCount);
    detailed = yearly.slice(overflowCount);

    const byDecade = new Map<number, ChronicleChapter[]>();
    for (const ch of overflow) {
      const decadeStart = Math.floor(Math.max(0, ch.year - 1) / 10) * 10 + 1;
      const bucket = byDecade.get(decadeStart) ?? [];
      bucket.push(ch);
      byDecade.set(decadeStart, bucket);
    }

    for (const [decadeStart, bucket] of byDecade.entries()) {
      const decadeEnd = decadeStart + 9;
      const id = `era_archive_${decadeStart}_${decadeEnd}`;
      const existing = archiveMap.get(id);
      archiveMap.set(
        id,
        mergeIntoEraSummary(
          existing,
          bucket,
          id,
          `Compêndio dos Anos ${decadeStart}–${decadeEnd}`,
          existing ? Math.min(existing.year, bucket[0].year) : decadeStart,
          Math.max(decadeEnd, bucket[bucket.length - 1].year)
        )
      );
    }
  }

  let archives = Array.from(archiveMap.values()).sort((a, b) => a.year - b.year);
  if (archives.length > MAX_ERA_SUMMARIES) {
    const collapseCount = archives.length - (MAX_ERA_SUMMARIES - 1);
    const toCollapse = archives.slice(0, collapseCount);
    const kept = archives.slice(collapseCount);
    const earliest = toCollapse[0].year;
    const latestEnd = Math.max(
      toCollapse[toCollapse.length - 1].year + 9,
      earliest
    );
    const ancient = mergeIntoEraSummary(
      undefined,
      toCollapse,
      'era_archive_ancient',
      'Anais das Eras Antigas',
      earliest,
      latestEnd
    );
    archives = [ancient, ...kept];
  }

  const next = [...archives, ...detailed];
  return {
    chronicles: next,
    compactedCount: Math.max(0, before - next.length),
  };
}

