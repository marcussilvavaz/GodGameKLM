import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState, pushWorldEvent } from './engine';
import { createRng } from './mapGenerator';
import {
  COMBAT_SPEECH_COOLDOWN_SEC,
  RECENT_SPEECH_RING_SIZE,
  addWorldRumor,
  buildDynamicOfflineLine,
  clearContextualSpeechCooldownForTests,
  clearRecentSpeechRingForTests,
  consumeAiDuet,
  consumeAiSoloLine,
  extractDialogueFacts,
  getRecentSpeechLines,
  interpolateDialogueTemplate,
  pruneExpiredRumors,
  recordShownSpeechLine,
  stepPendingReply,
  triggerContextualSpeech,
  triggerDuetDialogue,
  updateAgentDialogue,
  wasLineRecentlyShown,
} from './dialogue';
import {
  BANDIT_EXTORT_WINDOW_SEC,
  foundBanditCamp,
  startBanditExtortionWindow,
  stepBanditWorld,
} from './bandits';
import { updateHumanDefenseVsGoblins } from './goblins';
import { computeAgentArmorClass } from './combat';
import {
  CHATTER_MAX_LINE_LENGTH,
  extractChatterSummary,
  ingestAiChatterBatch,
  resetChatterBackoffForTests,
  shouldRequestAiChatter,
} from '../services/chatterService';
import { DEFAULT_WORLD_RULES, getWorldRules, setWorldRules } from './worldRules';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';

test('1. v0.29.0: Templates dinâmicos offline interpolam fatos reais por raça/idade sem {placeholders} crus', () => {
  const world = createWorldState(902901);
  world.time.totalDays = 18;
  world.deepestFloorByTheme = {
    spider_den: 12,
    cursed_crypt: 4,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };
  world.villages.push({
    id: 'vil_elf_neighbor',
    name: 'Bosque Prateado',
    centerX: 1200,
    centerY: 1200,
    food: 40,
    wood: 40,
    pelts: 0,
    nextHouseNumber: 1,
    race: 'elf',
  });

  const humanHero = world.agents.find((a) => a.species === 'human' && a.alive)!;
  humanHero.name = 'Aldric';
  humanHero.isProtagonist = true;
  humanHero.level = 5;

  const dwarfSpeaker = world.agents.find((a) => a.species === 'human' && a.alive && a.id !== humanHero.id)!;
  dwarfSpeaker.race = 'dwarf';
  dwarfSpeaker.lifeStage = 'adult';

  const childSpeaker = world.agents.find(
    (a) => a.species === 'human' && a.alive && a.id !== humanHero.id && a.id !== dwarfSpeaker.id
  )!;
  childSpeaker.lifeStage = 'child';

  world.monsters = [
    {
      id: 'mon_test_1',
      species: 'drider',
      name: 'Drider',
      isBoss: false,
      dangerTier: 3,
      dungeonId: null,
      x: 3600,
      y: 2400,
      vx: 0,
      vy: 0,
      facing: 1,
      walkPhase: 0,
      homeX: 3600,
      homeY: 2400,
      hp: 40,
      maxHp: 40,
      armorClass: 15,
      stats: { vig: 7, agi: 6, ast: 5, cor: 6 },
      attackBonus: 5,
      damageDie: 8,
      damageBonus: 2,
      attackCooldownMax: 1.5,
      combatCooldown: 0,
      stateTimer: 0,
      targetPos: null,
      aggroTargetId: null,
      leashRadius: 180,
      state: 'idle',
      aggroRadius: 180,
      moveSpeed: 36,
      canFlee: false,
      xpReward: 40,
      minCoins: 5,
      maxCoins: 10,
      peltDrop: 0,
    } as never,
  ];

  const facts = extractDialogueFacts(world, dwarfSpeaker);
  assert.equal(facts.heroName, 'Aldric');
  assert.equal(facts.neighborVillage, 'Bosque Prateado');
  assert.equal(facts.deepestFloor, 12);
  assert.ok(facts.recentMonster.length > 0 && facts.recentMonster !== 'fera da névoa');

  const interpolated = interpolateDialogueTemplate(
    '{heroName} foi ao andar {deepestFloor} rumo a {neighborVillage} contra {recentMonster}.',
    facts
  );
  assert.ok(interpolated);
  assert.ok(interpolated.includes('Aldric'));
  assert.ok(interpolated.includes('12'));
  assert.ok(interpolated.includes('Bosque Prateado'));
  assert.equal(/\{[a-zA-Z0-9_]+\}/.test(interpolated), false);

  // Placeholder desconhecido deve falhar de forma segura
  assert.equal(interpolateDialogueTemplate('Oi {campoInexistente}!', facts), null);

  const rng = createRng(42);
  const dwarfLine = buildDynamicOfflineLine(dwarfSpeaker, world, rng);
  const childLine = buildDynamicOfflineLine(childSpeaker, world, rng);
  assert.ok(dwarfLine.length > 0 && !/\{[a-zA-Z0-9_]+\}/.test(dwarfLine));
  assert.ok(childLine.length > 0 && !/\{[a-zA-Z0-9_]+\}/.test(childLine));

  // Rumores automáticos a partir de pushWorldEvent
  pushWorldEvent(world, 'settlement', 'Elfos fundaram a vila Bosque Prateado na fronteira!');
  assert.ok((world.recentRumors ?? []).length >= 1);
  assert.equal(world.recentRumors![0].kind, 'settlement');
  addWorldRumor(world, 'boss', 'Abateram o Dragão Ancião!', { ttlDays: 2 });
  world.time.totalDays = 25;
  const pruned = pruneExpiredRumors(world);
  assert.ok(pruned >= 1);
  assert.equal((world.recentRumors ?? []).length, 0);
});

