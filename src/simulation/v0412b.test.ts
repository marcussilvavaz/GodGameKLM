import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createWorldState, recordDangerZone } from './engine';
import {
  DANGER_ZONE_RADIUS,
  findNearestDangerZoneHostile,
  getDangerZoneHostiles,
  isDangerZoneHuntQuest,
  resolveGuildQuestTarget,
  stepAdventurerParties,
} from './guild';
import { createMonsterEntity } from './monsters';
import { createGoblinAgent } from './goblins';
import { createBanditAgent } from './bandits';
import { createRng, isPointInWater } from './mapGenerator';
import { isWorldEventHiddenNemesis } from './protagonists';
import { parseWorldSaveJson, SAVE_VERSION, serializeWorldSave } from '../storage/saveManager';
import type {
  AdventurerParty,
  Agent,
  BanditCamp,
  GoblinCamp,
  GuildParty,
  GuildQuest,
  WorldEvent,
} from '../types/world';

function findDryPoint(
  world: ReturnType<typeof createWorldState>,
  minDistFromVillage = 900
): { x: number; y: number } {
  for (let y = 760; y < world.map.height - 460; y += 220) {
    for (let x = 480; x < world.map.width - 480; x += 220) {
      if (isPointInWater(x, y, world.map, 40)) continue;
      const farEnough = world.villages.every(
        (v) => Math.hypot(x - v.centerX, y - v.centerY) >= minDistFromVillage
      );
      if (farEnough) return { x, y };
    }
  }
  return { x: Math.round(world.map.width * 0.5), y: Math.round(world.map.height * 0.5) };
}

function clearMapWater(world: ReturnType<typeof createWorldState>): void {
  world.map.river = [];
  world.map.lakes = [];
  world.map.coastHarmonics = undefined;
  world.map.islandCenter = undefined;
  world.map.islandRadii = undefined;
}

function addCompletedGuild(world: ReturnType<typeof createWorldState>, villageId: string): void {
  const v = world.villages.find((vl) => vl.id === villageId)!;
  world.structures.push({
    id: `guild_${villageId}_${world.nextId++}`,
    kind: 'adventurer_guild',
    name: `Guilda de ${v.name}`,
    villageId,
    x: v.centerX + 90,
    y: v.centerY + 40,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 6,
    roofColor: '#7A3E2D',
    woodTone: '#8C5B32',
    variant: 0,
  });
}

function setupPartyWithQuest(
  world: ReturnType<typeof createWorldState>,
  quest: GuildQuest,
  startX: number,
  startY: number,
  state: AdventurerParty['state'] = 'executing'
): { heroes: Agent[]; party: AdventurerParty; guildParty: GuildParty } {
  const v = world.villages[0];
  addCompletedGuild(world, v.id);
  const template = world.agents.find((a) => a.alive && a.species === 'human')!;
  const heroes: Agent[] = [];
  for (let i = 0; i < 2; i++) {
    const hero: Agent = {
      ...structuredClone(template),
      id: `dz_hero_${world.nextId++}`,
      name: `Patrulheiro ${i + 1}`,
      alive: true,
      unconscious: false,
      isInsideHouse: false,
      captiveInStructureId: null,
      inDungeonId: null,
      lifeStage: 'adult',
      level: 5,
      x: startX + i * 16,
      y: startY,
      vx: 0,
      vy: 0,
      hp: 100,
      maxHp: 100,
      needs: { ...template.needs, health: 100, energy: 100, hunger: 5 },
      coins: 10,
      xp: 0,
      guildMember: true,
      guildClass: 'Cavaleiro',
      guildQuestsCompleted: 0,
      guildQuestsFailed: 0,
      combatCooldown: 0,
    };
    world.agents.push(hero);
    heroes.push(hero);
  }
  const guildParty: GuildParty = {
    id: `gp_${world.nextId++}`,
    name: 'Sentinelas do Vale',
    villageId: v.id,
    leaderId: heroes[0].id,
    viceLeaderId: heroes[1].id,
    contractorIds: [],
    activeQuestId: quest.id,
    status: 'marching',
    fame: 0,
    questsCompleted: 0,
    questsFailed: 0,
    defeatMarks: 0,
    history: [],
    inDungeonId: null,
  };
  const party: AdventurerParty = {
    id: guildParty.id,
    leaderId: heroes[0].id,
    questId: quest.id,
    villageId: v.id,
    memberIds: heroes.map((h) => h.id),
    targetX: quest.targetX,
    targetY: quest.targetY,
    state,
    startedDay: world.time.totalDays,
    maxDays: 6,
  };
  for (const h of heroes) {
    h.partyId = party.id;
  }
  quest.status = 'active';
  quest.assignedPartyId = party.id;
  world.guildParties = [guildParty];
  world.adventurerParties = [party];
  world.guildQuests = [quest];
  return { heroes, party, guildParty };
}

