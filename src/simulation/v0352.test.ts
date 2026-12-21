import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { FORGE_RECIPES } from './economyTable';
import {
  EQUIPMENT_SET_DEFS,
  resolveAgentEquipmentSlots,
  setIdToSheetKey,
  sheetKeyToSetId,
} from './equipmentSets';
import {
  DEFAULT_SPRITE_PATHS,
  INTERIOR_HOLE_SPRITES,
  LAZY_SPRITE_FALLBACK_PATHS,
  type SpriteKey,
} from '../render/spriteAssets';
import {
  resolveArmorRigSheetKey,
  resolveHumanoidRigProfile,
  resolveHumanoidRigSheets,
  resolveRigAnimationClip,
  evaluateRigTargetPose,
  RIG_TEMPLATE_HUMANOID,
  type VillagerRigPartId,
} from '../render/villagerRig';
import { PAPER_DOLL_ANCHORS } from '../render/paperDoll';
import { getDungeonMonsterVisualSprite } from '../render/drawMonsters';
import {
  FORGE_CHIMNEY_ANCHORS,
  HOUSE_CHIMNEY_ANCHORS,
} from '../render/drawStructures';
import type { Agent } from '../types/world';

const NEW_V0352_ASSETS: Array<{ key: SpriteKey; relPath: string }> = [
  { key: 'weapon_halberd', relPath: 'public/sprites/agents/weapon_halberd.webp' },
  { key: 'hat_elf_hood', relPath: 'public/sprites/agents/hat_elf_hood.webp' },
  {
    key: 'armor_elven_cloak_rigsheet',
    relPath: 'public/assets/characters/armor_elven_cloak_rigsheet.webp',
  },
  {
    key: 'armor_chainmail_rigsheet',
    relPath: 'public/assets/characters/armor_chainmail_rigsheet.webp',
  },
  {
    key: 'armor_orc_hide_rigsheet',
    relPath: 'public/assets/characters/armor_orc_hide_rigsheet.webp',
  },
];

const REMOVED_LEGACY_FILES = [
  '259442.png',
  '259441.png',
  '259434.png',
  '259436.png',
  '259438.png',
  'quad_preview_tmp.png',
  'public/assets/props/fence_segment.webp',
  'public/assets/props/fence_gate.webp',
  'public/sprites/monster_slime_move.webp',
  'public/sprites/monster_slime_attack.webp',
  'public/sprites/monster_slime_hit.webp',
  'public/sprites/monster_wolf_attack.webp',
  'public/sprites/monster_wolf_hit.webp',
  'public/sprites/monster_spider_attack.webp',
  'public/sprites/monster_spider_hit.webp',
  'public/sprites/monster_skeleton_attack.webp',
  'public/sprites/monster_troll_attack.webp',
  'public/sprites/monster_troll_hit.webp',
];

async function countOpaquePixelsInBox(
  filePath: string,
  sx: number,
  sy: number,
  sw: number,
  sh: number
): Promise<number> {
  const { data, info } = await sharp(filePath)
    .ensureAlpha()
    .raw()
    .toBuffer({ resolveWithObject: true });
  let count = 0;
  const maxX = Math.min(info.width, sx + sw);
  const maxY = Math.min(info.height, sy + sh);
  for (let y = Math.max(0, sy); y < maxY; y++) {
    for (let x = Math.max(0, sx); x < maxX; x++) {
      const idx = (y * info.width + x) * 4;
      if (data[idx + 3] > 20) count++;
    }
  }
  return count;
}

test('v0.35.2 (1): 5 novos WebPs existem, manifestos estão sincronizados e 18 legados/brutos foram removidos', () => {
  const spritesManifest = JSON.parse(fs.readFileSync('public/sprites/manifest.json', 'utf8')) as {
    sprites: Record<string, string>;
  };
  const assetsManifest = JSON.parse(fs.readFileSync('public/assets/manifest.json', 'utf8')) as {
    assets: Record<string, string>;
  };

  for (const { key, relPath } of NEW_V0352_ASSETS) {
    assert.equal(fs.existsSync(path.resolve(relPath)), true, `${relPath} deve existir`);
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(spritesManifest.sprites[key], url);
    assert.ok(
      key in LAZY_SPRITE_FALLBACK_PATHS || key in DEFAULT_SPRITE_PATHS,
      `${key} deve estar registrado em spriteAssets`
    );
    if (relPath.startsWith('public/assets/')) {
      assert.equal(assetsManifest.assets[key], url);
    }
  }

  for (const relPath of REMOVED_LEGACY_FILES) {
    assert.equal(
      fs.existsSync(path.resolve(relPath)),
      false,
      `Arquivo removido não deve mais existir: ${relPath}`
    );
  }

  for (const retiredKey of [
    'fence_segment',
    'fence_gate',
    'monster_slime_move',
    'monster_wolf_attack',
    'monster_spider_hit',
    'monster_skeleton_attack',
    'monster_troll_attack',
  ]) {
    assert.equal(spritesManifest.sprites[retiredKey], undefined);
    assert.equal(assetsManifest.assets[retiredKey], undefined);
  }

  // Preserva sprites críticos usados por corpseManager/testes e chefes
  assert.equal(fs.existsSync('public/sprites/monster_skeleton_hit.webp'), true);
  assert.equal(fs.existsSync('public/sprites/monster_zombie_attack.webp'), true);
  assert.equal(fs.existsSync('public/sprites/monster_zombie_hit.webp'), true);
  assert.equal(fs.existsSync('public/sprites/boss_golem_attack.webp'), true);
  assert.equal(fs.existsSync('public/sprites/boss_dragon_attack.webp'), true);
});

