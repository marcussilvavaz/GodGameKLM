import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  computeAgentArmorClass,
  computeAgentMaxHp,
  getAgentColdResist,
  getAgentMagicPowerBonus,
  resolveHeroAttackMetrics,
} from './combat';
import { resolveIntactExplicitSetBonuses } from './equipmentSets';
import { resolveAgentVsAgentAttack, updateHumanDefenseVsGoblins } from './goblins';
import { foundBanditCamp, stepBanditWorld } from './bandits';
import {
  getOrCreateDiplomaticRelation,
  stepDiplomaticMissions,
  stepInterVillageCaravans,
} from './diplomacy';
import { createRng, isPointInWater, isPointOnBridge } from './mapGenerator';
import type { Agent, Village } from '../types/world';

function makeVillage(id: string, name: string, x: number, y: number): Village {
  return {
    id,
    name,
    centerX: x,
    centerY: y,
    food: 60,
    wood: 60,
    nextHouseNumber: 1,
    race: 'human',
    settlementOrigin: 'racial',
  };
}

test('v0.35.3 (Corte 4A): resolveIntactExplicitSetBonuses exige equipmentSlots explícito e durabilidade intacta', () => {
  const world = createWorldState(35301, 'winding_river');
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  hero.stats = { vig: 4, agi: 4, ast: 6, cor: 4 };
  hero.level = 1;
  hero.innateTraits = [];
  hero.race = 'human';
  hero.equipmentSlots = undefined;
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 50,
    armorTier: 'iron',
    armorDurability: 50,
    hasShield: false,
    specialItem: null,
  };

  // Legado sem equipmentSlots: ZERO bônus grátis de 4 peças
  const baseAc = computeAgentArmorClass(hero);
  const baseHp = computeAgentMaxHp(hero);
  const baseCold = getAgentColdResist(hero);
  const baseMagic = getAgentMagicPowerBonus(hero);
  const baseDmg = resolveHeroAttackMetrics(hero).damageBonus;
  assert.equal(resolveIntactExplicitSetBonuses(hero).activeTwoPiece.length, 0);

  // Set explícito armor_iron 4pc -> +2 CA (teto <= 16) e +6 HP
  hero.equipmentSlots = {
    head: { setId: 'armor_iron' },
    chest: { setId: 'armor_iron' },
    gloves: { setId: 'armor_iron' },
    boots: { setId: 'armor_iron' },
  };
  assert.equal(computeAgentArmorClass(hero), Math.min(16, baseAc + 2));
  assert.equal(computeAgentMaxHp(hero), baseHp + 6);

  // Armadura quebrada (durabilidade 0) -> anula bônus dos slots corporais do set
  hero.equipment.armorDurability = 0;
  assert.equal(resolveIntactExplicitSetBonuses(hero).activeTwoPiece.length, 0);
  assert.equal(computeAgentMaxHp(hero), baseHp);
  hero.equipment.armorDurability = 50;

  // outfit_winter 4pc -> +0.45 coldResist e +1 CA
  hero.equipmentSlots = {
    head: { setId: 'outfit_winter' },
    chest: { setId: 'outfit_winter' },
    gloves: { setId: 'outfit_winter' },
    boots: { setId: 'outfit_winter' },
  };
  assert.ok(Math.abs(getAgentColdResist(hero) - Math.min(0.65, baseCold + 0.45)) < 0.001);

  // robe_caster 2pc -> +0.15 magicPowerBonus
  hero.equipmentSlots = {
    chest: { setId: 'robe_caster' },
    gloves: { setId: 'robe_caster' },
  };
  assert.ok(Math.abs(getAgentMagicPowerBonus(hero) - (baseMagic + 0.15)) < 0.001);
  assert.ok(Math.abs(resolveHeroAttackMetrics(hero).magicPowerBonus - (baseMagic + 0.15)) < 0.001);

  // armor_orc_hide 2pc -> +1 dano
  hero.equipmentSlots = {
    chest: { setId: 'armor_orc_hide' },
    boots: { setId: 'armor_orc_hide' },
  };
  assert.equal(resolveHeroAttackMetrics(hero).damageBonus, baseDmg + 1);

  // armor_elven_cloak 2pc -> +1 esquiva em CA sob soft cap 16
  hero.equipmentSlots = {
    chest: { setId: 'armor_elven_cloak' },
    back: { setId: 'armor_elven_cloak' },
  };
  assert.equal(computeAgentArmorClass(hero), Math.min(16, baseAc + 1));

  // armor_chainmail 4pc -> +2 CA e +8 HP
  hero.equipmentSlots = {
    head: { setId: 'armor_chainmail' },
    chest: { setId: 'armor_chainmail' },
    gloves: { setId: 'armor_chainmail' },
    boots: { setId: 'armor_chainmail' },
  };
  assert.equal(computeAgentArmorClass(hero), Math.min(16, baseAc + 2));
  assert.equal(computeAgentMaxHp(hero), baseHp + 8);
});

