import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import { applyCraftedItemToAgent } from './monsters';
import { getAgentEquipmentDefense } from './combat';
import { isWeaponTwoHanded } from './economyTable';
import { resolveIntactExplicitSetBonuses } from './equipmentSets';
import { classifyCombatantRole } from './squads';
import { resolveEquipmentInheritance } from './guild';
import { foundClan } from './clans';
import { CEMETERY_RING_MAX_PX, CEMETERY_RING_MIN_PX, recordDeceasedInMemorial } from './settlement6A';
import { isPointInWater } from './mapGenerator';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

test('v0.35.7 (1): equipmentSlots em runtime via applyCraftedItemToAgent, halberd 2 mãos e set 4pc', () => {
  const world = createWorldState(70357, 'winding_river', 'classic');
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  hero.stats.vig = 8;
  hero.stats.agi = 7;
  hero.stats.cor = 7;
  hero.guildClass = 'Cavaleiro';
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: true,
    specialItem: null,
  };
  delete hero.equipmentSlots;
  const readSlots = () => hero.equipmentSlots;

  assert.equal(isWeaponTwoHanded('spear', undefined, 'weapon_halberd'), true);

  const elvenArmorApplied = applyCraftedItemToAgent(
    hero,
    {
      id: 'item_elven_v0357',
      recipeId: 'forge_elven_cloak',
      name: 'Manto Élfico da Folha',
      slot: 'armor',
      tier: 'stone',
      armorCategory: 'light',
      rarity: 'Raro',
      durability: 60,
      maxDurability: 60,
      baseValue: 43,
      price: 55,
      bonuses: { dodgeBonus: 1 },
      requirements: {},
      spriteKey: 'armor_elven_cloak',
    },
    world
  );
  assert.equal(elvenArmorApplied, true);
  const elvenSlots = readSlots();
  assert.ok(elvenSlots);
  assert.equal(elvenSlots?.head?.setId, 'armor_elven_cloak');
  assert.equal(elvenSlots?.chest?.setId, 'armor_elven_cloak');
  assert.equal(elvenSlots?.gloves?.setId, 'armor_elven_cloak');
  assert.equal(elvenSlots?.boots?.setId, 'armor_elven_cloak');
  assert.equal(elvenSlots?.back?.setId, 'armor_elven_cloak');

  const activeSet = resolveIntactExplicitSetBonuses(hero);
  assert.ok(activeSet.activeFourPiece.includes('armor_elven_cloak'));

  // Durabilidade 0 zera bônus de conjunto sem apagar o slot da UI
  hero.equipment.armorDurability = 0;
  assert.equal(resolveIntactExplicitSetBonuses(hero).activeFourPiece.length, 0);
  assert.equal(readSlots()?.chest?.setId, 'armor_elven_cloak');

  // Alabarda (2 mãos via spriteKey weapon_halberd) limpa offHand e impede bônus de escudo
  const halberdApplied = applyCraftedItemToAgent(
    hero,
    {
      id: 'item_halberd_v0357',
      recipeId: 'forge_guild_halberd',
      name: 'Alabarda da Guilda',
      slot: 'weapon',
      weaponKind: 'spear',
      tier: 'iron',
      rarity: 'Raro',
      durability: 70,
      maxDurability: 70,
      baseValue: 62,
      price: 75,
      bonuses: { damageBonus: 3 },
      requirements: { vig: 6 },
      spriteKey: 'weapon_halberd',
    },
    world
  );
  assert.equal(halberdApplied, true);
  assert.equal(readSlots()?.mainHand?.spriteKey, 'weapon_halberd');
  assert.equal(readSlots()?.offHand, undefined);
  assert.equal(getAgentEquipmentDefense(hero).shieldBonus, 0);
});

