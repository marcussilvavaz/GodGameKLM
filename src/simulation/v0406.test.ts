import assert from 'node:assert/strict';
import test from 'node:test';
import type { Agent, CraftedItem, LootPouch, WorldState } from '../types/world';
import {
  EN_ROUTE_LOOT_RADIUS,
  canAgentFitLootPouch,
  createWorldState,
  getAnimalSpeciesStats,
  getSeasonalMeatYield,
  stepWorld,
} from './engine';
import { getAnimalCombatProfile } from './combat';
import { ensureAgentEquipment } from './economy';
import { resolveEquipmentInheritance } from './guild';
import { spawnLootPouch } from './monsters';
import {
  BANDIT_LOOT_RADIUS,
  foundBanditCamp,
  stepBanditWorld,
} from './bandits';
import {
  foundGoblinCamp,
  isLootPouchEligibleForGoblin,
  stepGoblinWorld,
} from './goblins';
import { createRng } from './mapGenerator';
import { ensureAgentBag, getAgentFreeBagSlots, isAgentBagFull } from './inventory';

function makeCraftedEquipment(
  id: string,
  slot: CraftedItem['slot'],
  name: string,
  rarity: CraftedItem['rarity'] = 'Raro'
): CraftedItem {
  return {
    id,
    recipeId: `recipe_${slot}`,
    name,
    slot,
    tier: 'iron',
    rarity,
    craftedByName: 'Mestre Ferreiro',
    durability: 100,
    maxDurability: 100,
    baseValue: 28,
    price: 32,
    bonuses: slot === 'weapon' ? { attackBonus: 2, damageBonus: 2 } : { armorClassBonus: 2 },
    requirements: {},
    weaponKind: slot === 'weapon' ? 'sword' : undefined,
    armorCategory: slot === 'armor' ? 'medium' : undefined,
    shieldKind: slot === 'shield' ? 'shield' : undefined,
  };
}

function clearNonEssentialWorldHazards(world: WorldState): void {
  world.monsters = [];
  world.activeGoblinRaid = null;
  world.goblinCamps = [];
  world.banditCamps = [];
  world.lootPouches = [];
  world.agents = world.agents.filter((a) => a.species === 'human');
}

function setDaytime(world: WorldState): void {
  world.time.dayPhase = 'Manhã';
  world.time.dayProgress = 10 / 24;
}

