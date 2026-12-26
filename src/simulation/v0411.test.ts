import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  NEMESIS_MAX_PER_CAMP,
  getNemesisContractRank,
  grantNemesisKillRewards,
  hasNemesisRareOrBetterCarriedItem,
  isNemesisHidden,
  tryTriggerNemesisCheatedDeath,
} from './nemesis';
import {
  GOBLIN_CAMP_MAX_ACTIVE_NATURAL,
  GOBLIN_CAMP_SPLIT_MIN_CAMP_DIST,
  createGoblinAgent,
  foundGoblinCamp,
  getAliveCampGoblins,
  isGoblinCombatantRole,
  startGoblinRaid,
  trySplitGoblinCamp,
  updateGoblinCampsDaily,
} from './goblins';
import { refreshGuildQuestBoard, syncNemesisQuestRanks } from './guild';
import { stepMerchantCaravan } from './caravan';
import { handleAgentLoss } from './social';
import { buildCraftedItemFromRecipe } from './economy';
import { FORGE_RECIPES } from './economyTable';
import { ensureAgentBag } from './inventory';
import {
  NEMESIS_OVERLAY_MIN_ZOOM,
  getNemesisRankVisualTheme,
  getNemesisVisualScale,
  resolveAgentNameplateMode,
  shouldRenderNemesisWorldOverlay,
} from '../render/nemesisVisuals';
import { resolveHumanoidRigSheets } from '../render/villagerRig';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import type { Agent, GuildParty, GuildQuest, NemesisProfile, WorldState } from '../types/world';

function makeTestWorld(seed = 41101): WorldState {
  const world = createWorldState(seed);
  world.time.totalDays = 22;
  world.time.dayOfSeason = 7;
  return world;
}

function makeNemesis(overrides: Partial<NemesisProfile> = {}): NemesisProfile {
  return {
    rank: 1,
    epithet: 'o Cruel',
    strength: 'bloodthirsty',
    weakness: 'weak_to_ranged',
    promotedDay: 18,
    notoriety: 32,
    killsCount: 1,
    guildEncountersSurvived: 0,
    cheatedDeathUsed: false,
    deeds: [{ day: 18, text: 'Abateu um defensor da vila' }],
    ...overrides,
  };
}

test('v0.41.1 Bloco 1: startGoblinRaid prioriza combatentes reais sobre civis de nível alto e garante >= 2 combatentes', () => {
  const world = makeTestWorld(41101);
  const rng = createRng(41101);
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp, 'deve fundar acampamento goblin');

  // Remove goblins iniciais e cria composição adversária:
  // 3 civis de nível altíssimo (Lv.9) vs 2 combatentes Lv.1 saudáveis
  world.agents = world.agents.filter((a) => a.goblinCampId !== camp.id);

  const civ1 = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 10, camp.centerY, null, rng);
  civ1.level = 9;
  const civ2 = createGoblinAgent(world, camp, 'tent_builder', camp.centerX + 14, camp.centerY, null, rng);
  civ2.level = 9;
  const civ3 = createGoblinAgent(world, camp, 'scavenger', camp.centerX + 18, camp.centerY, null, rng);
  civ3.level = 8;

  const war1 = createGoblinAgent(world, camp, 'warrior', camp.centerX - 10, camp.centerY, null, rng);
  war1.level = 1;
  const arc1 = createGoblinAgent(world, camp, 'archer', camp.centerX - 14, camp.centerY, null, rng);
  arc1.level = 1;

  world.agents.push(civ1, civ2, civ3, war1, arc1);

  const raid = startGoblinRaid(world, camp, rng, undefined, { force: true });
  assert.ok(raid, 'invasão forçada deve iniciar');

  const raiders = raid.raiderIds
    .map((id) => world.agents.find((a) => a.id === id))
    .filter((a): a is Agent => Boolean(a));
  const chosenCombatants = raiders.filter((r) => isGoblinCombatantRole(r.goblinRole));

  assert.equal(chosenCombatants.length, 2, 'ambos combatentes Lv.1 devem ser escolhidos antes de civis Lv.9');
  assert.ok(
    raid.raiderIds.includes(war1.id) && raid.raiderIds.includes(arc1.id),
    'guerreiro e arqueiro saudáveis não podem ser furados por civis de nível alto'
  );
});

