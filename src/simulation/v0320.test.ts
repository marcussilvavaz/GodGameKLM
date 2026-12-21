import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createWorldState, stepWorld } from './engine';
import { LAZY_SPRITE_FALLBACK_PATHS } from '../render/spriteAssets';
import {
  applyPrayerReply,
  buildOfflinePrayerReply,
  getPrayerFaithRewardMultiplier,
  MAX_PENDING_PRAYERS,
  maybeGeneratePrayerDaily,
  pruneExpiredPrayers,
} from './prayers';
import { createInitialFog, isWorldPointExplored } from './fogOfWar';
import {
  buildWorldSaveEnvelope,
  parseWorldSaveJson,
  sanitizeWorldForSave,
} from '../storage/saveManager';
import type { Agent, PrayerRequest, Village } from '../types/world';

function cloneSampleHuman(
  base: Agent,
  overrides: Partial<Agent> & { id: string; name: string; villageId: string }
): Agent {
  return {
    ...base,
    stats: { ...base.stats },
    needs: { ...base.needs },
    appearance: { ...base.appearance },
    traits: [...base.traits],
    innateTraits: [...base.innateTraits],
    acquiredTraits: [...base.acquiredTraits],
    diary: [],
    relationships: {},
    childrenIds: [],
    ...overrides,
  };
}

test('v0.32.0: fila de orações respeita teto 2, multi-raça, elegibilidade e não consome RNG global', () => {
  const world = createWorldState(3201, undefined, 'classic', { mapSize: '5x5' });
  world.time.totalDays = 10;

  const baseHuman = world.agents.find(
    (a) => a.alive && a.species === 'human' && a.lifeStage === 'adult'
  );
  assert.ok(baseHuman);

  // Adiciona vilas élfica, anã e orc com moradores vivos na superfície
  const extraVillages: Village[] = [
    {
      ...world.villages[0],
      id: 'vil_elf',
      name: 'Folhalva',
      race: 'elf',
      centerX: 1200,
      centerY: 1200,
      food: 22,
    },
    {
      ...world.villages[0],
      id: 'vil_dwarf',
      name: 'Pedrafunda',
      race: 'dwarf',
      centerX: 6000,
      centerY: 1200,
      food: 22,
    },
    {
      ...world.villages[0],
      id: 'vil_orc',
      name: 'Presabrava',
      race: 'orc',
      centerX: 6000,
      centerY: 3600,
      food: 22,
    },
  ];
  world.villages.push(...extraVillages);

  const elfAgent = cloneSampleHuman(baseHuman, {
    id: 'ag_elf_1',
    name: 'Lirien',
    villageId: 'vil_elf',
    race: 'elf',
    acquiredTraits: ['Devoto'],
    x: 1200,
    y: 1200,
  });
  const dwarfAgent = cloneSampleHuman(baseHuman, {
    id: 'ag_dwarf_1',
    name: 'Thorek',
    villageId: 'vil_dwarf',
    race: 'dwarf',
    condition: { kind: 'wound_severe', severity: 45, daysLeft: 2 },
    x: 6000,
    y: 1200,
  });
  const orcAgent = cloneSampleHuman(baseHuman, {
    id: 'ag_orc_1',
    name: 'Grommash',
    villageId: 'vil_orc',
    race: 'orc',
    acquiredTraits: ['Luto'],
    x: 6000,
    y: 3600,
  });
  // Agentes inelegíveis (em dungeon, cativo e morto) não podem gerar oração
  const dungeonAgent = cloneSampleHuman(baseHuman, {
    id: 'ag_dungeon_1',
    name: 'Subterrâneo',
    villageId: 'vil_elf',
    race: 'elf',
    inDungeonId: 'dng_1',
    acquiredTraits: ['Luto'],
  });
  const captiveAgent = cloneSampleHuman(baseHuman, {
    id: 'ag_captive_1',
    name: 'Prisioneiro',
    villageId: 'vil_dwarf',
    race: 'dwarf',
    captiveInStructureId: 'cage_1',
    action: 'captive',
    needs: { ...baseHuman.needs, health: 10 },
  });
  world.agents.push(elfAgent, dwarfAgent, orcAgent, dungeonAgent, captiveAgent);

  // Isolamento de RNG global: duas cópias idênticas evoluem exatamente igual após gerar oração em uma delas
  const rngWorldA = createWorldState(3209, undefined, 'classic', { mapSize: '3x3' });
  const rngWorldB = createWorldState(3209, undefined, 'classic', { mapSize: '3x3' });
  rngWorldA.time.totalDays = 5;
  rngWorldB.time.totalDays = 5;
  const isoPrayer = maybeGeneratePrayerDaily(rngWorldA, { force: true });
  assert.ok(isoPrayer);
  stepWorld(rngWorldA, 0.5);
  stepWorld(rngWorldB, 0.5);
  assert.deepEqual(
    rngWorldA.agents.map((a) => ({ x: a.x, y: a.y, action: a.action })),
    rngWorldB.agents.map((a) => ({ x: a.x, y: a.y, action: a.action }))
  );

  const firstPrayer = maybeGeneratePrayerDaily(world, { force: true });

  assert.ok(firstPrayer);
  assert.notEqual(firstPrayer.agentId, 'ag_dungeon_1');
  assert.notEqual(firstPrayer.agentId, 'ag_captive_1');

  // Gera segunda oração — deve respeitar teto 2 e priorizar outra raça/vila
  world.time.totalDays = 11;
  const secondPrayer = maybeGeneratePrayerDaily(world, { force: true });
  assert.ok(secondPrayer);
  assert.equal(world.pendingPrayers?.length, MAX_PENDING_PRAYERS);
  assert.notEqual(secondPrayer.villageId, firstPrayer.villageId);

  // Terceira tentativa no dia 12 (com as 2 ainda válidas) é bloqueada pelo teto 2
  world.time.totalDays = 12;
  const thirdPrayer = maybeGeneratePrayerDaily(world, { force: true });
  assert.equal(thirdPrayer, null);
  assert.equal(world.pendingPrayers?.length, MAX_PENDING_PRAYERS);

  // Expiração natural limpa orações vencidas
  world.time.totalDays = (secondPrayer.expiresAtDay ?? 14) + 1;
  const pruned = pruneExpiredPrayers(world);
  assert.equal(pruned, MAX_PENDING_PRAYERS);
  assert.equal(world.pendingPrayers?.length, 0);
});

