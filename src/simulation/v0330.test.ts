import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {
  DEFAULT_SPRITE_PATHS,
  INTERIOR_HOLE_SPRITES,
  LAZY_SPRITE_FALLBACK_PATHS,
  OPAQUE_TILE_SPRITES,
  PREPROCESSED_STRIP_SPRITES,
  type SpriteKey,
} from '../render/spriteAssets';
import { PAPER_DOLL_ANCHORS } from '../render/paperDoll';
import {
  clearRigAnimationCache,
  computeAgentPhaseOffset,
  evaluateRigTargetPose,
  getVillagerRigPartDefs,
  HUMANOID_MONSTER_RIG_SPECS,
  MAX_RIG_ANIM_DT,
  resolveHumanoidRigProfile,
  resolveHumanoidRigSheets,
  resolveRigAnimationClip,
  RIG_TEMPLATE_HUMANOID,
  stepInterpolatedRigPose,
  VILLAGER_RIGSHEET_SIZE,
  type CalibratedHeadgearKey,
  type VillagerRigPartId,
} from '../render/villagerRig';
import {
  clearQuadrupedAnimationCache,
  evaluateQuadrupedTargetPose,
  QUADRUPED_ANIMAL_SPECS,
  QUADRUPED_MONSTER_SPECS,
  QUADRUPED_RIGSHEET_SIZE,
  RIG_TEMPLATE_QUADRUPED,
  stepInterpolatedQuadrupedPose,
} from '../render/quadrupedRig';
import {
  ELEMENTAL_SLIME_PALETTE,
  isSlime4FrameSpecies,
  MONSTER_TINT_HEX,
  resolveSlimeAnimationFrame,
  SLIME_CYCLE_FRAMES,
} from '../render/drawMonsters';
import { createWorldState, stepWorld } from './engine';
import { sanitizeWorldForSave } from '../storage/saveManager';

const WAVE_7_ASSET_PATHS: Record<string, string> = {
  water_base_tile: 'public/assets/env/water_base_tile.webp',
  water_foam_strip: 'public/assets/env/water_foam_strip.webp',
  water_ripple_strip: 'public/assets/env/water_ripple_strip.webp',
  water_wheel_strip: 'public/assets/env/water_wheel_strip.webp',
  campfire_strip: 'public/assets/env/campfire_strip.webp',
  chimney_smoke_strip: 'public/assets/env/chimney_smoke_strip.webp',
  village_well: 'public/assets/props/village_well.webp',
  fishing_boat: 'public/assets/props/fishing_boat.webp',
  firewood_pile: 'public/assets/props/firewood_pile.webp',
  market_crates_barrels: 'public/assets/props/market_crates_barrels.webp',
  villager_human_rigsheet: 'public/assets/characters/villager_human_rigsheet.webp',
};

test('v0.33.0 (1): todos os 11 assets WebP ativos da Onda 7 existem em disco e estão não-vazios', () => {
  for (const [key, relPath] of Object.entries(WAVE_7_ASSET_PATHS)) {
    const fullPath = path.resolve(relPath);
    assert.equal(
      fs.existsSync(fullPath),
      true,
      `Asset ${key} deve existir em ${relPath}`
    );
    const stats = fs.statSync(fullPath);
    assert.ok(
      stats.size > 2000,
      `Asset ${key} (${relPath}) deve ser um arquivo WebP válido com tamanho > 2KB (atual: ${stats.size} bytes)`
    );
  }
});

test('v0.33.0 (2): sincronização de manifests (public/assets e public/sprites)', () => {
  const assetsManifestRaw = fs.readFileSync('public/assets/manifest.json', 'utf8');
  const assetsManifest = JSON.parse(assetsManifestRaw) as {
    assets: Record<string, string>;
  };

  const spritesManifestRaw = fs.readFileSync('public/sprites/manifest.json', 'utf8');
  const spritesManifest = JSON.parse(spritesManifestRaw) as {
    sprites: Record<string, string>;
  };

  // 1. Todos os 13 ativos presentes no manifest de assets
  for (const [key, relPath] of Object.entries(WAVE_7_ASSET_PATHS)) {
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(
      assetsManifest.assets[key],
      url,
      `assets/manifest.json deve conter ${key} -> ${url}`
    );
  }

  // 2. Todos os 13 ativos fundidos no manifest de sprites sem perder legados
  for (const [key, relPath] of Object.entries(WAVE_7_ASSET_PATHS)) {
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(
      spritesManifest.sprites[key],
      url,
      `sprites/manifest.json deve conter ${key} -> ${url}`
    );
  }

  // 3. Garante que chaves críticas anteriores permanecem intactas
  assert.equal(spritesManifest.sprites.water_well, '/sprites/water_well.webp');
  assert.equal(spritesManifest.sprites.trade_cart, '/sprites/trade_cart.webp');
  assert.equal(spritesManifest.sprites.campfire, '/sprites/campfire.webp');
  assert.ok(
    Object.keys(spritesManifest.sprites).length >= 213,
    `Manifest de sprites deve manter todos os legados (total: ${Object.keys(spritesManifest.sprites).length})`
  );
});