function makeFakeGoblinCamp(world: ReturnType<typeof createWorldState>, x: number, y: number): GoblinCamp {
  const camp: GoblinCamp = {
    id: `gcamp_${world.nextId++}`,
    name: 'Acampamento Teste',
    chunkCol: 0,
    chunkRow: 0,
    biomeTheme: 'beast_plains',
    centerX: x,
    centerY: y,
    bannerId: null,
    food: 0,
    wood: 0,
    plunder: 0,
    foundedDay: world.time.totalDays,
    nextTentNumber: 1,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 10,
    lastRaidDay: -10,
    lastSpawnDay: world.time.totalDays,
  };
  world.goblinCamps = [...(world.goblinCamps ?? []), camp];
  return camp;
}

function makeFakeBanditCamp(world: ReturnType<typeof createWorldState>, x: number, y: number): BanditCamp {
  const camp: BanditCamp = {
    id: `bcamp_${world.nextId++}`,
    name: 'Esconderijo Teste',
    chunkCol: 0,
    chunkRow: 0,
    biomeTheme: 'beast_plains',
    centerX: x,
    centerY: y,
    tentIds: [],
    plunder: 0,
    foundedDay: world.time.totalDays,
    state: 'active',
    destroyedDay: null,
    respawnAfterDays: 20,
    lastPatrolDay: -10,
    lastExtortDay: -10,
    initialBandSize: 1,
  };
  world.banditCamps = [...(world.banditCamps ?? []), camp];
  return camp;
}

function makeZoneQuest(
  world: ReturnType<typeof createWorldState>,
  x: number,
  y: number,
  opts?: { legacy?: boolean; zoneId?: string; tier?: 1 | 2 | 3 | 4 }
): GuildQuest {
  const zoneId = opts?.zoneId ?? `dz_${world.nextId++}`;
  const tier = opts?.tier ?? 2;
  return {
    id: `quest_dz_${world.nextId++}`,
    kind: 'hunt',
    title: 'Limpar área de extração',
    villageId: world.villages[0].id,
    dangerTier: tier,
    targetX: x,
    targetY: y,
    targetId: zoneId,
    ...(opts?.legacy ? {} : { targetZoneId: zoneId, targetEntityKind: 'zone' as const }),
    rewardCoins: 14 + tier * 6,
    rewardXp: 28 + tier * 12,
    createdDay: world.time.totalDays,
    expiresDay: world.time.totalDays + 5,
    status: 'open',
    source: 'board',
  };
}

test('v0.41.2b-1: dz_* sempre resolve como alive (mesmo com dangerZones vazio) e encontro na estrada não expira', () => {
  const world = createWorldState(41251, 'winding_river');
  clearMapWater(world);
  const rng = createRng(41251);
  const zonePos = { x: 1800, y: 1200 };
  world.dangerZones = [];
  world.monsters = [];
  world.agents = world.agents.filter((a) => a.species === 'human');

  const quest = makeZoneQuest(world, zonePos.x, zonePos.y);
  assert.equal(isDangerZoneHuntQuest(quest), true);
  assert.deepEqual(resolveGuildQuestTarget(world, quest), {
    status: 'alive',
    x: zonePos.x,
    y: zonePos.y,
  });

  // Grupo encontra monstro na estrada a 900px da zona (entra em executing longe da zona)
  const { heroes, party } = setupPartyWithQuest(world, quest, 900, 1200, 'departing');
  const roadWolf = createMonsterEntity(`mon_road_${world.nextId++}`, 'wolf', 980, 1200, null, rng);
  world.monsters = [roadWolf];

  stepAdventurerParties(world, 0.2, rng);
  assert.equal(party.state, 'executing', 'encontro na estrada deve transitar para executing');
  assert.equal(quest.status, 'active', 'encontro na estrada NÃO pode expirar o contrato dz_*');

  // Mesmo sem hostis na estrada após matar o lobo, ainda longe (> 120px) não conclui nem expira
  roadWolf.hp = 0;
  roadWolf.state = 'dead';
  stepAdventurerParties(world, 0.2, rng);
  assert.equal(quest.status, 'active', 'longe da zona (>120px) não pode concluir nem expirar');
  assert.equal(party.state, 'executing');
  assert.ok(heroes[0].x > 900, 'grupo deve retomar marcha rumo à zona após encontro na estrada');
});

