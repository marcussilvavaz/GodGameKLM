import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, pruneWorldHistoryDaily } from './engine';
import { createRng, isPointInAnyVillageChunk, isPointInWater } from './mapGenerator';
import {
  NEMESIS_MAX_PER_CAMP,
  NEMESIS_MAX_PER_SPECIES,
  NEMESIS_RECENT_DEAD_RETENTION_DAYS,
  clampNemesisTargetAc,
  cleanupRecentDeadNemesesDaily,
  creditNemesisHumanKill,
  getNemesisCombatModifiers,
  getNemesisSpeedMultiplier,
  getRivalsSnapshot,
  isNemesisHidden,
  recordNemesisDeed,
  resolveInspectableAgentSelection,
  resolveNemesisLeadershipDuel,
  shouldNemesisRetreatEarly,
  tryTriggerNemesisCheatedDeath,
  updateNemesisDaily,
} from './nemesis';
import {
  GOBLIN_CAMP_INITIAL_POPULATION,
  createGoblinAgent,
  foundGoblinCamp,
  getAliveCampGoblins,
  isGoblinCombatantRole,
  resolveAgentVsAgentAttack,
  stepGoblinWorld,
} from './goblins';
import {
  foundBanditCamp,
  getBanditsOfCamp,
  handleBanditDefeatedByHuman,
  updateBanditCampsDaily,
} from './bandits';
import { handleAgentLoss } from './social';
import { reviveOrHealAgent } from './combat';
import {
  refreshGuildQuestBoard,
  resolveGuildQuestTarget,
  settleHuntQuestsOnAgentDeath,
  stepAdventurerParties,
} from './guild';
import { createMonsterEntity, resolveMonsterAttackAgent } from './monsters';
import { recordDungeonMemberDeath, startDungeonRun } from './dungeons';
import { EMERGENCY_MAX_ALIVE_AGENTS } from './divinePowers';
import { executeWordOfGodPlan } from './wordOfGod';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type { Agent, GuildQuest, NemesisProfile, WorldState } from '../types/world';

function makeTestWorld(seed = 41001): WorldState {
  const world = createWorldState(seed);
  world.time.totalDays = 20;
  world.time.dayOfSeason = 5;
  return world;
}

function makeNemesisProfile(overrides: Partial<NemesisProfile> = {}): NemesisProfile {
  return {
    rank: 1,
    epithet: 'o Cruel',
    strength: 'bloodthirsty',
    weakness: 'weak_to_ranged',
    promotedDay: 18,
    notoriety: 2,
    killsCount: 1,
    guildEncountersSurvived: 0,
    cheatedDeathUsed: false,
    deeds: [],
    ...overrides,
  };
}