test('v0.35.2 (2): rigsheets reempacotados possuem membros nas caixas canônicas 512×512 e armor_orc_hide sem cabeça', async () => {
  const repackedSheets = [
    'public/assets/characters/outfit_winter_rigsheet.webp',
    'public/assets/characters/robe_caster_rigsheet.webp',
    'public/assets/characters/armor_hobgoblin_rigsheet.webp',
    'public/assets/characters/armor_elven_cloak_rigsheet.webp',
    'public/assets/characters/armor_chainmail_rigsheet.webp',
    'public/assets/characters/armor_orc_hide_rigsheet.webp',
  ];

  const requiredParts: VillagerRigPartId[] = [
    'torso',
    'upperArmBack',
    'upperArmFront',
    'forearmBack',
    'forearmFront',
    'thighBack',
    'thighFront',
    'bootBack',
    'bootFront',
  ];

  for (const sheetPath of repackedSheets) {
    const meta = await sharp(sheetPath).metadata();
    assert.equal(meta.width, 512, `${sheetPath} largura 512`);
    assert.equal(meta.height, 512, `${sheetPath} altura 512`);

    for (const partId of requiredParts) {
      const box = RIG_TEMPLATE_HUMANOID.parts[partId];
      const opaque = await countOpaquePixelsInBox(sheetPath, box.sx, box.sy, box.sw, box.sh);
      assert.ok(
        opaque > 350,
        `${sheetPath} peça ${partId} deve estar visível (atual: ${opaque} px opacos)`
      );
    }
  }

  // armor_orc_hide deve manter parts.head 100% transparente para encaixar a cabeça racial
  const headBox = RIG_TEMPLATE_HUMANOID.parts.head;
  const orcHideHeadPixels = await countOpaquePixelsInBox(
    'public/assets/characters/armor_orc_hide_rigsheet.webp',
    headBox.sx,
    headBox.sy,
    headBox.sw,
    headBox.sh
  );
  assert.equal(orcHideHeadPixels, 0, 'armor_orc_hide parts.head deve estar 100% transparente');
});

test('v0.35.2 (3): forge_guild_halberd, hat_elf_hood, novos sets e Mix & Match integrados', () => {
  const halberd = FORGE_RECIPES.find((r) => r.id === 'forge_guild_halberd');
  assert.ok(halberd);
  assert.equal(halberd.spriteKey, 'weapon_halberd');
  assert.equal(PAPER_DOLL_ANCHORS.tools.halberd.gripX, 0.436);
  assert.equal(PAPER_DOLL_ANCHORS.tools.halberd.gripY, 0.556);

  // hat_elf_hood e hat_hood coexistem no HEAD_SOCKET e PaperDoll
  assert.ok(RIG_TEMPLATE_HUMANOID.headgear.hat_elf_hood);
  assert.ok(RIG_TEMPLATE_HUMANOID.headgear.hat_hood);
  assert.ok(PAPER_DOLL_ANCHORS.hat_elf_hood);

  // Sets de armadura mapeados em equipmentSets e villagerRig
  for (const [setId, sheetKey] of [
    ['armor_elven_cloak', 'armor_elven_cloak_rigsheet'],
    ['armor_chainmail', 'armor_chainmail_rigsheet'],
    ['armor_orc_hide', 'armor_orc_hide_rigsheet'],
  ] as const) {
    assert.ok(EQUIPMENT_SET_DEFS[setId]);
    assert.equal(setIdToSheetKey(setId), sheetKey);
    assert.equal(sheetKeyToSetId(sheetKey), setId);
  }

  assert.equal(
    resolveArmorRigSheetKey({
      weaponTier: 'wood',
      weaponKind: 'spear',
      armorTier: 'stone',
      armorSpriteKey: 'armor_elven_cloak',
      hasShield: false,
      specialItem: null,
    }),
    'armor_elven_cloak_rigsheet'
  );
  assert.equal(
    resolveArmorRigSheetKey({
      weaponTier: 'iron',
      weaponKind: 'sword',
      armorTier: 'iron',
      armorSpriteKey: 'armor_chainmail',
      hasShield: false,
      specialItem: null,
    }),
    'armor_chainmail_rigsheet'
  );
  assert.equal(
    resolveArmorRigSheetKey({
      weaponTier: 'wood',
      weaponKind: 'greataxe',
      armorTier: 'stone',
      armorSpriteKey: 'armor_orc_hide',
      hasShield: false,
      specialItem: null,
    }),
    'armor_orc_hide_rigsheet'
  );

  // Orc vestindo armor_orc_hide preserva sua própria cabeça racial e recebe a folha de peles
  const orcWarrior = {
    id: 'orc_test',
    race: 'orc',
    species: 'human',
    gender: 'male',
    lifeStage: 'adult',
    profession: 'Caçador',
    equipment: {
      weaponTier: 'iron',
      weaponKind: 'greataxe',
      armorTier: 'stone',
      armorSpriteKey: 'armor_orc_hide',
      hasShield: false,
      specialItem: null,
    },
  } as unknown as Agent;

  const sheets = resolveHumanoidRigSheets(orcWarrior, 'Primavera');
  assert.equal(sheets.bodySheetKey, 'armor_orc_hide_rigsheet');
  assert.equal(sheets.headSheetKey, 'villager_orc_rigsheet');
  const slots = resolveAgentEquipmentSlots(orcWarrior, sheets.bodySheetKey, 'Primavera');
  assert.equal(slots.chest?.setId, 'armor_orc_hide');
});

