import assert from 'node:assert/strict';
import test from 'node:test';
import {
  type ActiveDungeonRun,
  type Agent,
  type CraftedItem,
  type SpecialItem,
} from '../types/world';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import { MONSTER_CATALOG } from './monsterCatalog';
import {
  createMonsterEntity,
  dropNpcPreservedValuablesOnDeath,
  getMaxGlobalMonsters,
  getMaxRoamingMonsters,
  isKingSlimeAliveAnywhere,
  isKingSlimeNaturalSpawnEligible,
  KING_SLIME_COOLDOWN_DAYS,
  KING_SLIME_FIELD_KILLS_THRESHOLD,
  KING_SLIME_MIN_DAY,
  MAX_GLOBAL_LOOT_POUCHES,
  pickExplorationTarget,
  recordMonsterCombatDamage,
  recordMonsterCombatHeal,
  resolveAgentAttackMonster,
  shouldIgnoreMonsterForExploration,
  SLIME_FIELD_TARGET_MAX,
  SLIME_FIELD_TARGET_MIN,
  SLIME_FIELD_WAKE_RADIUS,
  spawnLootPouch,
  stepMonsters,
  trySpawnNaturalKingSlime,
} from './monsters';
import {
  getAgentCombatBreakdown,
  getSlimeCombatXpMultiplier,
  getWeaponProfessionAffinity,
  resolveHeroAttackMetrics,
  wearEquipmentDurability,
} from './combat';
import {
  grantMasteryXp,
  switchAgentProfession,
} from './professions';
import {
  collectLootPouchByGoblin,
  foundGoblinCamp,
  isLootPouchEligibleForGoblin,
  updateGoblinCampsDaily,
} from './goblins';
import { foundBanditCamp, stepBanditWorld } from './bandits';
import { handleAgentLoss } from './social';
import { createUniqueSunbladeItem } from './economyTable';
import { castWhisperInspire, summonDivineCreature } from './divinePowers';
import { tryRunElderMentoring } from './lifeMilestones';
import { refreshGuildQuestBoard } from './guild';
import { generateCurrentDungeonRoom } from './dungeons';
import { scoreProductiveActivities } from './utilityAI';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

function makeRareWeapon(id: string, name: string): CraftedItem {
  return {
    id,
    recipeId: 'iron_sword_recipe',
    name,
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    rarity: 'Raro',
    durability: 60,
    maxDurability: 60,
    baseValue: 40,
    price: 55,
    bonuses: { attackBonus: 2, damageBonus: 2 },
    requirements: { vig: 4 },
    damageDie: 8,
  };
}

function makeRelic(id: string, name: string): SpecialItem {
  return {
    id,
    name,
    effect: 'fire_damage',
    weaponKind: 'sword',
  };
}

// ============================================================================
// 1. Campos de Slimes por vila, orçamento próprio, respeito a rules e throttle mobile
// ============================================================================

test('v0.40.7 (1): Campos de Slimes por vila (1 vila e 4 vilas), orçamento fora de MAX_ROAMING_MONSTERS, respeito a rules e throttle 0.35s', () => {
  // 1a. Mundo single_village (1 vila)
  const w1 = createWorldState(40701, undefined, undefined, {
    startingMode: 'single_village',
    mapSize: '3x3',
  });
  const v1 = w1.villages[0];
  assert.ok(w1.slimeFields?.[v1.id], 'Vila única deve ter um Campo de Slimes dedicado');
  const fieldSlimes1 = (w1.monsters ?? []).filter(
    (m) => m.species === 'slime' && m.slimeFieldVillageId === v1.id && m.state !== 'dead'
  );
  assert.ok(
    fieldSlimes1.length >= SLIME_FIELD_TARGET_MIN && fieldSlimes1.length <= SLIME_FIELD_TARGET_MAX,
    `Campo de Slimes da vila deve ter 5–6 slimes (teve ${fieldSlimes1.length})`
  );

  // Orçamento fora de MAX_ROAMING_MONSTERS
  const roaming1 = (w1.monsters ?? []).filter(
    (m) => m.dungeonId === null && !m.slimeFieldVillageId && m.state !== 'dead'
  );
  assert.ok(
    roaming1.length <= getMaxRoamingMonsters(w1),
    `Errantes (${roaming1.length}) devem respeitar teto próprio sem contar slimes de campo`
  );

  // Respeito explícito a world.rules.maxGlobalMonsters quando o jogador customiza o limite
  const defaultCap1 = getMaxGlobalMonsters(w1);
  w1.rules = { maxGlobalMonsters: 22 };
  assert.equal(
    getMaxGlobalMonsters(w1),
    22,
    'getMaxGlobalMonsters deve respeitar teto explícito de world.rules sem somar margem extra'
  );
  w1.rules = undefined;
  assert.equal(getMaxGlobalMonsters(w1), defaultCap1);

  // 1b. Mundo four_kingdoms (4 vilas): cada vila ativa recebe seu próprio Campo de Slimes
  const w4 = createWorldState(40702, undefined, undefined, {
    startingMode: 'four_kingdoms',
    mapSize: '5x5',
  });
  assert.equal(w4.villages.length, 4);
  for (const village of w4.villages) {
    assert.ok(w4.slimeFields?.[village.id], `Vila ${village.id} deve ter campo de Slimes próprio`);
    const slimesV = (w4.monsters ?? []).filter(
      (m) => m.species === 'slime' && m.slimeFieldVillageId === village.id && m.state !== 'dead'
    );
    assert.ok(
      slimesV.length >= SLIME_FIELD_TARGET_MIN && slimesV.length <= SLIME_FIELD_TARGET_MAX,
      `Vila ${village.id} deve ter 5–6 slimes no campo (teve ${slimesV.length})`
    );
  }
  assert.ok(
    getMaxGlobalMonsters(w4) >= 4 * 6 + 36,
    'Teto global sem override deve acomodar os campos de Slimes das 4 vilas'
  );

  // 1c. Throttle mobile de 0.35s em Slimes de campo ociosos sem agente próximo vs wake-up <= 340px
  const rng = createRng(40703);
  const testSlime = fieldSlimes1[0];
  testSlime.state = 'patrolling';
  testSlime.aggroTargetId = null;
  testSlime.targetPos = { x: testSlime.x + 80, y: testSlime.y };
  // Afasta todos os agentes vivos para > 800px
  for (const ag of w1.agents) {
    ag.x = testSlime.x + 900;
    ag.y = testSlime.y + 900;
  }
  const startX = testSlime.x;
  const noopKill = () => {};
  // Passo curto (< 0.35s): slime ocioso longe de agentes fica em throttle (não consome IA/movimento)
  stepMonsters(w1, 0.1, rng, noopKill);
  assert.equal(testSlime.x, startX, 'Slime de campo ocioso longe de humanos deve permanecer em throttle < 0.35s');

  // Acumulando >= 0.35s ele dá um passo econômico
  stepMonsters(w1, 0.3, rng, noopKill);
  assert.notEqual(testSlime.x, startX, 'Após acumular >= 0.35s, slime de campo ocioso executa passo de IA');

  // Aproximando um humano a <= 340px (wake radius), acorda imediatamente no próximo frame de 0.05s
  const scout = w1.agents.find((a) => a.alive && a.species === 'human')!;
  scout.x = testSlime.x + SLIME_FIELD_WAKE_RADIUS - 40;
  scout.y = testSlime.y;
  const xBeforeWake = testSlime.x;
  stepMonsters(w1, 0.05, rng, noopKill);
  assert.notEqual(
    testSlime.x,
    xBeforeWake,
    'Slime de campo deve acordar imediatamente quando um agente entra em <= 340px'
  );
});

