import type { CivilizedRace, Village } from '../types/world';

export type RealmGlyph = 'crown' | 'leaf' | 'anvil' | 'tusks';

export interface RealmIdentity {
  readonly race: CivilizedRace;
  readonly primaryHex: string;
  readonly borderHex: string;
  readonly borderRgba: string;
  readonly glyph: RealmGlyph;
  readonly isSecondaryPalette: boolean;
}

const RACE_GLYPHS: Readonly<Record<CivilizedRace, RealmGlyph>> = {
  human: 'crown',
  elf: 'leaf',
  dwarf: 'anvil',
  orc: 'tusks',
};

const PRIMARY_REALM_BY_RACE: Readonly<Record<CivilizedRace, RealmIdentity>> = {
  human: {
    race: 'human',
    primaryHex: '#2B5EA7',
    borderHex: '#D8B25C',
    borderRgba: 'rgba(43, 94, 167, 0.50)',
    glyph: 'crown',
    isSecondaryPalette: false,
  },
  elf: {
    race: 'elf',
    primaryHex: '#2E7D5B',
    borderHex: '#D4DCE0',
    borderRgba: 'rgba(46, 125, 91, 0.50)',
    glyph: 'leaf',
    isSecondaryPalette: false,
  },
  dwarf: {
    race: 'dwarf',
    primaryHex: '#A65E2E',
    borderHex: '#CFA06B',
    borderRgba: 'rgba(166, 94, 46, 0.50)',
    glyph: 'anvil',
    isSecondaryPalette: false,
  },
  orc: {
    race: 'orc',
    primaryHex: '#9E2A2B',
    borderHex: '#E6D9C2',
    borderRgba: 'rgba(158, 42, 43, 0.50)',
    glyph: 'tusks',
    isSecondaryPalette: false,
  },
};

const SECONDARY_PALETTES = [
  { primaryHex: '#6D4C9E', borderHex: '#D8C7EE', borderRgba: 'rgba(109, 76, 158, 0.50)' }, // Púrpura-real
  { primaryHex: '#2A7B88', borderHex: '#C7E2E7', borderRgba: 'rgba(42, 123, 136, 0.50)' }, // Azul-petróleo
  { primaryHex: '#B8862D', borderHex: '#EBD8A8', borderRgba: 'rgba(184, 134, 45, 0.50)' }, // Ocre-real
  { primaryHex: '#5A7436', borderHex: '#D8E2C2', borderRgba: 'rgba(90, 116, 54, 0.50)' }, // Verde-oliva
  { primaryHex: '#9E4D36', borderHex: '#E8CBBF', borderRgba: 'rgba(158, 77, 54, 0.50)' }, // Terracota
] as const;

function buildSecondaryTable(race: CivilizedRace): readonly RealmIdentity[] {
  const glyph = RACE_GLYPHS[race];
  return SECONDARY_PALETTES.map((pal) => ({
    race,
    primaryHex: pal.primaryHex,
    borderHex: pal.borderHex,
    borderRgba: pal.borderRgba,
    glyph,
    isSecondaryPalette: true,
  }));
}

// Matriz estática pré-alocada: zero alocações no loop rAF de 60 FPS.
const SECONDARY_REALM_TABLE: Readonly<Record<CivilizedRace, readonly RealmIdentity[]>> = {
  human: buildSecondaryTable('human'),
  elf: buildSecondaryTable('elf'),
  dwarf: buildSecondaryTable('dwarf'),
  orc: buildSecondaryTable('orc'),
};

function hashStringDeterministic(value: string): number {
  let h = 2166136261;
  for (let i = 0; i < value.length; i++) {
    h ^= value.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Resolve de forma pura, determinística e sem alocações por frame a identidade heráldica
 * (cor primária, borda metálica, borda territorial e glifo racial) de uma vila/reino.
 */
export function getVillageRealmIdentity(
  village: Pick<Village, 'id' | 'race' | 'settlementOrigin'> | null | undefined,
  allVillages?: readonly Pick<Village, 'id' | 'race' | 'settlementOrigin'>[]
): RealmIdentity {
  if (!village) return PRIMARY_REALM_BY_RACE.human;
  const race: CivilizedRace = village.race ?? 'human';

  let secondaryIndex = -1;
  if (village.settlementOrigin === 'split') {
    if (allVillages && allVillages.length > 0) {
      let splitRank = 0;
      for (let i = 0; i < allVillages.length; i++) {
        const other = allVillages[i];
        if (other.id === village.id) break;
        if (other.settlementOrigin === 'split') splitRank++;
      }
      secondaryIndex = splitRank;
    } else {
      secondaryIndex = hashStringDeterministic(village.id);
    }
  } else if (allVillages && allVillages.length > 1) {
    let earlierSameRace = 0;
    let earlierSplits = 0;
    for (let i = 0; i < allVillages.length; i++) {
      const other = allVillages[i];
      if (other.id === village.id) break;
      if (other.settlementOrigin === 'split') earlierSplits++;
      if ((other.race ?? 'human') === race) earlierSameRace++;
    }
    if (earlierSameRace > 0) {
      secondaryIndex = earlierSplits + earlierSameRace - 1;
    }
  }

  if (secondaryIndex >= 0) {
    const table = SECONDARY_REALM_TABLE[race];
    return table[secondaryIndex % table.length];
  }

  return PRIMARY_REALM_BY_RACE[race];
}

/**
 * Rótulo localizado de moradia refletindo raça e nível (Lv.1–3).
 */
export function getRacialHouseLabel(
  race: CivilizedRace | undefined,
  level: number
): string {
  const safeRace: CivilizedRace = race ?? 'human';
  if (safeRace === 'elf') {
    if (level >= 3) return 'Solar Élfico · Nível 3';
    if (level === 2) return 'Pavilhão Élfico · Nível 2';
    return 'Cabana Élfica · Nível 1';
  }
  if (safeRace === 'dwarf') {
    if (level >= 3) return 'Salão Anão · Nível 3';
    if (level === 2) return 'Casa Anã · Nível 2';
    return 'Abrigo Anão · Nível 1';
  }
  if (safeRace === 'orc') {
    if (level >= 3) return 'Fortim Orc · Nível 3';
    if (level === 2) return 'Barraca Orc · Nível 2';
    return 'Cabana Orc · Nível 1';
  }
  if (level >= 3) return 'Casa de Pedra · Nível 3';
  if (level === 2) return 'Casa de Madeira · Nível 2';
  return 'Abrigo Primitivo · Nível 1';
}

/**
 * Título principal do cabeçalho no inspetor: para casas de Elfos, Anões ou Orcs,
 * substitui "Casa de Pedra X" / "Casa de Madeira #X" pelo título racial + número.
 */
export function getRacialHouseTitle(
  race: CivilizedRace | undefined,
  level: number,
  rawName: string
): string {
  const safeRace: CivilizedRace = race ?? 'human';
  if (safeRace === 'human') return rawName;
  const baseLabel = getRacialHouseLabel(safeRace, level).split(' · ')[0];
  const numMatch = rawName.match(/(\d+)\s*$/);
  return numMatch ? `${baseLabel} ${numMatch[1]}` : baseLabel;
}

export function isRealmOwnedStructureKind(kind: string): boolean {
  return (
    kind === 'house' ||
    kind === 'outpost_shelter' ||
    kind === 'watchtower_wood' ||
    kind === 'blacksmith_forge' ||
    kind === 'herbalist_hut' ||
    kind === 'adventurer_guild' ||
    kind === 'market_stall'
  );
}