test('v0.41.2b-2: fronteira 255px, 260px e 261px (monstro, goblin e bandido) sem ponto cego de percepção', () => {
  const rng = createRng(41252);
  const kinds: Array<'monster' | 'goblin' | 'bandit'> = ['monster', 'goblin', 'bandit'];

  for (const kind of kinds) {
    for (const dist of [255, 260, 261] as const) {
      const world = createWorldState(41252 + dist, 'winding_river');
      clearMapWater(world);
      const zx = 1600;
      const zy = 1200;
      world.dangerZones = [];
      world.monsters = [];
      world.agents = world.agents.filter((a) => a.species === 'human');

      const quest = makeZoneQuest(world, zx, zy);
      // Coloca grupo no centro da zona (0px): percepção é 230px (monstro) / 210px (goblin/bandido)
      const { heroes, party } = setupPartyWithQuest(world, quest, zx, zy, 'executing');
      heroes[1].x = zx;
      heroes[1].y = zy;

      if (kind === 'monster') {
        const mon = createMonsterEntity(`mon_${dist}`, 'wolf', zx + dist, zy, null, rng);
        mon.hp = 200;
        mon.maxHp = 200;
        world.monsters = [mon];
      } else if (kind === 'goblin') {
        const camp = makeFakeGoblinCamp(world, zx + dist, zy);
        const gob = createGoblinAgent(world, camp, 'warrior', zx + dist, zy, null, rng);
        gob.hp = 200;
        gob.maxHp = 200;
        world.agents.push(gob);
      } else {
        const camp = makeFakeBanditCamp(world, zx + dist, zy);
        const ban = createBanditAgent(world, camp, 'raider', zx + dist, zy, null, rng);
        ban.banditState = 'idle'; // Mesmo bandido fora de 'fighting'/'extorting' deve ser alvo dentro da zona
        ban.hp = 200;
        ban.maxHp = 200;
        world.agents.push(ban);
      }

      const hostiles = getDangerZoneHostiles(world, quest);
      const nearest = findNearestDangerZoneHostile(world, quest, zx, zy);
      if (dist <= DANGER_ZONE_RADIUS) {
        assert.equal(hostiles.length, 1, `${kind} a ${dist}px deve bloquear conclusão`);
        assert.ok(nearest);
        stepAdventurerParties(world, 0.2, rng);
        assert.equal(quest.status, 'active', `${kind} a ${dist}px deve impedir conclusão`);
        assert.equal(party.state, 'executing');
        assert.ok(
          heroes[0].x > zx + 1,
          `${kind} a ${dist}px deve guiar o grupo na direção do hostil fora da percepção (230/210px)`
        );
      } else {
        assert.equal(hostiles.length, 0, `${kind} a ${dist}px NÃO deve bloquear conclusão`);
        assert.equal(nearest, null);
        stepAdventurerParties(world, 0.2, rng);
        assert.equal(quest.status, 'completed', `${kind} a ${dist}px deve permitir concluir normalmente`);
        assert.equal(party.state, 'returning');
      }
    }
  }
});

