import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { formatEquipRequirements } from './combat';
import {
  extractChatterSummary,
  getChatterBackoffUntilMs,
  getChatterInvalidPayloadStreak,
  getProtagonistDiaryCooldownUntilMs,
  requestAiChatterBatchAsync,
  requestProtagonistDiaryRefinementAsync,
  resetChatterServiceState,
} from '../services/chatterService';
import {
  buildDeterministicChronicleChapter,
  getChronicleBackoffUntilMs,
  getDirectiveBackoffUntilMs,
  requestChronicleRefinementAsync,
  requestMacroDirectiveAsync,
  resetMacroDirectorState,
  wasLastChronicleFailureTransient,
} from '../services/macroDirector';

function createMockResponse(status: number, body: unknown): Response {
  return {
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  } as Response;
}

test('v0.31.3: resetChatterServiceState e backoff exponencial em payload inválido no chatter', async () => {
  resetChatterServiceState();
  const originalFetch = globalThis.fetch;
  try {
    const world = createWorldState(4301);
    world.rules = {
      ...world.rules,
      aiChatterEnabled: true,
    } as typeof world.rules;

    // 1ª resposta inválida -> streak 1, backoff ~45s
    globalThis.fetch = async () => createMockResponse(200, { ok: false });
    const t0 = Date.now();
    const res1 = await requestAiChatterBatchAsync(world);
    assert.equal(res1.accepted, false);
    assert.equal(getChatterInvalidPayloadStreak(), 1);
    const delay1 = getChatterBackoffUntilMs() - t0;
    assert.ok(delay1 >= 40_000 && delay1 <= 50_000, `delay1 inesperado: ${delay1}`);

    // Simula expiração apenas do relógio via fetch mock após limpar não serve;
    // validamos resets em seguida e 2º nível após avançar Date.now
    const realNow = Date.now;
    try {
      Date.now = () => getChatterBackoffUntilMs() + 1000;
      const t1 = Date.now();
      globalThis.fetch = async () => createMockResponse(200, { ok: true, chatter: { solo: [], duets: [] } });
      const res2 = await requestAiChatterBatchAsync(world);
      assert.equal(res2.accepted, false);
      assert.equal(getChatterInvalidPayloadStreak(), 2);
      const delay2 = getChatterBackoffUntilMs() - t1;
      assert.ok(delay2 >= 85_000 && delay2 <= 95_000, `delay2 deveria dobrar (~90s), veio ${delay2}`);

      // Resposta válida reseta streak e backoff
      Date.now = () => getChatterBackoffUntilMs() + 1000;
      globalThis.fetch = async () =>
        createMockResponse(200, {
          ok: true,
          provider: 'test',
          model: 'mock',
          chatter: { solo: [{ text: 'O vento sopra forte hoje.', category: 'weather' }], duets: [] },
        });
      const resOk = await requestAiChatterBatchAsync(world);
      assert.equal(resOk.accepted, true);
      assert.equal(getChatterInvalidPayloadStreak(), 0);
      assert.equal(getChatterBackoffUntilMs(), 0);
    } finally {
      Date.now = realNow;
    }

    // Popula cooldown de diário e valida reset completo
    const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
    globalThis.fetch = async () => createMockResponse(503, { retryAfterSec: 40 });
    await requestProtagonistDiaryRefinementAsync(world, hero, {
      id: 'd1',
      day: 1,
      year: 1,
      season: 'Primavera',
      category: 'milestone',
      text: 'Primeiro grande marco da aldeia.',
    });
    assert.ok(getProtagonistDiaryCooldownUntilMs() > Date.now());

    resetChatterServiceState();
    assert.equal(getChatterBackoffUntilMs(), 0);
    assert.equal(getChatterInvalidPayloadStreak(), 0);
    assert.equal(getProtagonistDiaryCooldownUntilMs(), 0);
  } finally {
    globalThis.fetch = originalFetch;
    resetChatterServiceState();
  }
});

test('v0.31.3: requestAiChatterBatchAsync descarta resposta se aiChatterEnabled for desligado mid-flight', async () => {
  resetChatterServiceState();
  const originalFetch = globalThis.fetch;
  try {
    const world = createWorldState(4302);
    world.rules = {
      ...world.rules,
      aiChatterEnabled: true,
    } as typeof world.rules;

    globalThis.fetch = async () => {
      // Usuário desliga o chatter enquanto a requisição está em voo
      world.rules = {
        ...world.rules,
        aiChatterEnabled: false,
      } as typeof world.rules;
      return createMockResponse(200, {
        ok: true,
        chatter: { solo: [{ text: 'Não deve entrar no pool.', category: 'work' }], duets: [] },
      });
    };

    const res = await requestAiChatterBatchAsync(world);
    assert.equal(res.accepted, false);
    assert.equal(world.liveChatterPool?.solo?.length ?? 0, 0);
  } finally {
    globalThis.fetch = originalFetch;
    resetChatterServiceState();
  }
});