// ============================================================================
// 2. Rei Slime 100% único (natural), desempate determinístico, cooldown 10d e Invocação Divina livre
// ============================================================================

test('v0.40.7 (2): Rei Slime natural único (campos/Guilda/masmorra), desempate por villageId, cooldown 10d + metade dos abates e exceção divina', () => {
  const world = createWorldState(40710, undefined, undefined, {
    startingMode: 'four_kingdoms',
    mapSize: '5x5',
  });
  const rng = createRng(40710);
  world.monsters = (world.monsters ?? []).filter((m) => m.species !== 'king_slime');

  // Antes do Dia 12 não nasce naturalmente mesmo com >= 15 abates
  world.time.totalDays = KING_SLIME_MIN_DAY - 1;
  const sortedVillageIds = [...world.villages].map((v) => v.id).sort((a, b) => a.localeCompare(b));
  for (const vid of sortedVillageIds) {
    world.slimeFields![vid].kills = KING_SLIME_FIELD_KILLS_THRESHOLD + 5;
  }
  assert.equal(
    trySpawnNaturalKingSlime(world, rng),
    null,
    'Rei Slime natural não deve surgir antes do Dia 12'
  );

  // No Dia 12 com empate de abates, desempate determinístico escolhe o menor villageId
  world.time.totalDays = KING_SLIME_MIN_DAY;
  const king = trySpawnNaturalKingSlime(world, rng);
  assert.ok(king && king.species === 'king_slime', 'Rei Slime natural deve nascer no Dia >= 12 com >= 15 abates');
  assert.equal(
    king.slimeFieldVillageId,
    sortedVillageIds[0],
    'Empate de abates deve desempatar deterministicamente pelo menor villageId'
  );
  assert.equal(isKingSlimeAliveAnywhere(world), true);
  assert.equal(isKingSlimeNaturalSpawnEligible(world), false);

  // Segundo spawn natural é bloqueado enquanto o Rei Slime estiver vivo
  assert.equal(
    trySpawnNaturalKingSlime(world, rng),
    null,
    'Nunca pode nascer um segundo Rei Slime natural enquanto um já está vivo'
  );

  // Masmorra (elitePool) nunca gera king_slime quando allowKingSlime é false / outro vivo
  for (let seed = 1; seed <= 30; seed++) {
    const run: ActiveDungeonRun = {
      id: `run_ks_${seed}`,
      dungeonId: 'dg_ks',
      theme: 'toxic_pit',
      villageId: sortedVillageIds[0],
      guildPartyId: null,
      memberIds: [],
      floor: 3,
      startFloor: 3,
      roomIndex: 0,
      totalRooms: 4,
      seed: 9000 + seed,
      phase: 'combat',
      phaseTimerSec: 0,
      startedDay: world.time.totalDays,
      blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
      securedLoot: { coins: 0, materials: {}, items: [] },
      roomMonsters: [],
    };
    generateCurrentDungeonRoom(run, false, 1, { allowKingSlime: false });
    assert.equal(
      (run.roomMonsters ?? []).some((m) => m.species === 'king_slime'),
      false,
      'Sala de masmorra com allowKingSlime=false não pode spawnar Rei Slime'
    );
  }

  // Guilda não cria segundo Rei Slime via refreshGuildQuestBoard
  const kingCountBeforeGuild = (world.monsters ?? []).filter(
    (m) => m.species === 'king_slime' && m.state !== 'dead'
  ).length;
  world.time.totalDays = 20;
  refreshGuildQuestBoard(world, rng);
  const kingCountAfterGuild = (world.monsters ?? []).filter(
    (m) => m.species === 'king_slime' && m.state !== 'dead'
  ).length;
  assert.equal(kingCountAfterGuild, kingCountBeforeGuild, 'Guilda não deve duplicar Rei Slime');

  // Exceção Divina: jogador continua livre para invocar outro Rei Slime via Poder Divino!
  world.freeFaithMode = true;
  const divineRes = summonDivineCreature(world, 'king_slime', king.x + 120, king.y + 40);
  assert.equal(divineRes.ok, true, 'Invocação Divina de Rei Slime deve continuar totalmente livre');
  const aliveKings = (world.monsters ?? []).filter(
    (m) => m.species === 'king_slime' && m.state !== 'dead'
  );
  assert.equal(aliveKings.length, 2, 'Invocação Divina pode coexistir com Rei Slime existente');

  // Derrotar ambos aplica cooldown natural de 10 dias
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.level = 6;
  hero.stats = { vig: 10, agi: 10, ast: 8, cor: 8 };
  for (const k of aliveKings) {
    k.hp = 1;
    k.armorClass = 1;
    hero.x = k.x + 10;
    hero.y = k.y;
    hero.combatCooldown = 0;
    resolveAgentAttackMonster(hero, k, 'sword', world, () => 0.95);
  }
  assert.equal(isKingSlimeAliveAnywhere(world), false);
  // Abates do campo de origem são reduzidos pela metade na derrota (Math.floor(20 / 2) = 10), sem zerar
  assert.equal(
    world.slimeFields![sortedVillageIds[0]].kills,
    Math.floor((KING_SLIME_FIELD_KILLS_THRESHOLD + 5) / 2),
    'Ao derrotar o Rei Slime, abates do campo de origem devem cair pela metade (sem zerar)'
  );
  assert.equal(
    world.kingSlimeCooldownUntilDay,
    world.time.totalDays + KING_SLIME_COOLDOWN_DAYS,
    'Morte do Rei Slime deve acionar cooldown natural de 10 dias'
  );
  assert.equal(
    trySpawnNaturalKingSlime(world, rng),
    null,
    'Durante os 10 dias de cooldown não pode nascer novo Rei Slime natural'
  );

  // Após vencer o cooldown, um Rei Slime divino vivo bloqueia spawn natural, mas continua livre para Deus
  world.time.totalDays = (world.kingSlimeCooldownUntilDay ?? 0) + 1;
  const divOnly = summonDivineCreature(world, 'king_slime', hero.x + 90, hero.y);
  assert.equal(divOnly.ok, true);
  assert.equal(
    isKingSlimeNaturalSpawnEligible(world),
    false,
    'Rei Slime invocado por Deus conta como vivo para travar novos spawns naturais'
  );
});