test('v0.35.3 (Corte 4A): resolveAgentVsAgentAttack aplica DR e desgaste defensivo; bandido usa pipeline unificado', () => {
  const world = createWorldState(35302, 'winding_river');
  world.rules = { ...world.rules, durabilityEnabled: true, earlyDeathProtection: false };
  const [a1, a2] = world.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult');
  a1.x = 3000;
  a1.y = 2200;
  a2.x = 3012;
  a2.y = 2200;
  a1.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 40,
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };
  a2.hp = 80;
  a2.maxHp = 80;
  a2.equipment = {
    weaponKind: 'sword',
    weaponTier: 'wood',
    armorTier: 'iron',
    armorDurability: 40,
    armorBonuses: { damageReduction: 2 },
    hasShield: true,
    shieldKind: 'shield',
    shieldDurability: 40,
    shieldBonuses: { damageReduction: 1 },
    specialItem: null,
  };
  const dmgWithDr = resolveAgentVsAgentAttack(a1, a2, world, () => 0.9);
  assert.equal(dmgWithDr.hit, true);
  assert.equal(a2.equipment.armorDurability, 39, 'Armadura do defensor deve desgastar 1');
  assert.equal(a2.equipment.shieldDurability, 39, 'Escudo do defensor deve desgastar 1');

  a2.equipment.armorBonuses = undefined;
  a2.equipment.shieldBonuses = undefined;
  const dmgNoDr = resolveAgentVsAgentAttack(a1, a2, world, () => 0.9);
  assert.ok(dmgNoDr.damage > dmgWithDr.damage, `DR 3 deve reduzir dano (${dmgWithDr.damage} < ${dmgNoDr.damage})`);

  // Bandido em stepBanditWorld desgasta arma e não gera loot_pouch ao enfrentar goblin
  const camp = foundBanditCamp(world, () => 0.4, { x: 3500, y: 2400 })!;
  const bandit = world.agents.find((a) => a.species === 'bandit' && a.banditCampId === camp.id)!;
  bandit.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 20,
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };
  bandit.banditState = 'fighting';
  bandit.combatCooldown = 0;
  const targetGoblin: Agent = {
    ...a2,
    id: 'gob_dummy_353',
    species: 'goblin',
    goblinRole: 'warrior',
    x: bandit.x + 12,
    y: bandit.y,
    hp: 4,
    maxHp: 20,
    alive: true,
    unconscious: false,
    isInsideHouse: false,
  };
  const campBandits = world.agents.filter((a) => a.species === 'bandit' && a.banditCampId === camp.id);
  for (const b of campBandits) {
    if (b.id !== bandit.id) {
      b.x = bandit.x + 80;
      b.y = bandit.y + 80;
    }
  }
  world.agents = [...campBandits, targetGoblin];
  const pouchesBefore = (world.lootPouches ?? []).length;
  stepBanditWorld(world, 0.2, () => 0.95);
  assert.equal(bandit.equipment.weaponDurability, 19, 'Bandido deve desgastar arma pelo pipeline unificado');
  assert.equal((world.lootPouches ?? []).length, pouchesBefore, 'Bandido vs goblin não deve gerar loot_pouch');
});

