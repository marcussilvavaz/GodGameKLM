import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import {
  createGoblinAgent,
  resolveAgentVsAgentAttack,
} from './goblins';
import {
  createBanditAgent,
  shouldBanditRetreat,
} from './bandits';
import {
  FACTION_PERSONALITY_IDS,
  FACTION_PERSONALITY_LABELS,
  INTERNAL_DISPUTE_MAX_COOLDOWN_DAYS,
  INTERNAL_DISPUTE_MIN_COOLDOWN_DAYS,
  MOUNT_CHARGE_COOLDOWN_SEC,
  NEMESIS_MAX_SPEED_MULTIPLIER,
  NEMESIS_STRENGTH_CATALOG,
  canPromoteToNemesis,
  canUseMountedCharge,
  checkAndTriggerMountDismount,
  clampNemesisTargetAc,
  creditNemesisHumanKill,
  getCampInternalDisputeCooldownDays,
  getFactionPersonalityCombatInitiative,
  getFactionPersonalityLabel,
  getFactionRetreatHpRatio,
  getNemesisCombatModifiers,
  getNemesisSpeedMultiplier,
  getValidNemesisMountKind,
  inferLegacyFactionPersonality,
  isEligibleForNemesisMount,
  resetMountedChargeForTests,
  resolveInternalCampDispute,
  sanitizeFactionPersonality,
  selectOrRefreshCampRival,
  shouldFactionPersonalityRetreat,
  tryAssignNemesisMount,
  tryPromoteOrganicMeritNemesis,
} from './nemesis';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type { Agent, BanditCamp, GoblinCamp, WorldState } from '../types/world';

function makeSeededRng(seed = 41502): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function makeGoblinCamp(world: WorldState, id = 'gcamp_v0415b'): GoblinCamp {
  const camp: GoblinCamp = {
    id,
    name: 'Acampamento Garra-Roxa',
    chunkCol: 0,
    chunkRow: 0,
    centerX: 1200,
    centerY: 1200,
    biomeTheme: 'whispering_woods',
    bannerId: null,
    state: 'active',
    food: 24,
    wood: 18,
    plunder: 45,
    foundedDay: 1,
    nextTentNumber: 2,
    destroyedDay: null,
    respawnAfterDays: 25,
    lastRaidDay: 0,
    lastSpawnDay: 0,
    lastHobgoblinDeathDay: null,
    lastHobgoblinDeathTime: null,
  };
  world.goblinCamps = [...(world.goblinCamps ?? []), camp];
  return camp;
}

function makeBanditCamp(world: WorldState, id = 'bcamp_v0415b'): BanditCamp {
  const camp: BanditCamp = {
    id,
    name: 'Covil da Estrada Velha',
    chunkCol: 2,
    chunkRow: 0,
    centerX: 2800,
    centerY: 1400,
    biomeTheme: 'whispering_woods',
    tentIds: [],
    state: 'active',
    plunder: 50,
    foundedDay: 1,
    destroyedDay: null,
    respawnAfterDays: 25,
    lastPatrolDay: 0,
    lastExtortDay: 0,
    initialBandSize: 4,
  };
  world.banditCamps = [...(world.banditCamps ?? []), camp];
  return camp;
}

function attachBasicNemesis(
  agent: Agent,
  overrides: Partial<NonNullable<Agent['nemesis']>> = {}
): void {
  agent.nemesis = {
    rank: 2,
    epithet: 'o Cruel',
    strength: 'iron_skin',
    weakness: 'weak_to_magic',
    promotedDay: 10,
    notoriety: 65,
    killsCount: 2,
    guildEncountersSurvived: 0,
    deeds: [{ day: 10, text: 'Feito de teste' }],
    cheatedDeathUsed: false,
    ...overrides,
  };
}

