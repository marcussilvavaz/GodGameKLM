import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { DUNGEON_SLOT_FALLBACK_KEYS } from '../render/spriteAssets';
import { RIG_TEMPLATE_SPIDER, SPIDER_RIG_SPECS } from '../render/spiderRig';
import {
  PET_COAT_PALETTES,
  QUADRUPED_PET_SPECS,
  resolvePetCoatTintHex,
} from '../render/quadrupedRig';
import { isSlime4FrameSpecies } from '../render/drawMonsters';
import {
  computeFarmBlockLayouts,
  FARM_TILE_SIZE,
  resolveHouseBackyardPosition,
} from '../render/drawStructures';
import {
  computeActiveSetBonuses,
  EQUIPMENT_SET_DEFS,
  resolveAgentEquipmentSlots,
} from './equipmentSets';

const ROOT = path.resolve(process.cwd());

test('v0.35.0: all 36 new WebP assets exist on disk and manifests are synced', () => {
  const assetsManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public/assets/manifest.json'), 'utf8')
  ) as { assets: Record<string, string> };
  const spritesManifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public/sprites/manifest.json'), 'utf8')
  ) as { sprites: Record<string, string> };

  const expectedCharacters = [
    'outfit_winter_rigsheet',
    'robe_caster_rigsheet',
    'armor_hobgoblin_rigsheet',
    'spider_rigsheet',
    'pet_dog_rigsheet',
    'pet_cat_rigsheet',
    'pet_fox_rigsheet',
  ];
  for (const key of expectedCharacters) {
    const file = `${key}.webp`;
    assert.ok(
      fs.existsSync(path.join(ROOT, 'public/assets/characters', file)),
      `missing character webp: ${file}`
    );
    assert.equal(assetsManifest.assets[key], `/assets/characters/${file}`);
    assert.equal(spritesManifest.sprites[key], `/assets/characters/${file}`);
  }

  const expectedAgents = [
    'tool_hammer',
    'tool_torch',
    'item_wood_bundle',
    'item_basket_berries',
    'item_apple',
    'item_meat_cut',
    'item_walking_cane',
    'hat_hood',
  ];
  for (const key of expectedAgents) {
    const file = `${key}.webp`;
    assert.ok(
      fs.existsSync(path.join(ROOT, 'public/sprites/agents', file)),
      `missing agent webp: ${file}`
    );
    assert.equal(spritesManifest.sprites[key], `/sprites/agents/${file}`);
  }

  const expectedSprites = [
    'dungeon_fountain',
    'dungeon_stairs_down',
    'dungeon_lava_crack',
    'dungeon_sarcophagus',
    'soil_tilled_dry',
    'soil_tilled_watered',
    'soil_seeded',
    'fence_corner',
    'fence_vertical',
    'crop_spring_growing',
    'crop_spring_ready',
    'crop_summer_growing',
    'crop_summer_ready',
    'crop_autumn_growing',
    'crop_autumn_ready',
    'crop_winter_dormant',
    'backyard_coop',
    'backyard_apiary',
    'backyard_garden',
    'animal_chicken_idle',
    'animal_chicken_peck',
  ];
  for (const key of expectedSprites) {
    const file = `${key}.webp`;
    assert.ok(
      fs.existsSync(path.join(ROOT, 'public/sprites', file)),
      `missing sprite webp: ${file}`
    );
    assert.equal(spritesManifest.sprites[key], `/sprites/${file}`);
  }

  // Old static pet sprites must be gone
  for (const oldKey of ['pet_dog', 'pet_cat', 'pet_fox']) {
    assert.equal(
      fs.existsSync(path.join(ROOT, 'public/sprites', `${oldKey}.webp`)),
      false,
      `obsolete static pet should be removed: ${oldKey}.webp`
    );
    assert.equal(
      oldKey in spritesManifest.sprites,
      false,
      `obsolete static pet should not be in manifest: ${oldKey}`
    );
  }
});

test('v0.35.0: DUNGEON_SLOT_FALLBACK_KEYS is empty now that all 4 dungeon props exist', () => {
  assert.equal(Object.keys(DUNGEON_SLOT_FALLBACK_KEYS).length, 0);
});

test('v0.35.0: RIG_TEMPLATE_SPIDER has 10 valid rects inside 512x512 and specs for 3 spider variants', () => {
  const parts = Object.values(RIG_TEMPLATE_SPIDER.parts);
  assert.equal(parts.length, 10);
  for (const p of parts) {
    assert.ok(p.sx >= 0 && p.sy >= 0);
    assert.ok(p.sw > 0 && p.sh > 0);
    assert.ok(p.sx + p.sw <= 512 && p.sy + p.sh <= 512);
  }
  for (let i = 0; i < parts.length; i++) {
    for (let j = i + 1; j < parts.length; j++) {
      const a = parts[i];
      const b = parts[j];
      const dist = Math.hypot(a.sx + a.sw * 0.5 - (b.sx + b.sw * 0.5), a.sy + a.sh * 0.5 - (b.sy + b.sh * 0.5));
      assert.ok(dist >= 40, `spider parts ${a.id} and ${b.id} centers are too close (${dist.toFixed(1)}px)`);
    }
  }
  assert.equal(SPIDER_RIG_SPECS.spider?.scale, 1.0);
  assert.ok((SPIDER_RIG_SPECS.spiderling?.scale ?? 1) < 0.75);
  assert.ok((SPIDER_RIG_SPECS.spider_matriarch?.scale ?? 0) > 1.2);
  assert.equal(isSlime4FrameSpecies('king_slime'), true);
});