test('v0.33.0 (3): regras de carregamento O(1) e divisão boot/lazy em spriteAssets', () => {
  // Boot sprites (ativos fundamentais da aldeia e água)
  assert.equal(DEFAULT_SPRITE_PATHS.water_base_tile, '/assets/env/water_base_tile.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.water_foam_strip, '/assets/env/water_foam_strip.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.water_ripple_strip, '/assets/env/water_ripple_strip.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.campfire_strip, '/assets/env/campfire_strip.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.chimney_smoke_strip, '/assets/env/chimney_smoke_strip.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.village_well, '/assets/props/village_well.webp');

  // Boot sprites promovidos na v0.35.6 (sem duplicação em LAZY_SPRITE_FALLBACK_PATHS)
  assert.equal(DEFAULT_SPRITE_PATHS.water_wheel_strip, '/assets/env/water_wheel_strip.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.fishing_boat, '/assets/props/fishing_boat.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.firewood_pile, '/assets/props/firewood_pile.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.market_crates_barrels, '/assets/props/market_crates_barrels.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.villager_human_rigsheet, '/assets/characters/villager_human_rigsheet.webp');
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.water_wheel_strip, undefined);
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.fishing_boat, undefined);
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.firewood_pile, undefined);
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.market_crates_barrels, undefined);
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.villager_human_rigsheet, undefined);
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.head_human_female_bald, undefined);

  // Bypass de recorte para tiles e strips
  assert.ok(OPAQUE_TILE_SPRITES.has('water_base_tile' as SpriteKey));
  assert.ok(OPAQUE_TILE_SPRITES.has('water_foam_strip' as SpriteKey));
  assert.ok(OPAQUE_TILE_SPRITES.has('water_ripple_strip' as SpriteKey));
  assert.ok(OPAQUE_TILE_SPRITES.has('chimney_smoke_strip' as SpriteKey));
  assert.ok(PREPROCESSED_STRIP_SPRITES.has('water_wheel_strip' as SpriteKey));
  assert.ok(PREPROCESSED_STRIP_SPRITES.has('campfire_strip' as SpriteKey));
});

