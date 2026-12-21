import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, CraftedItem, GoblinCamp, ResourceNode, Structure, Village } from '../types/world';
import { createWorldState } from './engine';
import {
  hydrateLegacyAgentCombatFields,
  inheritAgentStats,
  scoreCraftedItemForAgent,
  scoreEquippedSlotForAgent,
} from './combat';
import { createNewbornAgent, rollAdultBeardStyle } from './villages';
import { applyRacialStatBonuses, RACE_PROFILES, rollRaceMaxAge } from './races';
import { createRng } from './mapGenerator';
import { extractWorldMacroSummary } from '../services/macroDirector';
import { tryTriggerClanRebellion, updateClansDaily } from './clans';
import { spawnChildForCouple } from './social';
import {
  triggerBountifulSeasonEvent,
  triggerLostTravelerEvent,
  trySalvationImmigration,
} from './worldEvents';
import { getCaravanTargetVillage } from './caravan';
import {
  resolveAgentVsAgentAttack,
  selectEligibleGoblinRaidVillage,
  startGoblinRaid,
} from './goblins';
import {
  foundBanditCamp,
  stepBanditWorld,
  tryMigrateNomadicBanditCamp,
} from './bandits';
import {
  equipAgentFromGuildVault,
  resolveEquipmentInheritance,
  stepAdventurerParties,
  syncVillageGuildMembership,
} from './guild';
import { getOrCreateDiplomaticRelation, updateDiplomacyDaily } from './diplomacy';

function createSecondaryVillage(
  id: string,
  name: string,
  race: 'human' | 'elf' | 'dwarf' | 'orc',
  centerX: number,
  centerY: number,
  foundedDay = 1
): Village {
  return {
    id,
    name,
    centerX,
    centerY,
    food: 40,
    wood: 40,
    pelts: 4,
    materials: {},
    nextHouseNumber: 1,
    race,
    settlementOrigin: 'racial',
    foundedYear: 1,
    foundedDay,
    claimedChunks: ['0,0'],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: 2,
      rulingFocus: 'balanced',
    },
  };
}