test('v0.32.0: persistência mantém pendingPrayers < 0,5 KB e poda órfãos/mortos/expirados no save', () => {
  const world = createWorldState(3202, undefined, 'classic', { mapSize: '5x5' });
  world.time.totalDays = 8;

  const aliveA = world.agents.find((a) => a.alive && a.species === 'human')!;
  const aliveB = world.agents.find((a) => a.alive && a.species === 'human' && a.id !== aliveA.id)!;
  const village = world.villages[0];

  const prayerA: PrayerRequest = {
    id: 'pry_8_101',
    agentId: aliveA.id,
    agentName: aliveA.name,
    villageId: village.id,
    villageName: village.name,
    race: 'human',
    contextKind: 'grief',
    promptText: 'Dai paz a quem partiu e alento ao coração dos que ficam no vale.',
    createdDay: 8,
    expiresAtDay: 10,
  };
  const prayerB: PrayerRequest = {
    id: 'pry_8_202',
    agentId: aliveB.id,
    agentName: aliveB.name,
    villageId: village.id,
    villageName: village.name,
    race: 'human',
    contextKind: 'famine_winter',
    promptText: 'O frio aperta e os celeiros baixam. Sustentai nossa aldeia!',
    createdDay: 8,
    expiresAtDay: 10,
  };
  world.pendingPrayers = [prayerA, prayerB];

  const sanitized = sanitizeWorldForSave(world);
  assert.equal(sanitized.pendingPrayers?.length, 2);
  const serializedPrayerBytes = JSON.stringify(sanitized.pendingPrayers).length;
  assert.ok(serializedPrayerBytes < 512, `Esperado < 512 bytes, obteve ${serializedPrayerBytes}`);

  // Round-trip de save válido hidrata agentName, villageName e race de volta
  const validEnvelopeJson = JSON.stringify(buildWorldSaveEnvelope(world));
  const roundTrip = parseWorldSaveJson(validEnvelopeJson);
  assert.equal(roundTrip.ok, true);
  if (roundTrip.ok) {
    assert.equal(roundTrip.envelope.world.pendingPrayers?.length, 2);
    assert.equal(roundTrip.envelope.world.pendingPrayers?.[0].agentName, aliveA.name);
    assert.equal(roundTrip.envelope.world.pendingPrayers?.[0].villageName, village.name);
  }

  // Simula envelope com 1 oração de agente morto e 1 oração de vila inexistente -> deve podar ao carregar
  const deadPrayerWorld: typeof world = {
    ...world,
    pendingPrayers: [
      { ...prayerA, agentId: 'ag_inexistente' },
      { ...prayerB, villageId: 'vil_fantasma' },
    ],
  };
  const rawEnvelope = JSON.stringify({
    ...buildWorldSaveEnvelope(world),
    world: {
      ...sanitizeWorldForSave(world),
      pendingPrayers: deadPrayerWorld.pendingPrayers,
    },
  });

  const parsed = parseWorldSaveJson(rawEnvelope);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.migrated, true);
    assert.equal(parsed.envelope.world.pendingPrayers ?? undefined, undefined);
  }
});