test('v0.31.3: macroDirector aplica backoff exponencial em invalid_payload e encerra retry infinito na crônica', async () => {
  resetMacroDirectorState();
  const originalFetch = globalThis.fetch;
  const realNow = Date.now;
  try {
    const world = createWorldState(4303);
    world.macroDirector = {
      enabled: true,
      lastEvaluatedDay: 0,
      activeDirective: null,
      aiChronicleEnabled: true,
      lastStatus: 'fallback',
      lastAppliedAtDay: 0,
    };

    // 1ª falha invalid_payload -> ~45s
    globalThis.fetch = async () => createMockResponse(200, { ok: true, directive: null });
    const t0 = Date.now();
    const d1 = await requestMacroDirectiveAsync(world);
    assert.equal(d1.reason, 'invalid_payload');
    const delay1 = getDirectiveBackoffUntilMs() - t0;
    assert.ok(delay1 >= 40_000 && delay1 <= 50_000, `delay1 inesperado: ${delay1}`);

    // 2ª falha invalid_payload -> ~90s
    Date.now = () => getDirectiveBackoffUntilMs() + 1000;
    const t1 = Date.now();
    const d2 = await requestMacroDirectiveAsync(world);
    assert.equal(d2.reason, 'invalid_payload');
    const delay2 = getDirectiveBackoffUntilMs() - t1;
    assert.ok(delay2 >= 85_000 && delay2 <= 95_000, `delay2 deveria dobrar (~90s), veio ${delay2}`);

    // Resposta online válida zera backoff
    Date.now = () => getDirectiveBackoffUntilMs() + 1000;
    globalThis.fetch = async () =>
      createMockResponse(200, {
        ok: true,
        provider: 'test',
        model: 'mock',
        directive: { focusGoal: 'expand', expiresInDays: 3 },
      });
    const dOk = await requestMacroDirectiveAsync(world);
    assert.equal(dOk.status, 'online');
    assert.equal(getDirectiveBackoffUntilMs(), 0);

    // Crônica com payload inválido marca transient=false para evitar loop infinito de 45s
    Date.now = realNow;
    const chapter = buildDeterministicChronicleChapter(world, 1);
    globalThis.fetch = async () => createMockResponse(200, { ok: false });
    const refined = await requestChronicleRefinementAsync(world, chapter);
    assert.equal(refined, null);
    assert.equal(wasLastChronicleFailureTransient(), false);
    assert.ok(getChronicleBackoffUntilMs() > Date.now());

    // Reset completo limpa todos os timers e flags
    resetMacroDirectorState();
    assert.equal(getDirectiveBackoffUntilMs(), 0);
    assert.equal(getChronicleBackoffUntilMs(), 0);
    assert.equal(wasLastChronicleFailureTransient(), false);
  } finally {
    Date.now = realNow;
    globalThis.fetch = originalFetch;
    resetMacroDirectorState();
  }
});

test('v0.31.3: extractChatterSummary rankeia raridade PT/EN sem diferenciar caixa', () => {
  const world = createWorldState(4304);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.equipment = {
    ...hero.equipment,
    weaponName: 'Espada de Prata',
    weaponRarity: 'Raro',
    specialItem: {
      id: 'rel_1',
      name: 'Amuleto Solar',
      slot: 'amulet',
      effect: 'lifesteal',
      power: 2,
    },
  } as typeof hero.equipment;

  const summary = extractChatterSummary(world);
  assert.equal(summary.featuredItem, 'Amuleto Solar');

  // Mesmo com uma arma 'unique' em inglês minúsculo, ela deve vencer 'legendary'
  if (hero.equipment) {
    hero.equipment.weaponName = 'Lâmina Eterna';
    hero.equipment.weaponRarity = 'unique' as never;
  }
  const summaryUnique = extractChatterSummary(world);
  assert.equal(summaryUnique.featuredItem, 'Lâmina Eterna');
});

test('v0.31.3: formatEquipRequirements formata orStats, dwarfVig e minGuildRank sem [object Object]', () => {
  const formatted = formatEquipRequirements({
    agi: 5,
    dwarfVig: 6,
    orStats: { vig: 4, agi: 5 },
    minGuildRank: 'Prata',
  });
  assert.ok(!formatted.includes('[object Object]'), `saída inválida: ${formatted}`);
  assert.ok(formatted.includes('AGI 5 ou VIG 6 (Anão)'));
  assert.ok(formatted.includes('VIG 4 ou AGI 5'));
  assert.ok(formatted.includes('Rank Prata'));
});