test('2. v0.29.0: Filtro anti-repetição bloqueia repetição imediata dentro da janela recente (14)', () => {
  const world = createWorldState(902902);
  clearRecentSpeechRingForTests(world);

  for (let i = 1; i <= RECENT_SPEECH_RING_SIZE; i++) {
    recordShownSpeechLine(world, `Fala única número ${i}`);
  }
  assert.equal(getRecentSpeechLines(world).length, RECENT_SPEECH_RING_SIZE);
  assert.equal(wasLineRecentlyShown(world, 'Fala única número 1'), true);
  assert.equal(wasLineRecentlyShown(world, 'Fala única número 14'), true);

  // Ao inserir mais uma fala, a mais antiga sai da janela circular
  recordShownSpeechLine(world, 'Fala única número 15');
  assert.equal(getRecentSpeechLines(world).length, RECENT_SPEECH_RING_SIZE);
  assert.equal(wasLineRecentlyShown(world, 'Fala única número 1'), false);
  assert.equal(wasLineRecentlyShown(world, 'Fala única número 15'), true);

  // buildDynamicOfflineLine evita repetir imediatamente a fala recém-exibida
  const agent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const rng = createRng(101);
  const first = buildDynamicOfflineLine(agent, world, rng);
  recordShownSpeechLine(world, first);
  const second = buildDynamicOfflineLine(agent, world, createRng(101));
  assert.notEqual(second, first);
});

