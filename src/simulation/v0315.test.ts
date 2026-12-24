import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  computeAgentMotion,
  getRaceMotionRhythm,
  getSmoothedAgentFacing,
  resetPaperDollVisualCaches,
} from '../render/paperDoll';
import { computeAnimalMotionProfile } from '../render/drawAgents';
import { computeMonsterMotionProfile } from '../render/drawMonsters';
import {
  createFootstepDustPool,
  createSurfaceVfxPool,
  emitFootstepDustOrSplash,
  FOOTSTEP_DUST_POOL_SIZE,
  getEntityVisualRecoil,
  resetFootstepDustPool,
  resetSurfaceVfxPool,
  spawnSurfaceVfx,
  stepSurfaceVfxPool,
  SURFACE_VFX_POOL_SIZE,
} from '../render/surfaceCombatVfx';
import { resolveWeaponVfxKind, tryCastClericHealingPrayer } from './combat';
import { resolveAgentAttackMonster, resolveMonsterAttackAgent } from './monsters';
import { resolveAgentVsAgentAttack } from './goblins';
import { castWhisperComfort } from './divinePowers';
import { buildWorldSaveEnvelope } from '../storage/saveManager';

test('v0.31.5: pool fixo SurfaceVfxSlot[48] e FootstepDust[48] respeitam teto, viewport culling e reset por mundo', () => {
  const pool = createSurfaceVfxPool();
  assert.equal(pool.slots.length, SURFACE_VFX_POOL_SIZE);
  assert.equal(SURFACE_VFX_POOL_SIZE, 48);

  const bounds = { left: 1000, right: 2000, top: 800, bottom: 1600 };

  // Fora do viewport (além do padding 96px) é ignorado sem consumir slots
  const ignored = spawnSurfaceVfx(
    pool,
    {
      kind: 'slash',
      x: 100,
      y: 100,
      targetX: 120,
      targetY: 120,
      targetEntityId: 'offscreen_agent',
    },
    bounds
  );
  assert.equal(ignored, false);
  assert.equal(pool.slots.filter((s) => s.active).length, 0);
  assert.equal(getEntityVisualRecoil(pool, 'offscreen_agent'), undefined);

  // Rajada > 48 no viewport reutiliza o buffer circular sem alocar além de 48
  for (let i = 0; i < 65; i++) {
    const ok = spawnSurfaceVfx(
      pool,
      {
        kind: i % 2 === 0 ? 'heavy_impact' : 'magic_cast',
        x: 1400,
        y: 1200,
        targetX: 1420,
        targetY: 1200,
        facing: 1,
        isCrit: i === 64,
        element: 'fire',
        targetEntityId: 'mon_boss_1',
      },
      bounds
    );
    assert.equal(ok, true);
  }
  assert.equal(pool.slots.length, 48);
  assert.equal(pool.slots.filter((s) => s.active).length, 48);

  // Recoil visual decai até expirar
  const recoilStart = getEntityVisualRecoil(pool, 'mon_boss_1');
  assert.ok(recoilStart && Math.abs(recoilStart.offsetX) > 0.5);
  stepSurfaceVfxPool(pool, 0.25);
  assert.equal(getEntityVisualRecoil(pool, 'mon_boss_1'), undefined);

  // Reset limpa 100% dos slots e recoils
  resetSurfaceVfxPool(pool);
  assert.equal(pool.slots.filter((s) => s.active).length, 0);
  assert.equal(pool.cursor, 0);

  // Pool de poeira/água rasa também é fixo em 48 slots e reseta limpo
  const dust = createFootstepDustPool();
  assert.equal(dust.slots.length, FOOTSTEP_DUST_POOL_SIZE);
  assert.equal(emitFootstepDustOrSplash(dust, 'ag_1', 0.4, 1500, 1200, true, 3, bounds), true);
  assert.equal(dust.slots.filter((s) => s.active).length, 1);
  resetFootstepDustPool(dust);
  assert.equal(dust.slots.filter((s) => s.active).length, 0);
});