test('v0.41.0 Bloco 1: Ascensão por feito real, teto 4+4 (máx. 2/acampamento), foragido isento e crédito limpo via lastAttackerId', () => {
  const world = makeTestWorld(41001);
  const rng = createRng(41001);
  const campA = foundGoblinCamp(world, rng);
  assert.ok(campA, 'deve fundar acampamento goblin A');
  const campB = foundGoblinCamp(world, rng, { col: campA.chunkCol, row: campA.chunkRow });
  assert.ok(campB, 'deve fundar acampamento goblin B');

  const goblinsA: Agent[] = [];
  for (let i = 0; i < 4; i++) {
    const g = createGoblinAgent(
      world,
      campA,
      'warrior',
      campA.centerX + i * 16,
      campA.centerY + 12,
      null,
      rng
    );
    world.agents.push(g);
    goblinsA.push(g);
  }
  const goblinsB: Agent[] = [];
  for (let i = 0; i < 4; i++) {
    const g = createGoblinAgent(
      world,
      campB,
      'warrior',
      campB.centerX + i * 16,
      campB.centerY + 12,
      null,
      rng
    );
    world.agents.push(g);
    goblinsB.push(g);
  }

  // 1. Abate de 1 aldeão comum NÃO promove imediatamente; 2º aldeão promove
  const villagers = world.agents.filter((a) => a.alive && a.species === 'human');
  assert.ok(villagers.length >= 4);
  villagers[0].guildMember = false;
  villagers[0].guildClass = undefined;
  villagers[0].level = 1;
  villagers[0].profession = 'Fazendeiro';
  villagers[1].guildMember = false;
  villagers[1].guildClass = undefined;
  villagers[1].level = 1;
  villagers[1].profession = 'Fazendeiro';

  creditNemesisHumanKill(world, goblinsA[0], villagers[0], rng);
  assert.equal(goblinsA[0].nemesis, undefined, '1 aldeão comum não deve promover');
  assert.equal(goblinsA[0].nemesisKills, 1);

  creditNemesisHumanKill(world, goblinsA[0], villagers[1], rng);
  assert.ok(goblinsA[0].nemesis, '2º aldeão comum deve promover a Nêmesis');

  // 2. Abate de herói promove imediatamente o 2º goblin do campA
  villagers[2].guildMember = true;
  villagers[2].guildClass = 'Cavaleiro';
  creditNemesisHumanKill(world, goblinsA[1], villagers[2], rng);
  assert.ok(goblinsA[1].nemesis, 'abate de herói deve promover imediatamente');

  // 3. Trava local: 3º goblin do mesmo campA NÃO pode ser promovido (máx 2/acampamento)
  const promotedThirdInCamp = recordNemesisDeed(
    world,
    goblinsA[2],
    'hero_kill',
    'Abateu um campeão',
    rng
  );
  assert.equal(promotedThirdInCamp, false, 'não deve exceder 2 Nêmesis no mesmo acampamento');
  assert.equal(goblinsA[2].nemesis, undefined);

  // 4. Promove 2 no campB -> atinge teto global de 4 Goblins
  assert.equal(recordNemesisDeed(world, goblinsB[0], 'hero_kill', 'Abateu herói B1', rng), true);
  assert.equal(recordNemesisDeed(world, goblinsB[1], 'hero_kill', 'Abateu herói B2', rng), true);

  // Teto global 4 Goblins atingido: um foragido sem camp não pode ser promovido como 5º goblin
  const rogue = createGoblinAgent(world, campB, 'warrior', campB.centerX + 80, campB.centerY, null, rng);
  rogue.goblinCampId = undefined;
  world.agents.push(rogue);
  assert.equal(
    recordNemesisDeed(world, rogue, 'hero_kill', 'Abateu herói 5', rng),
    false,
    `teto rígido de ${NEMESIS_MAX_PER_SPECIES} goblins deve bloquear 5º`
  );

  // Se goblinsA[0] vira foragido (sem camp), goblinsA[2] agora está livre da trava local se houver vaga global
  goblinsB[1].alive = false;
  goblinsA[0].goblinCampId = undefined;
  const g0Nem = goblinsA[0].nemesis as NemesisProfile | undefined;
  assert.ok(g0Nem);
  g0Nem.fugitive = true;
  assert.equal(
    recordNemesisDeed(world, goblinsA[2], 'hero_kill', 'Assumiu espaço após fuga', rng),
    true,
    `foragido não ocupa trava local de ${NEMESIS_MAX_PER_CAMP}/acampamento`
  );

  // 5. Crédito limpo via lastAttackerId: fome/velhice/cura NUNCA geram falso abate; downed sim
  const testVictim = villagers[3];
  const freshGob = goblinsB[2];
  freshGob.nemesis = undefined;
  freshGob.nemesisKills = 0;
  testVictim.guildMember = true;
  testVictim.guildClass = 'Cavaleiro';
  testVictim.lastAttackerId = freshGob.id;
  // Cura limpa zera lastAttackerId
  testVictim.hp = Math.max(1, testVictim.maxHp - 2);
  reviveOrHealAgent(testVictim, 10);
  assert.equal(testVictim.lastAttackerId, null, 'cura completa deve limpar lastAttackerId');

  // Morte por fome mesmo com lastAttackerId não credita
  testVictim.lastAttackerId = freshGob.id;
  testVictim.alive = false;
  handleAgentLoss(testVictim, world, undefined, { deathCause: 'starvation', rng });
  assert.equal(freshGob.nemesisKills ?? 0, 0, 'fome nunca deve creditar abate Nêmesis');

  // Morte legítima por downed credita
  const victim2 = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== testVictim.id)!;
  victim2.guildMember = true;
  victim2.guildClass = 'Paladino';
  victim2.lastAttackerId = freshGob.id;
  victim2.alive = false;
  // Libera uma vaga global para testar promoção via downed
  goblinsB[0].alive = false;
  handleAgentLoss(victim2, world, undefined, { deathCause: 'downed', rng });
  assert.ok(freshGob.nemesis, 'morte legítima por downed deve creditar e promover via lastAttackerId');
});

