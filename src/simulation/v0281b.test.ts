import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, CraftedItem, Structure } from '../types/world';
import { createWorldState, stepWorld } from './engine';
import { createRng } from './mapGenerator';
import {
  canEquip,
  resolveHeroAttackMetrics,
  scoreCraftedItemForAgent,
} from './combat';
import {
  canAgentUseShield,
  getAllowedArmorCategoriesForAgent,
  getForgeRecipeById,
} from './economyTable';
import {
  craftItemAtForge,
  initializeMarketStallInventory,
  recycleExcessMarketItems,
  tryAutonomousGearUpgrade,
} from './economy';
import { applyCraftedItemToAgent, getMaxGlobalMonsters } from './monsters';
import { startDungeonRun, stepDungeonRuns } from './dungeons';
import {
  applyWorldRulesPreset,
  DEFAULT_WORLD_RULES,
  getWorldRules,
  resetWorldRulesSection,
  setWorldRules,
} from './worldRules';
import { getOrCreateDiplomaticRelation, updateDiplomacyDaily } from './diplomacy';
import { findGoblinTentSite, foundGoblinCamp, updateGoblinCampsDaily } from './goblins';
import { updateBanditCampsDaily } from './bandits';
import { updateNaturalWeatherDaily } from './weather';
import { triggerBloodMoonEvent } from './worldEvents';
import { parseWorldSaveJson, sanitizeWorldForSave, serializeWorldSave } from '../storage/saveManager';

test('141. v0.28.1b: scoreCraftedItemForAgent valoriza atributos especiais e afinidade de classe; stoneArmor é Leve e civil sem classe limita a Média/Broquel', () => {
  const world = createWorldState(141281, 'winding_river');
  const rogue = world.agents.find((a) => a.lifeStage === 'adult')!;
  rogue.guildClass = 'Ladrão';
  rogue.stats.vig = 6;
  rogue.stats.agi = 8;

  const staffItem: CraftedItem = {
    id: 'itm_staff_t',
    recipeId: 'forge_oak_staff',
    name: 'Cajado Arcano',
    slot: 'weapon',
    tier: 'iron',
    weaponKind: 'staff',
    rarity: 'Raro',
    baseValue: 30,
    price: 30,
    durability: 100,
    maxDurability: 100,
    bonuses: { magicPowerBonus: 0.2 },
    requirements: { ast: 5 },
  };
  const daggerItem: CraftedItem = {
    id: 'itm_dag_t',
    recipeId: 'forge_iron_dagger',
    name: 'Adaga Sombria',
    slot: 'weapon',
    tier: 'iron',
    weaponKind: 'dagger',
    rarity: 'Raro',
    baseValue: 30,
    price: 30,
    durability: 100,
    maxDurability: 100,
    bonuses: { critChanceBonus: 0.15, dodgeBonus: 1 },
    requirements: { agi: 5 },
  };

  assert.ok(
    scoreCraftedItemForAgent(rogue, daggerItem) > scoreCraftedItemForAgent(rogue, staffItem),
    'Ladrão deve valorizar adaga com crit/evasão acima de cajado mágico'
  );

  // Armadura de couro/pedra deve ser 'light' para Ladrão/Arqueiro poderem usar
  const stall: Structure = {
    id: 'str_stall_v281b',
    kind: 'market_stall',
    name: 'Mercado',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 90,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#8D5B39',
    variant: 0,
  };
  initializeMarketStallInventory(stall, world, createRng(141));
  rogue.coins = 100;
  rogue.equipment = {
    weaponKind: 'dagger',
    weaponTier: 'stone',
    armorTier: 'wood',
    armorCategory: 'light',
    hasShield: false,
    specialItem: null,
  };
  const upg = tryAutonomousGearUpgrade(rogue, stall, world, createRng(141));
  assert.equal(upg.upgraded, true, 'Ladrão deve conseguir evoluir armadura wood -> stone (Leve)');
  assert.equal(rogue.equipment.armorTier, 'stone');
  assert.equal(rogue.equipment.armorCategory, 'light');

  // Fallback civil sem guildClass: no máximo armadura média e broquel
  const civilian: Partial<Agent> = {
    lifeStage: 'adult',
    profession: 'Construtor',
    guildClass: undefined,
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'stone',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    },
  };
  assert.deepEqual(getAllowedArmorCategoriesForAgent(civilian), ['none', 'light', 'medium']);
  assert.equal(canAgentUseShield(civilian, 'buckler'), true);
  assert.equal(canAgentUseShield(civilian, 'shield'), false);
});

