import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import { tryCastClericHealingPrayer } from './combat';
import {
  castDungeonDivinePower,
  generateCurrentDungeonRoom,
  getDungeonRoomKindForSlot,
  getFloorTotalRooms,
  stepDungeonRuns,
} from './dungeons';
import {
  clearWatchedDungeonRunsForTests,
  DUNGEON_FEED_MAX_LOGS,
  DUNGEON_FEED_MAX_ROOM_SUMMARY,
  DUNGEON_FEED_MAX_VISUALS,
  emitDungeonCombatEvent,
  emitDungeonRoomMilestone,
  forEachDungeonVisualEventSince,
  getDungeonFeedLogs,
  isDungeonRunWatched,
  registerWatchedDungeonRun,
  unregisterWatchedDungeonRun,
} from './dungeonFeed';
import { getDungeonMonsterVisualSprite } from '../render/drawMonsters';
import { sanitizeWorldForSave, serializeWorldSave } from '../storage/saveManager';
import type { ActiveDungeonRun } from '../types/world';

function createTestRun(overrides?: Partial<ActiveDungeonRun>): ActiveDungeonRun {
  const seed = overrides?.seed ?? 424242;
  const floor = overrides?.floor ?? 1;
  const totalRooms = overrides?.totalRooms ?? getFloorTotalRooms(seed, floor);
  return {
    id: overrides?.id ?? 'run_v0300a_test',
    dungeonId: overrides?.dungeonId ?? 'dungeon_portal_spider_den',
    theme: overrides?.theme ?? 'spider_den',
    guildPartyId: overrides?.guildPartyId ?? 'party_test_1',
    villageId: overrides?.villageId ?? 'village_0',
    memberIds: overrides?.memberIds ?? [],
    seed,
    floor,
    startFloor: overrides?.startFloor ?? floor,
    roomIndex: overrides?.roomIndex ?? 0,
    totalRooms,
    phase: overrides?.phase ?? 'combat',
    phaseTimerSec: overrides?.phaseTimerSec ?? 0,
    blockLoot: overrides?.blockLoot ?? { coins: 0, materials: {}, rarityBoost: 0 },
    securedLoot: overrides?.securedLoot ?? { coins: 0, materials: {}, items: [] },
    startedDay: overrides?.startedDay ?? 1,
    ...overrides,
  };
}

test('v0.30.0a (1/5): getDungeonRoomKindForSlot mantém paridade 100% com generateCurrentDungeonRoom sem mutar estado', () => {
  clearWatchedDungeonRunsForTests();
  const floorsToCheck = [1, 3, 5, 10, 15, 20];

  for (const floor of floorsToCheck) {
    const seed = 777100 + floor * 37;
    const totalRooms = getFloorTotalRooms(seed, floor);
    for (let roomIndex = 0; roomIndex < totalRooms; roomIndex++) {
      const predicted = getDungeonRoomKindForSlot(seed, floor, roomIndex, totalRooms);
      const run = createTestRun({
        id: `run_parity_${floor}_${roomIndex}`,
        seed,
        floor,
        roomIndex,
        totalRooms,
      });
      generateCurrentDungeonRoom(run, false, 1);
      assert.equal(
        run.roomKind,
        predicted,
        `Paridade falhou no andar ${floor}, sala ${roomIndex}/${totalRooms}`
      );
    }

    // Marcos 5/10/15/20: penúltima é elite/boss e última é rest
    if (floor % 5 === 0) {
      assert.equal(getDungeonRoomKindForSlot(seed, floor, totalRooms - 1, totalRooms), 'rest');
      assert.equal(
        getDungeonRoomKindForSlot(seed, floor, totalRooms - 2, totalRooms),
        floor % 10 === 0 ? 'boss' : 'elite'
      );
    }
  }
});