test('v0.32.0: fallback offline interpreta atalhos e palavras-chave PT-BR corretamente', () => {
  const samplePrayer: PrayerRequest = {
    id: 'pry_10_301',
    agentId: 'ag_1',
    agentName: 'Aldo',
    villageId: 'vil_1',
    villageName: 'Valverde',
    race: 'dwarf',
    contextKind: 'goal_doubt',
    promptText: 'Ando sem rumo certo. Que destino devo seguir?',
    createdDay: 10,
    expiresAtDay: 12,
  };

  const bless = buildOfflinePrayerReply(samplePrayer, '', 'bless');
  assert.equal(bless.effectType, 'bless_heal');

  const courage = buildOfflinePrayerReply(samplePrayer, '', 'courage');
  assert.equal(courage.effectType, 'bless_courage');

  const silence = buildOfflinePrayerReply(samplePrayer, '', 'silence');
  assert.equal(silence.effectType, 'omen');

  const forgeGuide = buildOfflinePrayerReply(samplePrayer, 'Vá para a forja e aperfeiçoe seu martelo!');
  assert.equal(forgeGuide.effectType, 'guide_goal');
  assert.equal(forgeGuide.targetGoal, 'master_craft');

  const comfort = buildOfflinePrayerReply(samplePrayer, 'Tenha paz e descanso no coração');
  assert.equal(comfort.effectType, 'comfort');
});

test('v0.32.0: applyPrayerReply aplica cura, meta, presságio (fog), fé, fala, VFX e 1 linha no diário', () => {
  const world = createWorldState(3203, undefined, 'classic', { mapSize: '5x5' });
  world.time.totalDays = 11;
  world.divineFaith = 60;

  const agent = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const village = world.villages.find((v) => v.id === agent.villageId)!;
  assert.equal(getPrayerFaithRewardMultiplier(world, village), 1);

  // 1) Cura & despertar de inconsciente
  agent.hp = 5;
  agent.maxHp = 40;
  agent.unconscious = true;
  agent.action = 'unconscious';
  agent.needs.health = 40;
  const initialDiaryLen = agent.diary.length;

  const p1: PrayerRequest = {
    id: 'pry_11_1',
    agentId: agent.id,
    agentName: agent.name,
    villageId: village.id,
    villageName: village.name,
    race: agent.race ?? 'human',
    contextKind: 'illness_wound',
    promptText: 'As forças me faltam!',
    createdDay: 11,
    expiresAtDay: 13,
  };
  world.pendingPrayers = [p1];

  const healReply = buildOfflinePrayerReply(p1, '', 'bless');
  const res1 = applyPrayerReply(world, p1.id, healReply);
  assert.equal(res1?.applied, true);
  assert.equal(agent.unconscious, false);
  assert.ok(agent.hp > 5);
  assert.ok((world.divineFaith ?? 0) > 60);
  assert.equal(agent.diary.length, initialDiaryLen + 1);
  assert.equal(agent.speech?.priority, 9);
  assert.ok(world.pendingEffects.some((e) => e.kind === 'divine_blessing'));
  assert.ok(world.pendingSounds.includes('heal'));
  assert.equal(world.pendingPrayers.length, 0);

  // 2) Guia de meta pessoal
  const p2: PrayerRequest = { ...p1, id: 'pry_11_2', contextKind: 'goal_doubt' };
  world.pendingPrayers = [p2];
  const goalReply = buildOfflinePrayerReply(p2, 'Erga uma casa firme na aldeia');
  applyPrayerReply(world, p2.id, goalReply);
  assert.equal(agent.lifeGoal?.k, 'build_home');

  // 3) Presságio revela Fog of War onde havia névoa fechada
  world.fogOfWar = createInitialFog(100, 100, 120, world.map);
  agent.x = 5200;
  agent.y = 3200;
  assert.equal(isWorldPointExplored(world.fogOfWar, agent.x, agent.y), false);

  const p3: PrayerRequest = { ...p1, id: 'pry_11_3', contextKind: 'devotion' };
  world.pendingPrayers = [p3];
  applyPrayerReply(world, p3.id, buildOfflinePrayerReply(p3, '', 'silence'));
  assert.equal(isWorldPointExplored(world.fogOfWar, agent.x, agent.y), true);
});

test('v0.32.0: sprite trade_cart está otimizado em disco e registrado em lazy sprites e manifest.json', () => {
  assert.equal(LAZY_SPRITE_FALLBACK_PATHS.trade_cart, '/sprites/trade_cart.webp');

  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as { sprites?: Record<string, string> };
  assert.equal(manifest.sprites?.trade_cart, '/sprites/trade_cart.webp');

  const webpPath = path.resolve(process.cwd(), 'public/sprites/trade_cart.webp');
  assert.equal(fs.existsSync(webpPath), true);
  assert.ok(fs.statSync(webpPath).size > 1000);
});