function makeFreshVillager(
  world: WorldState,
  overrides: Partial<Agent> = {}
): Agent {
  const base = world.agents.find((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult');
  assert.ok(base, 'Expected at least one adult human in initial world');
  const village = world.villages[0];
  const cx = village.centerX;
  const cy = village.centerY;
  base.x = cx + 40;
  base.y = cy + 40;
  base.vx = 0;
  base.vy = 0;
  base.alive = true;
  base.unconscious = false;
  base.isInsideHouse = false;
  base.inDungeonId = null;
  base.partyId = null;
  base.diplomaticMission = undefined;
  base.vendettaMission = undefined;
  base.captiveInStructureId = null;
  base.condition = null;
  base.needs.hunger = 10;
  base.needs.energy = 95;
  base.needs.health = 100;
  base.hp = base.maxHp;
  base.carryingFood = 0;
  base.carryingWood = 0;
  base.carryingPelts = 0;
  base.coins = 10;
  base.actionTimer = 0;
  base.thoughtCooldown = 10;
  Object.assign(base, overrides);
  return base;
}

// ============================================================================
// 1. Espólio de morte: zero duplicação de moedas em múltiplas bolsinhas
// ============================================================================

test('v0.40.6: morte com múltiplos equipamentos gera moedas em apenas uma bolsinha e nunca excede deadAgent.coins', () => {
  const world = createWorldState(40601);
  clearNonEssentialWorldHazards(world);
  // Sem guilda e sem herdeiros vivos -> todos os equipamentos caem como bolsinhas anti-limbo
  world.structures = world.structures.filter((s) => s.kind !== 'adventurer_guild');
  const victim = world.agents.find((a) => a.species === 'human' && a.alive)!;
  world.agents = [victim];

  const eq = ensureAgentEquipment(victim);
  victim.alive = false;
  victim.coins = 14;
  eq.weaponTier = 'iron';
  eq.weaponKind = 'sword';
  eq.weaponRarity = 'Lendário';
  eq.weaponName = 'Lâmina da Aurora';
  eq.armorTier = 'iron';
  eq.armorRarity = 'Raro';
  eq.armorName = 'Cota de Malha Fina';
  eq.hasShield = true;
  eq.shieldKind = 'shield';
  eq.shieldRarity = 'Raro';
  eq.shieldName = 'Broquel do Vale';

  const initialCoins = victim.coins;
  resolveEquipmentInheritance(victim, world);

  const pouches = world.lootPouches ?? [];
  assert.equal(pouches.length, 3, 'Deve gerar 3 bolsinhas para os 3 equipamentos sem herdeiro/cofre');
  const pouchesWithCoins = pouches.filter((p) => p.coins > 0);
  const pouchesWithZeroCoins = pouches.filter((p) => p.coins === 0);
  assert.equal(pouchesWithCoins.length, 1, 'Moedas devem aparecer em exatamente uma bolsinha');
  assert.equal(pouchesWithZeroCoins.length, 2, 'Demais bolsinhas da mesma morte devem sair com 0 moedas');
  const totalDroppedCoins = pouches.reduce((acc, p) => acc + p.coins, 0);
  assert.ok(
    totalDroppedCoins <= initialCoins && totalDroppedCoins === 8,
    `Total de moedas dropadas (${totalDroppedCoins}) não pode exceder saldo (${initialCoins}) nem o teto de 8`
  );
  assert.equal(victim.coins, initialCoins - totalDroppedCoins, 'Saldo do falecido deve ser debitado corretamente');

  // Cenário com saldo menor que 8 moedas (ex.: 5 moedas)
  world.lootPouches = [];
  victim.coins = 5;
  eq.weaponTier = 'iron';
  eq.weaponRarity = 'Raro';
  eq.weaponName = 'Espada Secundária';
  eq.armorTier = 'iron';
  eq.armorRarity = 'Raro';
  eq.armorName = 'Couraça Secundária';

  resolveEquipmentInheritance(victim, world);
  const pouchesLow = world.lootPouches ?? [];
  assert.equal(pouchesLow.length, 2);
  assert.equal(pouchesLow.filter((p) => p.coins > 0).length, 1);
  assert.equal(pouchesLow.reduce((acc, p) => acc + p.coins, 0), 5);
  assert.equal(victim.coins, 0);
});

// ============================================================================
// 2. Saque periódico no percurso para moradores/aliados + travas obrigatórias
// ============================================================================

test('v0.40.6: adulto e jovem não-abatedores detectam e coletam saque no percurso; criança ignora', () => {
  const world = createWorldState(40602);
  clearNonEssentialWorldHazards(world);
  const village = world.villages[0];
  setDaytime(world);
  village.food = 60;
  village.wood = 40;

  const adult = makeFreshVillager(world, {
    lifeStage: 'adult',
    action: 'wandering',
    targetPos: { x: village.centerX + 260, y: village.centerY + 40 },
    coins: 0,
  });
  world.agents = [adult];

  const pouch = spawnLootPouch(world, {
    x: adult.x + 80,
    y: adult.y,
    coins: 9,
    rarity: 'Comum',
    sourceName: 'Monstro abatido por terceiros',
  });

  // Avança passos suficientes para detectar no percurso e coletar fisicamente
  for (let i = 0; i < 60 && !pouch.claimed; i++) {
    stepWorld(world, 0.15);
  }
  assert.equal(pouch.claimed, true, 'Adulto não-abatedor deve coletar bolsinha pública no percurso');
  assert.ok(adult.coins >= 9, 'Adulto deve receber as moedas do saque coletado');

  // Jovem em deslocamento rotineiro ('delivering' não urgente) também coleta
  const youth = makeFreshVillager(world, {
    age: 14,
    lifeStage: 'youth',
    action: 'delivering',
    carryingFood: 1,
    targetPos: { x: village.centerX, y: village.centerY },
    coins: 0,
  });
  const pouchYouth = spawnLootPouch(world, {
    x: youth.x + 65,
    y: youth.y,
    coins: 6,
    rarity: 'Comum',
    sourceName: 'Espólio público',
  });
  for (let i = 0; i < 60 && !pouchYouth.claimed; i++) {
    stepWorld(world, 0.15);
  }
  assert.equal(pouchYouth.claimed, true, 'Jovem em entrega não-urgente deve coletar bolsinha próxima');
  assert.ok(youth.coins >= 6);

  // Criança permanece excluída
  const child = makeFreshVillager(world, {
    age: 6,
    lifeStage: 'child',
    action: 'wandering',
    targetPos: { x: village.centerX + 200, y: village.centerY + 40 },
    coins: 0,
  });
  const pouchChild = spawnLootPouch(world, {
    x: child.x + 40,
    y: child.y,
    coins: 7,
    rarity: 'Comum',
    sourceName: 'Espólio perto de criança',
  });
  for (let i = 0; i < 15; i++) {
    stepWorld(world, 0.15);
  }
  assert.equal(pouchChild.claimed, false, 'Criança não deve coletar bolsinha no chão');
  assert.notEqual(child.action, 'looting');
});

test('v0.40.6: checagem no percurso nunca interrompe combate, fuga, resgate, entrega urgente nem bolsa cheia', () => {
  // Caso A: Combate ('defending') contra inimigo real vivo
  {
    const world = createWorldState(40603);
    const realMonster = world.monsters?.[0];
    assert.ok(realMonster, 'Mundo deve conter ao menos um monstro para teste de combate');
    clearNonEssentialWorldHazards(world);
    setDaytime(world);
    const defender = makeFreshVillager(world, {
      action: 'defending',
      actionTimer: 5,
    });
    realMonster.x = defender.x + 28;
    realMonster.y = defender.y;
    realMonster.homeX = defender.x + 28;
    realMonster.homeY = defender.y;
    realMonster.hp = Math.max(50, realMonster.maxHp);
    realMonster.maxHp = Math.max(50, realMonster.maxHp);
    realMonster.state = 'chasing';
    world.monsters = [realMonster];
    defender.targetId = realMonster.id;
    world.agents = [defender];
    const pouch = spawnLootPouch(world, { x: defender.x - 25, y: defender.y, coins: 10 });
    stepWorld(world, 0.2);
    assert.notEqual(defender.action, 'looting', 'Não deve interromper combate para coletar saque');
    assert.equal(pouch.claimed, false);
  }

  // Caso B: Fuga ('fleeing') de ameaça real próxima
  {
    const world = createWorldState(40604);
    const threatMonster = world.monsters?.[0];
    assert.ok(threatMonster);
    clearNonEssentialWorldHazards(world);
    setDaytime(world);
    const runner = makeFreshVillager(world, {
      action: 'fleeing',
      actionTimer: 5,
    });
    threatMonster.x = runner.x - 90;
    threatMonster.y = runner.y;
    threatMonster.homeX = runner.x - 90;
    threatMonster.homeY = runner.y;
    threatMonster.hp = Math.max(40, threatMonster.maxHp);
    threatMonster.state = 'chasing';
    world.monsters = [threatMonster];
    runner.targetId = threatMonster.id;
    world.agents = [runner];
    const pouch = spawnLootPouch(world, { x: runner.x + 30, y: runner.y, coins: 10 });
    stepWorld(world, 0.2);
    assert.notEqual(runner.action, 'looting', 'Não deve interromper fuga para coletar saque');
    assert.equal(pouch.claimed, false);
  }

  // Caso C: Resgate ('rescuing') de aliado inconsciente real
  {
    const world = createWorldState(40605);
    clearNonEssentialWorldHazards(world);
    setDaytime(world);
    const humans = world.agents.filter((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult');
    assert.ok(humans.length >= 2);
    const rescuer = makeFreshVillager(world, {
      action: 'rescuing',
      actionTimer: 5,
    });
    const downedAlly = humans.find((h) => h.id !== rescuer.id)!;
    downedAlly.x = rescuer.x + 120;
    downedAlly.y = rescuer.y;
    downedAlly.alive = true;
    downedAlly.unconscious = true;
    downedAlly.hp = 0;
    downedAlly.needs.health = 0;
    rescuer.targetId = downedAlly.id;
    rescuer.targetPos = { x: downedAlly.x, y: downedAlly.y };
    world.agents = [rescuer, downedAlly];
    const pouch = spawnLootPouch(world, { x: rescuer.x + 30, y: rescuer.y, coins: 10 });
    stepWorld(world, 0.2);
    assert.notEqual(rescuer.action, 'looting', 'Não deve interromper resgate para coletar saque');
    assert.equal(pouch.claimed, false);
  }

  // Caso D: Entrega urgente (aldeia com comida crítica enquanto agente carrega comida)
  {
    const world = createWorldState(40606);
    clearNonEssentialWorldHazards(world);
    const village = world.villages[0];
    setDaytime(world);
    village.food = 2; // Crítico
    const carrier = makeFreshVillager(world, {
      action: 'delivering',
      carryingFood: 4,
      targetPos: { x: village.centerX + 260, y: village.centerY + 40 },
    });
    world.agents = [carrier];
    const pouch = spawnLootPouch(world, { x: carrier.x + 40, y: carrier.y, coins: 10 });
    for (let i = 0; i < 8; i++) {
      stepWorld(world, 0.2);
    }
    assert.notEqual(carrier.action, 'looting', 'Não deve interromper entrega urgente de comida');
    assert.equal(pouch.claimed, false);
  }

  // Caso E: Bolsa sem espaço para o conteúdo do saque (dungeonLoot / materiais)
  {
    const world = createWorldState(40607);
    clearNonEssentialWorldHazards(world);
    const village = world.villages[0];
    setDaytime(world);
    village.food = 60;
    const fullAgent = makeFreshVillager(world, {
      action: 'wandering',
      targetPos: { x: village.centerX + 260, y: village.centerY + 40 },
    });
    const bag = ensureAgentBag(fullAgent);
    // Preenche todos os slots disponíveis da bolsa (6/6 ou mais)
    bag.hasCampTent = true;
    bag.travelRations = 8;
    bag.dungeonLoot = 2;
    bag.materials = {
      ironOre: 8,
      hardwood: 8,
      granite: 8,
      arcaneCrystal: 8,
      fiber: 8,
    };
    assert.equal(isAgentBagFull(fullAgent), true);
    assert.equal(getAgentFreeBagSlots(fullAgent), 0);

    world.agents = [fullAgent];
    const bulkyPouch = spawnLootPouch(world, {
      x: fullAgent.x + 40,
      y: fullAgent.y,
      coins: 4,
      dungeonLoot: 2,
      materials: { stone: 2 },
    });
    assert.equal(
      canAgentFitLootPouch(fullAgent, bulkyPouch, world),
      false,
      'canAgentFitLootPouch deve rejeitar saque que não cabe na bolsa cheia'
    );
    for (let i = 0; i < 8; i++) {
      stepWorld(world, 0.2);
    }
    assert.notEqual(fullAgent.action, 'looting', 'Agente com bolsa sem espaço não deve desviar para o saque');
    assert.equal(bulkyPouch.claimed, false);
  }

  // Caso F: Bolsinha fora do raio de 145px não desvia agente em deslocamento
  {
    const world = createWorldState(40608);
    clearNonEssentialWorldHazards(world);
    const village = world.villages[0];
    setDaytime(world);
    village.food = 60;
    const walker = makeFreshVillager(world, {
      action: 'wandering',
      targetPos: { x: village.centerX - 300, y: village.centerY + 40 },
    });
    world.agents = [walker];
    const farPouch = spawnLootPouch(world, {
      x: walker.x + EN_ROUTE_LOOT_RADIUS + 40,
      y: walker.y,
      coins: 12,
    });
    stepWorld(world, 0.2);
    assert.notEqual(walker.action, 'looting', 'Não deve inflar o raio de coleta além de 145px');
    assert.equal(farPouch.claimed, false);
  }
});

// ============================================================================
// 3. Bandidos saqueando bolsinhas dentro de 145px sem interromper combate/fuga/extorsão
// ============================================================================

test('v0.40.6: bandido patrulhando coleta bolsinha <= 145px, ignora > 145px e nunca interrompe combate ou fuga', () => {
  const world = createWorldState(40610);
  clearNonEssentialWorldHazards(world);
  setDaytime(world);
  const rng = createRng(40610);

  const camp = foundBanditCamp(world, rng);
  assert.ok(camp, 'Acampamento de bandidos deve nascer');
  const bandits = world.agents.filter((a) => a.species === 'bandit' && a.alive);
  assert.ok(bandits.length >= 1);

  // Mantém o bando íntegro (sem perda >= 50%) e afasta os demais bandidos para isolar o testado
  const bandit = bandits[0];
  world.agents = bandits;
  for (let i = 1; i < bandits.length; i++) {
    bandits[i].x = camp.centerX - 420;
    bandits[i].y = camp.centerY - 420;
    bandits[i].hp = bandits[i].maxHp;
    bandits[i].banditState = 'patrolling';
  }
  bandit.x = camp.centerX;
  bandit.y = camp.centerY;
  bandit.banditState = 'patrolling';
  bandit.action = 'wandering';
  bandit.needs.hunger = 10;
  bandit.needs.energy = 90;
  bandit.hp = bandit.maxHp;
  bandit.coins = 5;
  camp.plunder = 0;

  // 1) Bolsinha além de 145px -> ignorada
  const farPouch = spawnLootPouch(world, {
    x: bandit.x + BANDIT_LOOT_RADIUS + 50,
    y: bandit.y,
    coins: 10,
  });
  stepBanditWorld(world, 0.2, rng);
  assert.notEqual(bandit.action, 'looting', 'Bandido não deve saquear bolsinha além de 145px');
  assert.equal(farPouch.claimed, false);

  // 2) Bolsinha dentro de 145px -> coletada
  world.lootPouches = [];
  const nearPouch = spawnLootPouch(world, {
    x: bandit.x + 80,
    y: bandit.y,
    coins: 11,
  });
  for (let i = 0; i < 40 && !nearPouch.claimed; i++) {
    stepBanditWorld(world, 0.15, rng);
  }
  assert.equal(nearPouch.claimed, true, 'Bandido patrulhando deve saquear bolsinha dentro de 145px');
  assert.ok(bandit.coins >= 16, 'Bandido deve receber moedas/saque');
  assert.ok(camp.plunder >= 11, 'Acampamento dos bandidos deve registrar o saque');

  // 3) Bandido em fuga ('retreating') NÃO interrompe fuga para pegar bolsinha a 30px
  bandit.x = camp.centerX + 350;
  bandit.y = camp.centerY;
  bandit.hp = Math.max(1, Math.floor(bandit.maxHp * 0.25));
  bandit.banditState = 'retreating';
  bandit.action = 'retreating';
  const retreatPouch = spawnLootPouch(world, {
    x: bandit.x + 30,
    y: bandit.y,
    coins: 12,
  });
  stepBanditWorld(world, 0.2, rng);
  assert.equal(bandit.banditState, 'retreating', 'Bandido em fuga não deve largar retirada por saque');
  assert.equal(retreatPouch.claimed, false);

  // 4) Bandido em combate NÃO interrompe combate por bolsinha a 25px
  const worldCombat = createWorldState(40611);
  const rng2 = createRng(40611);
  const humanFoe = worldCombat.agents.find((a) => a.species === 'human' && a.alive && a.lifeStage === 'adult')!;
  const camp2 = foundBanditCamp(worldCombat, rng2)!;
  const bandits2 = worldCombat.agents.filter((a) => a.species === 'bandit' && a.alive);
  const fighter = bandits2[0];
  worldCombat.agents = [...bandits2, humanFoe];
  for (let i = 1; i < bandits2.length; i++) {
    bandits2[i].x = camp2.centerX - 420;
    bandits2[i].y = camp2.centerY - 420;
    bandits2[i].hp = bandits2[i].maxHp;
  }
  fighter.x = camp2.centerX;
  fighter.y = camp2.centerY;
  fighter.hp = fighter.maxHp;
  fighter.banditState = 'fighting';
  humanFoe.x = fighter.x + 32;
  humanFoe.y = fighter.y;
  humanFoe.hp = humanFoe.maxHp;
  humanFoe.needs.health = 100;
  humanFoe.isInsideHouse = false;
  const combatPouch = spawnLootPouch(worldCombat, {
    x: fighter.x - 25,
    y: fighter.y,
    coins: 15,
  });
  stepBanditWorld(worldCombat, 0.2, rng2);
  assert.equal(fighter.banditState, 'fighting', 'Bandido em combate não deve abandonar luta para saquear');
  assert.equal(combatPouch.claimed, false);
});

// ============================================================================
// 4. Proteção integral contra Goblins (equipamento, material, relíquia, único, missão)
// ============================================================================

test('v0.40.6: goblins catadores ignoram equipamento, material, relíquia, item único e item de missão (acampamento e raid)', () => {
  const basePouch: LootPouch = {
    id: 'lp_test',
    x: 0,
    y: 0,
    coins: 8,
    dungeonLoot: 0,
    rarity: 'Comum',
    isHighRarity: false,
    neverExpires: false,
    sourceName: 'Teste',
    createdDay: 1,
    expiresDay: 5,
    claimed: false,
  };

  assert.equal(isLootPouchEligibleForGoblin({ ...basePouch }), true, 'Bolsinha comum só de moedas é elegível');
  assert.equal(
    isLootPouchEligibleForGoblin({ ...basePouch, craftedItem: makeCraftedEquipment('eq1', 'weapon', 'Espada de Ferro') }),
    false,
    'Equipamento deve ser protegido de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({ ...basePouch, materials: { ironOre: 2 } }),
    false,
    'Material deve ser protegido de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({
      ...basePouch,
      specialItem: {
        id: 'rel1',
        name: 'Amuleto Solar',
        effect: 'fire_damage',
        weaponKind: 'sword',
      },
    }),
    false,
    'Relíquia (specialItem) deve ser protegida de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({ ...basePouch, rarity: 'Único' }),
    false,
    'Item de raridade Único deve ser protegido de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({ ...basePouch, neverExpires: true }),
    false,
    'Bolsinha neverExpires deve ser protegida de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({ ...basePouch, tornMap: true }),
    false,
    'Item de missão / mapa rasgado (tornMap) deve ser protegido de goblins'
  );
  assert.equal(
    isLootPouchEligibleForGoblin({
      ...basePouch,
      questItem: 'Selo Antigo',
    } as LootPouch),
    false,
    'Campo defensivo questItem deve ser protegido de goblins'
  );

  // Simulação real: catador no acampamento ignora todas as bolsinhas protegidas e coleta só a comum
  const world = createWorldState(40620);
  clearNonEssentialWorldHazards(world);
  const village = world.villages[0];
  const rng = createRng(40620);
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp, 'Acampamento goblin deve existir');
  const scavenger = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  scavenger.goblinRole = 'scavenger';
  scavenger.x = camp.centerX;
  scavenger.y = camp.centerY;
  scavenger.goblinRaidState = 'idle';
  world.agents = [scavenger];

  const pEquip = spawnLootPouch(world, {
    x: camp.centerX + 20,
    y: camp.centerY,
    coins: 5,
    craftedItem: makeCraftedEquipment('eq_g1', 'armor', 'Armadura Protegida'),
  });
  const pMat = spawnLootPouch(world, {
    x: camp.centerX + 20,
    y: camp.centerY + 10,
    coins: 5,
    materials: { ironOre: 3 },
  });
  const pRelic = spawnLootPouch(world, {
    x: camp.centerX + 20,
    y: camp.centerY - 10,
    coins: 5,
    specialItem: { id: 'rel_g1', name: 'Relíquia Antiga', effect: 'lifesteal', weaponKind: 'sword' },
  });
  const pUnique = spawnLootPouch(world, {
    x: camp.centerX - 20,
    y: camp.centerY,
    coins: 5,
    rarity: 'Único',
    neverExpires: true,
  });
  const pMission = spawnLootPouch(world, {
    x: camp.centerX - 20,
    y: camp.centerY + 10,
    coins: 5,
  });
  pMission.tornMap = true;

  for (let i = 0; i < 12; i++) {
    stepGoblinWorld(world, 0.25, rng);
  }
  assert.equal(pEquip.claimed, false, 'Catador no acampamento não pode pegar equipamento');
  assert.equal(pMat.claimed, false, 'Catador no acampamento não pode pegar material');
  assert.equal(pRelic.claimed, false, 'Catador no acampamento não pode pegar relíquia');
  assert.equal(pUnique.claimed, false, 'Catador no acampamento não pode pegar item único');
  assert.equal(pMission.claimed, false, 'Catador no acampamento não pode pegar item de missão');

  // Agora coloca uma bolsinha comum só de moedas -> catador coleta normalmente
  const pCommon = spawnLootPouch(world, {
    x: scavenger.x + 18,
    y: scavenger.y,
    coins: 6,
    rarity: 'Comum',
  });
  for (let i = 0; i < 12 && !pCommon.claimed; i++) {
    stepGoblinWorld(world, 0.25, rng);
  }
  assert.equal(pCommon.claimed, true, 'Catador goblin deve continuar coletando bolsinha comum só de moedas');

  // Simulação real durante RAID: catador em raid também respeita a proteção
  scavenger.x = village.centerX + 40;
  scavenger.y = village.centerY + 40;
  scavenger.goblinRaidState = 'raiding';
  scavenger.action = 'raiding';
  scavenger.carryingFood = 0;
  scavenger.carryingWood = 0;
  world.activeGoblinRaid = {
    id: 'raid_406',
    campId: camp.id,
    targetVillageId: village.id,
    phase: 'skirmishing',
    startedDay: world.time.totalDays,
    raiderIds: [scavenger.id],
    initialRaiderCount: 1,
    lootStolen: 0,
    alertedVillage: true,
  };
  world.lootPouches = [];
  const pRaidProtected = spawnLootPouch(world, {
    x: scavenger.x + 15,
    y: scavenger.y,
    coins: 8,
    materials: { arcaneCrystal: 1 },
  });
  for (let i = 0; i < 8; i++) {
    stepGoblinWorld(world, 0.2, rng);
  }
  assert.equal(pRaidProtected.claimed, false, 'Catador goblin em raid não pode pegar bolsinha com material');
});

// ============================================================================
// 5. Calibração de Coelho, Cervo e preservação de Javali
// ============================================================================

test('v0.40.6: calibração de Coelho (HP 7, CA 10, fuga 58), Cervo (HP 20, CA 11, fuga 60) e Javali intacto (HP 30, CA 11, fuga 54)', () => {
  const rabbitStats = getAnimalSpeciesStats('rabbit');
  const rabbitCombat = getAnimalCombatProfile('rabbit');
  assert.equal(rabbitStats.maxHealth, 7);
  assert.equal(rabbitStats.fleeSpeed, 58);
  assert.equal(rabbitCombat.armorClass, 10);
  assert.equal(rabbitStats.meatYield, 3);
  assert.equal(getSeasonalMeatYield('rabbit', 'Inverno'), 2);
  assert.ok(
    rabbitStats.fleeSpeed < 64,
    'Velocidade de fuga do coelho (58) deve ser menor que a velocidade base de caçador adulto (~64)'
  );

  const deerStats = getAnimalSpeciesStats('deer');
  const deerCombat = getAnimalCombatProfile('deer');
  assert.equal(deerStats.maxHealth, 20);
  assert.equal(deerStats.fleeSpeed, 60);
  assert.equal(deerCombat.armorClass, 11);
  assert.equal(deerStats.meatYield, 6);
  assert.equal(getSeasonalMeatYield('deer', 'Inverno'), 4);

  const boarStats = getAnimalSpeciesStats('boar');
  const boarCombat = getAnimalCombatProfile('boar');
  assert.equal(boarStats.maxHealth, 30);
  assert.equal(boarStats.fleeSpeed, 54);
  assert.equal(boarCombat.armorClass, 11);
  assert.equal(boarStats.meatYield, 8);
  assert.equal(getSeasonalMeatYield('boar', 'Inverno'), 6);

  // Verifica consistência em todos os animais gerados em um mundo novo
  const world = createWorldState(40630);
  const rabbits = world.animals.filter((a) => a.species === 'rabbit');
  const deers = world.animals.filter((a) => a.species === 'deer');
  const boars = world.animals.filter((a) => a.species === 'boar');
  assert.ok(rabbits.length > 0 && deers.length > 0 && boars.length > 0);

  for (const r of rabbits) {
    assert.equal(r.maxHealth, 7, 'Coelho spawnado deve ter maxHealth 7');
    assert.equal(r.health, 7, 'Coelho spawnado deve ter health 7');
    assert.equal(r.armorClass, 10, 'Coelho spawnado deve ter armorClass 10');
  }
  for (const d of deers) {
    assert.equal(d.maxHealth, 20, 'Cervo spawnado deve ter maxHealth 20');
    assert.equal(d.health, 20, 'Cervo spawnado deve ter health 20');
    assert.equal(d.armorClass, 11, 'Cervo spawnado deve ter armorClass 11');
  }
  for (const b of boars) {
    assert.equal(b.maxHealth, 30, 'Javali spawnado deve manter maxHealth 30');
    assert.equal(b.health, 30, 'Javali spawnado deve manter health 30');
    assert.equal(b.armorClass, 11, 'Javali spawnado deve manter armorClass 11');
  }
});