test('v0.41.2b-3: ignora Nêmesis oculto, inconsciente, cativo, agente em masmorra e monstro em masmorra', () => {
  const world = createWorldState(41253, 'winding_river');
  clearMapWater(world);
  const rng = createRng(41253);
  const zx = 1600;
  const zy = 1200;
  world.monsters = [];
  world.agents = world.agents.filter((a) => a.species === 'human');

  const gCamp = makeFakeGoblinCamp(world, zx, zy);
  const bCamp = makeFakeBanditCamp(world, zx, zy);

  const hiddenNem = createGoblinAgent(world, gCamp, 'warrior', zx + 40, zy, null, rng);
  hiddenNem.nemesis = {
    epithet: 'o Sombrio',
    rank: 2,
    notoriety: 4,
    strength: 'bloodthirsty',
    weakness: 'exposed_flank',
    promotedDay: world.time.totalDays,
    killsCount: 1,
    guildEncountersSurvived: 1,
    deeds: [],
    cheatedDeathUsed: true,
    hiddenUntilDay: world.time.totalDays + 5,
  };
  world.agents.push(hiddenNem);

  const unconsciousGob = createGoblinAgent(world, gCamp, 'warrior', zx + 50, zy, null, rng);
  unconsciousGob.unconscious = true;
  world.agents.push(unconsciousGob);

  const captiveBan = createBanditAgent(world, bCamp, 'raider', zx + 60, zy, null, rng);
  captiveBan.captiveInStructureId = 'cage_1';
  world.agents.push(captiveBan);

  const dungeonGob = createGoblinAgent(world, gCamp, 'warrior', zx + 70, zy, null, rng);
  dungeonGob.inDungeonId = 'dg_1';
  world.agents.push(dungeonGob);

  const dungeonMon = createMonsterEntity('mon_dg_1', 'skeleton', zx + 80, zy, 'dg_1', rng);
  world.monsters.push(dungeonMon);

  const quest = makeZoneQuest(world, zx, zy);
  assert.deepEqual(getDangerZoneHostiles(world, quest), []);
});

test('v0.41.2b-4: zona já limpa paga recompensa padrão 1x após chegada (<=120px) e remove dangerZone; recuo não paga', () => {
  const world = createWorldState(41254, 'winding_river');
  clearMapWater(world);
  const rng = createRng(41254);
  const zx = 1600;
  const zy = 1200;
  world.monsters = [];
  world.agents = world.agents.filter((a) => a.species === 'human');

  const quest = makeZoneQuest(world, zx, zy, { zoneId: 'dz_clear_me', tier: 2 });
  world.dangerZones = [
    {
      id: 'dz_clear_me',
      x: zx,
      y: zy,
      radius: DANGER_ZONE_RADIUS,
      expiresDay: world.time.totalDays + 3,
      threatTier: 2,
      hits: 2,
    },
    {
      id: 'dz_other',
      x: zx + 900,
      y: zy,
      radius: DANGER_ZONE_RADIUS,
      expiresDay: world.time.totalDays + 3,
      threatTier: 1,
      hits: 1,
    },
  ];

  // Ainda fora de 120px (135px): não conclui
  const { heroes, party, guildParty } = setupPartyWithQuest(world, quest, zx + 135, zy, 'executing');
  heroes[1].x = zx + 135;
  heroes[1].y = zy;
  const coinsBefore = heroes[0].coins;
  const xpBefore = heroes[0].xp ?? 0;

  stepAdventurerParties(world, 0.05, rng);
  assert.equal(quest.status, 'active');

  // Entra dentro de 120px -> conclui e paga uma única vez + remove dz_clear_me
  heroes[0].x = zx + 100;
  heroes[1].x = zx + 100;
  stepAdventurerParties(world, 0.1, rng);
  assert.equal(quest.status, 'completed');
  assert.equal(party.state, 'returning');
  assert.equal(guildParty.fame, 1);
  assert.equal(guildParty.questsCompleted, 1);
  assert.equal(heroes[0].coins, coinsBefore + Math.round(quest.rewardCoins / 2));
  assert.ok((heroes[0].xp ?? 0) > xpBefore);
  assert.deepEqual(
    world.dangerZones.map((z) => z.id),
    ['dz_other']
  );

  // Idempotência: novo passo não paga novamente
  const coinsAfterFirst = heroes[0].coins;
  stepAdventurerParties(world, 0.1, rng);
  assert.equal(heroes[0].coins, coinsAfterFirst);

  // Recuo por baixa/fome não paga nada
  const world2 = createWorldState(41255, 'winding_river');
  clearMapWater(world2);
  world2.monsters = [];
  world2.agents = world2.agents.filter((a) => a.species === 'human');
  const quest2 = makeZoneQuest(world2, zx, zy);
  const setup2 = setupPartyWithQuest(world2, quest2, zx, zy, 'executing');
  setup2.heroes[0].needs.health = 10; // força recuo coletivo
  setup2.heroes[0].hp = 10;
  const retreatCoins = setup2.heroes[0].coins;
  const retreatCoins1 = setup2.heroes[1].coins;
  stepAdventurerParties(world2, 0.1, rng);
  assert.equal(setup2.party.state, 'retreating');
  assert.equal(quest2.status, 'open');
  assert.equal(setup2.heroes[0].coins, retreatCoins);
  assert.equal(setup2.heroes[1].coins, retreatCoins1);
  assert.equal(setup2.guildParty.fame, 0);
});