test('3. v0.29.0: Mini-diálogo em dupla agenda pendingReply, dispara após ~1.8s e cancela em crise', () => {
  const world = createWorldState(902903);
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);
  const a = humans[0];
  const b = humans[1];
  a.x = 3600;
  a.y = 2400;
  b.x = 3640;
  b.y = 2405;
  a.partnerId = b.id;
  b.partnerId = a.id;
  a.speech = null;
  b.speech = null;
  a.pendingReply = null;
  b.pendingReply = null;
  world.elapsedRealSeconds = 10;

  const getSpeech = (ag: typeof a) => ag.speech;
  const getPending = (ag: typeof a) => ag.pendingReply;
  const started = triggerDuetDialogue(a, b, world, () => 0.35);
  assert.equal(started, true);
  const speechA = getSpeech(a);
  if (!speechA) assert.fail('Agente A deve falar imediatamente');
  assert.ok(speechA.text.length > 0);
  const reply1 = getPending(b);
  if (!reply1) assert.fail('Agente B deve receber pendingReply agendado');
  const delay = reply1.triggerAtSec - world.elapsedRealSeconds;
  assert.ok(delay >= 1.6 && delay <= 2.2, `Delay fora da janela esperada: ${delay}`);

  // Antes do tempo: ainda não disparou
  world.elapsedRealSeconds = 11.0;
  assert.equal(stepPendingReply(b, world, () => 0.5), false);
  assert.ok(getPending(b));
  assert.equal(getSpeech(b), null);

  // Após ~1.8s: dispara resposta de B
  world.elapsedRealSeconds = reply1.triggerAtSec + 0.05;
  assert.equal(stepPendingReply(b, world, () => 0.5), true);
  assert.equal(getPending(b), null);
  const speechB1 = getSpeech(b);
  if (!speechB1) assert.fail('Agente B deve falar após o delay');
  assert.ok(speechB1.text.length > 0);

  // Teste de cancelamento imediato em crise/combate (prioridade 9–10 prevalece)
  a.speech = null;
  b.speech = null;
  world.elapsedRealSeconds = 20;
  const started2 = triggerDuetDialogue(a, b, world, () => 0.5);
  assert.equal(started2, true);
  assert.ok(getPending(b));

  b.action = 'defending';
  updateAgentDialogue(b, world, 0.1, () => 0.5);
  assert.equal(getPending(b), null, 'pendingReply deve cancelar imediatamente ao entrar em combate');
  const speechDef = getSpeech(b);
  if (!speechDef) assert.fail('Fala de defesa deve existir');
  assert.equal(speechDef.priority, 10, 'Fala de defesa (prioridade 10) deve prevalecer');

  // Também cancela quando triggerContextualSpeech de prioridade alta (9) ocorre
  a.speech = null;
  b.action = 'wandering';
  b.speech = null;
  world.elapsedRealSeconds = 30;
  assert.equal(triggerDuetDialogue(a, b, world, () => 0.5), true);
  assert.ok(getPending(b));
  triggerContextualSpeech(b, { kind: 'boss_sighted' }, world, () => 0.5);
  assert.equal(getPending(b), null);
  const speechBoss = getSpeech(b);
  if (!speechBoss) assert.fail('Fala de boss_sighted deve existir');
  assert.equal(speechBoss.priority, 9);
});

test('4. v0.29.0: ingestAiChatterBatch sanitiza (<= 64 chars), descarta malformados e consome pool com fallback', () => {
  resetChatterBackoffForTests();
  const world = createWorldState(902904);
  world.time.totalDays = 10;

  // Payloads malformados são descartados com segurança
  assert.equal(ingestAiChatterBatch(world, null).accepted, false);
  assert.equal(ingestAiChatterBatch(world, 'texto inválido').accepted, false);
  assert.equal(ingestAiChatterBatch(world, { foo: 'bar' }).accepted, false);
  assert.equal(ingestAiChatterBatch(world, { solo: [{ text: '   ' }], duets: [] }).accepted, false);
  assert.equal(world.liveChatterPool, undefined);

  const longLine = 'A'.repeat(120);
  const res = ingestAiChatterBatch(
    world,
    {
      solo: [
        { text: longLine, category: 'campfire_story', tone: 'anao' },
        { text: 'O vento norte traz cheiro de pinho fresco!', category: 'weather', tone: 'elfo' },
        { text: 'Entrada inválida sem texto', category: 'inexistente' },
        { text: 12345, category: 'work' },
      ],
      duets: [
        { lineA: 'Viu o ferro novo na bigorna?', lineB: 'Brilha mais que sol de verão!', relationTag: 'friends' },
        { lineA: '', lineB: 'Sem linha A', relationTag: 'any' },
      ],
    },
    { provider: 'gemini', model: 'gemini-helium', milestoneKey: 'evt_1:1:10', nowMs: 1_000 }
  );

  assert.equal(res.accepted, true);
  assert.equal(res.soloAdded, 3);
  assert.equal(res.duetsAdded, 1);
  const getPool = () => world.liveChatterPool;
  const poolAfterIngest = getPool();
  if (!poolAfterIngest) assert.fail('liveChatterPool deve estar preenchido');
  assert.ok(poolAfterIngest.solo[0].text.length <= CHATTER_MAX_LINE_LENGTH);
  assert.equal(poolAfterIngest.solo[2].category, 'campfire_story');

  // Consumo prioriza tom compatível (elfo)
  const elfAgent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  elfAgent.race = 'elf';
  const pickedSolo = consumeAiSoloLine(world, elfAgent, () => 0.1);
  assert.ok(pickedSolo);
  assert.equal(pickedSolo!.tone, 'elfo');

  const pickedDuet = consumeAiDuet(world, 'friends', () => 0.1);
  assert.ok(pickedDuet);
  assert.equal(pickedDuet!.relationTag, 'friends');

  // Esgotando o pool, retorna null sem quebrar fallback offline
  assert.equal(consumeAiDuet(world, 'friends', () => 0.1), null);
  const offlineFallback = buildDynamicOfflineLine(elfAgent, world, () => 0.2);
  assert.ok(offlineFallback.length > 0 && !/\{[a-zA-Z0-9_]+\}/.test(offlineFallback));

  // shouldRequestAiChatter respeita toggle desligado e gera resumo enxuto
  const summary = extractChatterSummary(world);
  assert.equal(summary.valleyName, world.valleyName);
  assert.equal(shouldRequestAiChatter({ ...world, rules: { aiChatterEnabled: false } }, 999_999).request, false);
});