test('v0.30.0a (2/5): dungeonFeed respeita gate em background, resumo de 6 marcos e ring buffers (20 logs / 24 visuais)', () => {
  clearWatchedDungeonRunsForTests();
  const run = createTestRun({ id: 'run_feed_gate' });

  // 1. Run não observada: combate retorna false (zero custo) e marcos guardam no máx. 6 entradas
  assert.equal(isDungeonRunWatched(run.id), false);
  const emittedWhileClosed = emitDungeonCombatEvent(run, {
    category: 'hit',
    text: 'Ataque ignorado em background',
    vfxKind: 'slash',
    floatText: '-8',
  });
  assert.equal(emittedWhileClosed, false);
  assert.equal(getDungeonFeedLogs(run).length, 0);

  for (let i = 1; i <= 9; i++) {
    emitDungeonRoomMilestone(run, `Marco de sala #${i}`, 'room');
  }
  const summaryOnly = getDungeonFeedLogs(run);
  assert.equal(summaryOnly.length, DUNGEON_FEED_MAX_ROOM_SUMMARY);
  assert.equal(summaryOnly[0].text, 'Marco de sala #4');
  assert.equal(summaryOnly[summaryOnly.length - 1].text, 'Marco de sala #9');

  // 2. Ao assistir, eventos granulares entram e respeitam teto de 20 logs e 24 visuais
  registerWatchedDungeonRun(run.id);
  assert.equal(isDungeonRunWatched(run.id), true);

  for (let i = 1; i <= 30; i++) {
    const ok = emitDungeonCombatEvent(run, {
      category: i % 3 === 0 ? 'crit' : 'skill',
      text: `Golpe #${i}`,
      vfxKind: 'slash',
      floatText: `-${i}`,
      isCrit: i % 3 === 0,
    });
    assert.equal(ok, true);
  }

  const logs = getDungeonFeedLogs(run);
  assert.equal(logs.length, DUNGEON_FEED_MAX_LOGS);
  assert.equal(logs[logs.length - 1].text, 'Golpe #30');

  let visualCount = 0;
  let lastSeq = 0;
  lastSeq = forEachDungeonVisualEventSince(run, lastSeq, () => {
    visualCount++;
  });
  assert.equal(visualCount, DUNGEON_FEED_MAX_VISUALS);

  // Segunda leitura com o mesmo cursor não reemite nada
  let secondPass = 0;
  forEachDungeonVisualEventSince(run, lastSeq, () => {
    secondPass++;
  });
  assert.equal(secondPass, 0);

  // 3. Desregistrar volta a bloquear eventos de combate
  unregisterWatchedDungeonRun(run.id);
  assert.equal(
    emitDungeonCombatEvent(run, {
      category: 'hit',
      text: 'Não deve registrar após fechar',
      vfxKind: 'slash',
    }),
    false
  );
});

test('v0.30.0a (3/5): dungeonFeed fica 100% em WeakMap com 0 bytes no sanitizeWorldForSave / serializeWorldSave', () => {
  clearWatchedDungeonRunsForTests();
  const world = createWorldState(300103);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  const dungeon = (world.dungeons ?? [])[0];
  hero.inDungeonId = dungeon?.id ?? 'dungeon_portal_spider_den';

  const run = createTestRun({
    id: 'run_save_zero_bytes',
    dungeonId: hero.inDungeonId,
    memberIds: [hero.id],
  });
  generateCurrentDungeonRoom(run, false, 1);
  world.dungeonRuns = [run];

  registerWatchedDungeonRun(run.id);
  emitDungeonCombatEvent(run, {
    category: 'crit',
    text: 'Crítico transitório que jamais pode ir para o localStorage',
    vfxKind: 'holy_smite',
    sourceId: hero.id,
    floatText: 'Crítico! -22',
    isCrit: true,
  });
  castDungeonDivinePower(world, run.id, 'valor_blessing', { nowMs: 10_000 });
  assert.ok(getDungeonFeedLogs(run).length >= 2);

  const sanitized = sanitizeWorldForSave(world);
  const serialized = JSON.stringify(serializeWorldSave(world));

  assert.equal(serialized.includes('Crítico transitório'), false);
  assert.equal(serialized.includes('dungeonFeed'), false);
  assert.equal(serialized.includes('roomSummary'), false);
  const savedRun = (sanitized.dungeonRuns ?? [])[0];
  assert.ok(savedRun);
  assert.equal('logs' in savedRun, false);
  assert.equal('visuals' in savedRun, false);
  assert.equal('roomPositions' in savedRun, false);

  clearWatchedDungeonRunsForTests();
});