test('v0.31.4 (1): longevidade racial, herança de atributos sem acúmulo +2, raça mista e barba no adulto', () => {
  const rng = createRng(31401);

  const elfAge = rollRaceMaxAge('elf', rng);
  const dwarfAge = rollRaceMaxAge('dwarf', rng);
  const humanAge = rollRaceMaxAge('human', rng);
  const orcAge = rollRaceMaxAge('orc', rng);
  assert.ok(elfAge >= 115 && elfAge <= 140, `elf maxAge fora do esperado: ${elfAge}`);
  assert.ok(dwarfAge >= 92 && dwarfAge <= 110, `dwarf maxAge fora do esperado: ${dwarfAge}`);
  assert.ok(humanAge >= 76 && humanAge <= 90, `human maxAge fora do esperado: ${humanAge}`);
  assert.ok(orcAge >= 56 && orcAge <= 70, `orc maxAge fora do esperado: ${orcAge}`);

  // Herança de stats não acumula +2 por geração
  const elfParentA = { race: 'elf' as const, species: 'human' as const, stats: { vig: 4, agi: 8, ast: 5, cor: 4 } };
  const elfParentB = { race: 'elf' as const, species: 'human' as const, stats: { vig: 4, agi: 8, ast: 5, cor: 4 } };
  const g1 = inheritAgentStats(elfParentA, elfParentB, 'Corajoso', [], 'adult', rng, 'elf');
  const g2 = inheritAgentStats(
    { race: 'elf', species: 'human', stats: g1 },
    { race: 'elf', species: 'human', stats: g1 },
    'Corajoso',
    [],
    'adult',
    rng,
    'elf'
  );
  assert.ok(g1.agi <= 10 && g2.agi <= 10);
  const pureBase = { vig: 5, agi: 5, ast: 5, cor: 5 };
  const elfWithBonus = applyRacialStatBonuses(pureBase, 'elf');
  assert.equal(elfWithBonus.agi, 7);

  // Hidratação de agente legado aplica bônus racial
  const world = createWorldState(31402);
  const orcSample = structuredClone(world.agents.find((a) => a.species === 'human')!);
  orcSample.race = 'orc';
  orcSample.personality = 'Curioso';
  orcSample.innateTraits = [];
  orcSample.lifeStage = 'adult';
  orcSample.id = 'agt_legacy_orc_1';
  const hydratedStats = hydrateLegacyAgentCombatFields(orcSample);
  orcSample.race = 'human';
  const humanStats = hydrateLegacyAgentCombatFields(orcSample);
  assert.ok(hydratedStats.vig >= humanStats.vig, 'Orc legado hidratado deve aplicar bônus racial de VIG');

  // Nascimento racial herda nomes/aparência/longevidade e casal inter-racial varia raça
  const existingNames = new Set(world.agents.map((a) => a.name));
  const orcBaby = createNewbornAgent(
    'agt_orc_baby',
    world.villages[0].id,
    null,
    world.villages[0].centerX,
    world.villages[0].centerY,
    existingNames,
    rng,
    { gender: 'male', race: 'orc', time: world.time }
  );
  assert.equal(orcBaby.race, 'orc');
  assert.ok(RACE_PROFILES.orc.maleNames.includes(orcBaby.name));
  assert.ok(orcBaby.maxAge >= 56 && orcBaby.maxAge <= 70);

  // Casal inter-racial Elfo + Anão gera filho de uma das duas raças
  const houseV1: Structure = {
    id: 'str_house_mix_314',
    kind: 'house',
    name: 'Casa Mista Teste',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 40,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 4,
    roofColor: '#7A3D26',
    woodTone: '#6B4423',
    variant: 0,
  };
  world.structures.push(houseV1);
  const adults = world.agents.filter((a) => a.alive && a.species === 'human');
  const mother = adults[0];
  const father = adults[1];
  mother.gender = 'female';
  mother.race = 'elf';
  mother.homeId = houseV1.id;
  father.gender = 'male';
  father.race = 'dwarf';
  father.homeId = houseV1.id;
  mother.partnerId = father.id;
  father.partnerId = mother.id;
  const child = spawnChildForCouple(mother, father, world, rng);
  assert.ok(child, 'Casal inter-racial deve conseguir gerar filho');
  assert.ok(child!.race === 'elf' || child!.race === 'dwarf');

  // Barba adulta determinística
  const beard = rollAdultBeardStyle('short', createRng(777));
  assert.ok(['none', 'short'].includes(beard));
});

