import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { FORGE_RECIPES } from './economyTable';
import { getAgentMagicPowerBonus, resolveHeroAttackMetrics } from './combat';
import {
  createGoblinAgent,
  foundGoblinCamp,
  startGoblinRaid,
  stepRangedKiting,
  updateHumanDefenseVsGoblins,
} from './goblins';
import { createRng } from './mapGenerator';
import type { Agent } from '../types/world';

test('v0.35.4 (Corte 4B): FORGE_RECIPES recalibradas, armorBonuses.damageBonus ativo e teto 0.60 em poder mágico', () => {
  const orcHide = FORGE_RECIPES.find((r) => r.id === 'forge_orc_hide')!;
  const elvenCloak = FORGE_RECIPES.find((r) => r.id === 'forge_elven_cloak')!;
  const chainmail = FORGE_RECIPES.find((r) => r.id === 'forge_chainmail')!;
  const mace = FORGE_RECIPES.find((r) => r.id === 'forge_iron_mace')!;
  const halberd = FORGE_RECIPES.find((r) => r.id === 'forge_guild_halberd')!;

  assert.equal(orcHide.baseValue, 42);
  assert.equal(orcHide.baseBonuses.maxHpBonus, 4);
  assert.equal(orcHide.baseBonuses.coldResist, 0.25);
  assert.equal(orcHide.baseBonuses.damageBonus, 1);

  assert.equal(elvenCloak.armorCategory, 'light');
  assert.equal(elvenCloak.baseValue, 43);
  assert.equal(elvenCloak.baseBonuses.coldResist, 0.2);
  assert.equal(elvenCloak.baseBonuses.armorClassBonus ?? 0, 0);

  assert.equal(chainmail.armorCategory, 'medium');
  assert.equal(chainmail.forgeLevelRequired, 2);
  assert.equal(chainmail.baseValue, 48);
  assert.equal(chainmail.baseBonuses.moveSpeedPenalty, -0.02);
  assert.equal(chainmail.baseBonuses.damageReduction ?? 0, 0);

  assert.equal(mace.baseValue, 24);
  assert.equal(halberd.baseValue, 62);

  // armorBonuses.damageBonus entra em resolveHeroAttackMetrics quando armadura está intacta
  const world = createWorldState(35401, 'winding_river');
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  hero.equipmentSlots = undefined;
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 50,
    armorTier: 'iron',
    armorDurability: 50,
    armorBonuses: { damageBonus: 1 },
    hasShield: false,
    specialItem: null,
  };
  const dmgWithArmor = resolveHeroAttackMetrics(hero).damageBonus;
  hero.equipment.armorDurability = 0;
  assert.equal(resolveHeroAttackMetrics(hero).damageBonus, dmgWithArmor - 1);

  // Clamp máximo de 0.60 em getAgentMagicPowerBonus (staff raro + robe_caster 4pc)
  hero.equipment = {
    weaponKind: 'staff',
    weaponTier: 'iron',
    weaponDurability: 50,
    weaponBonuses: { magicPowerBonus: 0.45 },
    armorTier: 'wood',
    armorDurability: 50,
    hasShield: false,
    specialItem: null,
  };
  hero.equipmentSlots = {
    head: { setId: 'robe_caster' },
    chest: { setId: 'robe_caster' },
    gloves: { setId: 'robe_caster' },
    boots: { setId: 'robe_caster' },
  };
  assert.equal(getAgentMagicPowerBonus(hero), 0.6);
});

