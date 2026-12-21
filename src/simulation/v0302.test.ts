import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import {
  clearThoughtThrottleForTests,
  computeLiveThought,
  updateAgentDialogue,
} from './dialogue';
import {
  applyProtagonistDiaryRefinement,
  findNextProtagonistDiaryCandidate,
  PROTAGONIST_DIARY_MAX_LENGTH,
  resetProtagonistDiaryCooldownForTests,
  sanitizeProtagonistDiaryText,
} from '../services/chatterService';
import { setWorldRules } from './worldRules';
import {
  buildWorldSaveEnvelope,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import { computeZoomAudioTargets } from '../audio/soundEngine';
import {
  evaluateFollowLifeStatus,
  getFollowLifeCandidates,
  isEligibleFollowLifeAgent,
  pickNextFollowLifeTarget,
} from './followLife';
import type { DiaryEntry } from '../types/world';

test('v0.30.2-1: computeLiveThought cobre hierarquia humana, protege mentalBreak/defending e nao consome RNG global', () => {
  const world = createWorldState(30201);
  const agent = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  clearThoughtThrottleForTests(agent);
  const seedBefore = world.seed;
  const noopRng = () => 0.5;

  // 1) Defending preserva obrigatoriamente a substring "defender" em qualquer bucket temporal
  agent.action = 'defending';
  agent.needs.hunger = 10;
  agent.needs.energy = 90;
  agent.needs.health = 95;
  agent.mentalBreak = null;
  for (let b = 0; b < 6; b++) {
    world.elapsedRealSeconds = b * 15;
    const t = computeLiveThought(agent, world);
    assert.ok(
      t.toLowerCase().includes('defender'),
      `Esperava substring "defender" no bucket ${b}, veio: "${t}"`,
    );
  }

  // 2) mentalBreak nao eh sobrescrito por humor normal e aparece com prioridade maxima
  agent.action = 'wandering';
  agent.mentalBreak = { kind: 'daze_wander', remainingSec: 40 };
  const dazeThought = computeLiveThought(agent, world);
  assert.ok(
    dazeThought.toLowerCase().includes('mente') || dazeThought.toLowerCase().includes('rumo'),
    `Pensamento de daze_wander inesperado: "${dazeThought}"`,
  );
  agent.mentalBreak = { kind: 'hide_in_room', remainingSec: 40 };
  const hideThought = computeLiveThought(agent, world);
  assert.ok(
    hideThought.toLowerCase().includes('silêncio') || hideThought.toLowerCase().includes('canto'),
    `Pensamento de hide_in_room inesperado: "${hideThought}"`,
  );
  agent.mentalBreak = null;

  // 3) Milagre recente em world.miracleMemories distingue Devoto vs Cauteloso/Curioso
  world.miracleMemories = [
    {
      k: 'fertile_rain',
      x: agent.x,
      y: agent.y,
      day: world.time.totalDays,
      positive: true,
    },
  ];
  agent.acquiredTraits = ['Devoto'];
  const devoutThought = computeLiveThought(agent, world);
  assert.ok(
    devoutThought.toLowerCase().includes('céus') || devoutThought.toLowerCase().includes('gratidão'),
    `Pensamento devoto inesperado: "${devoutThought}"`,
  );
  agent.acquiredTraits = [];
  agent.personality = 'Curioso';
  const skepticalThought = computeLiveThought(agent, world);
  assert.ok(
    skepticalThought.toLowerCase().includes('milagre') || skepticalThought.toLowerCase().includes('vento'),
    `Pensamento cetico inesperado: "${skepticalThought}"`,
  );
  world.miracleMemories = [];

  // 4) Meta pessoal + estabilidade por bucket temporal (mover x nao gera flicker) + throttle + pureza
  world.elapsedRealSeconds = 42;
  agent.lifeGoal = { k: 'build_home' };
  const goalThought = computeLiveThought(agent, world);
  assert.ok(
    goalThought.toLowerCase().includes('lar'),
    `Pensamento de meta pessoal inesperado: "${goalThought}"`,
  );
  agent.lifeGoal = undefined;

  const t1 = computeLiveThought(agent, world);
  agent.x += 137.5;
  const t2 = computeLiveThought(agent, world);
  assert.equal(t1, t2, 'Mover agent.x dentro do mesmo bucket temporal nao pode causar flicker');

  // Throttle em updateAgentDialogue segura por 2s mas invalida imediatamente ao mudar action
  updateAgentDialogue(agent, world, 0.016, noopRng);
  const heldThought = agent.thought;
  agent.action = 'defending';
  updateAgentDialogue(agent, world, 0.016, noopRng);
  assert.notEqual(agent.thought, heldThought);
  assert.ok(agent.thought.toLowerCase().includes('defender'));

  assert.equal(world.seed, seedBefore, 'computeLiveThought nao pode mutar o seed global');
});

test('v0.30.2-2: elegibilidade, sanitizacao e aplicacao in-place do Diario IA dos Protagonistas', () => {
  resetProtagonistDiaryCooldownForTests();
  const world = createWorldState(30202);
  world.time.totalDays = 12;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const prot = humans[0];
  const regular = humans[1];
  prot.isProtagonist = true;
  world.protagonistIds = [prot.id];
  regular.isProtagonist = false;

  const makeEntry = (overrides: Partial<DiaryEntry>): DiaryEntry => ({
    id: overrides.id ?? 'd-test',
    year: 1,
    season: 'Primavera',
    day: 12,
    text: overrides.text ?? 'Texto base determinístico do marco.',
    category: overrides.category ?? 'milestone',
    ...overrides,
  });

  // Nao-protagonista nunca e selecionado
  regular.diary = [makeEntry({ id: 'd-reg', day: 12, category: 'milestone' })];
  // Protagonista com entrada antiga (>2 dias) e categoria inelegivel ("social")
  prot.diary = [
    makeEntry({ id: 'd-old', day: 8, category: 'milestone' }),
    makeEntry({ id: 'd-social', day: 12, category: 'social' }),
  ];
  const attempted = new Set<string>();
  assert.equal(findNextProtagonistDiaryCandidate(world, attempted), null);

  // Adiciona entrada elegivel recente ("birth")
  const eligibleEntry = makeEntry({ id: 'd-birth', day: 11, category: 'birth' });
  prot.diary.unshift(eligibleEntry);
  const found = findNextProtagonistDiaryCandidate(world, attempted);
  assert.ok(found);
  assert.equal(found.agent.id, prot.id);
  assert.equal(found.entry.id, 'd-birth');

  // Respeita aiChatterEnabled === false via setWorldRules
  setWorldRules(world, { aiChatterEnabled: false });
  assert.equal(findNextProtagonistDiaryCandidate(world, attempted), null);
  setWorldRules(world, { aiChatterEnabled: true });

  // Sanitizacao limita a <= 140 chars e limpa aspas/quebras
  const longRaw = `  "Hoje ${'a'.repeat(180)}\ncom quebra"  `;
  const sanitized = sanitizeProtagonistDiaryText(longRaw);
  assert.ok(sanitized.length >= 12);
  assert.ok(sanitized.length <= PROTAGONIST_DIARY_MAX_LENGTH);
  assert.ok(!sanitized.includes('\n'));
  assert.ok(!sanitized.startsWith('"'));

  // Aplicacao in-place preserva tamanho do diario e marca aiRefined: true
  const lenBefore = prot.diary.length;
  const ok = applyProtagonistDiaryRefinement(
    prot,
    'd-birth',
    'Segurei meu filho sob a fogueira da vila e senti o vale inteiro sorrir.',
  );
  assert.equal(ok, true);
  assert.equal(prot.diary.length, lenBefore, 'Refinamento nao pode duplicar nem aumentar o diario');
  assert.equal(prot.diary[0].aiRefined, true);
  assert.ok(prot.diary[0].text.includes('Segurei meu filho'));

  // Entrada ja refinada nao eh mais selecionada
  assert.equal(findNextProtagonistDiaryCandidate(world, attempted), null);
});

test('v0.30.2-3: saveManager preserva aiRefined esparso e mantem limites de poda do diario', () => {
  const world = createWorldState(30203);
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const aliveProt = humans[0];
  const deadRegular = humans[1];
  const deadProt = humans[2];

  aliveProt.isProtagonist = true;
  deadProt.isProtagonist = true;
  deadProt.alive = false;
  deadRegular.isProtagonist = false;
  deadRegular.alive = false;
  world.protagonistIds = [aliveProt.id, deadProt.id];

  aliveProt.diary = [
    {
      id: 'd-ref',
      year: 1,
      season: 'Primavera',
      day: 3,
      text: 'Lembro da primeira colheita sob o sol dourado.',
      category: 'milestone',
      aiRefined: true,
    },
    {
      id: 'd-plain',
      year: 1,
      season: 'Primavera',
      day: 2,
      text: 'Ajudei a erguer a fogueira.',
      category: 'social',
    },
  ];

  const makeMany = (prefix: string, count: number): DiaryEntry[] =>
    Array.from({ length: count }, (_, i) => ({
      id: `${prefix}-${i}`,
      year: 1,
      season: 'Primavera',
      day: i + 1,
      text: `Entrada ${i}`,
      category: 'social' as const,
      ...(i === 0 ? { aiRefined: true } : {}),
    }));

  deadRegular.diary = makeMany('reg', 12);
  deadProt.diary = makeMany('prot', 12);

  // 1) Save padrao preserva aiRefined esparso
  const { json } = serializeWorldSave(world, null);
  const parsed = parseWorldSaveJson(json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;

  const restoredAlive = parsed.envelope.world.agents.find((a) => a.id === aliveProt.id)!;
  assert.equal(restoredAlive.diary[0].aiRefined, true);
  assert.equal(
    'aiRefined' in restoredAlive.diary[1],
    false,
    'aiRefined deve ser esparso (omitido quando nao refinado)',
  );

  // 2) Save compacto preserva poda de 4 entradas para mortos comuns e diario completo para memorial de protagonista
  const compactEnvelope = buildWorldSaveEnvelope(world, null, undefined, true);
  const parsedCompact = parseWorldSaveJson(JSON.stringify(compactEnvelope));
  assert.equal(parsedCompact.ok, true);
  if (!parsedCompact.ok) return;

  const restoredDeadReg = parsedCompact.envelope.world.agents.find((a) => a.id === deadRegular.id)!;
  const restoredDeadProt = parsedCompact.envelope.world.agents.find((a) => a.id === deadProt.id)!;

  assert.equal(
    restoredDeadReg.diary.length,
    4,
    'Morto nao-protagonista deve continuar podado em 4 entradas no modo compacto',
  );
  assert.equal(
    restoredDeadProt.diary.length,
    12,
    'Memorial de protagonista morto deve continuar preservando diario completo',
  );
  assert.equal(restoredDeadProt.diary[0].aiRefined, true);
});

test('v0.30.2-4: computeZoomAudioTargets modula filtro, fogueira, clima e silencio em pausa/background', () => {
  const wideCalm = computeZoomAudioTargets({
    zoom: 0.7,
    hasCampfire: true,
    campfireDistancePx: 80,
    weather: 'none',
    isPlaying: true,
    muted: false,
    backgroundPaused: false,
  });
  const closeCalm = computeZoomAudioTargets({
    zoom: 2.5,
    hasCampfire: true,
    campfireDistancePx: 80,
    weather: 'none',
    isPlaying: true,
    muted: false,
    backgroundPaused: false,
  });
  const closeFarCampfire = computeZoomAudioTargets({
    zoom: 2.5,
    hasCampfire: true,
    campfireDistancePx: 900,
    weather: 'none',
    isPlaying: true,
    muted: false,
    backgroundPaused: false,
  });

  // Close-up abre filtro lowpass e aproxima fogueira; zoom aberto abafa e destaca brisa
  assert.ok(closeCalm.masterLowpassHz > wideCalm.masterLowpassHz);
  assert.ok(closeCalm.fireGain > wideCalm.fireGain);
  assert.ok(closeCalm.fireGain > closeFarCampfire.fireGain);
  assert.equal(closeFarCampfire.fireGain, 0);
  assert.ok(wideCalm.weatherGain > closeCalm.weatherGain);
  assert.ok(closeCalm.sfxScale > wideCalm.sfxScale);

  // Clima: tempestade > chuva > calmo
  const rain = computeZoomAudioTargets({
    zoom: 1.5,
    hasCampfire: false,
    campfireDistancePx: 500,
    weather: 'rain',
    isPlaying: true,
    muted: false,
    backgroundPaused: false,
  });
  const storm = computeZoomAudioTargets({
    zoom: 1.5,
    hasCampfire: false,
    campfireDistancePx: 500,
    weather: 'storm',
    isPlaying: true,
    muted: false,
    backgroundPaused: false,
  });
  assert.ok(storm.weatherGain > rain.weatherGain);
  assert.ok(rain.weatherGain > closeCalm.weatherGain);

  // Silencio total quando pausado, mutado ou aba em background
  for (const flags of [
    { isPlaying: false, muted: false, backgroundPaused: false },
    { isPlaying: true, muted: true, backgroundPaused: false },
    { isPlaying: true, muted: false, backgroundPaused: true },
  ]) {
    const silent = computeZoomAudioTargets({
      zoom: 2.4,
      hasCampfire: true,
      campfireDistancePx: 20,
      weather: 'storm',
      ...flags,
    });
    assert.equal(silent.fireGain, 0);
    assert.equal(silent.weatherGain, 0);
  }
});

test('v0.30.2-5: followLife prioriza protagonistas, ignora inelegiveis e detecta saida por morte ou dungeon', () => {
  const world = createWorldState(30205);
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  assert.ok(humans.length >= 4);

  const prot = humans[2];
  const dungeonHero = humans[1];
  const deadHero = humans[0];
  prot.isProtagonist = true;
  world.protagonistIds = [prot.id];

  dungeonHero.inDungeonId = 'dungeon-1';
  deadHero.alive = false;

  world.dungeonRuns = [
    {
      id: 'run-42',
      dungeonId: 'dungeon-1',
      theme: 'cursed_crypt',
      villageId: dungeonHero.villageId,
      guildPartyId: 'party-1',
      memberIds: [dungeonHero.id],
      floor: 1,
      startFloor: 1,
      roomIndex: 0,
      totalRooms: 4,
      seed: 1234,
      phase: 'combat',
      phaseTimerSec: 0,
      startedDay: 1,
      blockLoot: { coins: 0, materials: {}, rarityBoost: 0 },
      securedLoot: { coins: 0, materials: {}, items: [] },
    },
  ];

  // Elegibilidade estrita
  assert.equal(isEligibleFollowLifeAgent(prot), true);
  assert.equal(isEligibleFollowLifeAgent(dungeonHero), false);
  assert.equal(isEligibleFollowLifeAgent(deadHero), false);

  // Protagonista aparece primeiro na lista e Trocar alterna apenas entre elegiveis
  const candidates = getFollowLifeCandidates(world, prot.villageId);
  assert.equal(candidates[0].id, prot.id);
  assert.ok(!candidates.some((c) => c.id === dungeonHero.id || c.id === deadHero.id));

  const next = pickNextFollowLifeTarget(world, prot.id, 1);
  assert.ok(next !== null);
  assert.notEqual(next.id, prot.id);
  assert.equal(isEligibleFollowLifeAgent(next), true);

  // Avaliacao de status detecta ativo, morte e entrada em dungeon com dungeonRunId
  const stActive = evaluateFollowLifeStatus(world, prot.id);
  assert.equal(stActive.active, true);
  assert.equal(stActive.agent?.id, prot.id);

  const stDead = evaluateFollowLifeStatus(world, deadHero.id);
  assert.equal(stDead.active, false);
  assert.equal(stDead.reason, 'dead');

  const stDungeon = evaluateFollowLifeStatus(world, dungeonHero.id);
  assert.equal(stDungeon.active, false);
  assert.equal(stDungeon.reason, 'entered_dungeon');
  assert.equal(stDungeon.dungeonRunId, 'run-42');
});