test('v0.35.7 (2): herança limpa equipmentSlots do falecido e saveManager sanitiza + bloqueia JSON gigante', () => {
  const world = createWorldState(70358, 'green_island', 'classic');
  const humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child');
  const dead = humans[0];
  const heir = humans[1];
  dead.partnerId = heir.id;
  heir.partnerId = dead.id;
  dead.stats.vig = 8;
  heir.stats.vig = 8;
  heir.guildClass = 'Cavaleiro';
  dead.guildClass = 'Cavaleiro';
  dead.equipment = {
    weaponKind: 'sword',
    weaponTier: 'stone',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  applyCraftedItemToAgent(
    dead,
    {
      id: 'item_chain_v0357',
      recipeId: 'forge_chainmail',
      name: 'Cota de Malha Ancestral',
      slot: 'armor',
      tier: 'stone',
      armorCategory: 'medium',
      rarity: 'Raro',
      durability: 60,
      maxDurability: 60,
      baseValue: 48,
      price: 60,
      bonuses: { armorClassBonus: 1 },
      requirements: {},
      spriteKey: 'armor_chainmail',
    },
    world
  );
  assert.equal(dead.equipmentSlots?.chest?.setId, 'armor_chainmail');

  dead.alive = false;
  resolveEquipmentInheritance(dead, world);
  assert.equal(dead.equipmentSlots?.chest, undefined);
  assert.equal(heir.equipmentSlots?.chest?.setId, 'armor_chainmail');

  // Save/Load preserva equipmentSlots válido e mantém undefined para legado
  const saved = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(saved.json);
  assert.equal(loaded.ok, true);
  if (loaded.ok) {
    const loadedHeir = loaded.envelope.world.agents.find((a) => a.id === heir.id)!;
    assert.equal(loadedHeir.equipmentSlots?.chest?.setId, 'armor_chainmail');
  }

  // Sanitização rejeita setId inválido sem quebrar
  const raw = JSON.parse(saved.json);
  const rawHeir = raw.world.agents.find((a: { id: string }) => a.id === heir.id);
  rawHeir.equipmentSlots = { chest: { setId: 'invalid_set_xyz' } };
  const sanitized = parseWorldSaveJson(JSON.stringify(raw));
  assert.equal(sanitized.ok, true);
  if (sanitized.ok) {
    const a = sanitized.envelope.world.agents.find((x) => x.id === heir.id)!;
    assert.equal(a.equipmentSlots, undefined);
  }

  // Limite bruto pré-JSON.parse
  const huge = 'x'.repeat(6 * 1024 * 1024 + 10);
  const rejected = parseWorldSaveJson(huge);
  assert.equal(rejected.ok, false);
});

test('v0.35.7 (3): classifyCombatantRole tira cajado (staff) da vanguarda', () => {
  const world = createWorldState(70359, 'lake_basin', 'classic');
  const agent = world.agents.find((a) => a.alive && a.species === 'human')!;
  agent.guildClass = undefined;
  agent.profession = 'Sobrevivente';
  agent.equipment = {
    weaponKind: 'staff',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  agent.heldItem = 'staff';
  assert.equal(classifyCombatantRole(agent), 'support');
});

test('v0.35.7 (4): cemitério periférico (340–460px) com lápides em fileiras regulares', () => {
  const world = createWorldState(70360, 'winding_river', 'classic');
  const village = world.villages[0];
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');

  const clanA = foundClan(humans[0], world, () => 0.25, { reason: 'family', initialMembers: [humans[0]] })!;
  const clanB = foundClan(humans[1], world, () => 0.45, { reason: 'family', initialMembers: [humans[1]] })!;
  const clanC = foundClan(humans[2], world, () => 0.65, { reason: 'family', initialMembers: [humans[2]] })!;

  humans[0].alive = false;
  humans[1].alive = false;
  humans[2].alive = false;

  const t1 = recordDeceasedInMemorial(world, humans[0], 'Velhice')!;
  const t2 = recordDeceasedInMemorial(world, humans[1], 'Velhice')!;
  const t3 = recordDeceasedInMemorial(world, humans[2], 'Velhice')!;
  assert.ok(t1 && t2 && t3);
  assert.equal(t1.memorialClanId, clanA.id);
  assert.equal(t2.memorialClanId, clanB.id);
  assert.equal(t3.memorialClanId, clanC.id);

  const dist1 = Math.hypot(t1.x - village.centerX, t1.y - village.centerY);
  assert.ok(
    dist1 >= CEMETERY_RING_MIN_PX && dist1 <= CEMETERY_RING_MAX_PX,
    `Primeiro túmulo deve nascer no anel periférico 340–460px (recebeu ${Math.round(dist1)}px)`
  );
  assert.equal(isPointInWater(t1.x, t1.y, world.map, 20), false);

  // Demais túmulos seguem grade regular ao redor da âncora (múltiplos de 52px / 44px)
  assert.equal(Math.abs(t2.x - t1.x) % 52, 0, 'Colunas do cemitério devem seguir passo de 52px');
  assert.equal(Math.abs(t2.y - t1.y) % 44, 0, 'Fileiras do cemitério devem seguir passo de 44px');
  assert.equal(Math.abs(t3.x - t1.x) % 52, 0, 'Colunas do cemitério devem seguir passo de 52px');
  assert.equal(Math.abs(t3.y - t1.y) % 44, 0, 'Fileiras do cemitério devem seguir passo de 44px');
});