test('5. v0.29.0: worldRules + saveManager persistem aiChatterEnabled esparso sem gravar pool nem pendingReply', () => {
  const world = createWorldState(902905);
  assert.equal(DEFAULT_WORLD_RULES.aiChatterEnabled, true);
  assert.equal(getWorldRules(world).aiChatterEnabled, true);

  const agent = world.agents.find((a) => a.species === 'human' && a.alive)!;
  agent.pendingReply = {
    text: 'Resposta transitória',
    fromId: 'agt_other',
    triggerAtSec: 99,
    priority: 5,
  };
  ingestAiChatterBatch(world, {
    solo: [{ text: 'Fala transitória da IA', category: 'world_news' }],
    duets: [{ lineA: 'Oi', lineB: 'Olá', relationTag: 'any' }],
  });
  addWorldRumor(world, 'boss', 'Derrotaram o Lich nas ruínas!', { ttlDays: 3 });

  // Com valor padrão (true), `rules` não deve ser gravada no JSON
  const defaultSave = serializeWorldSave(world);
  const parsedDefault = JSON.parse(defaultSave.json) as {
    world: Record<string, unknown> & { agents: Array<Record<string, unknown>> };
  };
  assert.equal(parsedDefault.world.rules, undefined);
  assert.equal(parsedDefault.world.liveChatterPool, undefined);
  assert.equal(parsedDefault.world.agents.some((a) => 'pendingReply' in a), false);
  assert.ok(Array.isArray(parsedDefault.world.recentRumors));

  // Ao desligar aiChatterEnabled, grava apenas a chave modificada de forma esparsa
  setWorldRules(world, { aiChatterEnabled: false });
  const customSave = serializeWorldSave(world);
  const parsedCustom = JSON.parse(customSave.json) as {
    world: { rules?: Record<string, unknown>; liveChatterPool?: unknown };
  };
  assert.deepEqual(parsedCustom.world.rules, { aiChatterEnabled: false });
  assert.equal(parsedCustom.world.liveChatterPool, undefined);

  const loaded = parseWorldSaveJson(customSave.json);
  assert.equal(loaded.ok, true);
  if (loaded.ok) {
    assert.equal(getWorldRules(loaded.envelope.world).aiChatterEnabled, false);
    assert.equal(loaded.envelope.world.liveChatterPool, undefined);
    assert.equal((loaded.envelope.world.recentRumors ?? []).length, 1);
  }
});

test('6. v0.29.0c: Bandido em extorting não é atacado prematuramente e após pagamento recua em retreating sem perseguição', () => {
  const world = createWorldState(902906);
  world.time.totalDays = 20;
  world.elapsedRealSeconds = 50;

  const camp = foundBanditCamp(world, createRng(9029061));
  assert.ok(camp);
  const bandit = world.agents.find((a) => a.species === 'bandit' && a.banditCampId === camp!.id)!;
  const humans = world.agents.filter((a) => a.species === 'human' && a.alive);
  const victim = humans.find((a) => a.lifeStage === 'adult')!;
  victim.x = world.villages[0].centerX;
  victim.y = world.villages[0].centerY;
  victim.coins = 25;
  victim.partyId = null;
  victim.personality = 'Corajoso';
  victim.needs.health = 100;
  victim.isInsideHouse = false;

  // Afasta os demais humanos para testar pagamento real de pedágio
  for (const other of humans) {
    if (other.id === victim.id) continue;
    other.x = world.villages[0].centerX + 420;
    other.y = world.villages[0].centerY;
  }

  bandit.x = victim.x + 60;
  bandit.y = victim.y;
  const startHp = bandit.hp;
  startBanditExtortionWindow(world, bandit, victim, BANDIT_EXTORT_WINDOW_SEC);
  assert.equal(bandit.banditState, 'extorting');

  // Durante a janela de negociação, a defesa NÃO ataca nem entra em 'defending' contra ele
  updateHumanDefenseVsGoblins(world, 0.5, createRng(9029062));
  assert.equal(bandit.hp, startHp, 'Bandido em extorting não pode sofrer dano prematuro da defesa');
  assert.notEqual(victim.action, 'defending', 'Defensor deve aguardar negociação sem atacar');

  // Após expirar a janela, pagamento transfere moedas e bandido passa imediatamente a 'retreating'
  world.elapsedRealSeconds = 50 + BANDIT_EXTORT_WINDOW_SEC + 0.2;
  stepBanditWorld(world, 0.2, createRng(9029063));
  assert.ok(victim.coins < 25, 'Vítima deve pagar as moedas do pedágio');
  assert.equal(bandit.banditState, 'retreating', 'Bandido pago deve recuar imediatamente');

  // Defesa não persegue bandido em 'retreating'
  updateHumanDefenseVsGoblins(world, 0.5, createRng(9029064));
  assert.notEqual(victim.action, 'defending', 'Defesa não deve perseguir bandido em retreating');
  assert.equal(bandit.hp, startHp, 'Bandido em retreating não deve sofrer dano da defesa');
});

