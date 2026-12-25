import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  castDungeonDivinePower,
  generateCurrentDungeonRoom,
  getFloorTotalRooms,
  stepDungeonRuns,
  type DungeonDivinePowerId,
} from './dungeons';
import {
  clearWatchedDungeonRunsForTests,
  forEachDungeonVisualEventSince,
  registerWatchedDungeonRun,
  type DungeonVisualEvent,
} from './dungeonFeed';
import {
  computeHeroTargetPosition,
  consumeDungeonVisualEvent,
  createDungeonRoomChoreographyState,
  FLOAT_TEXT_POOL_SIZE,
  stepDungeonRoomChoreography,
  VFX_POOL_SIZE,
} from '../render/dungeonChoreography';
import { sanitizeWorldForSave, serializeWorldSave } from '../storage/saveManager';
import type { ActiveDungeonRun, Agent, GuildClass } from '../types/world';

function createTestRun(overrides?: Partial<ActiveDungeonRun>): ActiveDungeonRun {
  const seed = overrides?.seed ?? 300200;
  const floor = overrides?.floor ?? 1;
  const totalRooms = overrides?.totalRooms ?? getFloorTotalRooms(seed, floor);
  return {
    id: overrides?.id ?? 'run_v0300b_test',
    dungeonId: overrides?.dungeonId ?? 'dungeon_portal_spider_den',
    theme: overrides?.theme ?? 'spider_den',
    guildPartyId: overrides?.guildPartyId ?? 'party_v0300b',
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

test('v0.30.0b (1/5): todas as 6 classes emitem vfxKind e skillLabel exatos no dungeonFeed quando assistidas', () => {
  clearWatchedDungeonRunsForTests();
  const world = createWorldState(300201);
  const dungeon = (world.dungeons ?? [])[0];
  const dungeonId = dungeon?.id ?? 'dungeon_portal_spider_den';

  const expectedByClass: Array<{ cls: GuildClass; vfx: string; label: string }> = [
    { cls: 'Cavaleiro', vfx: 'shield_bash', label: 'Golpe de Escudo' },
    { cls: 'Arqueiro', vfx: 'precise_shot', label: 'Tiro Preciso' },
    { cls: 'Mago', vfx: 'arcane_bolt', label: 'Raio Arcano' },
    { cls: 'Clérigo', vfx: 'holy_heal', label: 'Prece de Cura' },
    { cls: 'Paladino', vfx: 'holy_smite', label: 'Golpe Sagrado' },
    { cls: 'Ladrão', vfx: 'backstab', label: 'Ataque Furtivo' },
  ];

  // Garante 6 heróis vivos (clonando base se o bando fundador tiver 5)
  const baseHero = world.agents.find((a) => a.alive && a.species === 'human')!;
  while (world.agents.filter((a) => a.alive && a.species === 'human').length < 6) {
    world.agents.push({
      ...structuredClone(baseHero),
      id: `hero_extra_${world.nextId++}`,
      name: `Aventureiro ${world.nextId}`,
    });
  }
  const party = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 6);

  for (let i = 0; i < 6; i++) {
    const h = party[i];
    h.lifeStage = 'adult';
    h.guildMember = true;
    h.guildClass = expectedByClass[i].cls;
    h.classSkillCooldown = 0;
    h.combatCooldown = 0;
    h.inDungeonId = dungeonId;
    h.unconscious = false;
    h.maxHp = 50;
    h.hp = i === 0 ? 18 : 48; // Cavaleiro ferido para o Clérigo curar imediatamente
    h.needs.health = i === 0 ? 36 : 96;
    // Atributos altos garantem acerto no 1º golpe para validar todos os eventos de skill
    h.stats = { vig: 10, agi: 10, ast: 10, cor: 10 };
    h.equipment = {
      ...h.equipment,
      armorTier: h.equipment?.armorTier ?? 'none',
      specialItem: h.equipment?.specialItem ?? null,
      weaponKind:
        expectedByClass[i].cls === 'Arqueiro'
          ? 'bow'
          : expectedByClass[i].cls === 'Mago'
            ? 'staff'
            : expectedByClass[i].cls === 'Ladrão'
              ? 'dagger'
              : 'sword',
      weaponTier: 'iron',
      hasShield: expectedByClass[i].cls === 'Cavaleiro' || expectedByClass[i].cls === 'Paladino',
    };
  }

  const run = createTestRun({
    id: 'run_all_6_classes',
    dungeonId,
    memberIds: party.map((h) => h.id),
    floor: 1,
    roomIndex: 0,
  });
  run.roomKind = 'combat';
  run.roomMonsters = [
    {
      id: 'mon_dummy_tank',
      species: 'skeleton',
      hp: 400,
      maxHp: 400,
      ac: 8,
      attackBonus: 2,
      damageDie: 4,
      damageBonus: 0,
      attackCooldown: 99,
    },
  ];
  world.dungeonRuns = [run];
  registerWatchedDungeonRun(run.id);

  const rng = createRng(300201);
  stepDungeonRuns(world, 0.25, rng);

  const collected: DungeonVisualEvent[] = [];
  forEachDungeonVisualEventSince(run, 0, (ev) => {
    collected.push(ev);
  });

  for (const spec of expectedByClass) {
    const match = collected.find((e) => e.vfxKind === spec.vfx && e.skillLabel === spec.label);
    assert.ok(
      match,
      `Esperava evento visual da classe ${spec.cls} com vfxKind=${spec.vfx} e skillLabel=${spec.label}`
    );
  }

  // Paladino também deve reportar autocura no evento do Golpe Sagrado
  const paladinEv = collected.find((e) => e.vfxKind === 'holy_smite');
  assert.ok(paladinEv && (paladinEv.selfHealAmount ?? 0) > 0, 'Paladino deveria emitir selfHealAmount > 0');

  clearWatchedDungeonRunsForTests();
});

test('v0.30.0b (2/5): todos os 6 Poderes Divinos emitem vfxKind próprio e alimentam VfxSlot[28] + FloatTextSlot[20]', () => {
  clearWatchedDungeonRunsForTests();
  const world = createWorldState(300202);
  world.freeFaithMode = true;
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  const dungeon = (world.dungeons ?? [])[0];
  hero.inDungeonId = dungeon?.id ?? 'dungeon_portal_spider_den';
  hero.hp = 12;
  hero.maxHp = 30;

  const run = createTestRun({
    id: 'run_divine_vfx_6',
    dungeonId: hero.inDungeonId,
    memberIds: [hero.id],
  });
  generateCurrentDungeonRoom(run, false, 1);
  run.roomMonsters = [
    {
      id: 'mon_fury_target',
      species: 'spider',
      hp: 40,
      maxHp: 40,
      ac: 12,
      attackBonus: 4,
      damageDie: 6,
      damageBonus: 1,
      attackCooldown: 5,
    },
  ];
  world.dungeonRuns = [run];
  registerWatchedDungeonRun(run.id);

  const pairs: Array<{ id: DungeonDivinePowerId; expectedVfx: string }> = [
    { id: 'healing_light', expectedVfx: 'divine_heal' },
    { id: 'valor_blessing', expectedVfx: 'divine_valor' },
    { id: 'refuge_flame', expectedVfx: 'divine_refuge' },
    { id: 'shadow_ambush', expectedVfx: 'divine_ambush' },
    { id: 'trap_curse', expectedVfx: 'divine_curse' },
    { id: 'guardian_fury', expectedVfx: 'divine_fury' },
  ];

  const choreo = createDungeonRoomChoreographyState();
  assert.equal(choreo.vfxPool.length, VFX_POOL_SIZE);
  assert.equal(choreo.floatPool.length, FLOAT_TEXT_POOL_SIZE);

  let lastSeq = 0;
  const seenKinds = new Set<string>();
  let clock = 50_000;

  for (const pair of pairs) {
    clock += 45_000;
    const res = castDungeonDivinePower(world, run.id, pair.id, { nowMs: clock });
    assert.equal(res.ok, true, `Poder ${pair.id} deveria funcionar no modo livre`);
    lastSeq = forEachDungeonVisualEventSince(run, lastSeq, (ev) => {
      seenKinds.add(ev.vfxKind);
      consumeDungeonVisualEvent(choreo, ev);
    });
    assert.ok(seenKinds.has(pair.expectedVfx), `Esperava vfxKind=${pair.expectedVfx} para ${pair.id}`);
  }

  const activeVfx = choreo.vfxPool.filter((s) => s.active).length;
  const activeFloats = choreo.floatPool.filter((s) => s.active).length;
  assert.ok(activeVfx >= 6, 'Pool VfxSlot[28] deveria ter os 6 VFX divinos ativos');
  assert.ok(activeFloats >= 6, 'Pool FloatTextSlot[20] deveria ter os 6 rótulos divinos ativos');

  clearWatchedDungeonRunsForTests();
});

test('v0.30.0b (3/5): computeHeroTargetPosition posiciona corretamente por classe, descanso, evento e saída da sala', () => {
  const out = { x: 0, y: 0, facing: 1 as 1 | -1 };

  // 1. Combate: Cavaleiro avança até perto do monstro, Arqueiro/Mago ficam na retaguarda
  computeHeroTargetPosition(
    {
      guildClass: 'Cavaleiro',
      heroIdx: 0,
      totalHeroes: 3,
      roleRank: 0,
      roomKind: 'combat',
      isRoomCleared: false,
      hasLivingMonsters: true,
      isEventLeader: false,
      engageMonsterX: 250,
      engageMonsterY: 140,
    },
    out
  );
  const knightX = out.x;
  assert.ok(knightX >= 180 && knightX <= 220, `Cavaleiro deve engajar de frente (x=${knightX})`);
  assert.equal(out.facing, 1);

  computeHeroTargetPosition(
    {
      guildClass: 'Arqueiro',
      heroIdx: 1,
      totalHeroes: 3,
      roleRank: 0,
      roomKind: 'combat',
      isRoomCleared: false,
      hasLivingMonsters: true,
      isEventLeader: false,
      engageMonsterX: 250,
      engageMonsterY: 140,
    },
    out
  );
  assert.ok(out.x <= 108 && out.x < knightX - 70, `Arqueiro deve ficar na retaguarda (x=${out.x})`);

  // 2. Sala de Evento (Baú): líder (Ladrão) caminha até o prop central
  computeHeroTargetPosition(
    {
      guildClass: 'Ladrão',
      heroIdx: 0,
      totalHeroes: 3,
      roleRank: 0,
      roomKind: 'chest',
      isRoomCleared: false,
      hasLivingMonsters: false,
      isEventLeader: true,
      engageMonsterX: 250,
      engageMonsterY: 140,
    },
    out
  );
  assert.equal(out.x, 150);
  assert.equal(out.y, 148);

  // 3. Sala de Descanso (fogueira central em 180, 144): arco voltado para o fogo
  computeHeroTargetPosition(
    {
      guildClass: 'Clérigo',
      heroIdx: 0,
      totalHeroes: 4,
      roleRank: 0,
      roomKind: 'rest',
      isRoomCleared: false,
      hasLivingMonsters: false,
      isEventLeader: false,
      engageMonsterX: 250,
      engageMonsterY: 140,
    },
    out
  );
  const distToCampfire = Math.hypot(out.x - 180, out.y - 144);
  assert.ok(distToCampfire >= 26 && distToCampfire <= 52, `Herói deve formar arco ao redor da fogueira (d=${distToCampfire})`);

  // 4. Sala limpa: corre para a porta de saída aberta à direita
  computeHeroTargetPosition(
    {
      guildClass: 'Mago',
      heroIdx: 0,
      totalHeroes: 3,
      roleRank: 0,
      roomKind: 'combat',
      isRoomCleared: true,
      hasLivingMonsters: false,
      isEventLeader: false,
      engageMonsterX: 250,
      engageMonsterY: 140,
    },
    out
  );
  assert.ok(out.x >= 300, `Na sala limpa herói deve correr para porta direita (x=${out.x})`);
  assert.equal(out.facing, 1);
});

test('v0.30.0b (4/5): coreografia real anima walkPhase/proxy/backstab-dash sem jamais mutar o Agent no WorldState', () => {
  const world = createWorldState(300204);
  const party = world.agents.filter((a) => a.alive && a.species === 'human').slice(0, 2);
  const [knight, rogue] = party;
  knight.guildClass = 'Cavaleiro';
  rogue.guildClass = 'Ladrão';

  // Guarda snapshot exato dos campos espaciais do Agent real
  const origKnight = {
    x: knight.x,
    y: knight.y,
    vx: knight.vx,
    vy: knight.vy,
    walkPhase: knight.walkPhase,
    action: knight.action,
    actionProgress: knight.actionProgress,
  };
  const origRogue = {
    x: rogue.x,
    y: rogue.y,
    vx: rogue.vx,
    vy: rogue.vy,
    walkPhase: rogue.walkPhase,
    action: rogue.action,
    actionProgress: rogue.actionProgress,
  };

  const agentMap = new Map<string, Agent>([
    [knight.id, knight],
    [rogue.id, rogue],
  ]);

  const run = createTestRun({
    id: 'run_choreo_no_mutate',
    memberIds: [knight.id, rogue.id],
    roomIndex: 0,
  });
  run.roomKind = 'combat';
  run.roomMonsters = [
    {
      id: 'mon_target_1',
      species: 'skeleton',
      hp: 30,
      maxHp: 30,
      ac: 11,
      attackBonus: 3,
      damageDie: 6,
      damageBonus: 1,
      attackCooldown: 2,
    },
  ];

  const choreo = createDungeonRoomChoreographyState();
  // 1º passo: entra pela porta esquerda
  stepDungeonRoomChoreography(choreo, run, agentMap, false, 0.016);
  const kSlot = choreo.heroSlotById.get(knight.id)!;
  const rSlot = choreo.heroSlotById.get(rogue.id)!;
  assert.ok(kSlot && rSlot);
  const startX = kSlot.x;
  const startWalk = kSlot.walkPhase;
  assert.ok(startX < 60, `Herói deveria surgir perto da porta esquerda (x=${startX})`);

  // Simula ~1.2s de caminhada até a formação de combate
  for (let f = 0; f < 40; f++) {
    stepDungeonRoomChoreography(choreo, run, agentMap, false, 0.03);
  }
  assert.ok(kSlot.x > startX + 80, `Cavaleiro deveria caminhar até engajar o monstro (x=${kSlot.x})`);
  assert.ok(kSlot.walkPhase > startWalk + 4, 'walkPhase real deveria avançar durante a caminhada');

  // Consome um Ataque Furtivo do Ladrão -> dispara dash + ataque + VFX + tag de skill + texto de dano
  consumeDungeonVisualEvent(choreo, {
    seq: 10,
    vfxKind: 'backstab',
    sourceId: rogue.id,
    targetId: 'mon_target_1',
    floatText: 'Crítico! -18',
    floatColor: '#FDE047',
    skillLabel: 'Ataque Furtivo',
    isCrit: true,
    atMs: 1000,
  });
  assert.ok(rSlot.dashTimer > 0, 'Ladrão deve iniciar dash rápido no Ataque Furtivo');
  assert.ok(rSlot.attackTimer > 0, 'Ladrão deve iniciar animação de ataque');
  const activeTexts = choreo.floatPool.filter((f) => f.active).map((f) => f.text);
  assert.ok(activeTexts.includes('Ataque Furtivo'), 'Deveria exibir rótulo curto da skill');
  assert.ok(activeTexts.includes('Crítico! -18'), 'Deveria exibir texto de dano crítico');

  // Avança mais um frame para validar que proxy entra em ação 'defending' sem tocar no Agent real
  stepDungeonRoomChoreography(choreo, run, agentMap, false, 0.02);
  assert.equal(rSlot.proxy.action, 'defending');

  // Garante 100% de imutabilidade no Agent real do WorldState
  assert.deepEqual(
    {
      x: knight.x,
      y: knight.y,
      vx: knight.vx,
      vy: knight.vy,
      walkPhase: knight.walkPhase,
      action: knight.action,
      actionProgress: knight.actionProgress,
    },
    origKnight
  );
  assert.deepEqual(
    {
      x: rogue.x,
      y: rogue.y,
      vx: rogue.vx,
      vy: rogue.vy,
      walkPhase: rogue.walkPhase,
      action: rogue.action,
      actionProgress: rogue.actionProgress,
    },
    origRogue
  );
});

test('v0.30.0b (5/5): coreografia, VFX e textos flutuantes adicionam 0 bytes ao sanitizeWorldForSave / serializeWorldSave', () => {
  clearWatchedDungeonRunsForTests();
  const world = createWorldState(300205);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  const dungeon = (world.dungeons ?? [])[0];
  hero.inDungeonId = dungeon?.id ?? 'dungeon_portal_spider_den';
  hero.guildClass = 'Mago';

  const run = createTestRun({
    id: 'run_v0300b_save_zero',
    dungeonId: hero.inDungeonId,
    memberIds: [hero.id],
  });
  generateCurrentDungeonRoom(run, false, 1);
  world.dungeonRuns = [run];

  const beforeSanitizedJson = JSON.stringify(sanitizeWorldForSave(world));

  registerWatchedDungeonRun(run.id);
  const choreo = createDungeonRoomChoreographyState();
  const agentMap = new Map<string, Agent>([[hero.id, hero]]);
  stepDungeonRoomChoreography(choreo, run, agentMap, false, 0.03);
  consumeDungeonVisualEvent(choreo, {
    seq: 1,
    vfxKind: 'arcane_bolt',
    sourceId: hero.id,
    floatText: '-14',
    skillLabel: 'Raio Arcano',
    atMs: 500,
  });

  const sanitized = sanitizeWorldForSave(world);
  const afterSanitizedJson = JSON.stringify(sanitized);
  const afterSerializedJson = JSON.stringify(serializeWorldSave(world));

  assert.equal(
    afterSanitizedJson,
    beforeSanitizedJson,
    'Estado visual transitório não pode adicionar 1 único byte ao save'
  );
  assert.equal(afterSerializedJson.includes('Raio Arcano'), false);
  assert.equal(afterSerializedJson.includes('vfxPool'), false);
  assert.equal(afterSerializedJson.includes('floatPool'), false);
  assert.equal(Boolean(sanitized.dungeonRuns?.[0]), true);

  clearWatchedDungeonRunsForTests();
});
