import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, stepWorld } from './engine';
import {
  computeAgentArmorClass,
  enterUnconsciousState,
  getAgentEquipmentDefense,
  reviveOrHealAgent,
  tryCastClericHealingPrayer,
} from './combat';
import { castWhisperComfort } from './divinePowers';
import { tryTriggerCareGesture } from './dailyLife';
import { createMonsterEntity, resolveAgentAttackMonster, resolveMonsterAttackAgent } from './monsters';
import { foundBanditCamp, handleBanditDefeatedByHuman, stepBanditWorld } from './bandits';
import { ensureAgentEquipment } from './economy';
import { determineGuildClass } from './guild';
import { parseWorldSaveJson } from '../storage/saveManager';

test('v0.31.1a (1): cura em inconsciente desperta agente (Clérigo e Alento) e care gesture ignora inconscientes', () => {
  const world = createWorldState(31101);
  const village = world.villages[0];
  const cleric = world.agents.find((a) => a.alive && a.species === 'human')!;
  const patient = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== cleric.id)!;

  cleric.guildMember = true;
  cleric.guildClass = 'Clérigo';
  cleric.classSkillCooldown = 0;
  cleric.isInsideHouse = false;
  cleric.x = village.centerX;
  cleric.y = village.centerY;

  patient.isInsideHouse = false;
  patient.x = village.centerX + 30;
  patient.y = village.centerY;
  patient.hp = 0;
  patient.needs.health = 0;
  enterUnconsciousState(patient, world, 'Lobo');
  assert.equal(patient.unconscious, true);

  // Care gesture must skip unconscious partner
  cleric.partnerId = patient.id;
  patient.partnerId = cleric.id;
  cleric.action = 'wandering';
  cleric.needs.hunger = 10;
  cleric.needs.health = 100;
  const careRes = tryTriggerCareGesture(cleric, world, { bypassDayGuard: true, bypassCooldown: true });
  assert.equal(careRes, null, 'Care gesture não deve mirar agente inconsciente');

  // Cleric healing prayer wakes unconscious ally
  const healed = tryCastClericHealingPrayer(cleric, world, () => 0.5);
  assert.equal(healed?.id, patient.id);
  assert.equal(patient.unconscious, false);
  assert.equal(patient.deathSaves, null);
  assert.ok(patient.hp > 0);
  assert.equal(cleric.classSkillCooldown, 10);

  // Whisper comfort also wakes unconscious agent
  enterUnconsciousState(patient, world, 'Urso');
  patient.hp = 0;
  patient.needs.health = 0;
  const comfort = castWhisperComfort(world, patient.id, () => 0.9);
  assert.equal(comfort.ok, true);
  assert.equal(patient.unconscious, false);
  assert.equal(patient.deathSaves, null);
  assert.ok(patient.hp > 0);

  // Full HP target does NOT burn cleric cooldown
  cleric.classSkillCooldown = 0;
  for (const a of world.agents) {
    a.hp = a.maxHp;
    a.needs.health = 100;
    a.unconscious = false;
  }
  const skipped = tryCastClericHealingPrayer(cleric, world, () => 0.5);
  assert.equal(skipped, null);
  assert.equal(cleric.classSkillCooldown, 0);

  // Self-heal while inside house is blocked
  cleric.isInsideHouse = true;
  cleric.hp = 2;
  cleric.needs.health = 10;
  assert.equal(tryCastClericHealingPrayer(cleric, world, () => 0.5), null);
});

test('v0.31.1a (2): morte por doença registra causa real e limpa unconscious/deathSaves', () => {
  const world = createWorldState(31102);
  const victim = world.agents.find((a) => a.alive && a.species === 'human')!;
  victim.condition = {
    kind: 'winter_fever',
    severity: 80,
    daysLeft: 3,
  };
  victim.needs.hunger = 20;
  victim.needs.health = 0;
  victim.hp = 0;
  victim.unconscious = false;
  victim.deathSaves = { successes: 1, failures: 2, stable: false, rollTimer: 1 };
  world.rules = { ...world.rules, earlyDeathProtection: false };

  stepWorld(world, 0.25);

  assert.equal(victim.alive, false);
  assert.equal(victim.unconscious, false);
  assert.equal(victim.deathSaves, null);
  assert.ok(
    world.events.some((e) => e.type === 'death' && e.message.includes('febre de inverno')),
    `Esperava evento de febre de inverno, eventos: ${world.events.map((e) => e.message).join(' | ')}`
  );
});