test('v0.41.2b-5: retrocompat save/load para contratos dz_* legados (aberto e ativo) e novos, mantendo dangerZones = 0 bytes', () => {
  const world = createWorldState(41256, 'winding_river');
  clearMapWater(world);
  const v = world.villages[0];
  addCompletedGuild(world, v.id);
  const dry = findDryPoint(world);
  world.dangerZones = [];

  // Novo contrato criado por recordDangerZone recebe targetEntityKind: 'zone' e targetZoneId
  recordDangerZone(world, dry.x, dry.y, 2);
  recordDangerZone(world, dry.x, dry.y, 2);
  const generated = (world.guildQuests ?? []).find((q) => q.title === 'Limpar área de extração');
  assert.ok(generated);
  assert.equal(generated.targetEntityKind, 'zone');
  assert.equal(generated.targetZoneId, generated.targetId);
  assert.equal(isDangerZoneHuntQuest(generated), true);

  // Contrato legado aberto + contrato legado ativo (sem targetEntityKind nem targetZoneId)
  const legacyOpen = makeZoneQuest(world, dry.x + 300, dry.y, { legacy: true, zoneId: 'dz_leg_open' });
  const legacyActive = makeZoneQuest(world, dry.x + 600, dry.y, { legacy: true, zoneId: 'dz_leg_active' });
  legacyActive.status = 'active';
  world.guildQuests = [generated, legacyOpen, legacyActive];

  const serialized = serializeWorldSave(world);
  assert.equal(serialized.json.includes('"dangerZones"'), false, 'dangerZones deve ocupar 0 bytes no save');
  const envelope = JSON.parse(serialized.json) as { saveVersion: number };
  assert.equal(envelope.saveVersion, SAVE_VERSION);

  const loaded = parseWorldSaveJson(serialized.json);
  assert.equal(loaded.ok, true);
  if (!loaded.ok) return;
  const loadedWorld = loaded.envelope.world;
  assert.deepEqual(loadedWorld.dangerZones, []);

  const loadedNew = loadedWorld.guildQuests!.find((q) => q.id === generated.id)!;
  const loadedLegacyOpen = loadedWorld.guildQuests!.find((q) => q.id === legacyOpen.id)!;
  const loadedLegacyActive = loadedWorld.guildQuests!.find((q) => q.id === legacyActive.id)!;

  assert.equal(loadedNew.targetEntityKind, 'zone');
  assert.equal(loadedNew.targetZoneId, generated.targetId);
  assert.equal(isDangerZoneHuntQuest(loadedLegacyOpen), true);
  assert.equal(isDangerZoneHuntQuest(loadedLegacyActive), true);
  assert.equal(resolveGuildQuestTarget(loadedWorld, loadedLegacyOpen).status, 'alive');
  assert.equal(resolveGuildQuestTarget(loadedWorld, loadedLegacyActive).status, 'alive');
});

test('v0.41.2b-6: regressão — caças individuais e contratos Rank S permanecem inalterados', () => {
  const world = createWorldState(41257, 'winding_river');
  const monsterHunt: GuildQuest = {
    id: 'q_ind_mon',
    kind: 'hunt',
    title: 'Caçar Lobo',
    dangerTier: 1,
    targetX: 500,
    targetY: 500,
    targetId: 'nao_existe_mon',
    rewardCoins: 10,
    rewardXp: 20,
    createdDay: 1,
    expiresDay: 5,
    status: 'active',
  };
  const rankSHunt: GuildQuest = {
    ...monsterHunt,
    id: 'q_rank_s',
    questRank: 'S',
    dangerTier: 4,
    targetId: 'boss_inexistente',
  };
  assert.equal(isDangerZoneHuntQuest(monsterHunt), false);
  assert.equal(isDangerZoneHuntQuest(rankSHunt), false);
  assert.equal(resolveGuildQuestTarget(world, monsterHunt).status, 'missing');
  assert.equal(resolveGuildQuestTarget(world, rankSHunt).status, 'missing');
});