// ============================================================================
// 3. Teto de exploradores (1/2/3/4), filtro Nv. 4+, grupo XP (45/40/15) e Nv. 5+ = 0 XP em Slime
// ============================================================================

test('v0.40.7 (3): Exploradores (1/2/3/4), filtro Nv. 4+ (exceto autodefesa e Rei Slime), XP em grupo 45/40/15 e Nv. 5+ = 0 XP em Slime comum', () => {
  const world = createWorldState(40720, undefined, undefined, {
    startingMode: 'single_village',
    mapSize: '3x3',
  });
  const rng = createRng(40720);
  const village = world.villages[0];
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  village.food = 80;
  village.wood = 80;
  // Garante moradia suficiente para até 24 habitantes (sem déficit habitacional)
  for (let h = 0; h < 6; h++) {
    world.structures.push({
      id: `house_407_${h}`,
      kind: 'house',
      name: `Casa ${h + 1}`,
      villageId: village.id,
      x: village.centerX + 80 + h * 45,
      y: village.centerY + 80,
      buildProgress: 100,
      complete: true,
      level: 2,
      targetLevel: 2,
      upgrading: false,
      capacity: 4,
      roofColor: '#8B4513',
      woodTone: '#6B4423',
      variant: 0,
    });
  }

  // 3a. Teto de exploradores por população adulta da vila (<5 -> 1, 5-10 -> 2, 11-17 -> 3, 18+ -> 4)
  const baseAdult = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  baseAdult.personality = 'Corajoso';
  baseAdult.profession = 'Caçador';
  baseAdult.needs = { hunger: 10, energy: 95, health: 100 };
  baseAdult.bag = {
    ...(baseAdult.bag ?? { travelRations: 0, dungeonLoot: 0, hasCampTent: false, spareRelic: null, spareCraftedItem: null }),
    travelRations: 2,
  };

  const makeExplorerDummy = (id: string, action: Agent['action']): Agent => ({
    ...baseAdult,
    id,
    name: id,
    action,
    actionLabel: action === 'exploring' ? 'Explorando' : 'Livre',
  });

  // 4 adultos com 1 já explorando -> teto é 1 (bloqueia 2º)
  world.agents = [
    baseAdult,
    makeExplorerDummy('exp_1', 'exploring'),
    makeExplorerDummy('idl_1', 'wandering'),
    makeExplorerDummy('idl_2', 'wandering'),
  ];
  const scoreAt4 = scoreProductiveActivities(baseAdult, world).exploring;
  assert.equal(scoreAt4, 0, 'Com <5 adultos e 1 explorando, teto deve ser 1');

  // 5 adultos com 1 já explorando -> teto é 2 (permite 2º)
  world.agents.push(makeExplorerDummy('idl_3', 'wandering'));
  const scoreAt5 = scoreProductiveActivities(baseAdult, world).exploring;
  assert.ok(scoreAt5 > 0, 'Com 5 adultos e 1 explorando, teto deve subir para 2');

  // 11 adultos com 2 já explorando -> teto é 3 (permite 3º)
  world.agents = [
    baseAdult,
    makeExplorerDummy('exp_1', 'exploring'),
    makeExplorerDummy('exp_2', 'exploring'),
    ...Array.from({ length: 8 }, (_, i) => makeExplorerDummy(`a11_${i}`, 'wandering')),
  ];
  assert.ok(
    scoreProductiveActivities(baseAdult, world).exploring > 0,
    'Com 11 adultos e 2 explorando, teto deve subir para 3'
  );

  // 18 adultos com 3 já explorando -> teto é 4 (permite 4º), e com 4 explorando trava
  world.agents = [
    baseAdult,
    makeExplorerDummy('exp_1', 'exploring'),
    makeExplorerDummy('exp_2', 'exploring'),
    makeExplorerDummy('exp_3', 'exploring'),
    ...Array.from({ length: 14 }, (_, i) => makeExplorerDummy(`a18_${i}`, 'wandering')),
  ];
  assert.ok(
    scoreProductiveActivities(baseAdult, world).exploring > 0,
    'Com 18 adultos e 3 explorando, teto deve subir para 4'
  );
  world.agents[4].action = 'exploring';
  assert.equal(
    scoreProductiveActivities(baseAdult, world).exploring,
    0,
    'Com 18 adultos e 4 já explorando, deve travar no teto 4'
  );

  // 3b. Filtro real por nível: veterano Nv. 4+ ignora Slime comum fora de autodefesa, mas NUNCA ignora Rei Slime
  const veteran = makeExplorerDummy('vet_4', 'exploring');
  veteran.level = 4;
  veteran.x = village.centerX + 400;
  veteran.y = village.centerY;

  const commonSlime = createMonsterEntity('sl_common', 'slime', veteran.x + 80, veteran.y, null, rng);
  const kingSlime = createMonsterEntity('sl_king', 'king_slime', veteran.x + 120, veteran.y, null, rng);
  const t2Spider = createMonsterEntity('sp_t2', 'spider', veteran.x + 150, veteran.y, null, rng);

  assert.equal(
    shouldIgnoreMonsterForExploration(veteran, commonSlime),
    true,
    'Veterano Nv. 4+ deve ignorar Slime comum ocioso'
  );
  commonSlime.aggroTargetId = veteran.id;
  assert.equal(
    shouldIgnoreMonsterForExploration(veteran, commonSlime),
    false,
    'Veterano Nv. 4+ NÃO deve ignorar Slime comum que o está atacando (autodefesa)'
  );
  commonSlime.aggroTargetId = null;

  assert.equal(
    shouldIgnoreMonsterForExploration(veteran, kingSlime),
    false,
    'Veterano Nv. 4+ NUNCA deve ignorar Rei Slime'
  );

  world.monsters = [commonSlime, t2Spider];
  world.dungeons = [];
  const vetTarget = pickExplorationTarget(veteran, world, rng);
  assert.ok(vetTarget, 'Veterano deve escolher um destino de exploração');
  assert.notEqual(
    vetTarget.x,
    commonSlime.x,
    'pickExplorationTarget para Nv. 4+ não deve escolher Slime comum como alvo principal'
  );

  // 3c. Distribuição exata de XP em grupo (45% igual / 40% contribuição com cura * 0.8 / 15% golpe final)
  // + decaimento de Slime comum com Nv. 5+ recebendo ESTRITAMENTE 0 XP
  assert.equal(MONSTER_CATALOG.slime.xpReward, 7, 'slime.xpReward calibrado para 7');
  assert.equal(getSlimeCombatXpMultiplier(1, 'slime'), 1.0);
  assert.equal(getSlimeCombatXpMultiplier(2, 'slime'), 1.0);
  assert.equal(getSlimeCombatXpMultiplier(3, 'slime'), 0.5);
  assert.equal(getSlimeCombatXpMultiplier(4, 'slime'), 0.25);
  assert.equal(getSlimeCombatXpMultiplier(5, 'slime'), 0);
  assert.equal(getSlimeCombatXpMultiplier(8, 'slime'), 0);
  assert.equal(getSlimeCombatXpMultiplier(8, 'king_slime'), 1.0, 'Rei Slime não sofre decaimento de Slime comum');

  const striker = makeExplorerDummy('grp_striker', 'exploring');
  striker.level = 1;
  striker.xp = 0;
  striker.race = 'elf';
  striker.stats = { vig: 6, agi: 6, ast: 4, cor: 4 };

  const healer = makeExplorerDummy('grp_healer', 'exploring');
  healer.level = 1;
  healer.xp = 0;
  healer.race = 'elf';
  healer.stats = { vig: 4, agi: 4, ast: 4, cor: 6 };

  const veteran5 = makeExplorerDummy('grp_vet5', 'exploring');
  veteran5.level = 5;
  veteran5.xp = 0;
  veteran5.race = 'elf';

  world.agents = [striker, healer, veteran5];
  const wolf = createMonsterEntity('wolf_xp', 'wolf', 2000, 2000, null, rng);
  wolf.hp = 100;
  wolf.maxHp = 100;
  wolf.armorClass = 1;
  striker.x = wolf.x + 12;
  striker.y = wolf.y;
  healer.x = wolf.x + 25;
  healer.y = wolf.y;
  world.monsters = [wolf];

  // Striker dá 20 de dano, Healer cura 15 efetivos no Striker (contribuição = 15 * 0.8 = 12)
  recordMonsterCombatDamage(world, wolf, striker, 20);
  recordMonsterCombatHeal(world, healer, striker, 15);
  // Striker desfere golpe final
  wolf.hp = 1;
  striker.combatCooldown = 0;
  resolveAgentAttackMonster(striker, wolf, 'sword', world, () => 0.95);

  assert.ok(striker.xp > 0, 'Atacante deve receber XP do grupo');
  assert.ok(healer.xp > 0, 'Curandeiro com cura efetiva em combate deve receber parte do XP do grupo');
  assert.ok(striker.xp > healer.xp, 'Atacante (dano + golpe final) deve receber mais que curandeiro');

  // Nv. 5+ abatendo Slime comum sozinho recebe ESTRITAMENTE 0 XP (sem piso Math.max(1, ...))
  const slimeZero = createMonsterEntity('sl_zero', 'slime', 2100, 2000, null, rng);
  slimeZero.hp = 1;
  slimeZero.armorClass = 1;
  veteran5.x = slimeZero.x + 10;
  veteran5.y = slimeZero.y;
  veteran5.xp = 0;
  veteran5.combatCooldown = 0;
  world.monsters = [slimeZero];
  resolveAgentAttackMonster(veteran5, slimeZero, 'sword', world, () => 0.95);
  assert.equal(veteran5.xp, 0, 'Personagem Nv. 5+ deve receber ESTRITAMENTE 0 XP ao abater Slime comum');

  // Reset limpo após save/load no meio da luta (WeakMap não vaza participantes fantasmas)
  const midFightWolf = createMonsterEntity('wolf_save', 'wolf', 2200, 2000, null, rng);
  midFightWolf.hp = 40;
  midFightWolf.maxHp = 40;
  midFightWolf.armorClass = 1;
  world.monsters = [midFightWolf];
  recordMonsterCombatDamage(world, midFightWolf, healer, 30);
  const { json } = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(json);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedWorld = loaded.envelope.world;
  const loadedWolf = loadedWorld.monsters!.find((m) => m.id === 'wolf_save')!;
  const loadedStriker = loadedWorld.agents.find((a) => a.id === 'grp_striker')!;
  const loadedHealer = loadedWorld.agents.find((a) => a.id === 'grp_healer')!;
  const healerXpBefore = loadedHealer.xp;
  loadedWolf.hp = 1;
  loadedStriker.x = loadedWolf.x + 10;
  loadedStriker.y = loadedWolf.y;
  loadedStriker.combatCooldown = 0;
  resolveAgentAttackMonster(loadedStriker, loadedWolf, 'sword', loadedWorld, () => 0.95);
  assert.equal(
    loadedHealer.xp,
    healerXpBefore,
    'Após save/load no meio do combate, histórico transitório do WeakMap deve resetar limpo sem creditar fantasmas'
  );
});