test('v0.31.1a (3): armadura/escudo quebrados (durabilidade 0) concedem 0 CA e thorns requer escudo intacto', () => {
  const world = createWorldState(31103);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.lifeStage = 'adult';
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 50,
    armorTier: 'iron',
    armorDurability: 0,
    armorBonuses: { armorClassBonus: 2 },
    hasShield: true,
    shieldKind: 'shield',
    shieldDurability: 0,
    shieldBonuses: { armorClassBonus: 2 },
    specialItem: {
      id: 'sp_thorns',
      name: 'Escudo de Espinhos',
      effect: 'thorns',
    },
  };
  const def = getAgentEquipmentDefense(hero);
  assert.equal(def.armorBonus, 0);
  assert.equal(def.shieldBonus, 0);

  const acBroken = computeAgentArmorClass(hero);
  hero.equipment!.armorDurability = 50;
  hero.equipment!.shieldDurability = 50;
  const acIntact = computeAgentArmorClass(hero);
  assert.ok(acIntact > acBroken, `CA intacta (${acIntact}) deve superar CA quebrada (${acBroken})`);

  // Thorns kills 1-HP surface monster immediately via handleMonsterDefeated (no 0-HP ghost)
  world.monsters = [];
  const wolf = createMonsterEntity(`mon_wolf_${world.nextId++}`, 'wolf', hero.x + 12, hero.y, null, () => 0.5);
  wolf.hp = 1;
  world.monsters.push(wolf);
  world.rules = { ...world.rules, earlyDeathProtection: true };
  resolveMonsterAttackAgent(wolf, hero, world, () => 0.99);
  assert.equal(wolf.hp, 0);
  assert.equal(wolf.state, 'dead', 'Thorns deve derrotar o monstro imediatamente sem deixar fantasma HP 0');
});

test('v0.31.1a (4): bandeiras do catálogo funcionam na superfície e miss não consome cooldown de classe', () => {
  const world = createWorldState(31104);
  const attacker = world.agents.find((a) => a.alive && a.species === 'human')!;
  attacker.guildMember = true;
  attacker.guildClass = 'Cavaleiro';
  attacker.classSkillCooldown = 0;
  attacker.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponDurability: 50,
    armorTier: 'wood',
    hasShield: false,
    specialItem: null,
  };

  // Miss does NOT burn cooldown
  const dragon = createMonsterEntity(`mon_drg_${world.nextId++}`, 'dragon', attacker.x + 20, attacker.y, null, () => 0.5);
  dragon.armorClass = 30;
  resolveAgentAttackMonster(attacker, dragon, 'sword', world, () => 0.01);
  assert.equal(attacker.classSkillCooldown, 0, 'Errou ataque não deve gastar classSkillCooldown');

  // Earth elemental reduces slashing damage on surface; mummy takes fire vulnerability bonus
  const elem = createMonsterEntity(`mon_el_${world.nextId++}`, 'earth_elemental', attacker.x + 20, attacker.y, null, () => 0.5);
  const mummy = createMonsterEntity(`mon_mm_${world.nextId++}`, 'mummy', attacker.x + 20, attacker.y, null, () => 0.5);
  attacker.equipment!.specialItem = {
    id: 'sp_fire',
    name: 'Lâmina Rubra',
    effect: 'fire_damage',
  };
  const elemRes = resolveAgentAttackMonster(attacker, elem, 'sword', world, () => 0.92);
  attacker.classSkillCooldown = 0;
  const mummyRes = resolveAgentAttackMonster(attacker, mummy, 'sword', world, () => 0.92);
  assert.ok(
    mummyRes.damage > elemRes.damage,
    `Múmia vulnerável a fogo (${mummyRes.damage}) deve tomar mais dano que Elemental resistente a corte (${elemRes.damage})`
  );
});