test('v0.41.2b-7: handleSelectWorldEvent bloqueia Nêmesis oculto ANTES de clearTargetingState', () => {
  const world = createWorldState(41258, 'winding_river');
  const rng = createRng(41258);
  const gCamp = makeFakeGoblinCamp(world, 1200, 1200);
  const hiddenNem = createGoblinAgent(world, gCamp, 'warrior', 1200, 1200, null, rng);
  hiddenNem.nemesis = {
    epithet: 'o Oculto',
    rank: 2,
    notoriety: 4,
    strength: 'bloodthirsty',
    weakness: 'exposed_flank',
    promotedDay: world.time.totalDays,
    killsCount: 1,
    guildEncountersSurvived: 1,
    deeds: [],
    cheatedDeathUsed: true,
    hiddenUntilDay: world.time.totalDays + 5,
  };
  world.agents.push(hiddenNem);

  const event: WorldEvent = {
    id: 'ev_hidden_nem',
    day: world.time.totalDays,
    year: world.time.year,
    season: world.time.season,
    type: 'raid',
    message: 'Evento oculto',
    target: { agentId: hiddenNem.id, x: hiddenNem.x, y: hiddenNem.y },
  };
  assert.equal(isWorldEventHiddenNemesis(world, event), true);

  const appSrc = fs.readFileSync('src/App.tsx', 'utf8');
  const fnStart = appSrc.indexOf('const handleSelectWorldEvent = useCallback(');
  assert.ok(fnStart >= 0, 'handleSelectWorldEvent deve existir em src/App.tsx');
  const fnBody = appSrc.slice(fnStart, fnStart + 600);
  const guardIdx = fnBody.indexOf('isWorldEventHiddenNemesis(world, event)');
  const clearIdx = fnBody.indexOf('clearTargetingState()');
  assert.ok(guardIdx > 0 && clearIdx > 0, 'ambos guard e clearTargetingState devem existir');
  assert.ok(
    guardIdx < clearIdx,
    'isWorldEventHiddenNemesis deve rodar ANTES de clearTargetingState para preservar poder divino/seleção/seguir/câmera'
  );
});

test('v0.41.2b-8: rio sem ponte em dz_* aciona recuo seguro do watchdog e reabre contrato sem pagar nem avançar dias', () => {
  const rng = createRng(41259);
  for (const kind of ['monster', 'goblin'] as const) {
    const world = createWorldState(41259, 'winding_river');
    clearMapWater(world);
    const zx = 1600;
    const zy = 1200;
    // Rio vertical largo sem travessia cortando exatamente o centro da zona
    world.map.riverOrientation = 'vertical';
    world.map.river = [
      { x: zx, y: zy - 600, width: 110 },
      { x: zx, y: zy, width: 110 },
      { x: zx, y: zy + 600, width: 110 },
    ];
    world.map.bridge = { x: zx, y: zy, width: 130, height: 70, angle: 0, enabled: false };
    world.dangerZones = [];
    world.monsters = [];
    world.agents = world.agents.filter((a) => a.species === 'human');

    const quest = makeZoneQuest(world, zx, zy);
    const { heroes, party, guildParty } = setupPartyWithQuest(world, quest, zx - 105, zy, 'executing');
    heroes[1].x = zx - 125;
    heroes[1].y = zy;
    const startCoins = heroes[0].coins;
    const startXp = heroes[0].xp ?? 0;
    const startDay = world.time.totalDays;

    if (kind === 'monster') {
      const wolf = createMonsterEntity('mon_across', 'wolf', zx + 140, zy, null, rng);
      wolf.hp = 250;
      wolf.maxHp = 250;
      world.monsters = [wolf];
    } else {
      const gCamp = makeFakeGoblinCamp(world, zx + 140, zy);
      const gob = createGoblinAgent(world, gCamp, 'warrior', zx + 140, zy, null, rng);
      gob.hp = 250;
      gob.maxHp = 250;
      world.agents.push(gob);
    }

    // Simula até 90s (muito abaixo de 1 dia = 150s) sem avançar dias
    let retreatSec = -1;
    const dt = 0.25;
    for (let s = dt; s <= 90; s += dt) {
      stepAdventurerParties(world, dt, rng);
      if (party.state === 'returning') {
        retreatSec = s;
        break;
      }
    }

    assert.ok(retreatSec > 0 && retreatSec <= 90, `${kind}: watchdog deve recuar em <=90s (foi ${retreatSec}s)`);
    assert.equal(world.time.totalDays, startDay, `${kind}: não pode esperar virada de dia`);
    assert.equal(quest.status, 'open', `${kind}: contrato deve voltar a 'open'`);
    assert.equal(quest.assignedPartyId, null, `${kind}: assignedPartyId deve ser limpo`);
    assert.equal(party.retreatReason, 'rota obstruída — retorno seguro');
    assert.equal(guildParty.fame, 0, `${kind}: recuo não paga Fama`);
    assert.equal(guildParty.defeatMarks ?? 0, 0, `${kind}: rota obstruída não conta derrota de combate`);
    assert.equal(heroes[0].coins, startCoins, `${kind}: recuo não paga moedas`);
    assert.equal(heroes[0].xp ?? 0, startXp, `${kind}: recuo não paga XP`);
  }
});

