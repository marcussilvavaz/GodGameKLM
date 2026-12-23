import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, DungeonSite, GuildQuest, Structure, WorldState } from '../types/world';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  computeGuildRankForAgent,
  formAdventurerParty,
  getGuildPartyRank,
  prepareMemberAtGuild,
  shouldPartyRetreatCollectively,
  stepAdventurerParties,
} from './guild';
import {
  BOTICA_POTION_PRICE,
  brewMedicineAtHerbalistHut,
  MAX_HERBALIST_POTIONS,
  MIN_CLINIC_MEDICINE_RESERVE,
} from './medicine';
import {
  CARAVAN_MAX_POTION_OFFER,
  CARAVAN_POTION_BASE_PRICE,
} from './caravan';
import { ensureAgentBag, MAX_AGENT_POTIONS } from './inventory';
import {
  POTION_SURFACE_COOLDOWN_SEC,
  tryConsumeHealingPotion,
} from './combat';
import {
  clearDungeonRoomPotionUsage,
  generateCurrentDungeonRoom,
  hasUsedPotionInRoom,
  startDungeonRun,
  stepDungeonRuns,
} from './dungeons';
import {
  parseWorldSaveJson,
  sanitizeWorldForSave,
  serializeWorldSave,
} from '../storage/saveManager';