test('v0.35.2 (4): vãos brancos internos limpos em camp_tent, backyard_coop e herbalist_hut', async () => {
  assert.ok(INTERIOR_HOLE_SPRITES.has('camp_tent'));
  assert.ok(INTERIOR_HOLE_SPRITES.has('backyard_coop'));
  assert.ok(INTERIOR_HOLE_SPRITES.has('herbalist_hut'));

  for (const relPath of [
    'public/sprites/camp_tent.webp',
    'public/sprites/backyard_coop.webp',
    'public/sprites/herbalist_hut.webp',
  ]) {
    const { data, info } = await sharp(relPath)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });

    // Verifica que grandes buracos internos branco-puros (r,g,b >= 242 e croma <= 6) não existem
    let pureNeutralWhiteOpaque = 0;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] < 220) continue;
      const r = data[i];
      const g = data[i + 1];
      const b = data[i + 2];
      const minC = Math.min(r, g, b);
      const maxC = Math.max(r, g, b);
      if (minC >= 242 && maxC - minC <= 6) {
        pureNeutralWhiteOpaque++;
      }
    }
    assert.ok(
      pureNeutralWhiteOpaque < 220,
      `${relPath} não deve reter grandes vãos branco-puros (atual: ${pureNeutralWhiteOpaque})`
    );
  }
});

test('v0.35.2 (5): âncoras de chaminé por edifício, pose de descanso e guarda contra 404 de monstros', () => {
  assert.ok(FORGE_CHIMNEY_ANCHORS.lv1.nx > 0.7);
  assert.ok(FORGE_CHIMNEY_ANCHORS.lv2.nx < 0.35);
  assert.ok(HOUSE_CHIMNEY_ANCHORS.house_dwarf.nx < 0.35);
  assert.ok(HOUSE_CHIMNEY_ANCHORS.house_orc.nx < 0.45);
  assert.ok(HOUSE_CHIMNEY_ANCHORS.house.nx > 0.65);
  assert.ok(HOUSE_CHIMNEY_ANCHORS.house_stone.nx > 0.65);
  assert.ok(HOUSE_CHIMNEY_ANCHORS.house_elf.nx > 0.55);

  // Rest pose não levanta o tronco nem faz o corpo flutuar
  const profile = resolveHumanoidRigProfile('adult', 'male', 'human');
  const pose = evaluateRigTargetPose(
    resolveRigAnimationClip({ action: 'resting', unconscious: false }, 'none', 0),
    0,
    0,
    0,
    0,
    'none',
    false,
    profile
  );
  assert.ok(pose.torsoBobPx <= 8, `torsoBobPx no descanso deve permanecer próximo ao solo (atual: ${pose.torsoBobPx})`);

  // Monstros cujas variantes _attack/_hit foram podadas caem com segurança para o sprite base (sem 404)
  for (const species of ['wolf', 'spider', 'troll'] as const) {
    assert.doesNotThrow(() => getDungeonMonsterVisualSprite(species, 'attack'));
    assert.doesNotThrow(() => getDungeonMonsterVisualSprite(species, 'hit'));
  }
});