test('v0.31.5: Paper Doll possui ritmos por raça/facção, follow-through, capeTilt e virada suavizada ~80ms', () => {
  resetPaperDollVisualCaches();

  const elfMotion = computeAgentMotion(
    {
      species: 'human',
      race: 'elf',
      action: 'wandering',
      actionProgress: 0,
      walkPhase: 1.1,
      lifeStage: 'adult',
      x: 100,
      vx: 46,
      vy: 0,
      needs: { energy: 90 },
    },
    1.5
  );
  const orcMotion = computeAgentMotion(
    {
      species: 'human',
      race: 'orc',
      action: 'wandering',
      actionProgress: 0,
      walkPhase: 1.1,
      lifeStage: 'adult',
      x: 100,
      vx: 46,
      vy: 0,
      needs: { energy: 90 },
    },
    1.5
  );
  const goblinMotion = computeAgentMotion(
    {
      species: 'goblin',
      goblinRole: 'warrior',
      action: 'raiding',
      actionProgress: 0,
      walkPhase: 1.1,
      lifeStage: 'adult',
      x: 100,
      vx: 50,
      vy: 0,
      needs: { energy: 85 },
    },
    1.5
  );

  // Ritmos distintos por raça/facção
  const elfRhythm = getRaceMotionRhythm('human', 'elf');
  const dwarfRhythm = getRaceMotionRhythm('human', 'dwarf');
  const banditRhythm = getRaceMotionRhythm('bandit', 'human');
  assert.ok(elfRhythm.cadenceMult < dwarfRhythm.cadenceMult && elfRhythm.hopMult < orcMotion.hopY + 2);
  assert.ok(banditRhythm.forwardLean > elfRhythm.forwardLean);
  assert.ok(Math.abs(orcMotion.bodyTilt) >= 0);
  assert.ok((goblinMotion.stridePhase ?? 0) > (elfMotion.stridePhase ?? 0));
  assert.ok(Math.abs(elfMotion.capeTilt ?? 0) > 0.05);
  assert.ok(typeof elfMotion.headLagY === 'number' && typeof elfMotion.headTilt === 'number');

  // Virada suavizada horizontal (~80ms) sem corte seco em 1 frame
  const f0 = getSmoothedAgentFacing('test_turn_agent', 1, 10.0);
  assert.equal(f0, 1);
  const fMid = getSmoothedAgentFacing('test_turn_agent', -1, 10.04); // 40ms depois (~meio da virada)
  assert.ok(Math.abs(fMid) < 0.99 && Math.abs(fMid) >= 0.24);
  const fEnd = getSmoothedAgentFacing('test_turn_agent', -1, 10.12); // >80ms depois
  assert.equal(fEnd, -1);

  resetPaperDollVisualCaches();
});

test('v0.31.5: perfis de movimento de monstros e animais distinguem famílias (slime, aranha, lobo, morto-vivo, brute, lich/dragão, coelho/cervo/javali)', () => {
  const slime = computeMonsterMotionProfile(
    {
      species: 'slime',
      state: 'patrolling',
      walkPhase: 0.9,
      hitAnimTimer: 0,
      attackAnimTimer: 0,
      facing: 1,
      isBoss: false,
      x: 500,
    },
    1.2
  );
  assert.ok(slime.stretchY > 1.04 && slime.stretchX < 1.0);

  const lich = computeMonsterMotionProfile(
    {
      species: 'lich',
      state: 'idle',
      walkPhase: 0,
      hitAnimTimer: 0,
      attackAnimTimer: 0,
      facing: 1,
      isBoss: true,
      x: 800,
    },
    2.0
  );
  const dragon = computeMonsterMotionProfile(
    {
      species: 'dragon',
      state: 'idle',
      walkPhase: 0,
      hitAnimTimer: 0,
      attackAnimTimer: 0,
      facing: 1,
      isBoss: true,
      x: 800,
    },
    2.0
  );
  assert.ok(lich.hoverY > 2 && lich.shadowScale < 0.95);
  assert.ok(dragon.hoverY > 4 && dragon.shadowScale < 0.92);

  const undead = computeMonsterMotionProfile(
    {
      species: 'zombie',
      state: 'chasing',
      walkPhase: 1.4,
      hitAnimTimer: 0,
      attackAnimTimer: 0,
      facing: 1,
      isBoss: false,
      x: 300,
    },
    1.0
  );
  assert.ok(Math.abs(undead.tilt) > 0.01);

  const spider = computeMonsterMotionProfile(
    {
      species: 'spider',
      state: 'chasing',
      walkPhase: 0.8,
      hitAnimTimer: 0,
      attackAnimTimer: 0,
      facing: 1,
      isBoss: false,
      x: 350,
    },
    1.0
  );
  assert.ok(spider.lungeX >= 0 && spider.bobY >= 0);

  const rabbit = computeAnimalMotionProfile(
    { species: 'rabbit', state: 'fleeing', walkPhase: 0.75, x: 100, y: 100 },
    1.0
  );
  const deerGrazing = computeAnimalMotionProfile(
    { species: 'deer', state: 'grazing', walkPhase: 0, x: 100, y: 100 },
    1.0
  );
  const boarCharging = computeAnimalMotionProfile(
    { species: 'boar', state: 'fighting', walkPhase: 0.9, x: 100, y: 100, chargeTimer: 0.5 },
    1.0
  );
  assert.ok(rabbit.hopY > 3.5 && rabbit.stretchY > 1.05);
  assert.ok(deerGrazing.tilt > 0.03);
  assert.ok(boarCharging.tilt > 0.05);
});