test('v0.31.4 (2): paridade multi-vila em macroDirector, clãs, eventos mundiais e caravana', () => {
  const world = createWorldState(31403, 'winding_river', undefined, { mapSize: '5x5' });
  const v1 = world.villages[0];
  v1.food = 10;
  v1.wood = 20;
  const v2 = createSecondaryVillage('vil_elf_2', 'Bosque Norte', 'elf', 1800, 1400, 1);
  v2.food = 35;
  v2.wood = 45;
  v2.materials = { ironOre: 9 };
  world.villages.push(v2);

  const template = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  for (let i = 0; i < 4; i++) {
    world.agents.push({
      ...structuredClone(template),
      id: `agt_elf_m_${i}`,
      name: RACE_PROFILES.elf.maleNames[i],
      villageId: v2.id,
      race: 'elf',
      lifeStage: 'adult',
      age: 26,
      clanId: null,
      partnerId: null,
      childrenIds: [],
      homeId: null,
      relationships: {},
      mastery: 'Aprendiz',
      gender: i % 2 === 0 ? 'male' : 'female',
    });
  }

  // macroDirector soma recursos e população de TODAS as vilas
  const summary = extractWorldMacroSummary(world);
  assert.ok(summary.foodStock >= 45, `macroDirector deve somar comida de todas as vilas (${summary.foodStock})`);
  assert.ok(summary.woodStock >= 65, `macroDirector deve somar madeira de todas as vilas (${summary.woodStock})`);
  assert.ok(summary.humanPopulation >= 9);

  // Clãs fundam em múltiplas vilas no mesmo dia e rebelião usa cooldown por vila
  const v1Adults = world.agents.filter((a) => a.alive && a.villageId === v1.id && a.lifeStage === 'adult');
  const v1Founder = v1Adults[0];
  v1Founder.mastery = 'Mestre';
  v1Founder.relationships[v1Adults[1].id] = { targetId: v1Adults[1].id, affinity: 35, relation: 'friend' };
  const v2Adults = world.agents.filter((a) => a.alive && a.villageId === v2.id && a.lifeStage === 'adult');
  const v2Founder = v2Adults[0];
  v2Founder.mastery = 'Mestre';
  v2Founder.relationships[v2Adults[1].id] = { targetId: v2Adults[1].id, affinity: 35, relation: 'friend' };
  world.time.totalDays = 20;
  updateClansDaily(world, createRng(31404));
  const clanV1 = (world.clans ?? []).some((c) => c.villageId === v1.id);
  const clanV2 = (world.clans ?? []).some((c) => c.villageId === v2.id);
  assert.ok(clanV1 && clanV2, 'Clãs devem poder ser fundados em vilas diferentes no mesmo dia');

  v1.lastRebellionDay = world.time.totalDays;
  const rebCooldownV1 = tryTriggerClanRebellion(world, createRng(10));
  assert.equal(rebCooldownV1, null);

  // triggerBountifulSeasonEvent não bloqueia world.lastWorldEventDay
  world.lastWorldEventDay = -999;
  const bountiful = triggerBountifulSeasonEvent(world, createRng(12));
  assert.ok(bountiful);
  assert.equal(world.lastWorldEventDay, -999, 'Evento Pt.2 não deve sobrescrever cooldown de Pt.1');

  // Viajante perdido e salvação respeitam raça da vila alvo
  const traveler = triggerLostTravelerEvent(world, createRng(15));
  assert.ok(traveler);
  const targetV = world.villages.find((v) => v.id === traveler!.villageId)!;
  assert.equal(traveler!.race, targetV.race ?? 'human');

  v1.food = 1;
  world.agents.forEach((a) => {
    if (a.villageId === v1.id) a.alive = false;
  });
  world.time.totalDays = 30;
  const saved = trySalvationImmigration(world, createRng(18));
  assert.ok(saved && saved.length > 0);
  assert.equal(saved![0].villageId, v2.id);
  assert.equal(saved![0].race, 'elf');

  // Caravana estacionada perto de v2 tem v2 como alvo
  world.merchantCaravan = {
    id: 'car_test',
    merchantName: 'Mercador Rael',
    x: v2.centerX + 40,
    y: v2.centerY,
    anchorX: v2.centerX + 40,
    anchorY: v2.centerY,
    facing: 1,
    phase: 'parked',
    arrivedDay: 30,
    departDay: 33,
    coins: 120,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 0,
    fogMapOffer: 0,
    travelerAlive: true,
  };
  assert.equal(getCaravanTargetVillage(world)?.id, v2.id);
});