test('v0.41.0 Bloco 2: Catálogo 6x6 respeita CA <= 16 / floor 10, aura sem acumular e weak_to_magic só em magia/holy_smite', () => {
  const world = makeTestWorld(41002);
  const rng = createRng(41002);
  const camp = foundGoblinCamp(world, rng)!;
  const g1 = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  const g2 = createGoblinAgent(world, camp, 'warrior', camp.centerX + 40, camp.centerY, null, rng);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.guildMember = true;
  hero.guildClass = 'Paladino';
  hero.x = camp.centerX + 20;
  hero.y = camp.centerY;
  world.agents.push(g1, g2);

  g1.nemesis = makeNemesisProfile({
    epithet: 'o Pele de Ferro',
    strength: 'iron_skin',
    weakness: 'weak_to_magic',
  });

  // iron_skin: +1 DR sem inflar AC; Paladino golpe físico normal NÃO ativa weak_to_magic
  const physMods = getNemesisCombatModifiers(hero, g1, world, {
    isRanged: false,
    isMagic: false,
    isHolySmite: false,
  });
  assert.equal(physMods.flatDamageReductionBonus, 1, 'iron_skin deve dar +1 DR');
  assert.equal(physMods.targetAcDelta, 0, 'iron_skin não infla AC e golpe físico não ativa weak_to_magic');
  assert.equal(physMods.extraIncomingDamage, 0);

  // holy_smite ativa weak_to_magic (+2 dano, -1 AC respeitando floor 10)
  const smiteMods = getNemesisCombatModifiers(hero, g1, world, {
    isRanged: false,
    isMagic: false,
    isHolySmite: true,
  });
  assert.equal(smiteMods.extraIncomingDamage, 2);
  assert.equal(smiteMods.targetAcDelta, -1);
  assert.equal(clampNemesisTargetAc(10, -1), 10, 'CA nunca cai abaixo de 10');
  assert.equal(clampNemesisTargetAc(16, 1), 16, 'bônus de CA Nêmesis nunca ultrapassa 16');
  assert.equal(clampNemesisTargetAc(18, 0), 18, 'delta neutro preserva CA natural de alvos sem modificação');

  // war_cry dá +1/+1 para aliado do mesmo camp e NÃO empilha com Hobgoblin aura
  g1.nemesis.strength = 'war_cry';
  const auraNoHob = getNemesisCombatModifiers(g2, hero, world, {
    isRanged: false,
    isMagic: false,
    hasHobgoblinAura: false,
  });
  assert.equal(auraNoHob.attackBonusDelta, 1);
  assert.equal(auraNoHob.damageBonusDelta, 1);
  const auraWithHob = getNemesisCombatModifiers(g2, hero, world, {
    isRanged: false,
    isMagic: false,
    hasHobgoblinAura: true,
  });
  assert.equal(auraWithHob.attackBonusDelta, 0, 'war_cry não deve empilhar com aura Hobgoblin');
  assert.equal(auraWithHob.damageBonusDelta, 0);

  // fleet_footed (+18% velocidade)
  g1.nemesis.strength = 'fleet_footed';
  assert.equal(getNemesisSpeedMultiplier(g1), 1.18);

  // cowardly_alone (recuo antecipado <= 38% quando isolado)
  g1.nemesis.weakness = 'cowardly_alone';
  g1.hp = Math.floor(g1.maxHp * 0.35);
  g1.x = camp.centerX + 900;
  g1.y = camp.centerY + 900;
  g2.x = g1.x + 25;
  g2.y = g1.y;
  assert.equal(shouldNemesisRetreatEarly(world, g1), false, 'com aliado próximo não recua cedo');
  g2.x = g1.x + 500;
  assert.equal(shouldNemesisRetreatEarly(world, g1), true, 'isolado com <= 38% HP deve recuar cedo');

  // relic_hunter só ativa se houver arma valiosa ou relíquia ativamente equipada
  g1.nemesis.strength = 'relic_hunter';
  g1.nemesis.weakness = 'weak_to_ranged';
  g1.hp = g1.maxHp;
  g1.equippedValuableItems = undefined;
  if (g1.equipment) g1.equipment.specialItem = null;
  const noRelicMods = getNemesisCombatModifiers(g1, hero, world, {
    isRanged: false,
    isMagic: false,
  });
  assert.equal(noRelicMods.attackBonusDelta, 0);
  g1.equipment = {
    ...(g1.equipment ?? {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
    }),
    specialItem: { id: 'rel_sun', name: 'Lâmina Solar', effect: 'fire_damage' },
  };
  const withRelicMods = getNemesisCombatModifiers(g1, hero, world, {
    isRanged: false,
    isMagic: false,
  });
  assert.equal(withRelicMods.attackBonusDelta, 1);
  assert.equal(withRelicMods.damageBonusDelta, 1);
});

test('v0.41.0 Bloco 3: Cheated Death, ocultamento sem spoiler, bloqueio em morte divina e retorno seguro com cicatriz', () => {
  const world = makeTestWorld(41003);
  const rng = createRng(41003);
  const camp = foundGoblinCamp(world, rng)!;
  const nem = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  nem.nemesis = makeNemesisProfile({
    epithet: 'o Imortal',
    rank: 2,
    notoriety: 4,
    strength: 'bloodthirsty',
    weakness: 'exposed_flank',
    deeds: [{ day: 18, text: 'Abateu um herói' }],
    cheatedDeathUsed: false,
  });
  world.agents.push(nem);

  // Contrato ativo apontando para o Nêmesis
  const quest: GuildQuest = {
    id: 'quest_nem_1',
    villageId: world.villages[0].id,
    kind: 'hunt',
    title: 'Caçar Nêmesis',
    dangerTier: 3,
    questRank: 'A',
    targetEntityKind: 'agent',
    targetId: nem.id,
    targetX: nem.x,
    targetY: nem.y,
    rewardCoins: 34,
    rewardXp: 75,
    createdDay: 20,
    expiresDay: 29,
    status: 'active',
    source: 'board',
  };
  world.guildQuests = [quest];

  // Nunca dispara em morte divina
  assert.equal(
    tryTriggerNemesisCheatedDeath(nem, world, () => 0.01, { isDivineKill: true }),
    false,
    'morte divina nunca pode acionar Cheated Death'
  );

  // Dispara 1x com RNG baixo
  const triggered = tryTriggerNemesisCheatedDeath(nem, world, () => 0.01);
  assert.equal(triggered, true);
  assert.equal(nem.alive, true);
  assert.equal(nem.nemesis.cheatedDeathUsed, true);
  assert.equal(isNemesisHidden(nem, world), true);
  assert.equal(quest.status, 'expired', 'contrato ativo deve expirar sem recompensa ao escapar');
  assert.equal(resolveGuildQuestTarget(world, quest).status, 'missing');

  // UI sem spoiler: aparece na aba Mortos como presumed_dead e sem botão de foco
  const snapHidden = getRivalsSnapshot(world);
  assert.equal(snapHidden.active.some((e) => e.agent.id === nem.id), false);
  const deadEntry = snapHidden.dead.find((e) => e.agent.id === nem.id);
  assert.ok(deadEntry, 'Nêmesis oculto deve aparecer na aba Mortos sem spoiler');
  assert.equal(deadEntry.status, 'presumed_dead');
  assert.equal(deadEntry.canFocusCamera, false);

  // Save/load preserva ocultamento e perfil Nêmesis; downedByAgentId continua não persistido
  const human = world.agents.find((a) => a.alive && a.species === 'human')!;
  human.downedByAgentId = nem.id;
  human.lastAttackerId = nem.id;
  const serialized = serializeWorldSave(world);
  const parsedEnvelope = JSON.parse(serialized.json) as { saveVersion: number };
  assert.equal(parsedEnvelope.saveVersion, SAVE_VERSION);
  const loaded = parseWorldSaveJson(serialized.json);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedWorld = loaded.envelope.world;
  const loadedNem = loadedWorld.agents.find((a: Agent) => a.id === nem.id)!;
  const loadedHuman = loadedWorld.agents.find((a: Agent) => a.id === human.id)!;
  assert.equal(loadedHuman.downedByAgentId, undefined, 'downedByAgentId deve continuar transiente');
  assert.equal(loadedHuman.lastAttackerId, nem.id, 'lastAttackerId deve persistir');
  assert.equal(isNemesisHidden(loadedNem, loadedWorld), true);

  // Não pode disparar Cheated Death uma 2ª vez
  assert.equal(
    tryTriggerNemesisCheatedDeath(loadedNem, loadedWorld, () => 0.01),
    false,
    'Cheated Death só pode ocorrer 1x por vilão'
  );

  // Avança dias até retorno seguro
  loadedWorld.time.totalDays = (loadedNem.nemesis!.hiddenUntilDay ?? 24) + 1;
  updateNemesisDaily(loadedWorld, rng);
  assert.equal(isNemesisHidden(loadedNem, loadedWorld), false);
  assert.equal(loadedNem.nemesis!.scarred, true);
  assert.ok(loadedNem.hp >= Math.floor(loadedNem.maxHp * 0.6));
  assert.equal(isPointInWater(loadedNem.x, loadedNem.y, loadedWorld.map, 16), false);
  assert.equal(isPointInAnyVillageChunk(loadedWorld, loadedNem.x, loadedNem.y, 40), false);
  const snapReturned = getRivalsSnapshot(loadedWorld);
  assert.equal(
    snapReturned.active.some((e) => e.agent.id === loadedNem.id && Boolean(e.agent.nemesis?.scarred)),
    true
  );
});