test('142. v0.28.1b: craftItemAtForge sorteia além do top 3, recycleExcessMarketItems reembolsa materiais reais e relíquia respeita weaponKind', () => {
  const world = createWorldState(142281, 'winding_river');
  const village = world.villages[0];
  const smith = world.agents.find((a) => a.lifeStage === 'adult')!;
  smith.profession = 'Ferreiro';
  smith.stats.ast = 8;
  smith.stats.vig = 8;
  smith.stats.agi = 8;

  const forge: Structure = {
    id: 'str_forge_v281b',
    kind: 'blacksmith_forge',
    name: 'Forja',
    villageId: village.id,
    x: village.centerX + 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B4A32',
    woodTone: '#5A3E29',
    variant: 0,
  };
  const stall: Structure = {
    id: 'str_stall_forge_v281b',
    kind: 'market_stall',
    name: 'Mercado',
    villageId: village.id,
    x: village.centerX - 80,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#C4573D',
    woodTone: '#8D5B39',
    variant: 0,
    stallCraftedItems: [],
  };

  village.wood = 200;
  village.materials = {
    stone: 40,
    fiber: 40,
    hardwood: 40,
    ironOre: 40,
    granite: 40,
    arcaneCrystal: 40,
    monsterPart: 40,
  };

  const craftedIds = new Set<string>();
  for (let i = 0; i < 36; i++) {
    const rng = createRng(14200 + i * 79);
    const item = craftItemAtForge(smith, forge, village, stall, world, rng);
    if (item) craftedIds.add(item.recipeId);
  }
  assert.ok(
    craftedIds.size > 3,
    `Forja deve variar receitas além das 3 melhores (forjou ${craftedIds.size} tipos distintos)`
  );

  // Reciclagem devolve ~45% do materialCost real da receita (ex.: Gibão Élfico devolve fiber/hardwood, não ironOre fixo)
  const elvenCloak = getForgeRecipeById('forge_elven_cloak')!;
  stall.stallCraftedItems = Array.from({ length: 6 }, (_, idx) => ({
    id: `rec_${idx}`,
    recipeId: elvenCloak.id,
    name: elvenCloak.name,
    slot: 'armor',
    tier: 'stone',
    armorCategory: 'light',
    rarity: 'Comum',
    baseValue: elvenCloak.baseValue,
    price: elvenCloak.baseValue,
    durability: 100,
    maxDurability: 100,
    bonuses: { ...elvenCloak.baseBonuses },
    requirements: { ...elvenCloak.baseRequirements },
  }));
  village.materials = { fiber: 0, hardwood: 0, ironOre: 0 };
  village.wood = 0;
  recycleExcessMarketItems(stall, village);
  assert.equal(stall.stallCraftedItems!.length, 4, 'Deve manter no máximo 4 cópias comuns');
  assert.ok(
    (village.materials?.fiber ?? 0) >= 1 && (village.materials?.hardwood ?? 0) >= 1,
    'Reciclagem de Gibão Élfico deve devolver fiber e hardwood reais da receita'
  );
  assert.equal(village.materials?.ironOre ?? 0, 0, 'Não deve inventar ironOre em item de fibra/madeira');

  // Relíquia incompatível não é equipada por Mago
  const mage = world.agents.find((a) => a.lifeStage === 'adult' && a.id !== smith.id)!;
  mage.guildClass = 'Mago';
  mage.stats.vig = 8;
  mage.equipment = {
    weaponKind: 'staff',
    weaponTier: 'iron',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  const greataxeRelic: CraftedItem = {
    id: 'itm_rel_ga',
    recipeId: 'forge_greataxe_iron',
    name: 'Machado Flamejante',
    slot: 'weapon',
    tier: 'iron',
    weaponKind: 'greataxe',
    twoHanded: true,
    rarity: 'Raro',
    baseValue: 45,
    price: 45,
    durability: 100,
    maxDurability: 100,
    bonuses: { attackBonus: 1 },
    requirements: { vig: 5 },
    specialEffect: 'fire_damage',
  };
  assert.equal(canEquip(mage, greataxeRelic).ok, false, 'Mago não pode equipar Machado de 2 mãos');
  assert.equal(applyCraftedItemToAgent(mage, greataxeRelic, world), false);
});

test('143. v0.28.1b: combate unificado (AGI/AST/critMinRoll/armorPiercing/Lâmina Solar/durabilidade) em resolveHeroAttackMetrics e stepDungeonRuns', () => {
  const world = createWorldState(143281, 'winding_river');
  const mage = world.agents.find((a) => a.lifeStage === 'adult')!;
  mage.guildClass = 'Mago';
  mage.stats.vig = 2;
  mage.stats.agi = 4;
  mage.stats.ast = 8; // +4
  mage.equipment = {
    weaponKind: 'staff',
    weaponTier: 'iron',
    weaponDamageDie: 6,
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  const mageMetrics = resolveHeroAttackMetrics(mage, {
    weaponOverride: 'staff',
    isTargetUndead: true,
  });
  assert.equal(mageMetrics.attrMod, 4, 'Mago com cajado deve escalar com AST (+4), não VIG (+1)');

  const axeHero = world.agents.filter((a) => a.lifeStage === 'adult')[1];
  axeHero.guildClass = 'Cavaleiro';
  axeHero.stats.vig = 8;
  axeHero.equipment = {
    weaponKind: 'greataxe',
    weaponName: 'Lâmina Solar',
    weaponSpriteKey: 'weapon_sunblade',
    weaponTier: 'iron',
    weaponDamageDie: 12,
    weaponTwoHanded: true,
    weaponBonuses: { critChanceBonus: 0.05 },
    armorTier: 'iron',
    armorCategory: 'heavy',
    hasShield: false,
    specialItem: { id: 'unique_sunblade', name: 'Lâmina Solar', effect: 'fire_damage' },
  };
  const undeadMetrics = resolveHeroAttackMetrics(axeHero, {
    weaponOverride: 'greataxe',
    isTargetUndead: true,
  });
  assert.equal(undeadMetrics.critMinRoll, 19, 'Machado com +5% crítico deve reduzir margem crítica para 19');
  assert.equal(undeadMetrics.sunbladeEquipped, true, 'Lâmina Solar deve ser detectada');
  assert.equal(undeadMetrics.sunbladeUndeadDamageBonus, 2, 'Lâmina Solar deve conceder +2 contra mortos-vivos');

  // Executa sala real de masmorra respeitando armorPiercing, durabilidade desligada e monsterStatMultiplier
  setWorldRules(world, { durabilityEnabled: false, monsterStatMultiplier: 1.5 });
  const portal = (world.dungeons ?? []).find((d) => d.isInfinitePortal)!;
  mage.equipment.weaponDurability = 80;
  mage.equipment.weaponMaxDurability = 100;
  const run = startDungeonRun(world, portal, [mage], createRng(143));
  assert.ok(run, 'Deve iniciar expedição na masmorra');
  if (!run) return;
  const monsters = run.roomMonsters ?? [];
  assert.ok(monsters.length > 0);
  const startHp = monsters[0].hp;
  for (let s = 0; s < 14; s++) {
    stepDungeonRuns(world, 0.5, createRng(1430 + s));
  }
  assert.equal(mage.equipment.weaponDurability, 80, 'durabilityEnabled=false deve impedir desgaste em dungeon');
  assert.ok(startHp >= 1);
});

test('144. v0.28.1b: Jaula Goblin (Socorro!, posição interna, espaçamento >= 138px, captiveMaxDays) e carência diplomática', () => {
  const world = createWorldState(144281, 'winding_river');
  const camp = foundGoblinCamp(world, createRng(144))!;
  assert.ok(camp);

  const cages = world.structures.filter((s) => s.kind === 'goblin_cage' && s.villageId === camp.id);
  const tents = world.structures.filter((s) => s.kind === 'goblin_tent' && s.villageId === camp.id);
  assert.ok(cages.length >= 1 && tents.length >= 2);
  for (const cage of cages) {
    for (const tent of tents) {
      const dist = Math.hypot(tent.x - cage.x, tent.y - cage.y);
      assert.ok(dist >= 138, `Tenda não deve colidir com jaula (dist=${dist.toFixed(1)})`);
      const blocksFront = tent.y - cage.y > -12 && tent.y - cage.y < 156 && Math.abs(tent.x - cage.x) < 96;
      assert.equal(blocksFront, false, 'Tenda não pode ficar ao sul bloqueando a entrada da jaula');
    }
  }
  const extraTent = findGoblinTentSite(camp, world, createRng(145));
  if (extraTent) {
    for (const cage of cages) {
      assert.ok(Math.hypot(extraTent.x - cage.x, extraTent.y - cage.y) >= 138);
    }
  }

  // Cativa posicionada dentro da jaula emite "Socorro!" e respeita captiveMaxDays configurado
  const captive = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const cage = cages[0];
  captive.action = 'captive';
  captive.captiveInStructureId = cage.id;
  captive.speech = null;
  cage.captiveAgentId = captive.id;
  cage.captiveSinceDay = world.time.totalDays;

  const idSeed = captive.id.charCodeAt(captive.id.length - 1) || 0;
  world.elapsedRealSeconds = 9 - (idSeed % 9) + 0.1;
  stepWorld(world, 0.05);
  assert.equal(captive.y, cage.y + 8, 'Cativa deve alinhar sobre o assoalho interno da jaula');
  const speechAfterTick = captive.speech as { text: string; timer: number; priority: number } | null;
  assert.equal(speechAfterTick?.text, 'Socorro!', 'Cativa deve pedir Socorro periodicamente');

  setWorldRules(world, { captiveMaxDays: 3 });
  world.time.totalDays += 3;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(captive.alive, false, 'captiveMaxDays=3 deve encerrar cativeiro após 3 dias');

  // Carência diplomática protege vila recém-fundada contra guerra imediata
  const v1 = world.villages[0];
  const v2 = {
    ...v1,
    id: 'vil_grace_test',
    name: 'Vila Nova',
    centerX: 1000,
    centerY: 900,
    foundedDay: world.time.totalDays,
    claimedChunks: ['0,0'],
  };
  world.villages.push(v2);
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.trust = -80;
  setWorldRules(world, { diplomaticGraceDays: 10 });
  updateDiplomacyDaily(world);
  assert.equal(rel.state, 'neutral', 'Carência diplomática deve impedir guerra durante janela inicial');
});

test('145. v0.28.1b: Regras do Mundo (presets, toggles, limite de monstros) e serialização esparsa no saveManager', () => {
  const world = createWorldState(145281, 'winding_river');

  // 1. Default não cria world.rules e mantém save enxuto sem a chave 'rules'
  assert.deepEqual(getWorldRules(world), DEFAULT_WORLD_RULES);
  const defaultSanitized = sanitizeWorldForSave(world);
  assert.equal('rules' in defaultSanitized, false, 'Save padrão deve omitir completamente a chave rules');

  // 2. Presets Relaxado e Sobrevivência + restauração de seção
  const relaxed = applyWorldRulesPreset(world, 'relaxed');
  assert.equal(relaxed.extremeWeatherEnabled, false);
  assert.equal(relaxed.maxGlobalMonsters, 24);
  assert.equal(getMaxGlobalMonsters(world), 24);

  const survival = applyWorldRulesPreset(world, 'survival');
  assert.equal(survival.earlyDeathProtection, false);
  assert.equal(survival.monsterStatMultiplier, 1.3);

  resetWorldRulesSection(world, 'dungeons_monsters');
  assert.equal(getWorldRules(world).maxGlobalMonsters, DEFAULT_WORLD_RULES.maxGlobalMonsters);
  assert.equal(getWorldRules(world).earlyDeathProtection, false, 'Reset de seção não deve alterar outras seções');

  // 3. Toggles de facções, clima e eventos mundiais
  setWorldRules(world, {
    goblinsEnabled: false,
    banditsEnabled: false,
    extremeWeatherEnabled: false,
    worldBossEventsEnabled: false,
  });
  world.time.totalDays = 25;
  updateBanditCampsDaily(world, () => 0.1);
  assert.equal((world.banditCamps ?? []).length, 0, 'banditsEnabled=false deve impedir spawn de bandidos');
  updateNaturalWeatherDaily(world, () => 0.01);
  assert.equal(world.naturalWeather, null, 'extremeWeatherEnabled=false deve impedir clima extremo natural');
  assert.equal(triggerBloodMoonEvent(world, () => 0.1), null, 'worldBossEventsEnabled=false deve bloquear Lua de Sangue');

  // 4. Round-trip esparso no saveManager (apenas diff salvo e restaurado)
  const serialized = serializeWorldSave(world);
  const parsed = JSON.parse(serialized.json);
  assert.ok(parsed.world.rules && Object.keys(parsed.world.rules).length < Object.keys(DEFAULT_WORLD_RULES).length);
  const loaded = parseWorldSaveJson(serialized.json);
  assert.equal(loaded.ok, true);
  if (loaded.ok) {
    assert.equal(getWorldRules(loaded.envelope.world).banditsEnabled, false);
    assert.equal(getWorldRules(loaded.envelope.world).earlyDeathProtection, false);
    assert.equal(getWorldRules(loaded.envelope.world).maxGlobalMonsters, DEFAULT_WORLD_RULES.maxGlobalMonsters);
  }
});
