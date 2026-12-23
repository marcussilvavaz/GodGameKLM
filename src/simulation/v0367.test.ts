import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  getRacialHouseLabel,
  getRacialHouseTitle,
  getVillageRealmIdentity,
  isRealmOwnedStructureKind,
} from '../render/realmIdentity';
import {
  INTERIOR_HOLE_SPRITES,
  LAZY_SPRITE_FALLBACK_PATHS,
  type SpriteKey,
} from '../render/spriteAssets';
import type { Village } from '../types/world';

function makeVillage(
  id: string,
  race: Village['race'],
  settlementOrigin?: Village['settlementOrigin']
): Pick<Village, 'id' | 'race' | 'settlementOrigin'> {
  return { id, race, settlementOrigin };
}

test('v0.36.7: getVillageRealmIdentity atribui cores e glifos distintos para os 4 reinos iniciais', () => {
  const human = makeVillage('vil_1', 'human', 'founding');
  const elf = makeVillage('vil_2', 'elf', 'racial');
  const dwarf = makeVillage('vil_3', 'dwarf', 'racial');
  const orc = makeVillage('vil_4', 'orc', 'racial');
  const all = [human, elf, dwarf, orc];

  const idH = getVillageRealmIdentity(human, all);
  const idE = getVillageRealmIdentity(elf, all);
  const idD = getVillageRealmIdentity(dwarf, all);
  const idO = getVillageRealmIdentity(orc, all);

  assert.equal(idH.primaryHex, '#2B5EA7');
  assert.equal(idH.borderHex, '#D8B25C');
  assert.equal(idH.glyph, 'crown');
  assert.equal(idH.isSecondaryPalette, false);

  assert.equal(idE.primaryHex, '#2E7D5B');
  assert.equal(idE.borderHex, '#D4DCE0');
  assert.equal(idE.glyph, 'leaf');

  assert.equal(idD.primaryHex, '#A65E2E');
  assert.equal(idD.borderHex, '#CFA06B');
  assert.equal(idD.glyph, 'anvil');

  assert.equal(idO.primaryHex, '#9E2A2B');
  assert.equal(idO.borderHex, '#E6D9C2');
  assert.equal(idO.glyph, 'tusks');

  const primaries = new Set([idH.primaryHex, idE.primaryHex, idD.primaryHex, idO.primaryHex]);
  assert.equal(primaries.size, 4);

  // Zero-allocation: chamadas repetidas retornam a mesma referência estática congelada
  assert.strictEqual(getVillageRealmIdentity(human, all), idH);
  assert.strictEqual(getVillageRealmIdentity(elf, all), idE);
});

test('v0.36.7: vilas de cisão e segundas vilas da mesma raça usam paletas distintas e determinísticas', () => {
  const v1 = makeVillage('vil_1', 'human', 'founding');
  const split1 = makeVillage('vil_5', 'human', 'split');
  const split2 = makeVillage('vil_6', 'human', 'split');
  const elf1 = makeVillage('vil_2', 'elf', 'racial');
  const elf2 = makeVillage('vil_7', 'elf', 'racial');
  const all = [v1, elf1, split1, split2, elf2];

  const id1 = getVillageRealmIdentity(v1, all);
  const idS1 = getVillageRealmIdentity(split1, all);
  const idS2 = getVillageRealmIdentity(split2, all);
  const idE1 = getVillageRealmIdentity(elf1, all);
  const idE2 = getVillageRealmIdentity(elf2, all);

  assert.equal(idS1.isSecondaryPalette, true);
  assert.equal(idS2.isSecondaryPalette, true);
  assert.equal(idS1.glyph, 'crown');
  assert.equal(idS2.glyph, 'crown');
  assert.notEqual(idS1.primaryHex, id1.primaryHex);
  assert.notEqual(idS2.primaryHex, id1.primaryHex);
  assert.notEqual(idS1.primaryHex, idS2.primaryHex);

  assert.equal(idE2.isSecondaryPalette, true);
  assert.equal(idE2.glyph, 'leaf');
  assert.notEqual(idE2.primaryHex, idE1.primaryHex);

  // Determinismo sem passar allVillages (fallback por hash)
  assert.strictEqual(getVillageRealmIdentity(split1), getVillageRealmIdentity(split1));
  assert.equal(getVillageRealmIdentity(split1).isSecondaryPalette, true);
});