test('v0.41.0 Bloco 4: Foragidos (bandido & goblin), sucessão bandida, duelo 1v1 sem 2 líderes e limpeza de mortos recentes', () => {
  const world = makeTestWorld(41004);
  const rng = createRng(41004);
  const bCamp = foundBanditCamp(world, rng);
  assert.ok(bCamp, 'deve fundar acampamento bandido');
  const members = getBanditsOfCamp(world, bCamp.id, true);
  assert.ok(members.length >= 3);

  // 1. Sucessão do Líder Bandido após cooldown de 2 dias
  const leader = members.find((m) => m.banditRole === 'leader') ?? members[0];
  leader.banditRole = 'leader';
  leader.alive = false;
  bCamp.lastLeaderDeathDay = world.time.totalDays;
  updateBanditCampsDaily(world, rng);
  assert.equal(
    getBanditsOfCamp(world, bCamp.id, true).some((m) => m.banditRole === 'leader'),
    false,
    'não deve suceder antes de 2 dias'
  );
  world.time.totalDays += 2;
  updateBanditCampsDaily(world, rng);
  assert.equal(
    getBanditsOfCamp(world, bCamp.id, true).some((m) => m.banditRole === 'leader'),
    true,
    'deve promover novo Líder Bandido após 2 dias'
  );

  // 2. Duelo 1v1: perdedor que aciona Cheated Death se desliga como foragido (nunca 2 líderes)
  const aliveBandits = getBanditsOfCamp(world, bCamp.id, true);
  const currentLeader = aliveBandits.find((m) => m.banditRole === 'leader')!;
  const challenger = aliveBandits.find((m) => m.id !== currentLeader.id)!;
  currentLeader.nemesis = makeNemesisProfile({
    epithet: 'o Antigo',
    rank: 1,
    notoriety: 2,
    strength: 'iron_skin',
    weakness: 'reckless',
  });
  challenger.nemesis = makeNemesisProfile({
    epithet: 'o Usurpador',
    rank: 3,
    notoriety: 7,
    strength: 'bloodthirsty',
    weakness: 'weak_to_magic',
  });
  challenger.level = 9;
  challenger.hp = 80;
  challenger.maxHp = 80;
  currentLeader.hp = 1;
  const duelRes = resolveNemesisLeadershipDuel(world, challenger, currentLeader, bCamp, () => 0.05);
  assert.equal(duelRes.winner.id, challenger.id);
  assert.equal(challenger.banditRole, 'leader');
  if (duelRes.loserCheatedDeath) {
    assert.equal(currentLeader.banditCampId, undefined, 'líder derrotado via Cheated Death deve se desligar');
    assert.equal(currentLeader.nemesis.fugitive, true);
  }
  const leadersInCamp = getBanditsOfCamp(world, bCamp.id, true).filter(
    (b) => b.banditRole === 'leader' && !isNemesisHidden(b, world)
  );
  assert.equal(leadersInCamp.length, 1, 'nunca pode haver 2 líderes no mesmo acampamento');

  // 3. Dissolução de acampamento bandido protege Nêmesis solitário como foragido vivo
  for (const b of getBanditsOfCamp(world, bCamp.id, true)) {
    if (b.id !== challenger.id) b.alive = false;
  }
  updateBanditCampsDaily(world, rng);
  assert.equal(bCamp.state, 'destroyed');
  assert.equal(challenger.alive, true, 'Nêmesis solitário deve sobreviver à dissolução');
  assert.equal(challenger.nemesis.fugitive, true);
  assert.equal(challenger.banditCampId, undefined);

  // 4. Goblin foragido sem acampamento ativo continua se movendo em stepGoblinWorld
  const gCamp = foundGoblinCamp(world, rng)!;
  const fugGob = createGoblinAgent(world, gCamp, 'warrior', gCamp.centerX, gCamp.centerY, null, rng);
  fugGob.goblinCampId = undefined;
  fugGob.nemesis = makeNemesisProfile({
    epithet: 'o Errante',
    strength: 'fleet_footed',
    weakness: 'brittle_guard',
    cheatedDeathUsed: true,
    fugitive: true,
  });
  world.agents.push(fugGob);
  world.goblinCamps = [];
  const startX = fugGob.x;
  const startY = fugGob.y;
  stepGoblinWorld(world, 1.0, rng);
  assert.ok(
    Math.hypot(fugGob.x - startX, fugGob.y - startY) > 0 || fugGob.actionLabel === 'Foragido na fronteira',
    'goblin foragido sem acampamento deve seguir ativo no stepGoblinWorld'
  );

  // 5. Retenção de mortos recentes (12 dias) protegida no pruneWorldHistoryDaily e limpa após 12 dias
  const deadNem = createGoblinAgent(world, gCamp, 'warrior', 500, 500, null, rng);
  deadNem.alive = false;
  deadNem.nemesis = makeNemesisProfile({
    epithet: 'o Caído',
    strength: 'ambusher',
    weakness: 'weak_to_ranged',
    cheatedDeathUsed: true,
    deathDay: world.time.totalDays,
  });
  world.agents.push(deadNem);
  pruneWorldHistoryDaily(world);
  assert.ok(
    world.agents.some((a) => a.id === deadNem.id),
    'Nêmesis morto recente deve ser protegido na poda anual'
  );
  world.time.totalDays += NEMESIS_RECENT_DEAD_RETENTION_DAYS + 1;
  cleanupRecentDeadNemesesDaily(world);
  assert.equal(
    world.agents.some((a) => a.id === deadNem.id),
    false,
    'Nêmesis morto após 12 dias deve ser limpo'
  );
});