test('v0.35.0: community pets use RIG_TEMPLATE_QUADRUPED with deterministic coat palettes', () => {
  assert.equal(QUADRUPED_PET_SPECS.dog.sheetKey, 'pet_dog_rigsheet');
  assert.equal(QUADRUPED_PET_SPECS.cat.sheetKey, 'pet_cat_rigsheet');
  assert.equal(QUADRUPED_PET_SPECS.fox.sheetKey, 'pet_fox_rigsheet');
  assert.ok(PET_COAT_PALETTES.dog.length >= 3);
  assert.ok(PET_COAT_PALETTES.cat.length >= 3);
  assert.ok(PET_COAT_PALETTES.fox.length >= 3);
  const c1 = resolvePetCoatTintHex({ id: 'pet_1', kind: 'dog' });
  const c2 = resolvePetCoatTintHex({ id: 'pet_1', kind: 'dog' });
  assert.equal(c1, c2);
});

test('v0.35.0: farm blocks group orthogonally into rectangles max 3x3 and backyard avoids house footprint', () => {
  const plots = Array.from({ length: 6 }, (_, i) => ({
    id: `farm_${i}`,
    villageId: 'v1',
    x: 400 + i * 20,
    y: 400 + i * 10,
    width: 96,
    height: 54,
    stage: i % 2 === 0 ? ('ripe' as const) : ('growing' as const),
    growth: 80,
    tended: 80,
    cropKind: 'wheat' as const,
  }));
  const blocks = computeFarmBlockLayouts(plots);
  assert.equal(blocks.length, 1);
  assert.equal(blocks[0].cols, 3);
  assert.equal(blocks[0].rows, 2);
  assert.equal(blocks[0].width, 3 * FARM_TILE_SIZE);
  assert.equal(blocks[0].height, 2 * FARM_TILE_SIZE);

  const house = { id: 'h1', x: 500, y: 500, level: 2 as const };
  const rightSpot = resolveHouseBackyardPosition(house, [house]);
  assert.ok(Math.hypot(rightSpot.x - house.x, rightSpot.y - house.y) >= 85);

  const blockedRight = [{ ...house }, { id: 'h2', x: house.x + 92, y: house.y + 18 }];
  const leftSpot = resolveHouseBackyardPosition(house, blockedRight);
  assert.ok(leftSpot.x < house.x, 'should fall back to left when right side is blocked');
});

test('v0.35.0: D&D mix-and-match equipment slots and 2pc/4pc set bonuses resolve cleanly', () => {
  const legacySlots = resolveAgentEquipmentSlots(
    {
      equipment: {
        weaponKind: 'sword',
        weaponTier: 'iron',
        armorTier: 'iron',
        hasShield: true,
        specialItem: null,
      },
      profession: 'Ferreiro',
      species: 'human',
    },
    'armor_iron_rigsheet',
    'Primavera'
  );
  assert.equal(legacySlots.chest?.setId, 'armor_iron');
  assert.equal(legacySlots.gloves?.setId, 'armor_iron');
  assert.equal(legacySlots.boots?.setId, 'armor_iron');
  const legacyBonuses = computeActiveSetBonuses(legacySlots);
  assert.ok(legacyBonuses.activeTwoPiece.includes('armor_iron'));
  assert.ok(legacyBonuses.activeFourPiece.includes('armor_iron'));
  assert.equal(
    legacyBonuses.totals.armorClassBonus,
    (EQUIPMENT_SET_DEFS.armor_iron.twoPieceBonus.armorClassBonus ?? 0) +
      (EQUIPMENT_SET_DEFS.armor_iron.fourPieceBonus.armorClassBonus ?? 0)
  );

  // Mix-and-match: 2pc winter + 2pc caster
  const mixed = computeActiveSetBonuses({
    head: { setId: 'outfit_winter' },
    boots: { setId: 'outfit_winter' },
    chest: { setId: 'robe_caster' },
    gloves: { setId: 'robe_caster' },
  });
  assert.ok(mixed.activeTwoPiece.includes('outfit_winter'));
  assert.ok(mixed.activeTwoPiece.includes('robe_caster'));
  assert.equal(mixed.activeFourPiece.length, 0);
  assert.ok(mixed.totals.coldResist > 0);
  assert.ok(mixed.totals.magicPowerBonus > 0);
});