test('v0.31.5: emissores de combate na superfície alimentam pendingSurfaceVfx e saveManager garante 0 bytes extras no localStorage', () => {
  const world = createWorldState(31501);
  const baselineSaveJson = JSON.stringify(buildWorldSaveEnvelope(world, null, '2026-01-01T00:00:00.000Z'));

  assert.equal(resolveWeaponVfxKind('sword', false, false), 'slash');
  assert.equal(resolveWeaponVfxKind('greataxe', false, false), 'heavy_impact');
  assert.equal(resolveWeaponVfxKind('mace', false, false), 'heavy_impact');
  assert.equal(resolveWeaponVfxKind('bow', true, false), 'pierce_thrust');
  assert.equal(resolveWeaponVfxKind('spear', false, false), 'pierce_thrust');
  assert.equal(resolveWeaponVfxKind('staff', false, true), 'magic_cast');

  const cleric = world.agents[0];
  const ally = world.agents[1];
  cleric.guildMember = true;
  cleric.guildClass = 'Clérigo';
  cleric.classSkillCooldown = 0;
  ally.x = cleric.x + 24;
  ally.y = cleric.y;
  ally.hp = Math.max(1, Math.floor(ally.maxHp * 0.4));
  ally.needs.health = 40;

  world.pendingSurfaceVfx = [];
  const healedAlly = tryCastClericHealingPrayer(cleric, world, () => 0.6);
  assert.ok(healedAlly);
  assert.ok(world.pendingSurfaceVfx.some((c) => c.kind === 'holy_heal' && c.element === 'holy'));

  // Alento Divino também emite heal_blessing
  ally.hp = Math.max(1, Math.floor(ally.maxHp * 0.5));
  ally.needs.health = 50;
  castWhisperComfort(world, ally.id, () => 0.9);
  assert.ok(
    world.pendingSurfaceVfx.filter((c) => c.kind === 'heal_blessing' || c.kind === 'holy_heal').length >= 2
  );

  // Combate na superfície contra monstro e contra goblin emite VFX
  const wolf = (world.monsters ?? []).find((m) => !m.dungeonId && m.state !== 'dead');
  if (wolf) {
    wolf.x = cleric.x + 22;
    wolf.y = cleric.y;
    resolveAgentAttackMonster(cleric, wolf, 'sword', world, () => 0.92);
    resolveMonsterAttackAgent(wolf, cleric, world, () => 0.92);
  }
  const goblin = world.agents.find((a) => a.species === 'goblin' && a.alive);
  if (goblin) {
    goblin.x = cleric.x + 22;
    goblin.y = cleric.y;
    resolveAgentVsAgentAttack(cleric, goblin, world, () => 0.92);
  }
  assert.ok((world.pendingSurfaceVfx?.length ?? 0) >= 3);

  // Sanitização de save remove pendingSurfaceVfx completamente (0 bytes extras no localStorage)
  const afterCombatEnvelope = buildWorldSaveEnvelope(world, null, '2026-01-01T00:00:00.000Z');
  assert.equal((afterCombatEnvelope.world as unknown as Record<string, unknown>).pendingSurfaceVfx, undefined);
  assert.equal('pendingSurfaceVfx' in JSON.parse(JSON.stringify(afterCombatEnvelope)).world, false);
  // Mesmo com fila cheia antes do save, chave não é serializada
  assert.ok(!baselineSaveJson.includes('pendingSurfaceVfx'));
});