test('v0.41.0 Bloco 5: Contrato de Guilda contra Agent (dano real, multi-vila), Carona v0.40.9 e idempotência lootDroppedOnDeath', () => {
  const world = makeTestWorld(41005);
  const rng = createRng(41005);
  const gCamp = foundGoblinCamp(world, rng)!;
  const nem = createGoblinAgent(world, gCamp, 'warrior', gCamp.centerX, gCamp.centerY, null, rng);
  nem.nemesis = makeNemesisProfile({
    epithet: 'o Flagelo',
    rank: 2,
    notoriety: 4,
    strength: 'bloodthirsty',
    weakness: 'weak_to_ranged',
    deeds: [{ day: 20, text: 'Abateu herói' }],
    cheatedDeathUsed: true,
  });
  world.agents.push(nem);

  // Garante Guilda construída na vila
  world.structures.push({
    id: 'struct_guild_410',
    kind: 'adventurer_guild',
    name: 'Guilda dos Aventureiros',
    villageId: world.villages[0].id,
    x: world.villages[0].centerX + 40,
    y: world.villages[0].centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 6,
    roofColor: '#8B4A2F',
    woodTone: '#9C7A54',
    variant: 0,
  });
  refreshGuildQuestBoard(world, rng);
  const nemQuest = (world.guildQuests ?? []).find(
    (q) => q.kind === 'hunt' && q.targetEntityKind === 'agent' && q.targetId === nem.id
  );
  assert.ok(nemQuest, 'mural da Guilda deve publicar contrato contra Nêmesis vivo');

  // Dois contratos contra o mesmo Nêmesis: só quem deu dano real recebe pagamento
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.partyId = 'party_v1';
  hero.coins = 10;
  nemQuest.status = 'active';
  nemQuest.assignedPartyId = 'party_v1';
  nemQuest.hasDealtDamageToTarget = false;

  const questOtherVillage: GuildQuest = {
    ...nemQuest,
    id: 'quest_other_village',
    villageId: 'vil_other',
    assignedPartyId: 'party_v2',
    hasDealtDamageToTarget: false,
  };
  world.guildQuests!.push(questOtherVillage);
  world.adventurerParties = [
    {
      id: 'party_v1',
      leaderId: hero.id,
      questId: nemQuest.id,
      villageId: world.villages[0].id,
      memberIds: [hero.id],
      state: 'executing',
      targetX: nem.x,
      targetY: nem.y,
      startedDay: 20,
      maxDays: 6,
    },
  ];

  // Heroi acerta Nêmesis via resolveAgentVsAgentAttack -> marca hasDealtDamageToTarget apenas em nemQuest
  hero.x = nem.x + 12;
  hero.y = nem.y;
  hero.stats.vig = 18;
  nem.hp = 50;
  nem.maxHp = 50;
  resolveAgentVsAgentAttack(hero, nem, world, () => 0.95);
  assert.equal(nemQuest.hasDealtDamageToTarget, true);
  assert.equal(questOtherVillage.hasDealtDamageToTarget, false);

  // Liquidação na morte do Nêmesis
  nem.alive = false;
  settleHuntQuestsOnAgentDeath(world, nem);
  assert.equal(nemQuest.status, 'completed');
  assert.equal(questOtherVillage.status, 'expired');
  assert.ok(hero.coins > 10, 'grupo com dano real deve receber recompensa');

  // Carona v0.40.9: contrato Rank S / agent com targetId vazio/espaços expira sem cair em caça de área
  const blankRankS: GuildQuest = {
    id: 'quest_blank_s',
    villageId: world.villages[0].id,
    kind: 'hunt',
    title: 'Contrato Rank S inválido',
    dangerTier: 4,
    questRank: 'S',
    targetEntityKind: 'agent',
    targetId: '   ',
    targetX: hero.x,
    targetY: hero.y,
    rewardCoins: 60,
    rewardXp: 120,
    createdDay: 20,
    expiresDay: 30,
    status: 'active',
    assignedPartyId: 'party_blank',
    source: 'board',
  };
  world.guildQuests!.push(blankRankS);
  const hero2 = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== hero.id)!;
  hero2.partyId = 'party_blank';
  hero2.x = blankRankS.targetX;
  hero2.y = blankRankS.targetY;
  world.adventurerParties.push({
    id: 'party_blank',
    leaderId: hero2.id,
    questId: blankRankS.id,
    villageId: world.villages[0].id,
    memberIds: [hero2.id],
    state: 'executing',
    targetX: blankRankS.targetX,
    targetY: blankRankS.targetY,
    startedDay: 20,
    maxDays: 6,
  });
  stepAdventurerParties(world, 0.2, rng);
  assert.equal(blankRankS.status, 'expired', 'contrato Rank S / agent sem targetId deve expirar');

  // Idempotência lootDroppedOnDeath sobrevive a save/load
  const bCamp = foundBanditCamp(world, rng)!;
  const soloBandit = getBanditsOfCamp(world, bCamp.id, true)[0];
  soloBandit.banditCampId = undefined;
  soloBandit.alive = false;
  const pouchesBefore = (world.lootPouches ?? []).length;
  handleBanditDefeatedByHuman(world, soloBandit, rng);
  assert.equal((world.lootPouches ?? []).length, pouchesBefore + 1);
  assert.equal(soloBandit.lootDroppedOnDeath, true);
  const reloadedRes = parseWorldSaveJson(serializeWorldSave(world).json);
  assert.equal(reloadedRes.ok, true);
  if (!reloadedRes.ok) return;
  const reloaded = reloadedRes.envelope.world;
  const reloadedBandit = reloaded.agents.find((a: Agent) => a.id === soloBandit.id)!;
  const pouchesAfterReload = (reloaded.lootPouches ?? []).length;
  handleBanditDefeatedByHuman(reloaded, reloadedBandit, rng);
  assert.equal((reloaded.lootPouches ?? []).length, pouchesAfterReload, 'não deve duplicar loot após save/load');
});