test('v0.36.7: getRacialHouseLabel e isRealmOwnedStructureKind cobrem raças, níveis e prédios públicos', () => {
  assert.equal(getRacialHouseLabel('human', 1), 'Abrigo Primitivo · Nível 1');
  assert.equal(getRacialHouseLabel('human', 2), 'Casa de Madeira · Nível 2');
  assert.equal(getRacialHouseLabel('human', 3), 'Casa de Pedra · Nível 3');

  assert.equal(getRacialHouseLabel('elf', 1), 'Cabana Élfica · Nível 1');
  assert.equal(getRacialHouseLabel('elf', 2), 'Pavilhão Élfico · Nível 2');
  assert.equal(getRacialHouseLabel('elf', 3), 'Solar Élfico · Nível 3');

  assert.equal(getRacialHouseLabel('dwarf', 1), 'Abrigo Anão · Nível 1');
  assert.equal(getRacialHouseLabel('dwarf', 2), 'Casa Anã · Nível 2');
  assert.equal(getRacialHouseLabel('dwarf', 3), 'Salão Anão · Nível 3');

  assert.equal(getRacialHouseLabel('orc', 1), 'Cabana Orc · Nível 1');
  assert.equal(getRacialHouseLabel('orc', 2), 'Barraca Orc · Nível 2');
  assert.equal(getRacialHouseLabel('orc', 3), 'Fortim Orc · Nível 3');

  for (const kind of [
    'house',
    'outpost_shelter',
    'watchtower_wood',
    'blacksmith_forge',
    'herbalist_hut',
    'adventurer_guild',
    'market_stall',
  ]) {
    assert.equal(isRealmOwnedStructureKind(kind), true);
  }
  assert.equal(isRealmOwnedStructureKind('clan_banner'), false);
  assert.equal(isRealmOwnedStructureKind('goblin_tent'), false);
  assert.equal(isRealmOwnedStructureKind('memorial_family_tomb'), false);
});

test('v0.36.8b: getRacialHouseTitle substitui nome genérico no inspetor apenas para não-humanos e escudos ficam em lazy load no manifesto', () => {
  assert.equal(getRacialHouseTitle('human', 3, 'Casa de Pedra 2'), 'Casa de Pedra 2');
  assert.equal(getRacialHouseTitle('human', 2, 'Casa de Madeira #1'), 'Casa de Madeira #1');
  assert.equal(getRacialHouseTitle('dwarf', 3, 'Casa de Pedra 3'), 'Salão Anão 3');
  assert.equal(getRacialHouseTitle('elf', 2, 'Casa de Madeira #4'), 'Pavilhão Élfico 4');
  assert.equal(getRacialHouseTitle('orc', 1, 'Abrigo Primitivo 1'), 'Cabana Orc 1');
  assert.equal(getRacialHouseTitle('orc', 3, 'Casa de Pedra 5'), 'Fortim Orc 5');

  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
    sprites: Record<string, string>;
  };
  assert.ok(Object.keys(manifest.sprites).length >= 283);

  const crestKeys: SpriteKey[] = [
    'realm_crest_human',
    'realm_crest_elf',
    'realm_crest_dwarf',
    'realm_crest_orc',
  ];
  for (const key of crestKeys) {
    assert.equal(LAZY_SPRITE_FALLBACK_PATHS[key], `/sprites/${key}.webp`);
    assert.equal(manifest.sprites[key], `/sprites/${key}.webp`);
    assert.equal(INTERIOR_HOLE_SPRITES.has(key), false);
    assert.equal(fs.existsSync(path.resolve(process.cwd(), `public/sprites/${key}.webp`)), true);
  }
});