function makeGuildTestWorld(seed = 37101, guildLevel: 1 | 2 = 1, extraAdults = 24): {
  world: WorldState;
  guild: Structure;
  hut: Structure;
} {
  const world = createWorldState(seed);
  const village = world.villages[0];
  village.food = 120;
  village.wood = 120;
  world.time.dayPhase = 'Manhã';

  const baseAgent = world.agents.find((a) => a.alive && a.species === 'human')!;
  const existingAdults = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id && a.lifeStage !== 'child' && a.lifeStage !== 'youth'
  );
  for (const a of existingAdults) {
    a.needs.health = 95;
    a.needs.energy = 90;
    a.needs.hunger = 15;
    a.hp = a.maxHp;
    a.unconscious = false;
    a.inDungeonId = null;
    a.captiveInStructureId = null;
    a.partyId = null;
    a.coins = 50;
    a.x = village.centerX + 30;
    a.y = village.centerY + 20;
  }

  for (let i = existingAdults.length; i < extraAdults; i++) {
    const id = `ag_v371_${i}`;
    const clone: Agent = {
      ...baseAgent,
      id,
      name: `Herói ${i}`,
      villageId: village.id,
      lifeStage: 'adult',
      age: 22 + (i % 8),
      alive: true,
      unconscious: false,
      inDungeonId: null,
      captiveInStructureId: null,
      partyId: null,
      vendettaMission: undefined,
      guildMember: false,
      guildQuestsCompleted: 0,
      guildQuestsFailed: 0,
      coins: 50,
      level: 2,
      hp: baseAgent.maxHp,
      maxHp: baseAgent.maxHp,
      needs: { ...baseAgent.needs, health: 95, energy: 90, hunger: 15 },
      x: village.centerX + 40 + (i % 5) * 8,
      y: village.centerY + 20 + Math.floor(i / 5) * 8,
      bag: {
        hasCampTent: false,
        travelRations: 0,
        dungeonLoot: 0,
        spareRelic: null,
        materials: {},
        spareCraftedItem: null,
        potions: 0,
      },
      relationships: {},
      childrenIds: [],
      diary: [],
      bondMemories: [],
      moodMemories: [],
    };
    world.agents.push(clone);
  }

  const guild: Structure = {
    id: `guild_v371_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: guildLevel >= 2 ? 'Salão da Guilda' : 'Guilda dos Aventureiros',
    villageId: village.id,
    x: village.centerX + 60,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: guildLevel,
    targetLevel: guildLevel,
    upgrading: false,
    capacity: 0,
    roofColor: '#7C5332',
    woodTone: '#6B4E35',
    variant: 0,
    guildVault: [],
    guildVaultRelics: [],
  };
  world.structures.push(guild);

  const hut: Structure = {
    id: `hut_v371_${world.nextId++}`,
    kind: 'herbalist_hut',
    name: 'Botica de Ervas',
    villageId: village.id,
    x: village.centerX - 60,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#5B7A4A',
    woodTone: '#7A5438',
    variant: 0,
    herbStock: 0,
    medicineStock: 2,
    potionStock: 0,
  };
  world.structures.push(hut);

  return { world, guild, hut };
}

function pushOpenQuest(world: WorldState, villageId: string, idx: number, kind: GuildQuest['kind'] = 'hunt'): GuildQuest {
  const village = world.villages[0];
  const quest: GuildQuest = {
    id: `q_v371_${idx}`,
    kind,
    title: `Missão Teste ${idx}`,
    dangerTier: kind === 'clear_dungeon' ? 2 : 1,
    targetX: village.centerX + 900,
    targetY: village.centerY + 120,
    rewardCoins: 30,
    rewardXp: 40,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 5,
    status: 'open',
    source: 'board',
    villageId,
  };
  world.guildQuests = [...(world.guildQuests ?? []), quest];
  return quest;
}

test('v0.37.1 — 1. Tetos por nível da Guilda: Lv.1 máx 2 grupos e Lv.2 máx 6 grupos preservando reserva civil', () => {
  const rng = createRng(37102);

  // Guilda Lv.1 com muitos adultos -> trava em 2 grupos
  const lv1 = makeGuildTestWorld(37102, 1, 20);
  const v1Id = lv1.world.villages[0].id;
  for (let i = 0; i < 5; i++) pushOpenQuest(lv1.world, v1Id, i);
  const p1 = formAdventurerParty(lv1.world, rng, undefined, v1Id);
  const p2 = formAdventurerParty(lv1.world, rng, undefined, v1Id);
  const p3 = formAdventurerParty(lv1.world, rng, undefined, v1Id);
  assert.ok(p1 && p2, 'Guilda Lv.1 deve permitir 2 grupos simultâneos');
  assert.equal(p3, null, 'Guilda Lv.1 não deve exceder 2 grupos ativos');
  assert.equal(lv1.world.guildParties?.length, 2);

  // Guilda Lv.2 com adultos suficientes -> permite até 6 grupos e bloqueia o 7º
  const lv2 = makeGuildTestWorld(37103, 2, 26);
  const v2Id = lv2.world.villages[0].id;
  for (let i = 0; i < 8; i++) pushOpenQuest(lv2.world, v2Id, 100 + i);
  let formedCount = 0;
  for (let i = 0; i < 8; i++) {
    const p = formAdventurerParty(lv2.world, rng, undefined, v2Id);
    if (p) formedCount++;
  }
  assert.equal(formedCount, 6, 'Guilda Lv.2 deve permitir até 6 grupos ativos simultâneos');
  const freeAdults = lv2.world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === v2Id &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      !a.partyId
  ).length;
  assert.ok(freeAdults >= 2, `Deve preservar >= 2 adultos civis livres (restaram ${freeAdults})`);
});

test('v0.37.1 — 2. Fluxo forming -> departing -> executing, timeout anti-travamento, marcha unida, entrada unida em portal e trava !vendettaMission', () => {
  const rng = createRng(37104);
  const { world, guild, hut } = makeGuildTestWorld(37104, 1, 10);
  const village = world.villages[0];
  hut.potionStock = 2;

  // Bloqueio !a.vendettaMission: duelista solo não pode ser recrutado
  const duelist = world.agents.find((a) => a.alive && a.species === 'human' && a.villageId === village.id)!;
  duelist.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: 'other_1',
    targetVillageId: village.id,
    expiresSec: 60,
    phase: 'traveling',
  };

  const portal: DungeonSite = {
    id: 'dng_v371_portal',
    kind: 'ruins',
    name: 'Portal do Eco',
    biomeTheme: 'settled_valley',
    chunkCol: 0,
    chunkRow: 0,
    dangerTier: 2,
    isBossLair: false,
    guardianSpecies: 'skeleton',
    guardianCount: 0,
    x: village.centerX + 520,
    y: village.centerY,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: village.centerX + 520, y: village.centerY, opened: false, coins: 10, specialItem: null },
    theme: 'cursed_crypt',
    isInfinitePortal: true,
    activeRunId: null,
  };
  world.dungeons = [portal];
  const quest = pushOpenQuest(world, village.id, 1, 'clear_dungeon');
  quest.targetId = portal.id;
  quest.targetX = portal.x;
  quest.targetY = portal.y;

  const party = formAdventurerParty(world, rng, undefined, village.id)!;
  assert.ok(party);
  assert.equal(party.state, 'forming', 'Toda missão externa deve nascer em reunião (forming)');
  assert.ok(!party.memberIds.includes(duelist.id), 'Agente em vendettaMission não pode entrar no grupo');

  const gp = world.guildParties!.find((g) => g.id === party.id)!;
  assert.equal(gp.status, 'gathering');

  // Fome crítica perto da Guilda durante forming não deve disparar recuo precoce
  const members = party.memberIds.map((id) => world.agents.find((a) => a.id === id)!);
  members[0].x = guild.x + 20;
  members[0].y = guild.y + 10;
  members[0].needs.hunger = 85;
  ensureAgentBag(members[0]).travelRations = 0;
  assert.equal(
    shouldPartyRetreatCollectively(party, world).retreat,
    false,
    'Em forming próximo da Guilda não deve disparar recuo por ração'
  );
  members[0].needs.hunger = 15;

  // Posiciona todos perto da Guilda (exceto um retardatário longe) para testar timeout anti-travamento
  for (let i = 0; i < members.length; i++) {
    members[i].x = guild.x + 15 + i * 5;
    members[i].y = guild.y + 10;
    members[i].coins = 40;
  }
  const straggler = members[members.length - 1];
  straggler.x = guild.x + 800;
  straggler.y = guild.y + 800;

  stepAdventurerParties(world, 2.0, rng);
  assert.equal(party.state, 'forming', 'Deve aguardar retardatário enquanto dentro do timeout');

  // Estoura o timeout de 25s com retardatário realmente travado fora do raio da Guilda
  for (let tick = 0; tick < 52; tick++) {
    straggler.x = guild.x + 800;
    straggler.y = guild.y + 800;
    stepAdventurerParties(world, 0.5, rng);
    if (party.state !== 'forming') break;
  }
  assert.equal(party.state, 'departing', 'Após timeout de reunião deve iniciar departing');
  assert.equal(gp.status, 'marching');
  assert.ok(!party.memberIds.includes(straggler.id), 'Retardatário preso deve ser descartado na saída');
  assert.equal(straggler.partyId, null);

  // Verifica que quem estava na Guilda comprou poções da Botica no preparo
  const readyMember = world.agents.find((a) => a.id === party.memberIds[0])!;
  assert.ok((readyMember.bag?.potions ?? 0) >= 1, 'Preparo na Guilda deve comprar poção da Botica');

  // Marcha unida: se um seguidor ficar >110px atrás, líder espera
  const m0 = world.agents.find((a) => a.id === party.memberIds[0])!;
  const m1 = world.agents.find((a) => a.id === party.memberIds[1])!;
  m0.x = guild.x + 120;
  m0.y = guild.y;
  m1.x = guild.x - 120;
  m1.y = guild.y;
  const xBeforeWait = m0.x;
  stepAdventurerParties(world, 0.5, rng);
  assert.equal(m0.x, xBeforeWait, 'Líder deve aguardar seguidor atrasado (>110px) durante departing');

  // Chegada ao portal: só entra quando todos estiverem em <= 135px (ou após 10s)
  for (const id of party.memberIds) {
    const m = world.agents.find((a) => a.id === id)!;
    m.x = portal.x - 20;
    m.y = portal.y;
  }
  stepAdventurerParties(world, 0.5, rng);
  assert.equal(party.state, 'executing');

  // Mantém um membro fora do raio de 135px: não deve entrar imediatamente
  m1.x = portal.x - 220;
  stepAdventurerParties(world, 0.5, rng);
  assert.equal(world.dungeonRuns?.length ?? 0, 0, 'Não deve entrar na masmorra enquanto houver membro longe do portal');

  // Aproxima todos: entrada unida acontece
  m1.x = portal.x - 10;
  stepAdventurerParties(world, 0.5, rng);
  assert.equal(world.dungeonRuns?.length ?? 0, 1, 'Deve iniciar run unida quando todos estiverem no portal');
});

test('v0.37.1 — 3. Botica (reserva clínica >=2), Caravana (potionOffer separado), bolso máx 2 e uso automático em combate', () => {
  const rng = createRng(37105);
  const { world, guild, hut } = makeGuildTestWorld(37105, 1, 6);
  const village = world.villages[0];

  // Botica prioriza medicineStock >= 2 antes de destilar poções
  hut.herbStock = 6;
  hut.medicineStock = 0;
  hut.potionStock = 0;
  const brewed = brewMedicineAtHerbalistHut(hut);
  assert.equal(brewed, 3);
  assert.equal(hut.medicineStock, MIN_CLINIC_MEDICINE_RESERVE, 'Deve garantir reserva clínica >= 2 primeiro');
  assert.equal(hut.potionStock, 1, 'Excedente de ervas destila poção portátil');
  assert.ok(hut.potionStock <= MAX_HERBALIST_POTIONS);

  // Caravana tem potionOffer separado de medicineOffer
  world.merchantCaravan = {
    id: 'car_v371',
    merchantName: 'Mercador Teste',
    x: village.centerX + 30,
    y: village.centerY + 30,
    anchorX: village.centerX + 30,
    anchorY: village.centerY + 30,
    facing: 1,
    phase: 'parked',
    arrivedDay: world.time.totalDays,
    departDay: world.time.totalDays + 3,
    coins: 100,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 2,
    potionOffer: 2,
    fogMapOffer: 1,
    targetVillageId: village.id,
    travelerAlive: true,
  };

  // Compra respeita bolso máx 2: 1 da Botica (8 moedas) + 1 da Caravana (12 moedas)
  const buyer = world.agents.find((a) => a.alive && a.species === 'human')!;
  buyer.coins = 50;
  buyer.bag = { ...ensureAgentBag(buyer), potions: 0 };
  const prep = prepareMemberAtGuild(world, buyer, guild, village);
  assert.equal(prep.potionsBought, MAX_AGENT_POTIONS);
  assert.equal(buyer.bag.potions, 2);
  assert.equal(hut.potionStock, 0);
  assert.equal(world.merchantCaravan.potionOffer, 1);
  assert.equal(world.merchantCaravan.medicineOffer, 2, 'medicineOffer permanece intacto');
  assert.equal(buyer.coins, 50 - BOTICA_POTION_PRICE - CARAVAN_POTION_BASE_PRICE);
  assert.ok(CARAVAN_MAX_POTION_OFFER === 3);

  // Superfície: gatilho <= 45% HP, cura ~35% maxHp, consome ação e ativa cooldown 12s
  buyer.maxHp = 100;
  buyer.hp = 60;
  buyer.needs.health = 60;
  assert.equal(tryConsumeHealingPotion(buyer).used, false, 'Não deve beber com HP > 45%');

  buyer.hp = 40;
  buyer.needs.health = 40;
  const firstDrink = tryConsumeHealingPotion(buyer);
  assert.equal(firstDrink.used, true);
  assert.equal(firstDrink.healed, 35);
  assert.equal(buyer.bag.potions, 1);
  assert.equal(buyer.potionCooldownSec, POTION_SURFACE_COOLDOWN_SEC);
  assert.ok((buyer.combatCooldown ?? 0) >= 1.3);

  buyer.hp = 30;
  buyer.needs.health = 30;
  assert.equal(tryConsumeHealingPotion(buyer).used, false, 'Cooldown de 12s deve impedir segunda poção imediata na superfície');

  // Masmorra: máx 1/sala e reset ao gerar nova sala
  const portal: DungeonSite = {
    id: 'dng_v371_pot',
    kind: 'ruins',
    name: 'Cripta Teste',
    biomeTheme: 'settled_valley',
    chunkCol: 0,
    chunkRow: 0,
    dangerTier: 1,
    isBossLair: false,
    guardianSpecies: 'skeleton',
    guardianCount: 0,
    x: village.centerX + 400,
    y: village.centerY,
    state: 'active',
    clearedDay: null,
    respawnAfterDays: 10,
    chest: { x: village.centerX + 400, y: village.centerY, opened: false, coins: 10, specialItem: null },
    theme: 'cursed_crypt',
    isInfinitePortal: true,
    activeRunId: null,
  };
  world.dungeons = [portal];
  const hero2 = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== buyer.id)!;
  hero2.hp = hero2.maxHp = 100;
  hero2.needs.health = 100;
  hero2.bag = { ...ensureAgentBag(hero2), potions: 0 };
  buyer.bag.potions = 2;
  buyer.combatCooldown = 0;
  buyer.hp = 40;
  buyer.needs.health = 40;
  buyer.potionCooldownSec = 0;

  const run = startDungeonRun(world, portal, [buyer, hero2], rng)!;
  assert.ok(run);
  run.roomMonsters = [
    {
      id: 'mon_test_1',
      species: 'skeleton',
      hp: 80,
      maxHp: 80,
      ac: 10,
      attackBonus: 1,
      damageDie: 4,
      damageBonus: 0,
      isBoss: false,
      attackCooldown: 99,
    },
  ];
  stepDungeonRuns(world, 0.2, rng);
  assert.equal(hasUsedPotionInRoom(run, buyer.id), true, 'Deve usar poção na sala da masmorra');
  assert.equal(buyer.bag.potions, 1);

  // Mesmo com HP baixo e cooldown zerado, não usa 2ª poção na mesma sala
  buyer.hp = 30;
  buyer.needs.health = 30;
  buyer.combatCooldown = 0;
  stepDungeonRuns(world, 0.2, rng);
  assert.equal(buyer.bag.potions, 1, 'Máx. 1 poção por sala na masmorra');

  // Nova sala limpa a trava por sala
  run.roomIndex = Math.min(run.totalRooms - 1, run.roomIndex + 1);
  generateCurrentDungeonRoom(run, false, 1);
  assert.equal(hasUsedPotionInRoom(run, buyer.id), false);
  clearDungeonRoomPotionUsage(run);
});

test('v0.37.1 — 4. getGuildPartyRank, contadores de sucesso/falha, sanitização e migração determinística sem RNG', () => {
  assert.equal(getGuildPartyRank({ fame: 0, questsCompleted: 0 }), 'Bronze');
  assert.equal(getGuildPartyRank({ fame: 4, questsCompleted: 1 }), 'Prata');
  assert.equal(getGuildPartyRank({ fame: 12, questsCompleted: 4 }), 'Ouro');
  assert.equal(getGuildPartyRank({ fame: 24, questsCompleted: 8 }), 'Lendário');

  const { world, hut } = makeGuildTestWorld(37106, 1, 6);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.guildMember = true;
  hero.guildQuestsCompleted = 4;
  hero.guildQuestsFailed = 2;
  hero.guildRank = computeGuildRankForAgent(hero);
  hero.potionCooldownSec = 9;
  hero.bag = { ...ensureAgentBag(hero), potions: 5 as unknown as number }; // acima do teto
  hut.potionStock = 9; // acima do teto

  world.guildParties = [
    {
      id: 'gp_test_rt',
      name: 'Companhia do Sol',
      villageId: world.villages[0].id,
      fame: 14,
      history: ['Dia 5: Concluiu missão.', 'Dia 1: Grupo fundado.'],
      leaderId: hero.id,
      viceLeaderId: null,
      contractorIds: [],
      activeQuestId: null,
      status: 'gathering',
      questsCompleted: 5,
      questsFailed: 1,
      defeatMarks: 1,
    },
  ];
  world.merchantCaravan = {
    id: 'car_rt',
    merchantName: 'Caravana RT',
    x: world.villages[0].centerX,
    y: world.villages[0].centerY,
    anchorX: world.villages[0].centerX,
    anchorY: world.villages[0].centerY,
    facing: 1,
    phase: 'parked',
    arrivedDay: 1,
    departDay: 4,
    coins: 90,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 2,
    potionOffer: 7,
    fogMapOffer: 1,
  };

  // sanitizeWorldForSave deve remover transitório potionCooldownSec
  const clean = sanitizeWorldForSave(world);
  const cleanHero = clean.agents.find((a) => a.id === hero.id)!;
  assert.equal('potionCooldownSec' in cleanHero, false, 'potionCooldownSec não deve ir para o save');

  // Round-trip sem consumir Math.random
  const origRandom = Math.random;
  let randomCalls = 0;
  Math.random = () => {
    randomCalls++;
    return 0.5;
  };
  let loaded: ReturnType<typeof parseWorldSaveJson>;
  try {
    const serialized = serializeWorldSave(world);
    loaded = parseWorldSaveJson(serialized.json);
  } finally {
    Math.random = origRandom;
  }
  assert.equal(randomCalls, 0, 'Migração/leitura do save não deve consumir Math.random');
  assert.equal(loaded.ok, true, 'Save deve carregar com sucesso');
  if (!loaded.ok) return;

  const lw = loaded.envelope.world;
  const lHero = lw.agents.find((a) => a.id === hero.id)!;
  assert.equal(lHero.bag?.potions, 2, 'bag.potions deve sofrer clamp em 0..2');
  assert.equal(lHero.guildQuestsFailed, 2);
  assert.equal(lHero.potionCooldownSec, undefined);

  const lHut = lw.structures.find((s) => s.id === hut.id)!;
  assert.equal(lHut.potionStock, MAX_HERBALIST_POTIONS, 'potionStock deve sofrer clamp no teto 6');

  const lGp = lw.guildParties?.find((g) => g.id === 'gp_test_rt')!;
  assert.equal(lGp.status, 'gathering', 'Status gathering deve sobreviver ao round-trip');
  assert.equal(lGp.questsCompleted, 5);
  assert.equal(lGp.questsFailed, 1);

  assert.equal(lw.merchantCaravan?.potionOffer, 3, 'potionOffer deve sofrer clamp em 0..3');
});