test('v0.41.0 Bloco 6 (Carona Palavra de Deus): trigger_goblin_raid cria acampamento automaticamente e trata Modo Gênesis', () => {
  const world = makeTestWorld(41006);
  world.goblinCamps = [];
  world.activeGoblinRaid = null;

  // 1. Sem acampamento goblin mas com vila -> cria acampamento, garante guerreiros e lança invasão
  const res = executeWordOfGodPlan(
    world,
    {
      narrative: 'Os goblins marcham!',
      actions: [{ type: 'trigger_goblin_raid' }],
    },
    { freeFaithMode: true }
  );
  assert.equal(res.ok, true);
  assert.ok(res.manifested.length >= 1);
  assert.ok(world.activeGoblinRaid, 'deve lançar invasão goblin mesmo sem acampamento prévio');
  assert.ok((world.goblinCamps ?? []).some((c) => c.state === 'active'));

  // 2. Modo Gênesis (0 vilas) -> cria acampamento e informa que não pôde invadir sem vila
  const genesisWorld = makeTestWorld(41007);
  genesisWorld.villages = [];
  genesisWorld.goblinCamps = [];
  genesisWorld.activeGoblinRaid = null;
  const genRes = executeWordOfGodPlan(
    genesisWorld,
    {
      narrative: 'Goblins surgem na fronteira!',
      actions: [{ type: 'trigger_goblin_raid' }],
    },
    { freeFaithMode: true }
  );
  assert.equal(genRes.ok, true);
  assert.ok(genRes.manifested.length >= 1);
  assert.ok((genesisWorld.goblinCamps ?? []).some((c) => c.state === 'active'));
  assert.equal(genesisWorld.activeGoblinRaid, null);
  assert.match(genRes.manifested[0], /sem nenhuma vila fundada/i);
});

test('v0.41.0 Micro-patch #1: Morte em masmorra após ferimento por goblin/bandido não credita abate ao agressor anterior', () => {
  const world = makeTestWorld(41011);
  const rng = createRng(41011);
  const camp = foundGoblinCamp(world, rng)!;
  const gob = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  gob.nemesis = undefined;
  gob.nemesisKills = 0;
  world.agents.push(gob);

  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.guildMember = true;
  hero.guildClass = 'Cavaleiro';
  hero.lastAttackerId = gob.id;

  const dungeon = (world.dungeons ?? [])[0];
  assert.ok(dungeon, 'mundo deve possuir ao menos 1 dungeon');
  const run = startDungeonRun(world, dungeon, [hero], rng);
  assert.ok(run, 'deve iniciar expedição de masmorra');
  assert.equal(hero.lastAttackerId, null, 'entrada em masmorra deve limpar lastAttackerId anterior');

  // Mesmo se um lastAttackerId residual estiver presente no momento da morte na masmorra, não pode creditar
  hero.lastAttackerId = gob.id;
  recordDungeonMemberDeath(world, run, hero, 'Aranha Gigante', rng);
  assert.equal(hero.alive, false);
  assert.equal(hero.lastAttackerId, null);
  assert.equal(gob.nemesisKills ?? 0, 0, 'morte em masmorra nunca pode creditar abate ao goblin anterior');
  assert.equal(gob.nemesis, undefined);
});