// ============================================================================
// 4. XP de profissão esparso, migração legada, corte de vazamentos econômicos, Afinidade +1 e -30% desgaste
// ============================================================================

test('v0.40.7 (4): professionMastery esparso preservado em trocas, migração legada, corte de XP econômico (mantendo Mentoria/Divino), +1 Afinidade e -30% desgaste Mestre', () => {
  const world = createWorldState(40730, undefined, undefined, {
    startingMode: 'single_village',
    mapSize: '3x3',
  });
  const agent = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  agent.race = 'elf';
  agent.stats = { vig: 6, agi: 6, ast: 6, cor: 6 };
  agent.level = 1;
  agent.xp = 0;
  agent.profession = 'Caçador';
  agent.masteryXp = 0;
  agent.mastery = 'Aprendiz';
  agent.professionMastery = undefined;

  // 4a. grantMasteryXp NUNCA vaza XP de combate, mas salva professionMastery esparso
  grantMasteryXp(agent, 130, world);
  assert.equal(agent.xp, 0, 'XP de ofício não deve mais vazar para XP de combate');
  assert.equal(agent.mastery, 'Experiente');
  assert.equal(agent.professionMastery?.['Caçador'], 130);
  assert.deepEqual(
    Object.keys(agent.professionMastery ?? {}),
    ['Caçador'],
    'professionMastery deve ser estritamente esparso (somente profissões com XP > 0)'
  );

  // Troca de profissão preserva histórico e restaura ao voltar
  switchAgentProfession(agent, 'Ferreiro');
  assert.equal(agent.profession, 'Ferreiro');
  assert.equal(agent.masteryXp, 0);
  assert.equal(agent.mastery, 'Aprendiz');
  assert.equal(agent.professionMastery?.['Caçador'], 130, 'XP de Caçador preservado ao virar Ferreiro');
  assert.equal(agent.professionMastery?.['Ferreiro'], undefined, 'Profissão com 0 XP não polui objeto esparso');

  grantMasteryXp(agent, 380, world);
  assert.equal(agent.mastery, 'Mestre');
  assert.equal(agent.professionMastery?.['Ferreiro'], 380);

  switchAgentProfession(agent, 'Caçador');
  assert.equal(agent.masteryXp, 130, 'Ao voltar a Caçador, restaura 130 XP');
  assert.equal(agent.mastery, 'Experiente');

  // 4b. Afinidade de Arma (+1 não cumulativo a partir de Experiente) sobre a arma REALMENTE empunhada
  const affBow = getWeaponProfessionAffinity(agent, 'bow');
  assert.equal(affBow.attackBonus, 1, 'Caçador Experiente concede +1 com arco');
  assert.equal(affBow.hasDurabilityReduction, false, 'Experiente não ganha redução de durabilidade de Mestre');

  const affSword = getWeaponProfessionAffinity(agent, 'sword');
  assert.equal(affSword.attackBonus, 1, 'Ferreiro Mestre no histórico concede +1 com espada mesmo atuando como Caçador');
  assert.equal(affSword.hasDurabilityReduction, true, 'Ferreiro Mestre concede redução de ~30% no desgaste');

  const affDagger = getWeaponProfessionAffinity(agent, 'dagger');
  assert.equal(affDagger.attackBonus, 0, 'Sem afinidade com adaga (nem Mercador/Ladrão)');

  // Verifica que resolveHeroAttackMetrics e getAgentCombatBreakdown refletem +1 sobre arma empunhada
  agent.equipment = {
    weaponTier: 'iron',
    armorTier: 'none',
    hasShield: false,
    weaponKind: 'dagger',
    weaponDurability: 100,
    weaponMaxDurability: 100,
    specialItem: null,
  };
  agent.heldItem = 'dagger';
  const metricsNoAff = resolveHeroAttackMetrics(agent);
  const bdNoAff = getAgentCombatBreakdown(agent);
  assert.equal(bdNoAff.hasWeaponAffinity, false);

  agent.equipment.weaponKind = 'sword';
  agent.heldItem = 'sword';
  const metricsWithAff = resolveHeroAttackMetrics(agent);
  const bdWithAff = getAgentCombatBreakdown(agent);
  assert.equal(bdWithAff.hasWeaponAffinity, true);
  assert.equal(bdWithAff.hasMasterDurabilityReduction, true);
  assert.equal(
    metricsWithAff.attackBonus - metricsNoAff.attackBonus,
    1,
    'Afinidade de Profissão deve conceder exatamente +1 de ataque (substituindo masteryBonus genérico)'
  );

  // 4c. Redução determinística de ~30% na perda de durabilidade em Mestre (10 golpes -> perde 7 em vez de 10)
  agent.equipment.weaponDurability = 100;
  agent.equipment.weaponMaxDurability = 100;
  for (let i = 0; i < 10; i++) {
    wearEquipmentDurability(agent, 'weapon', 1, world, { weaponKind: 'sword' });
  }
  assert.equal(
    agent.equipment.weaponDurability,
    93,
    'Com afinidade Mestre (-30% desgaste fracionário), 10 usos de custo 1 devem descontar exatamente 7 de durabilidade'
  );

  // 4d. Migração legada no saveManager: save antigo sem professionMastery migra masteryXp atual
  const { json: savedJson } = serializeWorldSave(world);
  const parsed = JSON.parse(savedJson);
  const rawAgent = parsed.world.agents.find((a: Agent) => a.id === agent.id);
  delete rawAgent.professionMastery;
  rawAgent.profession = 'Ferreiro';
  rawAgent.masteryXp = 210;
  const legacyRes = parseWorldSaveJson(JSON.stringify(parsed));
  assert.equal(legacyRes.ok, true);
  if (!legacyRes.ok) return;
  const migratedAgent = legacyRes.envelope.world.agents.find((a) => a.id === agent.id)!;
  assert.equal(
    migratedAgent.professionMastery?.['Ferreiro'],
    210,
    'Save legado sem professionMastery deve migrar masteryXp atual para professionMastery esparso'
  );

  // 4e. Preservação de XP em Mentoria (lifeMilestones.ts) e Inspiração Divina (divinePowers.ts)
  world.freeFaithMode = true;
  world.discoveries.fire = true;
  world.discoveries.tools = true;
  world.discoveries.shelter = true;
  world.discoveries.agriculture = true;
  const xpBeforeInspire = agent.xp;
  const inspRes = castWhisperInspire(world, agent.id);
  assert.equal(inspRes.ok, true);
  assert.ok(agent.xp > xpBeforeInspire, 'Sussurro Inspirar (divinePowers.ts) deve manter concessão de XP');

  const elder = world.agents.find((a) => a.alive && a.id !== agent.id)!;
  const existingCampfire = world.structures.find((s) => s.kind === 'campfire');
  const anchor = existingCampfire ?? {
    id: 'campfire_407',
    kind: 'campfire' as const,
    name: 'Fogueira Central',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B4513',
    woodTone: '#6B4423',
    variant: 0,
  };
  if (!existingCampfire) {
    world.structures.push(anchor);
  }
  elder.lifeStage = 'elder';
  elder.level = 5;
  elder.isInsideHouse = false;
  elder.needs = { hunger: 10, energy: 90, health: 100 };
  elder.x = anchor.x + 12;
  elder.y = anchor.y;
  agent.lifeStage = 'youth';
  agent.age = 14;
  agent.level = 1;
  agent.isInsideHouse = false;
  agent.needs = { hunger: 10, energy: 90, health: 100 };
  agent.x = anchor.x + 18;
  agent.y = anchor.y;
  // Garante que `agent` é o aprendiz mais próximo do idoso
  world.agents = [elder, agent];
  const xpBeforeMentor = agent.xp;
  world.time.totalDays = 10;
  const mentorRes = tryRunElderMentoring(elder, world, { bypassDayGuard: true, bypassCooldown: true });
  assert.ok(mentorRes, 'Mentoria de idoso junto à fogueira deve disparar');
  assert.ok(agent.xp > xpBeforeMentor, 'Mentoria de idoso deve continuar concedendo XP ao aprendiz');
});