test('v0.35.3 (Corte 4A): war_raid filtra alvo civil, alerta apenas vila-alvo e comboios cruzam ponte', () => {
  const world = createWorldState(35303, 'winding_river');
  const vA = world.villages[0];
  const vB = makeVillage('vil_b_353', 'Vila Rival', vA.centerX + 520, vA.centerY);
  world.villages.push(vB);
  getOrCreateDiplomaticRelation(world, vA.id, vB.id).state = 'war';

  const base = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const raider: Agent = {
    ...base,
    id: 'raider_353',
    villageId: vA.id,
    x: vB.centerX + 20,
    y: vB.centerY,
    hp: 50,
    maxHp: 50,
    combatCooldown: 0,
    personality: 'Corajoso',
    diplomaticMission: { kind: 'war_raid', targetVillageId: vB.id, expiresSec: 25, resolved: false },
  };
  const child: Agent = { ...base, id: 'child_353', villageId: vB.id, lifeStage: 'child', x: vB.centerX + 26, y: vB.centerY, hp: 20, maxHp: 20 };
  const youth: Agent = { ...base, id: 'youth_353', villageId: vB.id, lifeStage: 'youth', x: vB.centerX + 26, y: vB.centerY, hp: 25, maxHp: 25 };
  const pacifist: Agent = { ...base, id: 'pac_353', villageId: vB.id, lifeStage: 'adult', personality: 'Pacífico', x: vB.centerX + 26, y: vB.centerY, hp: 30, maxHp: 30 };
  const defenderA: Agent = { ...base, id: 'defA_353', villageId: vA.id, lifeStage: 'adult', personality: 'Corajoso', action: 'wandering', x: vA.centerX + 20, y: vA.centerY };
  const defenderB: Agent = { ...base, id: 'defB_353', villageId: vB.id, lifeStage: 'adult', personality: 'Corajoso', action: 'wandering', x: vB.centerX + 80, y: vB.centerY };

  world.agents = [raider, child, youth, pacifist, defenderA, defenderB];

  // war_raid ignora child/youth/Pacífico e mantém janela > 6s (<= 12s)
  stepDiplomaticMissions(world, 0.1, () => 0.99);
  assert.equal(child.hp, 20);
  assert.equal(youth.hp, 25);
  assert.equal(pacifist.hp, 30);
  assert.ok(raider.diplomaticMission!.expiresSec > 6 && raider.diplomaticMission!.expiresSec <= 12);

  // Alerta defensivo: apenas defenderB (vila-alvo) reage; defenderA (vila origem) não
  updateHumanDefenseVsGoblins(world, 0.1, createRng(35304));
  assert.equal(defenderB.action, 'defending');
  assert.equal(defenderB.targetId, raider.id);
  assert.notEqual(defenderA.action, 'defending');

  // Comboio com ponte ativa evita água ao avançar (progress < 0.99)
  world.map.bridge.enabled = true;
  const bridge = world.map.bridge;
  const westVillage = makeVillage('vil_w_353', 'Oeste', bridge.x - 360, bridge.y);
  const eastVillage = makeVillage('vil_e_353', 'Leste', bridge.x + 360, bridge.y + 180);
  world.villages = [westVillage, eastVillage];
  world.interVillageCaravans = [
    {
      id: 'ivc_bridge_353',
      fromVillageId: westVillage.id,
      toVillageId: eastVillage.id,
      x: westVillage.centerX,
      y: westVillage.centerY,
      progress: 0,
      cargoKind: 'wood',
      returning: false,
      startedDay: world.time.totalDays,
    },
  ];
  const caravans = world.interVillageCaravans!;
  let crossedBridge = false;
  for (let i = 0; i < 40; i++) {
    const active = caravans[0];
    if (!active || active.returning) break;
    stepInterVillageCaravans(world, 0.5);
    const updated = caravans[0];
    if (updated && !updated.returning) {
      const onBridge = isPointOnBridge(updated.x, updated.y, bridge);
      if (onBridge) crossedBridge = true;
      assert.equal(
        isPointInWater(updated.x, updated.y, world.map, 2) && !onBridge,
        false,
        'Comboio em trânsito deve usar a ponte e evitar água fora dela'
      );
    }
  }
  assert.equal(crossedBridge, true, 'Comboio deve efetivamente atravessar sobre a ponte');
});