test('v0.41.1 Bloco 2: Alinhamento estrito de Rank (1->B, 2->A, 3->S) e morte natural expira contrato sem pagamento', () => {
  const world = makeTestWorld(41102);
  const rng = createRng(41102);
  const village = world.villages[0];
  assert.ok(village);

  // Garante Guilda pronta na vila
  world.structures.push({
    id: `str_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: 'Salão da Guilda',
    villageId: village.id,
    x: village.centerX + 90,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 4,
    roofColor: '#7A4F33',
    woodTone: '#5C402B',
    variant: 0,
  });

  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const gobs = getAliveCampGoblins(world, camp.id);
  const nem1 = gobs[0];
  const nem2 = gobs[1];
  const nem3 = gobs[2];
  assert.ok(nem1 && nem2 && nem3);

  // Mesmo com notoriedade alta e cicatriz, Rank 1 continua Rank B!
  nem1.nemesis = makeNemesis({ rank: 1, notoriety: 40, scarred: true });
  nem2.nemesis = makeNemesis({ rank: 2, notoriety: 55, scarred: false });
  nem3.nemesis = makeNemesis({ rank: 3, notoriety: 95, scarred: true });

  assert.equal(getNemesisContractRank(1), 'B');
  assert.equal(getNemesisContractRank(2), 'A');
  assert.equal(getNemesisContractRank(3), 'S');

  world.guildQuests = [];
  refreshGuildQuestBoard(world, rng);

  const q1 = world.guildQuests.find((q) => q.targetId === nem1.id);
  const q2 = world.guildQuests.find((q) => q.targetId === nem2.id);
  const q3 = world.guildQuests.find((q) => q.targetId === nem3.id);
  assert.equal(q1?.questRank, 'B', 'Rank 1 (mesmo scarred/notoriety 40) deve gerar contrato Rank B');
  assert.equal(q2?.questRank, 'A', 'Rank 2 deve gerar contrato Rank A');
  assert.equal(q3?.questRank, 'S', 'Rank 3 deve gerar contrato Rank S');

  // Testa morte natural após grupo ter causado dano real ao alvo
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child')!;
  const gp: GuildParty = {
    id: 'gparty_nat_1',
    villageId: village.id,
    name: 'Companhia do Carvalho',
    leaderId: hero.id,
    viceLeaderId: null,
    contractorIds: [],
    status: 'fighting',
    activeQuestId: q2!.id,
    fame: 10,
    questsCompleted: 2,
    questsFailed: 0,
    history: [],
  };
  world.guildParties = [gp];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      leaderId: hero.id,
      memberIds: [hero.id],
      questId: q2!.id,
      state: 'executing',
      targetX: nem2.x,
      targetY: nem2.y,
      startedDay: 22,
      maxDays: 6,
    },
  ];
  q2!.status = 'active';
  q2!.assignedPartyId = gp.id;
  q2!.hasDealtDamageToTarget = true;

  const coinsBefore = hero.coins;
  const xpBefore = hero.xp;
  const fameBefore = gp.fame;

  nem2.alive = false;
  handleAgentLoss(nem2, world, undefined, { deathCause: 'natural', killerAgent: hero, rng });

  assert.equal(q2!.status, 'expired', 'morte natural deve expirar o contrato sem completar');
  assert.equal(hero.coins, coinsBefore, 'morte natural não pode pagar moedas do contrato ou de Nêmesis');
  assert.equal(hero.xp, xpBefore, 'morte natural não pode conceder XP');
  assert.equal(gp.fame, fameBefore, 'morte natural não pode conceder Fama');
  assert.notEqual(nem2.nemesis?.rewardGranted, true, 'morte natural não pode disparar recompensa de Nêmesis');
});

test('v0.41.1 Bloco 3: Recompensas por abate real (moedas/XP/Diário/Fama cap/Loot/Humor/Crônica/idempotência e bloqueio Cheated Death)', () => {
  const world = makeTestWorld(41103);
  const rngZero = () => 0.05; // Determinístico: garante 40% R2 e 15% Lendário R3
  const village = world.villages[0];
  assert.ok(village);

  const camp = foundGoblinCamp(world, createRng(41103));
  assert.ok(camp);
  const gobs = getAliveCampGoblins(world, camp.id);
  const nemR1 = gobs[0];
  const nemR2WithRare = gobs[1];
  const nemR3Clean = gobs[2];
  const nemCheated = gobs[3];

  const humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child');
  const slayer = humans[0];
  const nearbyVillager = humans[1];
  assert.ok(slayer && nearbyVillager);

  // 1) Cheated Death bloqueia completamente recompensas
  nemCheated.nemesis = makeNemesis({ rank: 3, notoriety: 95, cheatedDeathUsed: false });
  const cheated = tryTriggerNemesisCheatedDeath(nemCheated, world, () => 0.01);
  assert.equal(cheated, true, 'Cheated Death deve disparar');
  assert.equal(isNemesisHidden(nemCheated, world), true);
  const cheatedRes = grantNemesisKillRewards(world, nemCheated, slayer, rngZero);
  assert.equal(cheatedRes.granted, false, 'Cheated Death nunca concede recompensa de abate');
  assert.notEqual(nemCheated.nemesis.rewardGranted, true);

  // 2) Rank 1 com contrato concluído da Guilda: teto de Fama = +1 (sem pagar em dobro!)
  nemR1.nemesis = makeNemesis({ rank: 1, notoriety: 32 });
  const gp: GuildParty = {
    id: 'gparty_r1',
    villageId: village.id,
    name: 'Lanças da Aurora',
    leaderId: slayer.id,
    viceLeaderId: null,
    contractorIds: [],
    status: 'fighting',
    activeQuestId: 'q_r1',
    fame: 5,
    questsCompleted: 1,
    questsFailed: 0,
    history: [],
  };
  world.guildParties = [gp];
  slayer.partyId = gp.id;
  const qR1: GuildQuest = {
    id: 'q_r1',
    villageId: village.id,
    kind: 'hunt',
    title: `Caçada a Nêmesis: ${nemR1.name}`,
    dangerTier: 2,
    questRank: 'B',
    targetEntityKind: 'agent',
    targetX: nemR1.x,
    targetY: nemR1.y,
    targetId: nemR1.id,
    rewardCoins: 24,
    rewardXp: 52,
    createdDay: 20,
    expiresDay: 29,
    status: 'active',
    assignedPartyId: gp.id,
    hasDealtDamageToTarget: true,
    source: 'board',
  };
  world.guildQuests = [qR1];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      leaderId: slayer.id,
      memberIds: [slayer.id],
      questId: qR1.id,
      state: 'executing',
      targetX: nemR1.x,
      targetY: nemR1.y,
      startedDay: 22,
      maxDays: 6,
    },
  ];

  const slayerCoinsBeforeR1 = slayer.coins;
  nemR1.alive = false;
  handleAgentLoss(nemR1, world, undefined, { deathCause: 'combat', killerAgent: slayer, rng: rngZero });

  assert.equal(qR1.status, 'completed');
  assert.equal(gp.fame, 6, 'Fama total do Rank 1 (contrato + abate) deve respeitar o teto +1 sem duplicar');
  assert.ok(
    slayer.coins >= slayerCoinsBeforeR1 + 24 + 12 && slayer.coins <= slayerCoinsBeforeR1 + 24 + 18,
    'algoz recebe moedas do contrato + bônus Rank 1 (12-18)'
  );
  assert.ok(
    slayer.diary.some((d) => d.text.includes(`Algoz de ${nemR1.name}`)),
    'diário do abatedor deve registrar "Algoz de [Nome]"'
  );
  assert.equal(nemR1.nemesis.rewardGranted, true, 'trava rewardGranted deve ser marcada');

  // Idempotência pós-save/load
  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true, 'save deve serializar e carregar sem erro');
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;
  const reloadedR1 = loaded.agents.find((a) => a.id === nemR1.id);
  assert.equal(reloadedR1?.nemesis?.rewardGranted, true, 'rewardGranted deve persistir no save/load');
  const retryRes = grantNemesisKillRewards(
    loaded,
    reloadedR1!,
    loaded.agents.find((a) => a.id === slayer.id),
    rngZero
  );
  assert.equal(retryRes.granted, false, 'chamada repetida pós-load não pode pagar de novo');

  // 3) Rank 2 que JÁ carrega item Raro na mochila (spareCraftedItem) NÃO gera loot extra duplicado
  const recipe = FORGE_RECIPES.find((r) => r.stage === '5A') ?? FORGE_RECIPES[0];
  const rareItem = buildCraftedItemFromRecipe(world, recipe, 'Raro', undefined, () => 0);
  nemR2WithRare.nemesis = makeNemesis({ rank: 2, notoriety: 55 });
  ensureAgentBag(nemR2WithRare).spareCraftedItem = rareItem;
  assert.equal(hasNemesisRareOrBetterCarriedItem(nemR2WithRare), true);
  world.lootPouches = [];
  nemR2WithRare.alive = false;
  handleAgentLoss(nemR2WithRare, world, undefined, { deathCause: 'combat', killerAgent: slayer, rng: rngZero });
  const pouchesR2 = world.lootPouches.filter((p) => p.craftedItem);
  assert.equal(pouchesR2.length, 1, 'deve dropar apenas o item raro preservado, sem gerar outro extra');
  assert.equal(pouchesR2[0].craftedItem?.id, rareItem.id);

  // 4) Rank 3 sem item raro/lendário/relíquia: dropa Lendário (rng=0.05 < 0.15), Fama +4 (sem contrato),
  //    boost de humor no algoz + aldeão próximo e evento destacado na Crônica
  nemR3Clean.nemesis = makeNemesis({ rank: 3, notoriety: 95, epithet: 'o Flagelo' });
  nemR3Clean.equippedValuableItems = undefined;
  nemR3Clean.storedValuableItems = undefined;
  nemR3Clean.storedRelics = undefined;
  const cleanBag = ensureAgentBag(nemR3Clean);
  cleanBag.spareCraftedItem = null;
  cleanBag.spareRelic = null;
  if (nemR3Clean.equipment) {
    nemR3Clean.equipment.specialItem = null;
  }
  nearbyVillager.x = nemR3Clean.x + 80;
  nearbyVillager.y = nemR3Clean.y;
  nearbyVillager.moodMemories = [];
  world.lootPouches = [];
  world.events = [];

  const fameBeforeR3 = gp.fame;
  const slayerCoinsBeforeR3 = slayer.coins;
  nemR3Clean.alive = false;
  handleAgentLoss(nemR3Clean, world, undefined, { deathCause: 'combat', killerAgent: slayer, rng: rngZero });

  assert.equal(gp.fame, fameBeforeR3 + 4, 'abate Rank 3 por membro de grupo da Guilda sem contrato dá +4 Fama');
  assert.ok(
    slayer.coins >= slayerCoinsBeforeR3 + 45 && slayer.coins <= slayerCoinsBeforeR3 + 60,
    'abate Rank 3 concede +45..60 moedas extras'
  );
  assert.equal(world.lootPouches.length, 1, 'Rank 3 sem item raro carregado deve dropar bolsinha extra');
  assert.equal(world.lootPouches[0].craftedItem?.rarity, 'Lendário', 'rng 0.05 deve promover o garantido Raro a Lendário');
  assert.ok(
    (nearbyVillager.moodMemories ?? []).some((m) => m.kind === 'vengeance_settled'),
    'aldeão próximo deve receber boost leve de humor/moral na queda de Rank 3'
  );
  assert.ok(
    world.events.some((e) => e.isMilestone && e.message.includes(nemR3Clean.name)),
    'queda de Nêmesis Rank 3 deve gerar evento destacado na Crônica'
  );

  // 5) Solo humano fora de qualquer grupo da Guilda NÃO gera Fama de Guilda
  const soloVillager = humans[2] ?? nearbyVillager;
  soloVillager.partyId = null;
  gp.contractorIds = gp.contractorIds.filter((id) => id !== soloVillager.id);
  const soloNem = gobs[4];
  soloNem.nemesis = makeNemesis({ rank: 2, notoriety: 52 });
  const fameBeforeSolo = gp.fame;
  soloNem.alive = false;
  handleAgentLoss(soloNem, world, undefined, { deathCause: 'combat', killerAgent: soloVillager, rng: () => 0.9 });
  assert.equal(gp.fame, fameBeforeSolo, 'abate sem envolvimento da Guilda não pode conceder Fama');
});

test('v0.41.1 Bloco 5: Expansão natural de acampamento goblin (10 -> 5 + 5, cap < 3 ativos, >= 800px e <= 2 Nêmesis/acampamento)', () => {
  const world = makeTestWorld(41105);
  const rng = createRng(41105);

  // Isola o cenário removendo eventual acampamento goblin inicial do mapa
  const initialCampIds = new Set((world.goblinCamps ?? []).map((c) => c.id));
  world.goblinCamps = [];
  world.agents = world.agents.filter((a) => a.species !== 'goblin');
  world.structures = world.structures.filter((s) => !initialCampIds.has(s.villageId ?? ''));

  const camp1 = foundGoblinCamp(world, rng);
  assert.ok(camp1);
  camp1.food = 40;
  camp1.wood = 26;

  // Completa para 10 goblins vivos no acampamento 1 (incluindo 2 Nêmesis e vínculos internos)
  while (getAliveCampGoblins(world, camp1.id).length < 10) {
    const idx = getAliveCampGoblins(world, camp1.id).length;
    const role = idx % 2 === 0 ? 'warrior' : 'scavenger';
    const g = createGoblinAgent(world, camp1, role, camp1.centerX + 20, camp1.centerY, null, rng);
    world.agents.push(g);
  }
  const allBefore = getAliveCampGoblins(world, camp1.id);
  assert.equal(allBefore.length, 10);
  allBefore[0].nemesis = makeNemesis({ rank: 2, notoriety: 50 });
  allBefore[1].nemesis = makeNemesis({ rank: 1, notoriety: 32 });
  allBefore[2].relationships[allBefore[3].id] = {
    targetId: allBefore[3].id,
    affinity: 55,
    relation: 'friend',
  };

  const totalGoblinsBefore = world.agents.filter((a) => a.alive && a.species === 'goblin').length;

  updateGoblinCampsDaily(world, rng);

  const activeCampsAfter1 = (world.goblinCamps ?? []).filter((c) => c.state === 'active');
  assert.equal(activeCampsAfter1.length, 2, 'acampamento com 10 goblins deve se dividir em 2 acampamentos ativos');
  const camp2 = activeCampsAfter1.find((c) => c.id !== camp1.id)!;
  assert.ok(camp2);

  const totalGoblinsAfter = world.agents.filter((a) => a.alive && a.species === 'goblin').length;
  assert.equal(totalGoblinsAfter, totalGoblinsBefore, 'divisão 10 -> 5 + 5 não pode spawnar goblins mágicos');
  assert.equal(getAliveCampGoblins(world, camp1.id).length, 5, 'acampamento antigo deve ficar com 5 goblins');
  assert.equal(getAliveCampGoblins(world, camp2.id).length, 5, 'novo acampamento deve receber 5 goblins');
  assert.equal(camp1.food + camp2.food, 40, 'comida total deve ser conservada na metade');
  assert.equal(camp1.wood + camp2.wood, 26, 'madeira total deve ser conservada na metade');
  assert.equal(camp2.food, 20);
  assert.equal(camp2.wood, 13);

  const dist = Math.hypot(camp2.centerX - camp1.centerX, camp2.centerY - camp1.centerY);
  assert.ok(
    dist >= GOBLIN_CAMP_SPLIT_MIN_CAMP_DIST,
    `novo acampamento deve respeitar distância mínima >= ${GOBLIN_CAMP_SPLIT_MIN_CAMP_DIST}px (atual: ${dist.toFixed(1)}px)`
  );

  const nemCamp1 = getAliveCampGoblins(world, camp1.id).filter((g) => Boolean(g.nemesis)).length;
  const nemCamp2 = getAliveCampGoblins(world, camp2.id).filter((g) => Boolean(g.nemesis)).length;
  assert.ok(nemCamp1 <= NEMESIS_MAX_PER_CAMP && nemCamp2 <= NEMESIS_MAX_PER_CAMP, 'ambos acampamentos respeitam <= 2 Nêmesis');
  assert.equal(nemCamp1, 1);
  assert.equal(nemCamp2, 1);
  assert.equal(
    allBefore[2].relationships[allBefore[3].id]?.affinity,
    55,
    'vínculos internos devem ser preservados após transferência'
  );

  // Testa teto rígido de < 3 acampamentos ativos (contando acampamento invocado)
  const camp3 = foundGoblinCamp(world, rng, { col: camp2.chunkCol, row: camp2.chunkRow });
  assert.ok(camp3);
  assert.equal(
    (world.goblinCamps ?? []).filter((c) => c.state === 'active').length,
    GOBLIN_CAMP_MAX_ACTIVE_NATURAL
  );
  // Lota o camp1 novamente até 10 goblins e confirma que NÃO divide o 4º acampamento
  while (getAliveCampGoblins(world, camp1.id).length < 10) {
    world.agents.push(createGoblinAgent(world, camp1, 'warrior', camp1.centerX, camp1.centerY, null, rng));
  }
  const blocked = trySplitGoblinCamp(world, camp1, rng);
  assert.equal(blocked, null, 'com 3 acampamentos ativos no mapa, expansão natural não deve criar o 4º');
});

test('v0.41.1 Bloco 4: Helpers visuais dos Nêmesis (escala +6/+10/+14%, oculto invisível, placa unificada e armadura saqueada em Bandido)', () => {
  const world = makeTestWorld(41104);
  const rng = createRng(41104);
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const gob = getAliveCampGoblins(world, camp.id)[0];
  assert.ok(gob);

  // Escala por rank
  gob.nemesis = undefined;
  assert.equal(getNemesisVisualScale(gob), 1);
  gob.nemesis = makeNemesis({ rank: 1 });
  assert.equal(getNemesisVisualScale(gob), 1.06);
  gob.nemesis = makeNemesis({ rank: 2 });
  assert.equal(getNemesisVisualScale(gob), 1.1);
  gob.nemesis = makeNemesis({ rank: 3 });
  assert.equal(getNemesisVisualScale(gob), 1.14);

  // Tema visual por rank (1/2/3 marcas distintas)
  assert.equal(getNemesisRankVisualTheme(1).badgeMarks, 1);
  assert.equal(getNemesisRankVisualTheme(2).badgeMarks, 2);
  assert.equal(getNemesisRankVisualTheme(3).badgeMarks, 3);

  // Letreiro visível no zoom normal, oculto no zoom afastado (não selecionado), placa única quando selecionado
  assert.equal(shouldRenderNemesisWorldOverlay(gob, world, NEMESIS_OVERLAY_MIN_ZOOM, false), true);
  assert.equal(shouldRenderNemesisWorldOverlay(gob, world, NEMESIS_OVERLAY_MIN_ZOOM - 0.2, false), false);
  assert.equal(
    resolveAgentNameplateMode(gob, world, true, NEMESIS_OVERLAY_MIN_ZOOM),
    'nemesis_unified',
    'Nêmesis selecionado deve usar exclusivamente 1 placa unificada'
  );
  assert.equal(
    resolveAgentNameplateMode(gob, world, true, 0.35),
    'nemesis_unified',
    'Nêmesis selecionado ainda mostra placa unificada mesmo em zoom afastado'
  );

  // Quando oculto (pós-Cheated Death), SEMPRE invisível (mesmo selecionado)
  gob.nemesis.hiddenUntilDay = world.time.totalDays + 3;
  assert.equal(isNemesisHidden(gob, world), true);
  assert.equal(shouldRenderNemesisWorldOverlay(gob, world, 1.0, false), false);
  assert.equal(shouldRenderNemesisWorldOverlay(gob, world, 1.0, true), false);
  assert.equal(resolveAgentNameplateMode(gob, world, true, 1.0), 'none');

  // Saque visível: Bandido com armadura saqueada usa rigsheet da armadura preservando cabeça de bandido
  const banditBase = resolveHumanoidRigSheets({
    species: 'bandit',
    lifeStage: 'adult',
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    },
  });
  assert.equal(banditBase.bodySheetKey, 'monster_bandit_rigsheet');
  assert.equal(banditBase.armorSheetKey, null);

  const banditArmored = resolveHumanoidRigSheets({
    species: 'bandit',
    lifeStage: 'adult',
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      armorCategory: 'heavy',
      hasShield: true,
      specialItem: null,
    },
  });
  assert.equal(banditArmored.bodySheetKey, 'armor_steel_rigsheet');
  assert.equal(banditArmored.headSheetKey, 'monster_bandit_rigsheet');
  assert.equal(banditArmored.armorSheetKey, 'armor_steel_rigsheet');

  // Goblin mantém seu próprio rigsheet sem tentar vestir armadura humana no corpo
  const goblinArmored = resolveHumanoidRigSheets({
    species: 'goblin',
    goblinRole: 'warrior',
    lifeStage: 'adult',
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      hasShield: true,
      specialItem: null,
    },
  });
  assert.equal(goblinArmored.bodySheetKey, 'villager_goblin_rigsheet');
});

test('v0.41.1 Micro-patch #1: Abate por caravana escoltada não premia atacante humano anterior (lastAttackerId)', () => {
  const world = makeTestWorld(41106);
  const rng = createRng(41106);
  const village = world.villages[0];
  assert.ok(village);

  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const nem = getAliveCampGoblins(world, camp.id)[0];
  assert.ok(nem);
  nem.nemesis = makeNemesis({ rank: 2, notoriety: 55, cheatedDeathUsed: true });

  const priorHuman = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child')!;
  assert.ok(priorHuman);
  const escortLeader = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.lifeStage !== 'child' && a.id !== priorHuman.id
  )!;
  assert.ok(escortLeader);

  // Humano feriu o Nêmesis anteriormente (deixando-o com 2 HP sincronizado em needs.health)
  world.monsters = [];
  nem.lastAttackerId = priorHuman.id;
  nem.hp = 2;
  nem.needs.health = Math.round((nem.hp / Math.max(1, nem.maxHp)) * 100);
  nem.x = village.centerX + 310;
  nem.y = village.centerY + 15;

  const gp: GuildParty = {
    id: 'gparty_escort_caravan',
    villageId: village.id,
    name: 'Escolta do Vale',
    leaderId: escortLeader.id,
    viceLeaderId: null,
    contractorIds: [],
    status: 'marching',
    activeQuestId: null,
    fame: 4,
    questsCompleted: 1,
    questsFailed: 0,
    history: [],
  };
  world.guildParties = [gp];
  world.merchantCaravan = {
    id: 'caravan_test_1',
    merchantName: 'Bram Mercador',
    phase: 'arriving',
    x: nem.x + 24,
    y: nem.y,
    anchorX: village.centerX,
    anchorY: village.centerY,
    facing: -1,
    arrivedDay: world.time.totalDays,
    departDay: world.time.totalDays + 3,
    coins: 120,
    markupMultiplier: 1.0,
    craftedStock: [],
    materialsOffer: {},
    medicineOffer: 1,
    fogMapOffer: 0,
    specialItem: null,
    escortPartyId: gp.id,
    ambushActive: true,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
    travelerCombatCooldown: 0,
    travelerFacing: -1,
  };

  const coinsBefore = priorHuman.coins;
  const xpBefore = priorHuman.xp;
  const diaryBefore = priorHuman.diary.length;

  stepMerchantCaravan(world, 0.25);

  assert.equal(nem.alive, false, 'caravana escoltada deve abater o Nêmesis com 2 HP');
  assert.equal(nem.lastAttackerId, null, 'lastAttackerId deve ser limpo após abate da caravana');
  assert.equal(priorHuman.coins, coinsBefore, 'humano que apenas feriu antes não pode receber moedas de abate');
  assert.equal(priorHuman.xp, xpBefore, 'humano que apenas feriu antes não pode receber XP bônus de abate');
  assert.equal(
    priorHuman.diary.slice(diaryBefore).some((d) => d.text.includes('Algoz de')),
    false,
    'humano anterior não pode receber marco de Algoz no Diário'
  );
});

test('v0.41.1 Micro-patch #2: Contrato legado Rank S em Nêmesis Rank 1 alinha para Rank B preservando grupo e teto +1 Fama', () => {
  const world = makeTestWorld(41107);
  const rng = createRng(41107);
  const village = world.villages[0];
  assert.ok(village);

  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const nem1 = getAliveCampGoblins(world, camp.id)[0];
  const nemDirect = getAliveCampGoblins(world, camp.id)[1];
  assert.ok(nem1 && nemDirect);
  nem1.nemesis = makeNemesis({ rank: 1, notoriety: 25, cheatedDeathUsed: true });
  nemDirect.nemesis = makeNemesis({ rank: 1, notoriety: 25, cheatedDeathUsed: true });

  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage !== 'child')!;
  assert.ok(hero);

  const gp: GuildParty = {
    id: 'gparty_legacy_s',
    villageId: village.id,
    name: 'Guarda Antiga',
    leaderId: hero.id,
    viceLeaderId: null,
    contractorIds: [],
    status: 'fighting',
    activeQuestId: 'q_legacy_s',
    fame: 10,
    questsCompleted: 2,
    questsFailed: 0,
    history: [],
  };
  world.guildParties = [gp];
  hero.partyId = gp.id;

  const legacyQuest: GuildQuest = {
    id: 'q_legacy_s',
    villageId: village.id,
    kind: 'hunt',
    title: `Caçada a Nêmesis: ${nem1.name}`,
    dangerTier: 4,
    questRank: 'S',
    targetEntityKind: 'agent',
    targetX: nem1.x,
    targetY: nem1.y,
    targetId: nem1.id,
    rewardCoins: 48,
    rewardXp: 110,
    createdDay: 19,
    expiresDay: 28,
    status: 'active',
    assignedPartyId: gp.id,
    hasDealtDamageToTarget: true,
    source: 'board',
  };
  world.guildQuests = [legacyQuest];
  world.adventurerParties = [
    {
      id: gp.id,
      villageId: village.id,
      leaderId: hero.id,
      memberIds: [hero.id],
      questId: legacyQuest.id,
      state: 'executing',
      targetX: nem1.x,
      targetY: nem1.y,
      startedDay: 20,
      maxDays: 6,
    },
  ];

  // 1) Round-trip de save/load alinha contrato legado Rank S -> Rank B preservando o grupo aceito
  const { json } = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  const loaded = parsed.envelope.world;

  const loadedQuest = (loaded.guildQuests ?? []).find((q) => q.id === 'q_legacy_s');
  const loadedGp = (loaded.guildParties ?? []).find((p) => p.id === gp.id);
  const loadedAp = (loaded.adventurerParties ?? []).find((p) => p.id === gp.id);
  const loadedNem = loaded.agents.find((a) => a.id === nem1.id)!;
  const loadedHero = loaded.agents.find((a) => a.id === hero.id)!;
  assert.ok(loadedQuest && loadedGp && loadedAp && loadedNem && loadedHero);

  assert.equal(loadedQuest.questRank, 'B', 'contrato legado Rank S em Nêmesis Rank 1 deve alinhar para Rank B no load');
  assert.equal(loadedQuest.dangerTier, 2, 'dangerTier do contrato Rank B deve alinhar para 2');
  assert.equal(loadedQuest.status, 'active', 'contrato deve permanecer ativo após alinhamento');
  assert.equal(loadedQuest.assignedPartyId, gp.id, 'grupo atribuído ao contrato deve ser preservado');
  assert.equal(loadedGp.activeQuestId, loadedQuest.id, 'GuildParty deve continuar vinculada ao contrato');
  assert.equal(loadedAp.questId, loadedQuest.id, 'AdventurerParty deve continuar vinculada ao contrato');

  // Pagamento após load respeita teto +1 de Fama para Rank 1
  const fameBeforeLoaded = loadedGp.fame;
  loadedNem.alive = false;
  handleAgentLoss(loadedNem, loaded, undefined, { deathCause: 'combat', killerAgent: loadedHero, rng });
  assert.equal(loadedQuest.status, 'completed');
  assert.equal(loadedGp.fame, fameBeforeLoaded + 1, 'Fama total no pagamento de Nêmesis Rank 1 deve ser estritamente +1');

  // 2) Mesmo sem passar pelo load/refresh, pagamento direto de contrato legado Rank S em memória respeita teto +1 (nunca +4)
  const gpDirect: GuildParty = {
    id: 'gparty_direct_s',
    villageId: village.id,
    name: 'Vanguarda Direta',
    leaderId: hero.id,
    viceLeaderId: null,
    contractorIds: [],
    status: 'fighting',
    activeQuestId: 'q_direct_s',
    fame: 10,
    questsCompleted: 2,
    questsFailed: 0,
    history: [],
  };
  world.guildParties = [gpDirect];
  hero.partyId = gpDirect.id;
  const directQuest: GuildQuest = {
    ...legacyQuest,
    id: 'q_direct_s',
    targetId: nemDirect.id,
    assignedPartyId: gpDirect.id,
    questRank: 'S',
    dangerTier: 4,
    status: 'active',
    hasDealtDamageToTarget: true,
  };
  world.guildQuests = [directQuest];
  world.adventurerParties = [
    {
      id: gpDirect.id,
      villageId: village.id,
      leaderId: hero.id,
      memberIds: [hero.id],
      questId: directQuest.id,
      state: 'executing',
      targetX: nemDirect.x,
      targetY: nemDirect.y,
      startedDay: 20,
      maxDays: 6,
    },
  ];
  nemDirect.alive = false;
  handleAgentLoss(nemDirect, world, undefined, { deathCause: 'combat', killerAgent: hero, rng });
  assert.equal(directQuest.status, 'completed');
  assert.equal(directQuest.questRank, 'B');
  assert.equal(gpDirect.fame, 11, 'contrato legado Rank S em memória nunca pode pagar +4 em Nêmesis Rank 1');
  assert.equal(syncNemesisQuestRanks(world), false, 'contrato concluído não deve ser alterado novamente');
});

test('v0.41.1 Micro-patch #3: Save/load preserva notoriety === 0 (intervalo 0..200 sem virar 1)', () => {
  const world = makeTestWorld(41108);
  const rng = createRng(41108);
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp);
  const gobs = getAliveCampGoblins(world, camp.id);
  assert.ok(gobs.length >= 2);

  gobs[0].nemesis = makeNemesis({ rank: 1, notoriety: 0 });
  gobs[1].nemesis = makeNemesis({ rank: 3, notoriety: 250 });

  const { json } = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const loadedZero = parsed.envelope.world.agents.find((a) => a.id === gobs[0].id);
  const loadedMax = parsed.envelope.world.agents.find((a) => a.id === gobs[1].id);
  assert.equal(loadedZero?.nemesis?.notoriety, 0, 'notoriety 0 deve ser preservado exatamente como 0 no save/load');
  assert.equal(loadedMax?.nemesis?.notoriety, 200, 'notoriety acima de 200 deve ser limitado a 200');
});