test('v0.31.4 (3): goblins atacam e capturam defensores de vilas élficas/anãs/orcs maduras, preservando vilas jovens', () => {
  const world = createWorldState(31405);
  world.discoveries.shelter = true;
  world.discoveries.tools = true;
  world.time.totalDays = 20;

  const humanV = world.villages[0];
  world.agents = world.agents.filter((a) => a.species !== 'human');
  const dwarfV = createSecondaryVillage('vil_dwarf_raid', 'Pico de Ferro', 'dwarf', 1400, 1200, 16);
  world.villages.push(dwarfV);

  const makeDwarf = (idx: number): Agent => ({
    id: `agt_dw_${idx}`,
    name: RACE_PROFILES.dwarf.maleNames[idx % 8],
    gender: idx % 2 === 0 ? 'male' : 'female',
    species: 'human',
    race: 'dwarf',
    isProtagonist: false,
    traits: ['Corajoso'],
    personality: 'Corajoso',
    innateTraits: [],
    acquiredTraits: [],
    profession: 'Caçador',
    mastery: 'Aprendiz',
    masteryXp: 0,
    careerHistory: ['Caçador'],
    tasksCompleted: 0,
    villageId: dwarfV.id,
    homeId: null,
    isInsideHouse: false,
    age: 30,
    lifeStage: 'adult',
    maxAge: 100,
    alive: true,
    clanId: null,
    parents: null,
    partnerId: null,
    childrenIds: [],
    relationships: {},
    fertilityCooldown: 0,
    thought: '',
    speech: null,
    speechCooldown: 0,
    diary: [],
    stats: { vig: 7, agi: 4, ast: 5, cor: 6 },
    level: 1,
    xp: 0,
    hp: 25,
    maxHp: 25,
    appearance: {
      ...(structuredClone(world.agents.find((a) => a.appearance)?.appearance) ?? {
        skinTone: '#D09E74',
        hairColor: '#803418',
        hairStyle: 'short',
        beardStyle: 'short',
        tunicColor: '#7A5433',
        tunicAccent: '#5C3A21',
        outfitDetail: 'belt' as const,
      }),
      hairStyle: 'short',
      hairColor: '#803418',
      originalHairColor: '#803418',
      beardStyle: 'short',
      skinTone: '#D09E74',
      tunicColor: '#7A5433',
    },
    equipment: {
      weaponKind: 'greataxe',
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    },
    needs: { hunger: 10, energy: 90, health: 100 },
    x: dwarfV.centerX + (idx - 2) * 15,
    y: dwarfV.centerY,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    action: 'wandering',
    actionLabel: '',
    actionProgress: 0,
    actionTimer: 0,
    targetId: null,
    targetPos: null,
    heldItem: 'none',
    coins: 10,
    carryingFood: 0,
    carryingWood: 0,
    carryingPelts: 0,
    carryingMeat: false,
    combatCooldown: 0,
    thoughtCooldown: 0,
    moodScore: 70,
    moodMemories: [],
    mentalBreak: null,
    lowMoodSustainedSec: 0,
  });

  // Vila anã jovem com 4 habitantes (< 8) ainda é protegida
  const dwarfHouse1: Structure = {
    id: 'str_house_dwarf_raid_1',
    kind: 'house',
    name: 'Salão Anão I',
    villageId: dwarfV.id,
    x: dwarfV.centerX + 35,
    y: dwarfV.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#7A3D26',
    woodTone: '#6B4423',
    variant: 0,
  };
  const dwarfHouse2: Structure = {
    ...structuredClone(dwarfHouse1),
    id: 'str_house_dwarf_raid_2',
    name: 'Salão Anão II',
    x: dwarfV.centerX - 35,
  };
  world.structures.push(dwarfHouse1, dwarfHouse2);
  dwarfV.foundedDay = 5;
  for (let i = 0; i < 4; i++) world.agents.push(makeDwarf(i));
  const camp: GoblinCamp = {
    id: 'gcamp_t3',
    name: 'Toca Pedra Negra',
    chunkCol: 0,
    chunkRow: 0,
    biomeTheme: 'northern_mountains',
    centerX: dwarfV.centerX + 520,
    centerY: dwarfV.centerY,
    bannerId: null,
    food: 10,
    wood: 10,
    plunder: 0,
    foundedDay: 5,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 20,
    lastRaidDay: -999,
    lastSpawnDay: 5,
  };
  world.goblinCamps = [camp];
  assert.equal(selectEligibleGoblinRaidVillage(world, camp), null, 'Vila jovem (< 8 hab) deve estar protegida');

  // Com 8 habitantes e > 10d torna-se alvo legítimo de raid e captura
  for (let i = 4; i < 8; i++) world.agents.push(makeDwarf(i));
  const chosen = selectEligibleGoblinRaidVillage(world, camp);
  assert.equal(chosen?.id, dwarfV.id, 'Vila anã populosa deve ser escolhida pelo camp goblin');

  // Garante 2 goblins guerreiros para iniciar raid na vila anã (mínimo 2 atacantes)
  const raider: Agent = {
    ...makeDwarf(99),
    id: 'gob_raider_1',
    name: 'Krik',
    species: 'goblin',
    goblinCampId: camp.id,
    goblinRole: 'warrior',
    goblinRaidState: 'raiding',
    action: 'raiding',
    villageId: humanV.id,
  };
  const raider2: Agent = {
    ...structuredClone(raider),
    id: 'gob_raider_2',
    name: 'Zog',
    goblinRole: 'archer',
  };
  world.agents.push(raider, raider2);

  const events: string[] = [];
  const raid = startGoblinRaid(world, camp, createRng(31410), (_t, msg) => events.push(msg));
  assert.ok(raid, 'Raid goblin deve iniciar contra a vila anã');
  assert.equal(raid!.targetVillageId, dwarfV.id);
  assert.ok(events.some((m) => m.includes('Pico de Ferro')), 'Log de raid deve citar nome da vila anã');

  // Jaula goblin ativa captura defensor anão via resolveAgentVsAgentAttack
  const cage: Structure = {
    id: 'str_cage_dwarf',
    kind: 'goblin_cage',
    name: 'Jaula Goblin',
    villageId: camp.id,
    x: camp.centerX + 20,
    y: camp.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 1,
    roofColor: '#4A3A28',
    woodTone: '#5A442C',
    variant: 0,
    captiveAgentId: null,
    captiveSinceDay: null,
  };
  world.structures.push(cage);

  const defender = world.agents.find((a) => a.villageId === dwarfV.id && a.species === 'human')!;
  defender.unconscious = true;
  defender.hp = 1;
  raider.x = defender.x + 12;
  raider.y = defender.y;
  raider.action = 'raiding';
  raider.goblinRaidState = 'raiding';

  resolveAgentVsAgentAttack(raider, defender, world, () => 0.9, undefined, (_t, msg) => events.push(msg));
  assert.equal(cage.captiveAgentId, defender.id, 'Defensor anão inconsciente deve ser capturado na jaula goblin');
  const rescueQuest = (world.guildQuests ?? []).find((q) => q.kind === 'rescue_captive');
  assert.ok(rescueQuest, 'Captura deve gerar missão de resgate');
  assert.equal(rescueQuest!.villageId, dwarfV.id, 'Missão de resgate deve pertencer à vila do cativo');
});