test('7. v0.29.0c: Bandido Nv. 2 de couro (stone) mantém CA coerente (<= 15, sem inflar para 17)', () => {
  const world = createWorldState(902907);
  world.time.totalDays = 20;

  for (let s = 1; s <= 10; s++) {
    const camp = foundBanditCamp(world, createRng(9029070 + s));
    if (!camp) break;
    const leader = world.agents.find(
      (a) => a.species === 'bandit' && a.banditCampId === camp.id && a.banditRole === 'leader'
    );
    if (leader) {
      const ac = computeAgentArmorClass(leader);
      assert.ok(ac <= 15, `Bandido líder Nv. ${leader.level} não pode inflar acima de CA 15 (recebeu ${ac})`);
    }
  }

  // Mesmo um bandido Nv. 2 sintético com couro reforçado + escudo completo + AGI 7 respeita teto <= 15
  const synthetic = {
    species: 'bandit' as const,
    level: 2,
    lifeStage: 'adult' as const,
    profession: 'Caçador' as const,
    stats: { vig: 7, agi: 7, ast: 4, cor: 6 },
    equipment: {
      weaponKind: 'sword' as const,
      weaponTier: 'iron' as const,
      armorTier: 'stone' as const,
      hasShield: true,
      specialItem: null,
    },
  };
  assert.ok(computeAgentArmorClass(synthetic) <= 15);
});

test('8. v0.29.0c: Cooldown anti-spam impede repetição de falas de combate e evita repetir frase via ring buffer', () => {
  const world = createWorldState(902908);
  clearRecentSpeechRingForTests(world);
  const fighter = world.agents.find((a) => a.species === 'human' && a.alive)!;
  fighter.personality = 'Corajoso';
  fighter.speech = null;
  clearContextualSpeechCooldownForTests(fighter);

  const getSpeechText = () => fighter.speech?.text;

  world.elapsedRealSeconds = 10;
  triggerContextualSpeech(fighter, { kind: 'defending' }, world, () => 0);
  const firstLine = getSpeechText();
  assert.ok(firstLine, 'Primeira fala de combate deve disparar imediatamente');

  // Mesmo após o balão expirar aos 15s (5s depois), cooldown de 14s bloqueia spam
  fighter.speech = null;
  world.elapsedRealSeconds = 15;
  triggerContextualSpeech(fighter, { kind: 'defending' }, world, () => 0);
  assert.equal(getSpeechText(), undefined, 'Cooldown anti-spam deve bloquear fala repetida de combate antes de 14s');

  // Após o cooldown real (~14s), pode falar novamente e evita repetir a mesma linha pelo ring buffer
  world.elapsedRealSeconds = 10 + COMBAT_SPEECH_COOLDOWN_SEC + 0.5;
  triggerContextualSpeech(fighter, { kind: 'defending' }, world, () => 0);
  const secondLine = getSpeechText();
  assert.ok(secondLine, 'Após cooldown, fala de combate volta a ser permitida');
  assert.notEqual(secondLine, firstLine, 'Ring buffer deve evitar repetir imediatamente a mesma frase de combate');
});