test('v0.35.4 (Corte 4B): raids goblins escalam 3–7 priorizando hobgoblin/warrior/archer/shaman', () => {
  const world = createWorldState(35402, 'winding_river');
  const v = world.villages[0];
  const baseHuman = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  let adults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === v.id && a.lifeStage !== 'child' && a.lifeStage !== 'youth'
  ).length;
  while (adults < 12) {
    world.agents.push({
      ...baseHuman,
      id: `agt_h_354_${world.nextId++}`,
      villageId: v.id,
      lifeStage: 'adult',
    });
    adults++;
  }

  const camp = foundGoblinCamp(world, createRng(35403))!;
  camp.state = 'active';
  world.activeGoblinRaid = null;
  world.agents = world.agents.filter((a) => a.species !== 'goblin');

  const hob = createGoblinAgent(world, camp, 'hobgoblin', camp.centerX, camp.centerY, null, () => 0.5, 'adult');
  const war = createGoblinAgent(world, camp, 'warrior', camp.centerX + 10, camp.centerY, null, () => 0.5, 'adult');
  const arc = createGoblinAgent(world, camp, 'archer', camp.centerX + 20, camp.centerY, null, () => 0.5, 'adult');
  const sha = createGoblinAgent(world, camp, 'shaman', camp.centerX + 30, camp.centerY, null, () => 0.5, 'adult');
  const sc1 = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 40, camp.centerY, null, () => 0.5, 'adult');
  const sc2 = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 50, camp.centerY, null, () => 0.5, 'adult');
  const sc3 = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 60, camp.centerY, null, () => 0.5, 'adult');
  world.agents.push(hob, war, arc, sha, sc1, sc2, sc3);

  const raid = startGoblinRaid(world, camp, createRng(35404), undefined, { force: true })!;
  assert.equal(raid.raiderIds.length, 6, '12 adultos humanos + 7 goblins devem escalar raid para 6');
  assert.ok(raid.raiderIds.includes(hob.id), 'Hobgoblin deve entrar no raid');
  assert.ok(raid.raiderIds.includes(war.id), 'Warrior deve entrar no raid');
  assert.ok(raid.raiderIds.includes(arc.id), 'Archer deve entrar no raid');
  assert.ok(raid.raiderIds.includes(sha.id), 'Shaman deve entrar no raid');
});

test('v0.35.4 (Corte 4B): stepRangedKiting recua abaixo de 56px e defesa da vila separa vanguarda/ranged/support', () => {
  const world = createWorldState(35405, 'winding_river');
  const v = world.villages[0];
  const base = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const archer: Agent = {
    ...base,
    id: 'def_arc_354',
    villageId: v.id,
    x: v.centerX + 40,
    y: v.centerY,
    vx: 0,
    vy: 0,
    action: 'wandering',
    personality: 'Corajoso',
    guildMember: true,
    guildClass: 'Arqueiro',
    equipment: {
      weaponKind: 'bow',
      weaponTier: 'iron',
      armorTier: 'wood',
      hasShield: false,
      specialItem: null,
    },
  };
  const knight: Agent = {
    ...base,
    id: 'def_kni_354',
    villageId: v.id,
    x: v.centerX,
    y: v.centerY,
    vx: 0,
    vy: 0,
    action: 'wandering',
    personality: 'Corajoso',
    guildMember: true,
    guildClass: 'Cavaleiro',
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      hasShield: true,
      specialItem: null,
    },
  };
  const healer: Agent = {
    ...base,
    id: 'def_sup_354',
    villageId: v.id,
    x: v.centerX + 10,
    y: v.centerY + 10,
    vx: 0,
    vy: 0,
    action: 'wandering',
    personality: 'Corajoso',
    profession: 'Curandeiro',
    equipment: {
      weaponKind: 'staff',
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    },
  };

  // Kiting unitário: dist 20px (< 56px) -> recua e aumenta distância
  const modeKite = stepRangedKiting(archer, v.centerX + 20, v.centerY, 165, 0.25, world, {
    kiteDist: 56,
    kiteSpeed: 54,
    chaseSpeed: 64,
  });
  assert.equal(modeKite, 'kiting');
  assert.ok(archer.x > v.centerX + 40, 'Arqueiro deve recuar para longe da ameaça');

  // Alvos distintos: guerreiro goblin (melee) vs xamã goblin (rangedSupport)
  const camp = foundGoblinCamp(world, createRng(35406))!;
  const gobWar = createGoblinAgent(world, camp, 'warrior', v.centerX + 100, v.centerY, null, () => 0.5, 'adult');
  const gobSha = createGoblinAgent(world, camp, 'shaman', v.centerX + 130, v.centerY, null, () => 0.5, 'adult');
  gobWar.goblinRaidState = 'raiding';
  gobSha.goblinRaidState = 'raiding';

  world.agents = [knight, archer, healer, gobWar, gobSha];
  updateHumanDefenseVsGoblins(world, 0.1, createRng(35407));
  assert.equal(knight.targetId, gobWar.id, 'Vanguarda deve focar ameaça melee');
  assert.equal(archer.targetId, gobSha.id, 'Ranged com vanguarda ativa deve priorizar Xamã/Arqueiro');
  assert.equal(healer.action, 'defending');
});