// ============================================================================
// 5. Saque Goblin, Ascensão com Crônica, Coexistência c/ Chefe, Save/Load, Devolução 1x, Cap & Bandidos
// ============================================================================

test('v0.40.7 (5): Goblin equipa Arma Única/Relíquia, ascende a hobgoblin com Crônica sem trocar Chefe, sobrevive save/load + swap, devolve 1x na morte, cap protegido e bandidos não destroem', () => {
  const world = createWorldState(40740, undefined, undefined, {
    startingMode: 'single_village',
    mapSize: '3x3',
  });
  const rng = createRng(40740);
  world.time.totalDays = 20;
  const camp = foundGoblinCamp(world, rng);
  assert.ok(camp, 'Acampamento goblin deve ser fundado');

  const campGoblins = world.agents.filter(
    (a) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id
  );
  assert.ok(campGoblins.length >= 3, 'Acampamento precisa de >= 3 goblins');

  // Define explicitamente 1 Chefe de Guerra existente (não ascendido por relíquia)
  const warChief = campGoblins[0];
  warChief.goblinRole = 'hobgoblin';
  warChief.goblinRelicAscended = undefined;

  const scavenger = campGoblins[1];
  scavenger.goblinRole = 'scavenger';

  // 5a. Bolsinha mista (Lâmina Solar + tornMap) deve ser ignorada completamente
  const sunblade = createUniqueSunbladeItem('sunblade_test_1');
  const mixedPouch = spawnLootPouch(world, {
    x: scavenger.x + 12,
    y: scavenger.y,
    coins: 5,
    craftedItem: sunblade,
    rarity: 'Único',
    neverExpires: true,
  });
  mixedPouch.tornMap = true;
  assert.equal(isLootPouchEligibleForGoblin(mixedPouch), false, 'Bolsinha mista com item de missão é bloqueada');
  const mixedRes = collectLootPouchByGoblin(scavenger, mixedPouch, camp, world, rng, { mode: 'camp' });
  assert.equal(mixedRes.collected, false, 'collectLootPouchByGoblin deve rejeitar bolsinha mista');
  assert.equal(mixedPouch.claimed, false);

  // 5b. Bolsinha válida com Lâmina Solar (sem item de missão): goblin equipa de verdade e ascende a hobgoblin + Crônica
  const chroniclesBefore = (world.chronicles ?? []).length;
  const sunPouch = spawnLootPouch(world, {
    x: scavenger.x + 12,
    y: scavenger.y,
    coins: 0,
    craftedItem: sunblade,
    rarity: 'Único',
    neverExpires: true,
  });
  assert.equal(isLootPouchEligibleForGoblin(sunPouch), true);
  const res = collectLootPouchByGoblin(scavenger, sunPouch, camp, world, rng, { mode: 'camp' });
  assert.equal(res.collected, true);
  assert.equal(res.ascended, true, 'Goblin que equipa Lâmina Solar deve ascender a hobgoblin');
  assert.equal(scavenger.goblinRole, 'hobgoblin');
  assert.equal(scavenger.goblinRelicAscended, true);
  assert.equal(scavenger.equippedValuableItems?.weapon?.id, sunblade.id);
  assert.equal(scavenger.equipment?.weaponName, sunblade.name);
  assert.equal(
    (world.chronicles ?? []).length,
    chroniclesBefore + 1,
    'Ascensão goblin deve registrar capítulo memorável na Crônica'
  );
  // Chefe de Guerra original permanece intacto e NÃO foi rebaixado!
  assert.equal(warChief.goblinRole, 'hobgoblin');
  assert.equal(warChief.goblinRelicAscended, undefined);

  // Sucessão diária continua permitindo coexistência (não rebaixa nem falha)
  updateGoblinCampsDaily(world, rng);
  assert.equal(warChief.goblinRole, 'hobgoblin');
  assert.equal(scavenger.goblinRole, 'hobgoblin');

  // 5c. Troca de equipamento subsequente (pega outra arma Rara + Relíquia) preserva a Lâmina Solar em storedValuableItems
  const rareSword = makeRareWeapon('rare_blade_407', 'Lâmina Rara do Norte');
  const relic = makeRelic('relic_407', 'Rubi de Cinzas');
  const swapPouch = spawnLootPouch(world, {
    x: scavenger.x + 8,
    y: scavenger.y,
    coins: 0,
    craftedItem: rareSword,
    specialItem: relic,
    rarity: 'Raro',
  });
  collectLootPouchByGoblin(scavenger, swapPouch, camp, world, rng, { mode: 'camp' });
  assert.equal(scavenger.equippedValuableItems?.weapon?.id, rareSword.id);
  assert.ok(
    scavenger.storedValuableItems?.some((i) => i.id === sunblade.id),
    'Lâmina Solar deslocada por troca deve ficar preservada em storedValuableItems'
  );
  assert.equal(scavenger.equipment?.specialItem?.id, relic.id);

  // 5d. Sobrevive save/load completo
  const { json } = serializeWorldSave(world);
  const loaded = parseWorldSaveJson(json);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const lw = loaded.envelope.world;
  const loadedAscended = lw.agents.find((a) => a.id === scavenger.id)!;
  assert.equal(loadedAscended.goblinRole, 'hobgoblin');
  assert.equal(loadedAscended.goblinRelicAscended, true);
  assert.equal(loadedAscended.equippedValuableItems?.weapon?.id, rareSword.id);
  assert.ok(loadedAscended.storedValuableItems?.some((i) => i.id === sunblade.id));
  assert.equal(loadedAscended.equipment?.specialItem?.id, relic.id);

  // 5e. Na morte do hobgoblin (via handleAgentLoss), devolve CADA item EXATAMENTE UMA VEZ em loot_pouch
  lw.lootPouches = [];
  loadedAscended.alive = false;
  handleAgentLoss(loadedAscended, lw);
  // Chamada repetida defensiva NÃO pode duplicar!
  dropNpcPreservedValuablesOnDeath(loadedAscended, lw);

  const droppedSunblades = (lw.lootPouches ?? []).filter((p) => p.craftedItem?.id === sunblade.id);
  const droppedRares = (lw.lootPouches ?? []).filter((p) => p.craftedItem?.id === rareSword.id);
  const droppedRelics = (lw.lootPouches ?? []).filter((p) => p.specialItem?.id === relic.id);
  assert.equal(droppedSunblades.length, 1, 'Lâmina Solar deve voltar EXATAMENTE UMA VEZ ao chão');
  assert.equal(droppedRares.length, 1, 'Arma Rara deve voltar EXATAMENTE UMA VEZ ao chão');
  assert.equal(droppedRelics.length, 1, 'Relíquia deve voltar EXATAMENTE UMA VEZ ao chão');

  // 5f. Proteção do teto MAX_GLOBAL_LOOT_POUCHES: nunca apaga bolsinhas com Único/Relíquia/missão enquanto houver comuns
  const uniquePouch = droppedSunblades[0];
  const relicPouch = droppedRelics[0];
  const missionPouch = spawnLootPouch(lw, { x: 1500, y: 1500, coins: 1 });
  missionPouch.tornMap = true;
  for (let i = 0; i < MAX_GLOBAL_LOOT_POUCHES + 12; i++) {
    spawnLootPouch(lw, { x: 1600 + i * 2, y: 1600, coins: 3, rarity: 'Comum' });
  }
  assert.ok(lw.lootPouches!.includes(uniquePouch), 'Teto de bolsinhas nunca pode apagar Item Único');
  assert.ok(lw.lootPouches!.includes(relicPouch), 'Teto de bolsinhas nunca pode apagar Relíquia');
  assert.ok(lw.lootPouches!.includes(missionPouch), 'Teto de bolsinhas nunca pode apagar item de missão');

  // 5g. Bandidos NÃO destroem/convertem Arma Única ou Relíquia em plunder genérico
  const bWorld = createWorldState(40745, undefined, undefined, {
    startingMode: 'single_village',
    mapSize: '3x3',
  });
  const bRng = createRng(40745);
  bWorld.time.totalDays = 20;
  const bCamp = foundBanditCamp(bWorld, bRng);
  assert.ok(bCamp, 'Acampamento de bandidos deve ser fundado');
  const bandit = bWorld.agents.find((a) => a.alive && a.species === 'bandit' && a.banditCampId === bCamp.id)!;
  bandit.banditState = 'patrolling';
  bandit.action = 'wandering';
  bandit.needs.hunger = 10;
  bCamp.food = 20;
  const bSunblade = createUniqueSunbladeItem('sunblade_bandit_1');
  bWorld.lootPouches = [];
  const bPouch = spawnLootPouch(bWorld, {
    x: bandit.x + 12,
    y: bandit.y,
    coins: 0,
    craftedItem: bSunblade,
    rarity: 'Único',
    neverExpires: true,
  });
  const plunderBefore = bCamp.plunder;
  for (let i = 0; i < 6 && !bPouch.claimed; i++) {
    stepBanditWorld(bWorld, 0.25, bRng);
  }
  assert.equal(bPouch.claimed, true, 'Bandido recolheu a bolsinha');
  assert.equal(bCamp.plunder, plunderBefore, 'Bandido NÃO deve converter Lâmina Solar em plunder genérico');
  assert.equal(
    bandit.equippedValuableItems?.weapon?.id,
    bSunblade.id,
    'Bandido deve equipar/preservar a Lâmina Solar intacta'
  );
  bandit.alive = false;
  handleAgentLoss(bandit, bWorld);
  const returnedBanditSunblade = (bWorld.lootPouches ?? []).filter(
    (p) => p.craftedItem?.id === bSunblade.id
  );
  assert.equal(
    returnedBanditSunblade.length,
    1,
    'Ao morrer, bandido devolve a Lâmina Solar exatamente uma vez no chão'
  );
});