test('v0.41.2b-9: ponte ativa e combate real em alcance não disparam falso positivo no watchdog de dz_*', () => {
  const rng = createRng(41260);

  // Parte A: Rio vertical COM ponte ativa a 220px ao norte -> grupo cruza, abate o hostil e conclui o contrato
  const worldBridge = createWorldState(41260, 'winding_river');
  clearMapWater(worldBridge);
  const zx = 1600;
  const zy = 1200;
  worldBridge.map.riverOrientation = 'vertical';
  worldBridge.map.river = [
    { x: zx, y: zy - 600, width: 96 },
    { x: zx, y: zy, width: 96 },
    { x: zx, y: zy + 600, width: 96 },
  ];
  worldBridge.map.bridge = { x: zx, y: zy - 220, width: 120, height: 84, angle: 0, enabled: true };
  worldBridge.dangerZones = [];
  worldBridge.monsters = [];
  worldBridge.agents = worldBridge.agents.filter((a) => a.species === 'human');

  const questA = makeZoneQuest(worldBridge, zx, zy);
  const setupA = setupPartyWithQuest(worldBridge, questA, zx - 105, zy, 'executing');
  setupA.heroes[1].x = zx - 125;
  setupA.heroes[1].y = zy;
  setupA.heroes[0].stats.vig = 10;
  setupA.heroes[0].stats.agi = 10;
  setupA.heroes[1].stats.vig = 10;
  setupA.heroes[1].stats.agi = 10;

  const acrossWolf = createMonsterEntity('mon_bridge', 'wolf', zx + 115, zy, null, rng);
  acrossWolf.hp = 1;
  acrossWolf.maxHp = 1;
  worldBridge.monsters = [acrossWolf];

  let crossedAndCompleted = false;
  for (let i = 0; i < 240; i++) {
    stepAdventurerParties(worldBridge, 0.25, rng);
    if (questA.status === 'completed') {
      crossedAndCompleted = true;
      break;
    }
    if (setupA.party.state === 'returning' && questA.status === 'open') {
      break;
    }
  }
  assert.equal(acrossWolf.hp <= 0 || acrossWolf.state === 'dead', true, 'grupo deve cruzar a ponte e abater o lobo');
  assert.equal(crossedAndCompleted, true, 'ponte ativa deve concluir o contrato sem falso positivo de watchdog');
  assert.equal(setupA.guildParty.fame, 1);

  // Parte B: Combate corpo a corpo prolongado (80s > janela de 71s) em alcance NÃO dispara watchdog
  const worldCombat = createWorldState(41261, 'winding_river');
  clearMapWater(worldCombat);
  worldCombat.monsters = [];
  worldCombat.agents = worldCombat.agents.filter((a) => a.species === 'human');

  const questB = makeZoneQuest(worldCombat, zx, zy);
  const setupB = setupPartyWithQuest(worldCombat, questB, zx, zy, 'executing');
  setupB.heroes[1].x = zx;
  setupB.heroes[1].y = zy;

  const tankWolf = createMonsterEntity('mon_tank', 'wolf', zx + 28, zy, null, rng);
  tankWolf.hp = 50000;
  tankWolf.maxHp = 50000;
  worldCombat.monsters = [tankWolf];

  for (let i = 0; i < 320; i++) {
    stepAdventurerParties(worldCombat, 0.25, rng);
  }
  assert.equal(questB.status, 'active', 'combate prolongado em alcance não pode reabrir contrato');
  assert.equal(setupB.party.state, 'executing', 'combate prolongado em alcance não pode disparar recuo');
});