test('v0.41.5b: 4 personalidades táticas (rótulos PT-BR, atribuição, efeitos reais e 0 bytes em humanos)', () => {
  const world = createWorldState(101);
  const rng = makeSeededRng(101);
  const gCamp = makeGoblinCamp(world);
  const bCamp = makeBanditCamp(world);

  // Rótulos PT-BR distintos e catálogo de Pontos Fortes preservado
  assert.deepEqual(
    FACTION_PERSONALITY_IDS.map((id) => FACTION_PERSONALITY_LABELS[id]),
    ['Covarde', 'Ambicioso', 'Sanguinário', 'Astuto']
  );
  assert.equal(getFactionPersonalityLabel('cowardly'), 'Covarde');
  assert.equal(getFactionPersonalityLabel('ambitious'), 'Ambicioso');
  assert.equal(getFactionPersonalityLabel('bloodthirsty'), 'Sanguinário');
  assert.equal(getFactionPersonalityLabel('cunning'), 'Astuto');
  assert.ok(NEMESIS_STRENGTH_CATALOG.iron_skin.label.length > 0);
  assert.equal(sanitizeFactionPersonality('invalid_value', 'goblin'), undefined);
  assert.equal(sanitizeFactionPersonality('cunning', 'human'), undefined);

  const g1 = createGoblinAgent(world, gCamp, 'warrior', gCamp.centerX, gCamp.centerY, null, rng);
  const b1 = createBanditAgent(world, bCamp, 'raider', bCamp.centerX, bCamp.centerY, null, rng);
  world.agents.push(g1, b1);

  assert.ok(g1.factionPersonality && FACTION_PERSONALITY_IDS.includes(g1.factionPersonality));
  assert.ok(b1.factionPersonality && FACTION_PERSONALITY_IDS.includes(b1.factionPersonality));

  // Efeitos reais de limiar de recuo: Covarde (< 45%) vs Sanguinário (< 18%) vs Astuto (flanqueado < 55%)
  g1.maxHp = 40;
  g1.hp = 16; // 40% HP
  g1.factionPersonality = 'cowardly';
  assert.equal(getFactionRetreatHpRatio(g1), 0.45);
  assert.equal(shouldFactionPersonalityRetreat(world, g1, 1, 1), true);

  g1.factionPersonality = 'bloodthirsty';
  assert.equal(getFactionRetreatHpRatio(g1), 0.18);
  assert.equal(shouldFactionPersonalityRetreat(world, g1, 1, 0), false);
  g1.hp = 7; // 17.5% HP
  assert.equal(shouldFactionPersonalityRetreat(world, g1, 1, 0), true);

  g1.hp = 20; // 50% HP (< 55% quando flanqueado sem aliados)
  g1.factionPersonality = 'cunning';
  assert.equal(shouldFactionPersonalityRetreat(world, g1, 1, 0), false);
  assert.equal(shouldFactionPersonalityRetreat(world, g1, 2, 0), true, 'Astuto recua quando flanqueado sem aliados');

  // Bandido Covarde recua mais cedo em shouldBanditRetreat; Sanguinário segura até < 18%
  const b2 = createBanditAgent(world, bCamp, 'raider', bCamp.centerX + 30, bCamp.centerY, null, rng);
  const b3 = createBanditAgent(world, bCamp, 'leader', bCamp.centerX - 30, bCamp.centerY, null, rng);
  world.agents.push(b2, b3);
  b1.maxHp = 40;
  b1.hp = 16; // 40% HP
  b1.factionPersonality = 'cowardly';
  assert.equal(shouldBanditRetreat(world, b1), true);
  b1.factionPersonality = 'bloodthirsty';
  assert.equal(shouldBanditRetreat(world, b1), false);

  // Iniciativa de combate: Sanguinário (+1 atk corpo a corpo), Astuto (+1/+1 alvo isolado), Ambicioso (+1 alvo de prestígio)
  const isolatedHuman = world.agents.find((a: Agent) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  isolatedHuman.x = 5000;
  isolatedHuman.y = 5000;
  isolatedHuman.guildMember = true;

  g1.x = 5020;
  g1.y = 5000;
  g1.factionPersonality = 'bloodthirsty';
  assert.deepEqual(
    getFactionPersonalityCombatInitiative(g1, isolatedHuman, world, { isRanged: false, isMagic: false }),
    { attackBonusDelta: 1, damageBonusDelta: 0 }
  );
  g1.factionPersonality = 'cunning';
  assert.deepEqual(
    getFactionPersonalityCombatInitiative(g1, isolatedHuman, world, { isRanged: false, isMagic: false }),
    { attackBonusDelta: 1, damageBonusDelta: 0 }
  );
  g1.factionPersonality = 'ambitious';
  assert.deepEqual(
    getFactionPersonalityCombatInitiative(g1, isolatedHuman, world, { isRanged: false, isMagic: false }),
    { attackBonusDelta: 1, damageBonusDelta: 0 }
  );
  g1.factionPersonality = 'cowardly';
  assert.deepEqual(
    getFactionPersonalityCombatInitiative(g1, isolatedHuman, world, { isRanged: false, isMagic: false }),
    { attackBonusDelta: -1, damageBonusDelta: 0 }
  );

  // Save/load: 0 bytes em humano (mesmo se injetado à força) + fallback determinístico para saves legados
  (isolatedHuman as Agent & { factionPersonality?: string }).factionPersonality = 'cunning';
  g1.factionPersonality = 'ambitious';
  b1.factionPersonality = 'cunning';

  const { json } = serializeWorldSave(world, { x: 0, y: 0, zoom: 1 });
  const rawEnvelope = JSON.parse(json) as {
    saveVersion: number;
    world: { agents: Array<Record<string, unknown>> };
  };
  assert.equal(rawEnvelope.saveVersion, SAVE_VERSION);

  const rawHuman = rawEnvelope.world.agents.find((a) => a.id === isolatedHuman.id)!;
  assert.equal('factionPersonality' in rawHuman, false, 'Humanos devem ter 0 bytes de factionPersonality no JSON');

  const rawGoblin = rawEnvelope.world.agents.find((a) => a.id === g1.id)!;
  assert.equal(rawGoblin.factionPersonality, 'ambitious');
  // Simula save legado sem factionPersonality no goblin
  delete rawGoblin.factionPersonality;

  const parsed = parseWorldSaveJson(JSON.stringify(rawEnvelope));
  assert.equal(parsed.ok, true);
  const loadedHuman = parsed.envelope!.world.agents.find((a) => a.id === isolatedHuman.id)!;
  const loadedGoblin = parsed.envelope!.world.agents.find((a) => a.id === g1.id)!;
  const loadedBandit = parsed.envelope!.world.agents.find((a) => a.id === b1.id)!;
  assert.equal(loadedHuman.factionPersonality, undefined);
  assert.equal(loadedBandit.factionPersonality, 'cunning');
  assert.equal(
    loadedGoblin.factionPersonality,
    inferLegacyFactionPersonality(g1.id, 'goblin', g1.goblinRole),
    'Save legado deve receber fallback determinístico estável'
  );
});

test('v0.41.5b: Hierarquia Chefe + Rival interno (guardas, não-letalidade, troca de liderança e zero spam na Crônica)', () => {
  const world = createWorldState(202);
  world.time.year = 1;
  world.time.totalDays = 20;
  const rng = makeSeededRng(202);
  const camp = makeGoblinCamp(world, 'gcamp_hier');

  const chief = createGoblinAgent(world, camp, 'hobgoblin', camp.centerX, camp.centerY, null, rng);
  const shaman = createGoblinAgent(world, camp, 'shaman', camp.centerX + 20, camp.centerY, null, rng);
  const child = createGoblinAgent(world, camp, 'warrior', camp.centerX - 20, camp.centerY, null, rng, 'child');
  const wCoward = createGoblinAgent(world, camp, 'warrior', camp.centerX + 40, camp.centerY, null, rng);
  const wAmb = createGoblinAgent(world, camp, 'warrior', camp.centerX - 40, camp.centerY, null, rng);
  wCoward.factionPersonality = 'cowardly';
  wAmb.factionPersonality = 'ambitious';
  chief.factionPersonality = 'bloodthirsty';
  world.agents.push(chief, shaman, child, wCoward, wAmb);

  // Seleção do Rival: ignora chefe, xamã e criança; prioriza Ambicioso
  const chosenRival = selectOrRefreshCampRival(world, camp, 'goblin');
  assert.equal(chosenRival?.id, wAmb.id);
  assert.equal(camp.rivalAgentId, wAmb.id);

  // Guarda populacional (< 4 combatentes adultos elegíveis bloqueia disputa goblin)
  const lowPopRes = resolveInternalCampDispute(world, wAmb, chief, camp, rng);
  assert.equal(lowPopRes.executed, false);
  assert.equal(lowPopRes.reason, 'low_population');

  // Adiciona 4º combatente adulto elegível
  const w4 = createGoblinAgent(world, camp, 'archer', camp.centerX, camp.centerY + 30, null, rng);
  w4.factionPersonality = 'cunning';
  world.agents.push(w4);

  // Covarde nunca desafia o chefe sozinho
  const cowardRes = resolveInternalCampDispute(world, wCoward, chief, camp, rng);
  assert.equal(cowardRes.executed, false);
  assert.equal(cowardRes.reason, 'cowardly_rival');

  // Disputa onde o Chefe é muito mais forte → não-letal (~35% HP), 0 eventos na Crônica, cooldown 6-8d
  chief.level = 5;
  chief.maxHp = 60;
  chief.hp = 60;
  chief.stats.vig = 10;
  wAmb.level = 1;
  wAmb.maxHp = 24;
  wAmb.hp = 24;
  wAmb.stats.vig = 3;

  const eventsOrdinary: string[] = [];
  const holdRes = resolveInternalCampDispute(
    world,
    wAmb,
    chief,
    camp,
    makeSeededRng(77),
    (_t, msg) => eventsOrdinary.push(msg)
  );
  assert.equal(holdRes.executed, true);
  assert.equal(holdRes.tookLeadership, false);
  assert.equal(chief.alive, true);
  assert.equal(wAmb.alive, true);
  assert.ok(wAmb.hp >= Math.max(4, Math.round(wAmb.maxHp * 0.35)), 'Disputa não-letal deve parar em >= 35% HP');
  assert.equal(eventsOrdinary.length, 0, 'Disputa sem troca de liderança não deve gerar spam na Crônica');
  assert.equal(camp.lastInternalDisputeDay, 20);

  // Cooldown 6–8 dias bloqueia nova disputa imediata
  const cd = getCampInternalDisputeCooldownDays(camp);
  assert.ok(cd >= INTERNAL_DISPUTE_MIN_COOLDOWN_DAYS && cd <= INTERNAL_DISPUTE_MAX_COOLDOWN_DAYS);
  world.time.totalDays = 20 + cd - 1;
  chief.hp = chief.maxHp;
  wAmb.hp = wAmb.maxHp;
  const cdBlocked = resolveInternalCampDispute(world, wAmb, chief, camp, rng);
  assert.equal(cdBlocked.executed, false);
  assert.equal(cdBlocked.reason, 'cooldown');

  // Após cooldown, Rival muito mais forte toma liderança, rebaixa ex-chefe e mantém exatamente 1 Chefe
  world.time.totalDays = 20 + cd + 1;
  wAmb.level = 6;
  wAmb.maxHp = 65;
  wAmb.hp = 65;
  wAmb.stats.vig = 11;
  chief.level = 1;
  chief.maxHp = 24;
  chief.hp = 24;
  chief.stats.vig = 3;

  const eventsTakeover: string[] = [];
  const takeoverRes = resolveInternalCampDispute(
    world,
    wAmb,
    chief,
    camp,
    makeSeededRng(88),
    (_t, msg) => eventsTakeover.push(msg)
  );
  assert.equal(takeoverRes.executed, true);
  assert.equal(takeoverRes.tookLeadership, true);
  assert.equal(wAmb.goblinRole, 'hobgoblin');
  assert.equal(chief.goblinRole, 'warrior');
  assert.equal(wAmb.alive, true);
  assert.equal(chief.alive, true);
  const chiefsAlive = world.agents.filter(
    (a: Agent) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id && a.goblinRole === 'hobgoblin'
  );
  assert.equal(chiefsAlive.length, 1, 'Invariante: exatamente 1 Chefe por acampamento');
  assert.ok(
    eventsTakeover.some((m) => m.includes('Troca de liderança')),
    'Troca real de liderança deve emitir registro na Crônica'
  );
});

test('v0.41.5b: Opção A — 2º Nêmesis orgânico por mérito travado para Ano 2+ (preservando Ano 1 e v0410)', () => {
  const world = createWorldState(303);
  const rng = makeSeededRng(303);
  const camp = makeBanditCamp(world, 'bcamp_year2');

  const b1 = createBanditAgent(world, camp, 'leader', camp.centerX, camp.centerY, null, rng);
  const b2 = createBanditAgent(world, camp, 'raider', camp.centerX + 20, camp.centerY, null, rng);
  world.agents.push(b1, b2);
  attachBasicNemesis(b1, { rank: 1, notoriety: 25 });

  // Ano 1: acampamento já tem 1 Nêmesis → mérito orgânico NÃO promove o 2º Nêmesis
  world.time.year = 1;
  world.time.totalDays = 30;
  assert.equal(canPromoteToNemesis(world, b2, { organicMerit: true }), false);
  const promotedYear1 = tryPromoteOrganicMeritNemesis(
    world,
    b2,
    'caravan_raid',
    'Saque de teste no Ano 1',
    rng
  );
  assert.equal(promotedYear1, false);
  assert.equal(b2.nemesis, undefined);

  // Mas creditNemesisHumanKill (fluxo direto coberto por v0410) continua funcionando sem organicMerit
  assert.equal(canPromoteToNemesis(world, b2), true);

  // Ano 2+: mérito orgânico permite promover o 2º Nêmesis no mesmo acampamento
  world.time.year = 2;
  world.time.totalDays = 100;
  assert.equal(canPromoteToNemesis(world, b2, { organicMerit: true }), true);
  const promotedYear2 = tryPromoteOrganicMeritNemesis(
    world,
    b2,
    'caravan_raid',
    'Saque glorioso no Ano 2',
    rng
  );
  assert.equal(promotedYear2, true);
  assert.ok(b2.nemesis !== undefined);

  // Garante também que o fluxo direto creditNemesisHumanKill promove em abate de herói
  const gCamp = makeGoblinCamp(world, 'gcamp_kill');
  const gKiller = createGoblinAgent(world, gCamp, 'warrior', gCamp.centerX, gCamp.centerY, null, rng);
  world.agents.push(gKiller);
  const heroVictim = world.agents.find((a: Agent) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  heroVictim.guildMember = true;
  creditNemesisHumanKill(world, gKiller, heroVictim, rng);
  assert.ok(gKiller.nemesis !== undefined);
});

test('v0.41.5b: Montaria Nêmesis — elegibilidade, teto 1/acampamento, 1.30x vel., investida 12s, RD +1, CA <= 16 e desmontagem sem cadáver', () => {
  const world = createWorldState(404);
  world.time.year = 2;
  world.time.totalDays = 110;
  world.elapsedRealSeconds = 50;
  const rng = makeSeededRng(404);
  const gCamp = makeGoblinCamp(world, 'gcamp_mount');
  const bCamp = makeBanditCamp(world, 'bcamp_mount');

  const gChief = createGoblinAgent(world, gCamp, 'hobgoblin', gCamp.centerX, gCamp.centerY, null, rng);
  const gShaman = createGoblinAgent(world, gCamp, 'shaman', gCamp.centerX + 20, gCamp.centerY, null, rng);
  const gArcher = createGoblinAgent(world, gCamp, 'archer', gCamp.centerX - 20, gCamp.centerY, null, rng);
  const gWarrior2 = createGoblinAgent(world, gCamp, 'warrior', gCamp.centerX + 35, gCamp.centerY, null, rng);
  const bLeader = createBanditAgent(world, bCamp, 'leader', bCamp.centerX, bCamp.centerY, null, rng);
  world.agents.push(gChief, gShaman, gArcher, gWarrior2, bLeader);

  attachBasicNemesis(gChief, { rank: 2, strength: 'fleet_footed', notoriety: 70 });
  attachBasicNemesis(gShaman, { rank: 3, notoriety: 120 });
  attachBasicNemesis(gArcher, { rank: 3, notoriety: 120 });
  attachBasicNemesis(gWarrior2, { rank: 2, notoriety: 75 });
  attachBasicNemesis(bLeader, { rank: 1, notoriety: 30 }); // Ano 2+ Chefe Rank 1 com plunder >= 20

  // Bloqueio de xamã e arqueiro goblin
  assert.equal(isEligibleForNemesisMount(world, gShaman), false);
  assert.equal(isEligibleForNemesisMount(world, gArcher), false);
  assert.equal(tryAssignNemesisMount(world, gShaman, rng, { force: true }), false);
  assert.equal(tryAssignNemesisMount(world, gArcher, rng, { force: true }), false);

  // Chefe Hobgoblin Rank 2 ganha warg; 2º Nêmesis do mesmo acampamento é barrado pelo teto 1/acampamento
  assert.equal(tryAssignNemesisMount(world, gChief, rng, { force: true }), true);
  assert.equal(getValidNemesisMountKind(gChief), 'warg');
  assert.equal(tryAssignNemesisMount(world, gWarrior2, rng, { force: true }), false, 'Teto de 1 montaria por acampamento');

  // Chefe Bandido Rank 1 no Ano 2+ com plunder >= 20 ganha cavalo de guerra
  assert.equal(tryAssignNemesisMount(world, bLeader, rng, { force: true }), true);
  assert.equal(getValidNemesisMountKind(bLeader), 'warhorse');

  // Teto combinado de velocidade em 1.30x (fleet_footed +18% + montaria +20% → 1.30x, nunca 1.38x)
  assert.equal(getNemesisSpeedMultiplier(gChief), NEMESIS_MAX_SPEED_MULTIPLIER);
  assert.equal(getNemesisSpeedMultiplier(bLeader), 1.2);

  // Investida corpo a corpo (+1 ataque, +2 dano) com cooldown 12s em WeakMap
  resetMountedChargeForTests(gChief);
  const human = world.agents.find((a: Agent) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  human.x = gChief.x + 24;
  human.y = gChief.y;
  human.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  assert.equal(canUseMountedCharge(gChief, world), true);
  const chargeMods = getNemesisCombatModifiers(gChief, human, world, {
    isRanged: false,
    isMagic: false,
    consumeMountedCharge: true,
  });
  assert.equal(chargeMods.attackBonusDelta, 1);
  assert.equal(chargeMods.damageBonusDelta, 2);
  assert.equal(canUseMountedCharge(gChief, world), false, 'Cooldown de 12s ativo logo após investida');

  world.elapsedRealSeconds = 50 + MOUNT_CHARGE_COOLDOWN_SEC - 1;
  const duringCdMods = getNemesisCombatModifiers(gChief, human, world, {
    isRanged: false,
    isMagic: false,
    consumeMountedCharge: true,
  });
  assert.equal(duringCdMods.attackBonusDelta, 0);
  assert.equal(duringCdMods.damageBonusDelta, 0);

  world.elapsedRealSeconds = 50 + MOUNT_CHARGE_COOLDOWN_SEC;
  assert.equal(canUseMountedCharge(gChief, world), true, 'Investida disponível novamente após 12s');

  // Defensor montado: +0 CA (nunca quebra CA <= 16) e +1 RD física corpo a corpo
  const defMods = getNemesisCombatModifiers(human, bLeader, world, {
    isRanged: false,
    isMagic: false,
  });
  assert.equal(defMods.targetAcDelta, 0);
  assert.equal(clampNemesisTargetAc(16, defMods.targetAcDelta), 16);
  // iron_skin (+1) + montado (+1) = 2 RD física corpo a corpo
  assert.equal(defMods.flatDamageReductionBonus, 2);

  // Desmontagem automática em <= 25% HP + cooldown de recuperação de 3 dias
  bLeader.maxHp = 40;
  bLeader.hp = 10; // 25% HP
  const dismountedLowHp = checkAndTriggerMountDismount(bLeader, world);
  assert.equal(dismountedLowHp, true);
  assert.equal(bLeader.nemesis?.mountKind, undefined);
  bLeader.hp = 40;
  assert.equal(tryAssignNemesisMount(world, bLeader, rng, { force: true }), false, 'Cooldown de 3 dias impede remontar no mesmo dia');
  world.time.totalDays += 3;
  assert.equal(tryAssignNemesisMount(world, bLeader, rng, { force: true }), true, 'Pode recuperar montaria após 3 dias');

  // Morte em combate: montaria foge sem gerar nenhum cadáver de montaria em world.corpses
  const corpsesBefore = (world.corpses ?? []).length;
  gChief.nemesis!.cheatedDeathUsed = true; // garante morte definitiva
  gChief.hp = 1;
  gChief.needs.health = 1;
  human.stats.vig = 12;
  human.level = 10;
  resolveAgentVsAgentAttack(human, gChief, world, () => 0.99);
  assert.equal(gChief.alive, false);
  assert.equal(gChief.nemesis?.mountKind, undefined, 'Montaria deve ser limpa na morte');
  const newCorpses = (world.corpses ?? []).slice(corpsesBefore);
  assert.equal(
    newCorpses.some((c) => c.subKind === 'warg' || c.subKind === 'warhorse'),
    false,
    'Nunca deve gerar cadáver de montaria no corpseManager'
  );

  // Round-trip de save/load preservando rivalAgentId, lastInternalDisputeDay, mountKind e factionPersonality
  bCamp.rivalAgentId = null;
  bCamp.lastInternalDisputeDay = 108;
  gCamp.rivalAgentId = gWarrior2.id;
  gCamp.lastInternalDisputeDay = 109;
  const { json } = serializeWorldSave(world, { x: 0, y: 0, zoom: 1 });
  const rawSave = JSON.parse(json) as { world: { banditCamps: Array<Record<string, unknown>> } };
  const rawBCamp = rawSave.world.banditCamps.find((c) => c.id === bCamp.id)!;
  assert.equal('rivalAgentId' in rawBCamp, false, 'rivalAgentId nulo deve ser omitido no JSON');

  const loaded = parseWorldSaveJson(json);
  assert.equal(loaded.ok, true);
  const loadedGCamp = loaded.envelope!.world.goblinCamps!.find((c) => c.id === gCamp.id)!;
  const loadedBLeader = loaded.envelope!.world.agents.find((a) => a.id === bLeader.id)!;
  assert.equal(loadedGCamp.rivalAgentId, gWarrior2.id);
  assert.equal(loadedGCamp.lastInternalDisputeDay, 109);
  assert.equal(loadedBLeader.nemesis?.mountKind, 'warhorse');
});