test('v0.33.0 (4): rig articulado de 10 peças possui pivôs e limites válidos dentro de 512×512', () => {
  const parts = getVillagerRigPartDefs();
  const requiredParts: VillagerRigPartId[] = [
    'head',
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

  assert.equal(Object.keys(parts).length, 10);
  assert.equal(VILLAGER_RIGSHEET_SIZE, 512);

  for (const id of requiredParts) {
    const part = parts[id];
    assert.ok(part, `Parte ${id} deve estar definida no rig`);
    assert.ok(part.sx >= 0 && part.sx + part.sw <= 512, `Parte ${id} fora da folha X`);
    assert.ok(part.sy >= 0 && part.sy + part.sh <= 512, `Parte ${id} fora da folha Y`);
    assert.ok(part.sw > 30 && part.sh > 50, `Dimensões de ${id} devem ser condizentes com sprite real`);
    assert.ok(part.pivotX >= 0 && part.pivotX <= 1, `Pivô X de ${id} deve estar entre 0 e 1`);
    assert.ok(part.pivotY >= 0 && part.pivotY <= 1, `Pivô Y de ${id} deve estar entre 0 e 1`);
  }

  assert.equal(parts.torso.tintSlot, 'tunic');
  assert.equal(parts.upperArmFront.tintSlot, 'tunic');
  assert.equal(parts.upperArmBack.tintSlot, 'tunic');
  assert.equal(parts.thighFront.tintSlot, 'trousers');
  assert.equal(parts.thighBack.tintSlot, 'trousers');
});

test('v0.33.0 (5): zero impacto no save e determinismo preservado ao rodar a simulação', () => {
  const world = createWorldState(5019);
  const jsonBefore = JSON.stringify(sanitizeWorldForSave(world));

  // Props de vila são puramente caches visuais e determinísticos de renderização (0 bytes no save)
  const parsed = JSON.parse(jsonBefore) as Record<string, unknown>;
  assert.equal(parsed.villageProps, undefined);
  assert.equal(parsed.cachedVillageProps, undefined);
  assert.equal(parsed.waterRipples, undefined);

  // Roda múltiplos passos de simulação
  stepWorld(world, 0.05);
  stepWorld(world, 0.05);
  stepWorld(world, 0.05);

  const jsonAfter = JSON.stringify(sanitizeWorldForSave(world));
  assert.ok(jsonAfter.length > 50000, 'Save deve ser válido e populado');
  const parsedAfter = JSON.parse(jsonAfter) as Record<string, unknown>;
  assert.equal(parsedAfter.villageProps, undefined);
  assert.equal(parsedAfter.cachedVillageProps, undefined);
});

test('v0.33.5 (6): Molde Canônico Único RIG_TEMPLATE_HUMANOID valida 8 folhas (incl. Goblin), 4 cabeças femininas, sockets, raças e armaduras', () => {
  const { sockets, parts, raceScales, goblinScale, femaleHead } = RIG_TEMPLATE_HUMANOID;

  // 1. Todas as 8 folhas canônicas + 4 cabeças femininas existem em disco e estão nos dois manifests
  const allRigSheets: Record<string, string> = {
    villager_human_rigsheet: 'public/assets/characters/villager_human_rigsheet.webp',
    villager_elf_rigsheet: 'public/assets/characters/villager_elf_rigsheet.webp',
    villager_dwarf_rigsheet: 'public/assets/characters/villager_dwarf_rigsheet.webp',
    villager_orc_rigsheet: 'public/assets/characters/villager_orc_rigsheet.webp',
    villager_goblin_rigsheet: 'public/assets/characters/villager_goblin_rigsheet.webp',
    armor_leather_rigsheet: 'public/assets/characters/armor_leather_rigsheet.webp',
    armor_iron_rigsheet: 'public/assets/characters/armor_iron_rigsheet.webp',
    armor_steel_rigsheet: 'public/assets/characters/armor_steel_rigsheet.webp',
  };
  const allFemaleHeads: Record<string, string> = {
    head_human_female_bald: 'public/assets/characters/head_human_female_bald.webp',
    head_dwarf_female_bald: 'public/assets/characters/head_dwarf_female_bald.webp',
    head_elf_female_bald: 'public/assets/characters/head_elf_female_bald.webp',
    head_orc_female_bald: 'public/assets/characters/head_orc_female_bald.webp',
  };
  const assetsManifest = JSON.parse(fs.readFileSync('public/assets/manifest.json', 'utf8')) as {
    assets: Record<string, string>;
  };
  const spritesManifest = JSON.parse(fs.readFileSync('public/sprites/manifest.json', 'utf8')) as {
    sprites: Record<string, string>;
  };
  for (const [key, relPath] of Object.entries(allRigSheets)) {
    const full = path.resolve(relPath);
    assert.equal(fs.existsSync(full), true, `Rigsheet ${key} deve existir em ${relPath}`);
    assert.ok(fs.statSync(full).size > 15000, `Rigsheet ${key} deve ser WebP válido`);
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(assetsManifest.assets[key], url);
    assert.equal(spritesManifest.sprites[key], url);
  }
  for (const [key, relPath] of Object.entries(allFemaleHeads)) {
    const full = path.resolve(relPath);
    assert.equal(fs.existsSync(full), true, `Cabeça feminina ${key} deve existir em ${relPath}`);
    assert.ok(fs.statSync(full).size > 5000, `Cabeça feminina ${key} deve ser WebP válido`);
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(assetsManifest.assets[key], url);
    assert.equal(spritesManifest.sprites[key], url);
  }

  // 2. União disjunta das 10 peças (acomoda orelhas largas de Goblin/Elfo/Orc, coroa do Lich e armaduras sem sobreposição)
  assert.equal(parts.head.sw, 104);
  assert.equal(parts.head.sh, 98);
  const partList = Object.values(parts);
  for (let i = 0; i < partList.length; i++) {
    for (let j = i + 1; j < partList.length; j++) {
      const a = partList[i];
      const b = partList[j];
      const overlaps =
        a.sx < b.sx + b.sw &&
        a.sx + a.sw > b.sx &&
        a.sy < b.sy + b.sh &&
        a.sy + a.sh > b.sy;
      assert.equal(overlaps, false, `Peças ${a.id} e ${b.id} não podem sobrepor seus retângulos`);
    }
  }
  assert.ok(sockets.SHOULDER_BACK_SOCKET.nx < 0.25 && (sockets.SHOULDER_BACK_SOCKET.restAngle ?? 0) < 0);
  assert.ok(sockets.SHOULDER_FRONT_SOCKET.nx > 0.72 && (sockets.SHOULDER_FRONT_SOCKET.restAngle ?? 0) > 0);
  assert.ok(sockets.HAND_SOCKET.nx > 0.6 && sockets.HAND_SOCKET.ny > 0.7);
  assert.ok(femaleHead.sizeSheetPx > 90 && femaleHead.pivotY > 0.75);

  // 3. Escalas raciais exatas + escala canônica do Goblin
  assert.deepEqual(raceScales.human, { scaleX: 1.0, scaleY: 1.0 });
  assert.deepEqual(raceScales.elf, { scaleX: 0.93, scaleY: 1.06 });
  assert.deepEqual(raceScales.dwarf, { scaleX: 1.16, scaleY: 0.80 });
  assert.deepEqual(raceScales.orc, { scaleX: 1.18, scaleY: 1.12 });
  assert.deepEqual(goblinScale, { scaleX: 0.68, scaleY: 0.58, headScale: 1.18 });

  // 4. Perfis demográficos unificados (Homens, Mulheres, Crianças, Idosos e Goblin adulto/criança)
  const man = resolveHumanoidRigProfile('adult', 'male', 'human');
  assert.equal(man.bodyScaleX, 1.0);
  assert.equal(man.bodyScaleY, 1.0);
  assert.equal(man.headScale, 1.0);
  assert.equal(man.torsoLean, 0);

  const woman = resolveHumanoidRigProfile('adult', 'female', 'human');
  assert.equal(woman.bodyScaleX, 0.94);
  assert.equal(woman.bodyScaleY, 1.0);

  const dwarfWoman = resolveHumanoidRigProfile('adult', 'female', 'dwarf');
  assert.equal(dwarfWoman.bodyScaleX, +(0.94 * 1.16).toFixed(4));
  assert.equal(dwarfWoman.bodyScaleY, 0.80);

  const child = resolveHumanoidRigProfile('child', 'male', 'human');
  assert.equal(child.bodyScaleX, 0.72);
  assert.equal(child.bodyScaleY, 0.72);
  assert.equal(child.headScale, 1.15);

  const elder = resolveHumanoidRigProfile('elder', 'male', 'elf');
  assert.ok(elder.torsoLean > 0.1, 'Idoso deve ter inclinação frontal do tronco');
  assert.ok(elder.hairTintOverride && elder.hairTintOverride.startsWith('#'), 'Idoso deve aplicar tint grisalho/branco');

  const goblin = resolveHumanoidRigProfile('adult', 'male', 'human', 'goblin');
  assert.equal(goblin.bodyScaleX, 0.68);
  assert.equal(goblin.bodyScaleY, 0.58);
  assert.equal(goblin.headScale, 1.18);

  const goblinChild = resolveHumanoidRigProfile('child', 'male', 'human', 'goblin');
  assert.equal(goblinChild.bodyScaleX, +(0.68 * 0.72).toFixed(4));
  assert.equal(goblinChild.bodyScaleY, +(0.58 * 0.72).toFixed(4));
  assert.equal(goblinChild.headScale, +(1.18 * 1.15).toFixed(4));

  // 5. Seleção de rigsheet por raça, gênero (cabeças femininas), Goblin e armadura
  const unarmoredElf = resolveHumanoidRigSheets({
    species: 'human',
    race: 'elf',
    gender: 'male',
    lifeStage: 'adult',
    equipment: { armorTier: 'none' } as never,
  });
  assert.equal(unarmoredElf.bodySheetKey, 'villager_elf_rigsheet');
  assert.equal(unarmoredElf.headSheetKey, 'villager_elf_rigsheet');
  assert.equal(unarmoredElf.femaleHeadKey, null);

  const elfWoman = resolveHumanoidRigSheets({
    species: 'human',
    race: 'elf',
    gender: 'female',
    lifeStage: 'adult',
    equipment: { armorTier: 'none' } as never,
  });
  assert.equal(elfWoman.bodySheetKey, 'villager_elf_rigsheet');
  assert.equal(elfWoman.femaleHeadKey, 'head_elf_female_bald');

  const armoredOrcWoman = resolveHumanoidRigSheets({
    species: 'human',
    race: 'orc',
    gender: 'female',
    lifeStage: 'adult',
    equipment: { armorTier: 'wood', armorCategory: 'light' } as never,
  });
  assert.equal(armoredOrcWoman.bodySheetKey, 'armor_leather_rigsheet');
  assert.equal(armoredOrcWoman.headSheetKey, 'villager_orc_rigsheet');
  assert.equal(armoredOrcWoman.femaleHeadKey, 'head_orc_female_bald');

  const ironDwarfWoman = resolveHumanoidRigSheets({
    species: 'human',
    race: 'dwarf',
    gender: 'female',
    lifeStage: 'adult',
    equipment: { armorTier: 'iron', armorCategory: 'medium', armorSpriteKey: 'armor_chainmail' } as never,
  });
  assert.equal(ironDwarfWoman.bodySheetKey, 'armor_chainmail_rigsheet');
  assert.equal(ironDwarfWoman.headSheetKey, 'villager_dwarf_rigsheet');
  assert.equal(ironDwarfWoman.femaleHeadKey, 'head_dwarf_female_bald');

  const steelHumanWoman = resolveHumanoidRigSheets({
    species: 'human',
    race: 'human',
    gender: 'female',
    lifeStage: 'adult',
    equipment: { armorTier: 'iron', armorCategory: 'heavy', armorSpriteKey: 'armor_plate' } as never,
  });
  assert.equal(steelHumanWoman.bodySheetKey, 'armor_steel_rigsheet');
  assert.equal(steelHumanWoman.headSheetKey, 'villager_human_rigsheet');
  assert.equal(steelHumanWoman.femaleHeadKey, 'head_human_female_bald');

  const goblinRaider = resolveHumanoidRigSheets({
    species: 'goblin',
    race: 'human',
    gender: 'male',
    lifeStage: 'adult',
    equipment: { armorTier: 'none' } as never,
  });
  assert.equal(goblinRaider.bodySheetKey, 'villager_goblin_rigsheet');
  assert.equal(goblinRaider.headSheetKey, 'villager_goblin_rigsheet');
  assert.equal(goblinRaider.femaleHeadKey, null);

  // 6. Picareta ilustrada (`tool_pickaxe.webp`) otimizada, fora de INTERIOR_HOLE_SPRITES e ancorada no cabo de couro
  const pickaxePath = path.resolve('public/sprites/agents/tool_pickaxe.webp');
  assert.equal(fs.existsSync(pickaxePath), true, 'tool_pickaxe.webp deve existir em public/sprites/agents/');
  assert.ok(fs.statSync(pickaxePath).size > 5000, 'tool_pickaxe.webp deve ser um WebP válido');
  assert.equal(spritesManifest.sprites.tool_pickaxe, '/sprites/agents/tool_pickaxe.webp');
  assert.equal(DEFAULT_SPRITE_PATHS.tool_pickaxe, '/sprites/agents/tool_pickaxe.webp');
  assert.equal(INTERIOR_HOLE_SPRITES.has('tool_pickaxe'), false);
  assert.ok(
    PAPER_DOLL_ANCHORS.tools.pickaxe.gripX > 0.18 &&
      PAPER_DOLL_ANCHORS.tools.pickaxe.gripX < 0.34 &&
      PAPER_DOLL_ANCHORS.tools.pickaxe.gripY > 0.65 &&
      PAPER_DOLL_ANCHORS.tools.pickaxe.gripY < 0.82,
    'Pivô da picareta deve estar posicionado no cabo envolvido em couro'
  );
});

test('v0.33.7 (7): calibração HEAD_SOCKET de 10 chapéus/elmos, escudos +30%, phaseOffset e biblioteca de animações com lerp (dt <= 0.05s)', () => {
  // 1. Todos os 10 chapéus/elmos/capuzes possuem calibração explícita assentada no crânio
  const requiredHeadgear: CalibratedHeadgearKey[] = [
    'hat_shaman',
    'hat_hobgoblin_helm',
    'hat_helmet',
    'hat_wizard',
    'hat_crown',
    'hat_bandit_hood',
    'hat_winter',
    'hood_healer',
    'hat_straw',
    'hat_merchant',
  ];
  for (const key of requiredHeadgear) {
    const cal = RIG_TEMPLATE_HUMANOID.headgear[key];
    assert.ok(cal, `Headgear ${key} deve possuir calibração dedicada em RIG_TEMPLATE_HUMANOID.headgear`);
    assert.ok(cal.widthSheetPx >= 55 && cal.widthSheetPx <= 115, `Largura de ${key} fora da faixa plausível`);
    assert.ok(cal.offsetY >= -40 && cal.offsetY <= 15, `Offset vertical de ${key} deve assentar no crânio sem flutuar`);
  }
  // hat_shaman recalibrado com offset negativo em X para centralizar o crânio sob o topo do Goblin
  assert.ok(RIG_TEMPLATE_HUMANOID.headgear.hat_shaman.offsetX <= -10);
  assert.ok(RIG_TEMPLATE_HUMANOID.headgear.hat_shaman.offsetY >= -28 && RIG_TEMPLATE_HUMANOID.headgear.hat_shaman.offsetY <= -16);

  // 2. Escudos aumentados em ~30% (0.215 -> 0.28, 0.18 -> 0.235) + pivô deslocado para a lateral do tronco
  assert.ok(RIG_TEMPLATE_HUMANOID.shieldScale.shield >= 0.27 && RIG_TEMPLATE_HUMANOID.shieldScale.shield <= 0.30);
  assert.ok(RIG_TEMPLATE_HUMANOID.shieldScale.buckler >= 0.225 && RIG_TEMPLATE_HUMANOID.shieldScale.buckler <= 0.25);
  assert.ok(RIG_TEMPLATE_HUMANOID.sockets.OFFHAND_SOCKET.nx > 0.6);

  // 3. phaseOffset determinístico dessincroniza agentes diferentes
  const p1 = computeAgentPhaseOffset('agent-1');
  const p2 = computeAgentPhaseOffset('agent-2');
  const p3 = computeAgentPhaseOffset('agent-3');
  assert.equal(p1, computeAgentPhaseOffset('agent-1'));
  assert.ok(p1 >= 0 && p1 < Math.PI * 2);
  assert.notEqual(p1, p2);
  assert.notEqual(p2, p3);

  // 4. Mapeamento completo de clipes da biblioteca de animações
  assert.equal(resolveRigAnimationClip({ action: 'wandering', unconscious: false }, 'none', 0), 'idle');
  assert.equal(resolveRigAnimationClip({ action: 'wandering', unconscious: false }, 'none', 0.6), 'walk');
  assert.equal(resolveRigAnimationClip({ action: 'chopping', unconscious: false }, 'axe', 0), 'chop');
  assert.equal(resolveRigAnimationClip({ action: 'mining', unconscious: false }, 'none', 0), 'mine');
  assert.equal(resolveRigAnimationClip({ action: 'building', unconscious: false }, 'hammer', 0), 'build');
  assert.equal(resolveRigAnimationClip({ action: 'forging', unconscious: false }, 'hammer', 0), 'build');
  assert.equal(resolveRigAnimationClip({ action: 'farming', unconscious: false }, 'hoe', 0), 'harvest');
  assert.equal(resolveRigAnimationClip({ action: 'foraging', unconscious: false }, 'basket', 0), 'harvest');
  assert.equal(resolveRigAnimationClip({ action: 'fishing', unconscious: false }, 'fishing_rod', 0), 'fish');
  assert.equal(resolveRigAnimationClip({ action: 'hunting', unconscious: false }, 'sword', 0), 'attack_melee');
  assert.equal(resolveRigAnimationClip({ action: 'defending', unconscious: false }, 'spear', 0), 'attack_melee');
  assert.equal(resolveRigAnimationClip({ action: 'raiding', unconscious: false }, 'dagger', 0), 'attack_melee');
  assert.equal(resolveRigAnimationClip({ action: 'hunting', unconscious: false }, 'bow', 0), 'attack_ranged');
  assert.equal(resolveRigAnimationClip({ action: 'defending', unconscious: false }, 'crossbow', 0), 'attack_ranged');
  assert.equal(resolveRigAnimationClip({ action: 'healing', unconscious: false }, 'staff', 0), 'attack_ranged');

  // 5. Biomecânica distinta entre ações (colheita inclinada, pesca recuada, ranged com braço de apoio estendido, melee com lunge)
  const neutralProfile = { torsoLean: 0 };
  const harvestPose = evaluateRigTargetPose('harvest', 1.2, 0, 0, 0, 'hoe', true, neutralProfile);
  const fishPose = evaluateRigTargetPose('fish', 1.2, 0, 0, 0, 'fishing_rod', true, neutralProfile);
  const rangedPose = evaluateRigTargetPose('attack_ranged', 0.4, 0, 0, 0, 'bow', true, neutralProfile);
  const meleeStrikePose = evaluateRigTargetPose('attack_melee', 0.25, 0, 0, 0, 'sword', true, neutralProfile);
  assert.ok(harvestPose.torsoTilt > 0.25, 'Colheita deve inclinar o tronco à frente');
  assert.ok(fishPose.torsoTilt < -0.04, 'Pesca deve manter postura calma levemente recuada');
  assert.ok(rangedPose.shoulderBack < -1.0, 'Ataque à distância deve estender o braço de apoio firme à frente');
  assert.ok(meleeStrikePose.torsoLungePx > 2, 'Ataque corpo-a-corpo deve projetar avanço horizontal no golpe');

  // 6. Interpolação suave (lerp) com deltaTime limitado a <= 0.05s sem salto brusco ou NaN
  clearRigAnimationCache();
  assert.equal(MAX_RIG_ANIM_DT, 0.05);
  const startPose = evaluateRigTargetPose('idle', 0, 0, 0, 0, 'axe', true, neutralProfile);
  const s0 = stepInterpolatedRigPose('lerp-test', startPose, 10.0);
  const initialShoulder = s0.shoulderFront;

  // Mesmo com salto gigante de 5 segundos (tab switch), dt é travado em 0.05s e interpola parcialmente sem teleporte
  const targetChop = evaluateRigTargetPose('mine', 0.35, 0, 0, 0, 'none', true, neutralProfile);
  const s1 = stepInterpolatedRigPose('lerp-test', targetChop, 15.0);
  assert.ok(Number.isFinite(s1.shoulderFront) && Number.isFinite(s1.torsoTilt));
  const distInitial = Math.abs(targetChop.shoulderFront - initialShoulder);
  const distAfterClamp = Math.abs(targetChop.shoulderFront - s1.shoulderFront);
  assert.ok(
    distAfterClamp > 0.05 && distAfterClamp < distInitial,
    `Com dt travado em 0.05s, a pose deve avançar suavemente sem teleportar (antes=${distInitial.toFixed(3)}, depois=${distAfterClamp.toFixed(3)})`
  );
  clearRigAnimationCache();
});

test('v0.33.8 (8): Monstros Humanoides, Bandido, RIG_TEMPLATE_QUADRUPED (7 peças) e Slime 4 quadros + variantes elementais', () => {
  const assetsManifest = JSON.parse(fs.readFileSync('public/assets/manifest.json', 'utf8')) as {
    assets: Record<string, string>;
  };
  const spritesManifest = JSON.parse(fs.readFileSync('public/sprites/manifest.json', 'utf8')) as {
    sprites: Record<string, string>;
  };

  // 1. Todos os 9 novos rigsheets em public/assets/characters/ + 4 quadros do Slime em public/sprites/
  const newRigSheets: Record<string, string> = {
    monster_zombie_rigsheet: 'public/assets/characters/monster_zombie_rigsheet.webp',
    monster_skeleton_rigsheet: 'public/assets/characters/monster_skeleton_rigsheet.webp',
    monster_bandit_rigsheet: 'public/assets/characters/monster_bandit_rigsheet.webp',
    monster_troll_rigsheet: 'public/assets/characters/monster_troll_rigsheet.webp',
    boss_lich_rigsheet: 'public/assets/characters/boss_lich_rigsheet.webp',
    wolf_rigsheet: 'public/assets/characters/wolf_rigsheet.webp',
    alpha_wolf_rigsheet: 'public/assets/characters/alpha_wolf_rigsheet.webp',
    deer_rigsheet: 'public/assets/characters/deer_rigsheet.webp',
    boar_rigsheet: 'public/assets/characters/boar_rigsheet.webp',
  };
  for (const [key, relPath] of Object.entries(newRigSheets)) {
    const full = path.resolve(relPath);
    assert.equal(fs.existsSync(full), true, `Rigsheet ${key} deve existir em ${relPath}`);
    assert.ok(fs.statSync(full).size > 20000, `Rigsheet ${key} deve ser WebP válido`);
    const url = `/${relPath.replace(/^public\//, '')}`;
    assert.equal(assetsManifest.assets[key], url);
    assert.equal(spritesManifest.sprites[key], url);
    assert.equal(LAZY_SPRITE_FALLBACK_PATHS[key as SpriteKey], url);
  }

  for (const frameKey of SLIME_CYCLE_FRAMES) {
    const relPath = `public/sprites/${frameKey}.webp`;
    const full = path.resolve(relPath);
    assert.equal(fs.existsSync(full), true, `Quadro ${frameKey} deve existir em ${relPath}`);
    assert.ok(fs.statSync(full).size > 8000, `Quadro ${frameKey} deve ser WebP válido`);
    const url = `/sprites/${frameKey}.webp`;
    assert.equal(spritesManifest.sprites[frameKey], url);
    assert.equal(LAZY_SPRITE_FALLBACK_PATHS[frameKey], url);
  }

  // 2. Monstros Humanoides e Bandido no RIG_TEMPLATE_HUMANOID com escalas exatas
  const banditSheets = resolveHumanoidRigSheets({
    species: 'bandit',
    race: 'human',
    gender: 'male',
    lifeStage: 'adult',
    equipment: { armorTier: 'none' } as never,
  });
  assert.equal(banditSheets.bodySheetKey, 'monster_bandit_rigsheet');
  assert.equal(banditSheets.headSheetKey, 'monster_bandit_rigsheet');
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.zombie?.bodySheetKey, 'monster_zombie_rigsheet');
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.skeleton?.bodySheetKey, 'monster_skeleton_rigsheet');
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.troll?.scaleX, 1.32);
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.troll?.scaleY, 1.25);
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.lich?.scaleX, 1.12);
  assert.equal(HUMANOID_MONSTER_RIG_SPECS.lich?.scaleY, 1.18);

  // 3. RIG_TEMPLATE_QUADRUPED: 7 peças estritamente disjuntas em 512×512 + marcha diagonal oposta + lerp dt <= 0.05s
  assert.equal(QUADRUPED_RIGSHEET_SIZE, 512);
  const quadParts = Object.values(RIG_TEMPLATE_QUADRUPED.parts);
  assert.equal(quadParts.length, 7);
  for (let i = 0; i < quadParts.length; i++) {
    const a = quadParts[i];
    assert.ok(a.sx >= 0 && a.sx + a.sw <= 512 && a.sy >= 0 && a.sy + a.sh <= 512);
    for (let j = i + 1; j < quadParts.length; j++) {
      const b = quadParts[j];
      const overlaps =
        a.sx < b.sx + b.sw &&
        a.sx + a.sw > b.sx &&
        a.sy < b.sy + b.sh &&
        a.sy + a.sh > b.sy;
      assert.equal(overlaps, false, `Peças quadrúpedes ${a.id} e ${b.id} devem ser estritamente disjuntas`);
    }
  }
  assert.equal(QUADRUPED_MONSTER_SPECS.wolf?.sheetKey, 'wolf_rigsheet');
  assert.equal(QUADRUPED_MONSTER_SPECS.alpha_wolf?.sheetKey, 'alpha_wolf_rigsheet');
  assert.equal(QUADRUPED_ANIMAL_SPECS.deer?.sheetKey, 'deer_rigsheet');
  assert.equal(QUADRUPED_ANIMAL_SPECS.boar?.sheetKey, 'boar_rigsheet');

  const walkPose = evaluateQuadrupedTargetPose('walk', 1.0, 0, 1.0, 4.0, 0.16);
  // Pares diagonais: legFrontNear e legBackFar possuem mesmo sinal; legFrontFar e legBackNear têm sinal oposto
  assert.ok(walkPose.legFrontNear * walkPose.legBackFar > 0, 'Par diagonal A deve oscilar em fase');
  assert.ok(walkPose.legFrontFar * walkPose.legBackNear > 0, 'Par diagonal B deve oscilar em fase');
  assert.ok(walkPose.legFrontNear * walkPose.legFrontFar < 0, 'Pares diagonais devem oscilar em oposição');

  clearQuadrupedAnimationCache();
  const qIdle = evaluateQuadrupedTargetPose('idle', 0, 0, 0, 4.0, 0.16);
  const q0 = stepInterpolatedQuadrupedPose('q-lerp', qIdle, 5.0);
  const initialHeadTilt = q0.headTilt;
  const qGraze = evaluateQuadrupedTargetPose('graze', 1.0, 0, 0, 4.0, 0.16);
  const q1 = stepInterpolatedQuadrupedPose('q-lerp', qGraze, 12.0);
  assert.ok(
    q1.headTilt > initialHeadTilt && q1.headTilt < qGraze.headTilt,
    'Lerp quadrúpede deve limitar dt <= 0.05s'
  );
  clearQuadrupedAnimationCache();

  // 4. Sequência 4 quadros do Slime + paleta elemental (Fogo, Gelo, Veneno/Roxo, Elétrico)
  assert.equal(isSlime4FrameSpecies('slime'), true);
  assert.equal(isSlime4FrameSpecies('slime_fire'), true);
  assert.equal(isSlime4FrameSpecies('slime_ice'), true);
  assert.equal(isSlime4FrameSpecies('slime_toxic'), true);
  assert.equal(MONSTER_TINT_HEX.slime_fire, ELEMENTAL_SLIME_PALETTE.fire);
  assert.equal(MONSTER_TINT_HEX.slime_ice, ELEMENTAL_SLIME_PALETTE.ice);
  assert.equal(MONSTER_TINT_HEX.slime_toxic, ELEMENTAL_SLIME_PALETTE.toxic);

  assert.equal(
    resolveSlimeAnimationFrame({ id: 'slime-1', state: 'idle', walkPhase: 0, attackAnimTimer: 0 }, 0).frameKey,
    'slime_idle'
  );
  const seenFrames = new Set<string>();
  for (let i = 0; i < 40; i++) {
    seenFrames.add(
      resolveSlimeAnimationFrame(
        { id: 'slime-1', state: 'chasing', walkPhase: i * 0.12, attackAnimTimer: 0 },
        i * 0.05
      ).frameKey
    );
  }
  assert.equal(seenFrames.size, 4, 'Ciclo de movimento do Slime deve percorrer todos os 4 quadros');
});