test('v0.41.0 Micro-patch #2: Monstro atacando Nêmesis aplica reckless (+2 acerto) e exposed_flank (flanco real)', () => {
  const world = makeTestWorld(41012);
  const rng = createRng(41012);
  const camp = foundGoblinCamp(world, rng)!;

  // Cenário A: reckless (+2 acerto corpo-a-corpo) faz um golpe limítrofe acertar o Nêmesis
  const recklessNem = createGoblinAgent(world, camp, 'warrior', 1800, 1800, null, rng);
  recklessNem.stats.agi = 4;
  recklessNem.equipment = {
    weaponKind: 'sword',
    weaponTier: 'stone',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  recklessNem.hp = 60;
  recklessNem.maxHp = 60;
  recklessNem.nemesis = makeNemesisProfile({
    strength: 'bloodthirsty',
    weakness: 'reckless',
  });
  const controlGob = createGoblinAgent(world, camp, 'warrior', 1800, 1800, null, rng);
  controlGob.stats.agi = 4;
  controlGob.equipment = {
    weaponKind: 'sword',
    weaponTier: 'stone',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  controlGob.hp = 60;
  controlGob.maxHp = 60;
  controlGob.nemesis = undefined;
  world.agents.push(recklessNem, controlGob);

  // Monstro com attackBonus = 2 vs CA 12: d20 = 9 (rng=0.42 -> floor(0.42*20)+1 = 9)
  // Sem reckless: 9 + 2 = 11 < 12 (erra); com reckless (+2): 9 + 4 = 13 >= 12 (acerta)
  const monA = createMonsterEntity('mon_reck_1', 'wolf', 1810, 1800, null, rng);
  monA.attackBonus = 2;
  const monB = createMonsterEntity('mon_reck_2', 'wolf', 1810, 1800, null, rng);
  monB.attackBonus = 2;
  world.monsters = [monA];
  const missVsNormal = resolveMonsterAttackAgent(monA, controlGob, world, () => 0.42);
  world.monsters = [monB];
  const hitVsReckless = resolveMonsterAttackAgent(monB, recklessNem, world, () => 0.42);
  assert.notEqual(missVsNormal.resolution.outcome, 'hit', 'sem reckless deve errar a rolagem limítrofe');
  assert.equal(hitVsReckless.resolution.outcome, 'hit', 'com reckless (+2 acerto) deve acertar a mesma rolagem');

  // Cenário B: exposed_flank recebe +2 dano extra apenas quando há flanqueador real próximo
  const makeFlankTarget = () => {
    const t = createGoblinAgent(world, camp, 'warrior', 2200, 2200, null, rng);
    t.stats.vig = 6;
    t.stats.agi = 4;
    t.equipment = {
      weaponKind: 'sword',
      weaponTier: 'stone',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    };
    t.hp = 60;
    t.maxHp = 60;
    t.needs.health = 100;
    t.nemesis = makeNemesisProfile({
      strength: 'bloodthirsty',
      weakness: 'exposed_flank',
    });
    return t;
  };
  const flankNemSolo = makeFlankTarget();
  const flankNemFlanked = makeFlankTarget();
  world.agents.push(flankNemSolo);

  const attackerMonSolo = createMonsterEntity('mon_flank_1', 'wolf', 2215, 2200, null, rng);
  attackerMonSolo.attackBonus = 10;
  attackerMonSolo.damageBonus = 1;
  const attackerMonFlanked = createMonsterEntity('mon_flank_2', 'wolf', 2215, 2200, null, rng);
  attackerMonFlanked.attackBonus = 10;
  attackerMonFlanked.damageBonus = 1;
  const flankerMon = createMonsterEntity('mon_flank_3', 'slime', 2185, 2200, null, rng);

  // Sem flanqueador próximo
  world.monsters = [attackerMonSolo];
  resolveMonsterAttackAgent(attackerMonSolo, flankNemSolo, world, () => 0.6);
  const dmgSolo = Math.round(60 - flankNemSolo.hp);

  // Com flanqueador próximo (<= 95px)
  world.agents = world.agents.filter((a) => a.id !== flankNemSolo.id);
  world.agents.push(flankNemFlanked);
  world.monsters = [attackerMonFlanked, flankerMon];
  resolveMonsterAttackAgent(attackerMonFlanked, flankNemFlanked, world, () => 0.6);
  const dmgFlanked = Math.round(60 - flankNemFlanked.hp);

  assert.equal(dmgFlanked, dmgSolo + 2, 'exposed_flank deve aplicar +2 de dano quando flanqueado por outro monstro');
});

test('v0.41.0 Micro-patch #3: Seleção do InspectorPanel limpa automaticamente quando o Nêmesis entra em isNemesisHidden', () => {
  const world = makeTestWorld(41013);
  const rng = createRng(41013);
  const camp = foundGoblinCamp(world, rng)!;
  const nem = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  nem.nemesis = makeNemesisProfile({
    epithet: 'o Espectro',
    cheatedDeathUsed: false,
  });
  world.agents.push(nem);

  assert.equal(
    resolveInspectableAgentSelection(world, nem.id)?.id,
    nem.id,
    'antes do Cheated Death o Nêmesis selecionado deve permanecer visível no inspetor'
  );

  const escaped = tryTriggerNemesisCheatedDeath(nem, world, () => 0.01);
  assert.equal(escaped, true);
  assert.equal(isNemesisHidden(nem, world), true);
  assert.equal(
    resolveInspectableAgentSelection(world, nem.id),
    null,
    'assim que entra em isNemesisHidden a seleção deve ser limpa sem spoiler'
  );
});

test('v0.41.0 Micro-patch #4: Duelo 1v1 de liderança ignora aura war_cry do adversário e de terceiros', () => {
  const world = makeTestWorld(41014);
  const rng = createRng(41014);
  const camp = foundGoblinCamp(world, rng)!;

  const duelistA = createGoblinAgent(world, camp, 'warrior', camp.centerX, camp.centerY, null, rng);
  const duelistB = createGoblinAgent(world, camp, 'warrior', camp.centerX + 12, camp.centerY, null, rng);
  const bystander = createGoblinAgent(world, camp, 'warrior', camp.centerX - 16, camp.centerY, null, rng);

  duelistA.nemesis = makeNemesisProfile({
    epithet: 'o Desafiante',
    strength: 'iron_skin',
    weakness: 'weak_to_ranged',
  });
  duelistB.nemesis = makeNemesisProfile({
    epithet: 'o Brado',
    strength: 'war_cry',
    weakness: 'weak_to_ranged',
  });
  bystander.nemesis = makeNemesisProfile({
    epithet: 'o Arauto',
    strength: 'war_cry',
    weakness: 'weak_to_ranged',
  });
  world.agents.push(duelistA, duelistB, bystander);

  const normalMods = getNemesisCombatModifiers(duelistA, duelistB, world, {
    isRanged: false,
    isMagic: false,
  });
  assert.equal(normalMods.warCryAuraActive, true, 'fora de duelo isolado a aura war_cry ativa normalmente');
  assert.equal(normalMods.attackBonusDelta, 1);
  assert.equal(normalMods.damageBonusDelta, 1);

  const duelMods = getNemesisCombatModifiers(duelistA, duelistB, world, {
    isRanged: false,
    isMagic: false,
    isIsolatedDuel: true,
  });
  assert.equal(duelMods.warCryAuraActive, false, 'no duelo 1v1 isolado war_cry deve ficar desativado');
  assert.equal(duelMods.attackBonusDelta, 0);
  assert.equal(duelMods.damageBonusDelta, 0);
});

test('v0.41.0 Micro-patch #5: trigger_goblin_raid respeita reserva real de 5 goblins no teto e completa 2 combatentes reais', () => {
  // Parte A: reserva real de GOBLIN_CAMP_INITIAL_POPULATION (5) contra EMERGENCY_MAX_ALIVE_AGENTS
  const capWorld = makeTestWorld(41015);
  capWorld.goblinCamps = [];
  capWorld.activeGoblinRaid = null;
  const templateHuman = capWorld.agents.find((a) => a.alive && a.species === 'human')!;
  let aliveNow = capWorld.agents.filter((a) => a.alive).length;
  // Deixa apenas 3 vagas (< 5 necessárias para fundar acampamento)
  while (aliveNow < EMERGENCY_MAX_ALIVE_AGENTS - (GOBLIN_CAMP_INITIAL_POPULATION - 2)) {
    capWorld.agents.push({
      ...templateHuman,
      id: `dummy_cap_${aliveNow}`,
      alive: true,
    });
    aliveNow += 1;
  }
  const capRes = executeWordOfGodPlan(
    capWorld,
    {
      narrative: 'Tentativa acima do limite!',
      actions: [{ type: 'trigger_goblin_raid' }],
    },
    { freeFaithMode: true }
  );
  assert.equal(capWorld.activeGoblinRaid, null, 'não deve lançar raid nem ultrapassar teto de segurança');
  assert.equal((capWorld.goblinCamps ?? []).length, 0, 'não deve fundar acampamento de 5 goblins sem 5 vagas');
  assert.ok(
    capWorld.agents.filter((a) => a.alive).length <= EMERGENCY_MAX_ALIVE_AGENTS,
    'nunca deve exceder EMERGENCY_MAX_ALIVE_AGENTS'
  );
  assert.equal(capRes.manifested.length, 0);

  // Parte B: acampamento só com adultos não-combatentes (scavenger/tent_builder) -> completa 2 combatentes reais
  const combatWorld = makeTestWorld(41016);
  const rng = createRng(41016);
  combatWorld.goblinCamps = [];
  combatWorld.activeGoblinRaid = null;
  const camp = foundGoblinCamp(combatWorld, rng)!;
  // Converte todos os goblins do acampamento em catadores/construtores (0 combatentes reais)
  for (const g of getAliveCampGoblins(combatWorld, camp.id)) {
    g.goblinRole = 'scavenger';
    g.lifeStage = 'adult';
    g.needs.health = 100;
  }
  const combatRes = executeWordOfGodPlan(
    combatWorld,
    {
      narrative: 'Guerreiros goblins marcham!',
      actions: [{ type: 'trigger_goblin_raid' }],
    },
    { freeFaithMode: true }
  );
  assert.equal(combatRes.ok, true);
  const launchedRaid = combatWorld.activeGoblinRaid as { raiderIds: string[] } | null;
  assert.ok(launchedRaid, 'deve lançar raid após completar combatentes reais');
  const combatantCount = getAliveCampGoblins(combatWorld, camp.id).filter(
    (g) => isGoblinCombatantRole(g.goblinRole) && g.needs.health >= 60
  ).length;
  assert.ok(combatantCount >= 2, 'deve ter completado ao menos 2 combatentes saudáveis reais');
  const raidersAreCombatants = launchedRaid.raiderIds.filter((id: string) => {
    const ag = combatWorld.agents.find((a) => a.id === id);
    return Boolean(ag && isGoblinCombatantRole(ag.goblinRole));
  }).length;
  assert.ok(raidersAreCombatants >= 2, 'ao menos 2 saqueadores da invasão devem ser combatentes reais');
});