test('v0.30.0a (4/5): tryCastClericHealingPrayer aciona onHealed com alvo e valor exato, e stepDungeonRuns alimenta feed assistido', () => {
  clearWatchedDungeonRunsForTests();
  const world = createWorldState(300104);
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const [cleric, knight] = humans;
  assert.ok(cleric && knight);

  const dungeon = (world.dungeons ?? [])[0];
  const dungeonId = dungeon?.id ?? 'dungeon_portal_spider_den';

  cleric.lifeStage = 'adult';
  cleric.guildMember = true;
  cleric.guildClass = 'Clérigo';
  cleric.classSkillCooldown = 0;
  cleric.inDungeonId = dungeonId;
  cleric.hp = cleric.maxHp;
  cleric.needs.health = 100;

  knight.lifeStage = 'adult';
  knight.guildMember = true;
  knight.guildClass = 'Cavaleiro';
  knight.classSkillCooldown = 0;
  knight.combatCooldown = 0;
  knight.inDungeonId = dungeonId;
  knight.maxHp = 40;
  knight.hp = 12;
  knight.needs.health = 30;

  // 1. Callback onHealed direto em combat.ts
  let cbTargetId = '';
  let cbAmount = 0;
  const hpBefore = knight.hp;
  const healed = tryCastClericHealingPrayer(cleric, world, () => 0.5, {
    allowSameDungeonRoom: true,
    roomMemberIds: [cleric.id, knight.id],
    onHealed: (target, amount) => {
      cbTargetId = target.id;
      cbAmount = amount;
    },
  });
  assert.equal(healed?.id, knight.id);
  assert.equal(cbTargetId, knight.id);
  assert.ok(cbAmount > 0);
  assert.equal(Math.round(knight.hp - hpBefore), cbAmount);

  // 2. Retrocompatibilidade sem onHealed
  cleric.classSkillCooldown = 0;
  knight.hp = 10;
  knight.needs.health = 25;
  const healedNoCb = tryCastClericHealingPrayer(cleric, world, () => 0.5, {
    allowSameDungeonRoom: true,
    roomMemberIds: [cleric.id, knight.id],
  });
  assert.equal(healedNoCb?.id, knight.id);

  // 3. Integração em stepDungeonRuns com run assistida
  cleric.classSkillCooldown = 0;
  knight.hp = 14;
  knight.needs.health = 35;
  const run = createTestRun({
    id: 'run_watched_cleric_step',
    dungeonId,
    memberIds: [cleric.id, knight.id],
    floor: 1,
    roomIndex: 0,
  });
  generateCurrentDungeonRoom(run, false, 1);
  world.dungeonRuns = [run];
  registerWatchedDungeonRun(run.id);

  const rng = createRng(300104);
  stepDungeonRuns(world, 0.25, rng);

  const logs = getDungeonFeedLogs(run);
  assert.ok(
    logs.some((e) => e.category === 'heal' && e.text.includes('Prece de Cura')),
    'Esperava registro da Prece de Cura do Clérigo no feed assistido'
  );
  assert.ok(
    logs.some((e) => e.category === 'skill' || e.category === 'hit' || e.category === 'crit' || e.category === 'defense'),
    'Esperava ao menos um evento de ataque/defesa no feed assistido'
  );

  clearWatchedDungeonRunsForTests();
});

test('v0.30.0a (5/5): getDungeonMonsterVisualSprite suporta poses _attack/_hit com segurança em espécies single e multi-frame', () => {
  const multi = getDungeonMonsterVisualSprite('skeleton', 'attack');
  assert.equal(typeof multi.fallbackColor, 'string');
  assert.ok(multi.targetHeight > 0);
  assert.equal(multi.heightScale, 1);

  const lichHit = getDungeonMonsterVisualSprite('lich', 'hit');
  assert.equal(typeof lichHit.fallbackColor, 'string');
  assert.ok(lichHit.targetHeight > 0);

  const single = getDungeonMonsterVisualSprite('mimic', 'attack');
  assert.equal(typeof single.fallbackColor, 'string');
  assert.ok(single.targetHeight > 0);
  assert.equal(single.usedPoseFrame, false);
});