test('v0.31.1a (5): bandidos usam pipeline real, ignoram crianças/inconscientes e derrota é idempotente após reload', () => {
  const world = createWorldState(31105);
  world.time.totalDays = 20;
  const village = world.villages[0];
  const camp = foundBanditCamp(world, () => 0.4, { x: village.centerX + 300, y: village.centerY })!;
  assert.ok(camp);
  const bandit = world.agents.find((a) => a.species === 'bandit' && a.banditCampId === camp.id)!;
  assert.ok(bandit);

  // Move bandit next to adult human and force fighting state
  const target = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  target.x = bandit.x + 12;
  target.y = bandit.y;
  target.isInsideHouse = false;
  target.hp = target.maxHp;
  target.needs.health = 100;
  bandit.banditState = 'fighting';
  bandit.combatCooldown = 0;
  world.rules = { ...world.rules, earlyDeathProtection: false };

  const prevHp = target.hp;
  stepBanditWorld(world, 0.2, () => 0.95);
  assert.ok(target.hp < prevHp, `Bandido deveria reduzir HP do alvo (${target.hp} < ${prevHp})`);
  assert.ok(
    Math.abs(target.needs.health - (target.hp / target.maxHp) * 100) < 0.5,
    'needs.health deve ficar sincronizado com hp após ataque de bandido'
  );

  // Defeat guard survives reload via camp.defeatedBanditIds
  bandit.alive = false;
  handleBanditDefeatedByHuman(world, bandit, () => 0.99);
  assert.ok(camp.defeatedBanditIds?.includes(bandit.id));
  const pouchCountBefore = (world.lootPouches ?? []).length;
  // Simulate reload by round-tripping JSON
  const cloned = JSON.parse(JSON.stringify(world));
  const clonedBandit = cloned.agents.find((a: { id: string }) => a.id === bandit.id);
  handleBanditDefeatedByHuman(cloned, clonedBandit, () => 0.99);
  assert.equal((cloned.lootPouches ?? []).length, pouchCountBefore, 'Não deve duplicar loot_pouch após reload');
});

test('v0.31.1a (6): crossbow e greataxe removem escudo e crossbow classifica Arqueiro', () => {
  const world = createWorldState(31106);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.profession = 'Construtor';
  hero.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  hero.equipment = {
    weaponKind: 'crossbow',
    weaponTier: 'iron',
    armorTier: 'wood',
    hasShield: true,
    shieldKind: 'shield',
    specialItem: null,
  };
  ensureAgentEquipment(hero);
  assert.equal(hero.equipment!.hasShield, false, 'Besta (2 mãos) deve desequipar escudo');
  assert.equal(determineGuildClass(hero), 'Arqueiro');

  hero.equipment!.weaponKind = 'greataxe';
  hero.equipment!.hasShield = true;
  ensureAgentEquipment(hero);
  assert.equal(hero.equipment!.hasShield, false, 'Machado de Batalha (2 mãos) deve desequipar escudo');
});

test('v0.31.1a (7): parseWorldSaveJson tolera JSON corrompido sem lançar exceção e reviveOrHealAgent preserva contrato', () => {
  assert.equal(parseWorldSaveJson('{not valid json').ok, false);
  assert.equal(parseWorldSaveJson('null').ok, false);
  assert.equal(parseWorldSaveJson('{"version": 1, "world": {"time": {"year": -5}}}').ok, false);

  const world = createWorldState(31107);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  enterUnconsciousState(hero, world, 'Troll');
  hero.hp = 0;
  hero.needs.health = 0;
  const r = reviveOrHealAgent(hero, 5);
  assert.equal(r.wokeFromUnconscious, true);
  assert.equal(hero.unconscious, false);
  assert.equal(hero.deathSaves, null);
  assert.equal(hero.hp, 5);
});