test('v0.31.4 (4): bandidos nômades mantêm sobrevivência ativa, zero construções fixas e migram de chunk', () => {
  const world = createWorldState(31406, 'winding_river', undefined, { mapSize: '5x5' });
  const rng = createRng(31407);
  const camp = foundBanditCamp(world, rng, { x: 1800, y: 1800, col: 0, row: 0, biomeTheme: 'pine_highlands' });
  assert.ok(camp, 'Deve fundar acampamento bandido nômade');

  const bandits = world.agents.filter((a) => a.alive && a.species === 'bandit' && a.banditCampId === camp!.id);
  assert.ok(bandits.length >= 2);
  bandits[0].needs.hunger = 80;
  bandits[0].carryingFood = 0;
  camp!.food = 4;

  const structuresBefore = world.structures.length;
  stepBanditWorld(world, 0.5, rng);
  assert.ok(bandits[0].needs.hunger < 80, 'Bandido faminto deve comer estoque do acampamento');
  assert.equal(world.structures.length, structuresBefore, 'Bandidos nômades nunca erguem estruturas permanentes');

  // Migração nômade para novo chunk seco
  const oldCol = camp!.chunkCol;
  const oldRow = camp!.chunkRow;
  const oldX = camp!.centerX;
  const oldY = camp!.centerY;
  world.time.totalDays = (camp!.foundedDay ?? 0) + 15;
  const migrated = tryMigrateNomadicBanditCamp(world, camp!, createRng(31408));
  assert.equal(migrated, true, 'Acampamento deve conseguir migrar para novo chunk seco');
  assert.ok(camp!.chunkCol !== oldCol || camp!.chunkRow !== oldRow);
  assert.ok(Math.hypot(camp!.centerX - oldX, camp!.centerY - oldY) > 120);
  const tent = world.structures.find((s) => s.id === camp!.tentIds[0]);
  assert.ok(tent && Math.hypot(tent.x - camp!.centerX, tent.y - camp!.centerY) <= 80);
});

test('v0.31.4 (5): guildas independentes por vila, comparação no cofre, herança isolada, mineração progressiva e diplomacia viva no 5x5', () => {
  const world = createWorldState(31409, 'winding_river', undefined, { mapSize: '5x5' });
  const v1 = world.villages[0];
  const v2 = createSecondaryVillage('vil_elf_guild', 'Bosque Alado', 'elf', 9000, 5600, 1);
  v2.claimedChunks = ['3,2'];
  world.villages.push(v2);

  // Apenas v1 tem Guilda construída; agente de v2 NÃO deve virar membro da guilda automaticamente
  const guildV1: Structure = {
    id: 'str_guild_v1',
    kind: 'adventurer_guild',
    name: 'Guilda do Vale',
    villageId: v1.id,
    x: v1.centerX + 90,
    y: v1.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#4A5F7F',
    woodTone: '#7B5436',
    variant: 0,
    guildVault: [],
  };
  world.structures.push(guildV1);

  const elfCandidate: Agent = {
    ...structuredClone(world.agents.find((a) => a.alive && a.species === 'human')!),
    id: 'agt_elf_noguild',
    name: 'Eldrin',
    villageId: v2.id,
    race: 'elf',
    profession: 'Caçador',
    guildMember: false,
    lifeStage: 'adult',
    stats: { vig: 5, agi: 8, ast: 5, cor: 6 },
  };
  world.agents.push(elfCandidate);

  syncVillageGuildMembership(world);
  assert.equal(
    elfCandidate.guildMember,
    false,
    'Vila sem Guilda própria não deve recrutar membros para a Guilda de outra vila'
  );

  // equipAgentFromGuildVault escolhe upgrade estrito, nunca downgrade
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === v1.id)!;
  hero.lifeStage = 'adult';
  hero.guildMember = true;
  hero.guildClass = 'Cavaleiro';
  hero.stats = { vig: 8, agi: 5, ast: 5, cor: 7 };
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponRarity: 'Lendário',
    weaponName: 'Espada Lendária Base',
    weaponBonuses: { attackBonus: 2, damageBonus: 2 },
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  const weakSword: CraftedItem = {
    id: 'itm_weak',
    recipeId: 'forge_iron_sword',
    name: 'Espada Comum',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    rarity: 'Comum',
    craftedByName: 'Ferreiro',
    durability: 60,
    maxDurability: 60,
    baseValue: 15,
    price: 30,
    bonuses: {},
    requirements: {},
  };
  guildV1.guildVault = [weakSword];
  assert.ok(scoreCraftedItemForAgent(hero, weakSword) < scoreEquippedSlotForAgent(hero, 'weapon'));
  const equipped = equipAgentFromGuildVault(hero, guildV1, true);
  assert.equal(equipped, null, 'Cofre da Guilda nunca deve equipar item mais fraco que o atual');

  // Herança em guerra não entrega item para vila inimiga e cai no cofre da própria guilda quando sem herdeiro local
  const rel = getOrCreateDiplomaticRelation(world, v1.id, v2.id);
  rel.state = 'war';
  rel.trust = -70;
  elfCandidate.guildMember = true;
  for (const ag of world.agents) {
    if (ag.villageId === v1.id && ag.id !== hero.id) {
      ag.guildMember = false;
    }
  }
  hero.childrenIds = [];
  hero.partnerId = null;
  hero.partyId = null;
  hero.alive = false;
  resolveEquipmentInheritance(hero, world);
  assert.ok(
    guildV1.guildVault.some((i) => i.name === 'Espada Lendária Base'),
    'Espólio deve ir para a guilda da própria vila, nunca para rival em guerra'
  );
  assert.notEqual(elfCandidate.equipment?.weaponName, 'Espada Lendária Base');

  // Mineração na Guilda executa progressivamente (não termina em 1 tick)
  const miner: Agent = {
    ...structuredClone(world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === v1.id)!),
    id: 'agt_dwarf_miner',
    name: 'Balin',
    race: 'dwarf',
    villageId: v1.id,
    guildMember: true,
    lifeStage: 'adult',
    unconscious: false,
    x: v1.centerX + 500,
    y: v1.centerY,
    actionProgress: 0,
  };
  world.agents.push(miner);
  const vein: ResourceNode = {
    ...structuredClone(world.resources[0]),
    id: 'res_vein_314',
    kind: 'ore_vein_iron',
    variant: 'iron',
    x: miner.x + 10,
    y: miner.y,
    scale: 1,
    flipX: 1,
    amount: 5,
    maxAmount: 5,
    regenTimer: 0,
  };
  world.resources.push(vein);
  world.guildQuests = [
    {
      id: 'q_mine_314',
      villageId: v1.id,
      kind: 'mining',
      title: 'Extração Teste',
      dangerTier: 1,
      targetX: vein.x,
      targetY: vein.y,
      targetId: vein.id,
      targetMaterial: 'ironOre',
      rewardCoins: 20,
      rewardXp: 30,
      createdDay: 1,
      expiresDay: 10,
      status: 'active',
      source: 'board',
      assignedPartyId: 'pty_314',
    },
  ];
  world.adventurerParties = [
    {
      id: 'pty_314',
      villageId: v1.id,
      leaderId: miner.id,
      questId: 'q_mine_314',
      memberIds: [miner.id],
      targetX: vein.x,
      targetY: vein.y,
      state: 'executing',
      carryingUnconsciousId: null,
      startedDay: 1,
      maxDays: 6,
    },
  ];

  stepAdventurerParties(world, 0.5, createRng(1));
  assert.equal(world.guildQuests[0].status, 'active', 'Mineração de Guilda não deve terminar em 1 único tick');
  for (let t = 0; t < 5; t++) {
    stepAdventurerParties(world, 0.5, createRng(t + 2));
  }
  assert.equal(world.guildQuests[0].status, 'completed', 'Mineração de Guilda deve concluir após ~2.5s');
  assert.equal(vein.amount, 2, 'Anão deve extrair 3 minérios (2 base + 1 bônus racial)');

  // Diplomacia no 5x5 evolui organicamente em pares distantes mesmo com foco balanced
  rel.state = 'neutral';
  rel.trust = 0;
  v1.council!.rulingFocus = 'balanced';
  v2.council!.rulingFocus = 'balanced';
  for (let d = 1; d <= 12; d++) {
    world.time.totalDays = d;
    updateDiplomacyDaily(world);
  }
  assert.notEqual(rel.trust, 0, 'Diplomacia em 5x5 deve evoluir organicamente em vez de estagnar em 0');
});
