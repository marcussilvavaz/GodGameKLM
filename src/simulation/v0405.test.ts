import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyPointBlankDisadvantage,
  getArcherStanceMemory,
  getRangedShotMovePauseRemaining,
  getStatModifier,
  getWarriorChargeCooldownRemaining,
  GOBLIN_ARCHER_KITE_DISTANCE,
  RANGED_KITE_DISTANCE,
  RANGED_SHOT_MOVE_PAUSE_SEC,
  resetCombatTransientState,
  resolveArcherWeaponStance,
  resolveGuildSkillSurfaceVfx,
  resolveHeroAttackMetrics,
  stepRangedKiting,
  tryCastClericHealingPrayer,
  tryWarriorGapCloserCharge,
  WARRIOR_CHARGE_COOLDOWN_SEC,
} from './combat';
import { createWorldState } from './engine';
import {
  resolveAgentVsAgentAttack,
  selectHobgoblinSuccessor,
  updateGoblinCampsDaily,
} from './goblins';
import { buildWorldSaveEnvelope, parseWorldSaveJson } from '../storage/saveManager';
import {
  createSurfaceVfxPool,
  spawnSurfaceVfx,
  SURFACE_SKILL_TAG_DURATION_SEC,
} from '../render/surfaceCombatVfx';
import { selectActiveSurfaceBubbles, selectActiveTextSpeechIds } from '../render/canvasRenderer';
import { resolveAgentAttackMonster } from './monsters';

function findDryFlatSpot(world: ReturnType<typeof createWorldState>, startX: number, startY: number): { x: number; y: number } {
  const vx = world.villages[0]?.centerX ?? startX;
  const vy = world.villages[0]?.centerY ?? startY;
  return { x: vx, y: vy + 180 };
}

test('v0.40.5: stepRangedKiting preserva distâncias por papel e aplica pausa curta de movimento (~0,5 s) pós-tiro', () => {
  const world = createWorldState(40501);
  const pos = findDryFlatSpot(world, 600, 600);
  world.structures = [];
  world.resources = [];
  world.map.decor = [];
  world.lostGodStatues = [];

  const goblinArcher = {
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    facing: 1 as 1 | -1,
    walkPhase: 0,
  };
  const humanDef = {
    x: pos.x,
    y: pos.y,
    vx: 0,
    vy: 0,
    facing: 1 as 1 | -1,
    walkPhase: 0,
  };

  // Goblin arqueiro recua abaixo de 110 px
  const gobState = stepRangedKiting(goblinArcher, pos.x + 90, pos.y, 170, 0.1, world, {
    kiteDist: GOBLIN_ARCHER_KITE_DISTANCE,
    kiteSpeed: 64,
    chaseSpeed: 64,
  });
  assert.equal(gobState, 'kiting');
  assert.ok(goblinArcher.x < pos.x);

  // Defensor humano segura posição entre 56 px e 165 px (não recua em 90 px)
  const defStateHold = stepRangedKiting(humanDef, pos.x + 90, pos.y, 165, 0.1, world, {
    kiteDist: RANGED_KITE_DISTANCE,
    kiteSpeed: 54,
    chaseSpeed: 64,
  });
  assert.equal(defStateHold, 'hold');

  // Defensor humano recua abaixo de 56 px
  const defStateKite = stepRangedKiting(humanDef, pos.x + 40, pos.y, 165, 0.1, world, {
    kiteDist: RANGED_KITE_DISTANCE,
    kiteSpeed: 54,
    chaseSpeed: 64,
  });
  assert.equal(defStateKite, 'kiting');

  // Pausa pós-disparo em resolveAgentVsAgentAttack segura movimento por ~0.5s sem alterar cooldown
  const shooter = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const target = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  resetCombatTransientState(shooter);
  shooter.x = pos.x;
  shooter.y = pos.y;
  shooter.equipment = { ...shooter.equipment!, weaponKind: 'bow', weaponTier: 'wood', weaponDurability: 50, weaponMaxDurability: 50 };
  shooter.combatCooldown = 1.65;
  target.x = pos.x + 120;
  target.y = pos.y;
  target.hp = 50;
  target.maxHp = 50;
  resolveAgentVsAgentAttack(shooter, target, world, () => 0.75, { isRanged: true });
  assert.equal(shooter.combatCooldown, 1.65);
  assert.ok(getRangedShotMovePauseRemaining(shooter) >= RANGED_SHOT_MOVE_PAUSE_SEC - 0.01);

  const pausedState = stepRangedKiting(shooter, target.x, target.y, 165, 0.2, world, {
    kiteDist: RANGED_KITE_DISTANCE,
  });
  assert.equal(pausedState, 'paused');
  assert.equal(shooter.vx, 0);
  assert.equal(shooter.vy, 0);
});

test('v0.40.5: investida curta do guerreiro respeita recarga de ~6 s e bloqueio por estruturas/obstáculos', () => {
  const world = createWorldState(40502);
  const spot = findDryFlatSpot(world, 500, 500);
  world.structures = [];
  world.resources = [];
  world.map.decor = [];
  world.lostGodStatues = [];

  const warrior = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const archer = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  resetCombatTransientState(warrior);

  warrior.alive = true;
  warrior.unconscious = false;
  warrior.x = spot.x;
  warrior.y = spot.y;
  archer.alive = true;
  archer.unconscious = false;
  archer.goblinRole = 'archer';
  archer.x = spot.x + 110;
  archer.y = spot.y;

  // Caminho livre: avança e entra em recarga de ~6s
  const r1 = tryWarriorGapCloserCharge(warrior, archer, world, 0.05);
  assert.equal(r1.charged, true);
  assert.ok(r1.movedDist >= 12);
  assert.ok(warrior.x > spot.x && warrior.x < archer.x);
  assert.ok(getWarriorChargeCooldownRemaining(warrior) >= WARRIOR_CHARGE_COOLDOWN_SEC - 0.1);

  // Durante recarga não investe novamente
  const r2 = tryWarriorGapCloserCharge(warrior, archer, world, 1.0);
  assert.equal(r2.charged, false);
  assert.equal(r2.movedDist, 0);

  // Estrutura sólida no caminho impede atravessar
  resetCombatTransientState(warrior);
  warrior.x = spot.x;
  warrior.y = spot.y;
  archer.x = spot.x + 110;
  archer.y = spot.y;
  world.structures.push({
    id: 'str_wall_test',
    kind: 'house',
    name: 'Parede',
    x: spot.x + 25,
    y: spot.y + 4,
    complete: true,
    buildProgress: 1,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 2,
    roofColor: '#8B4513',
    woodTone: '#6E4528',
    variant: 0,
    villageId: world.villages[0]?.id,
  });
  const rBlocked = tryWarriorGapCloserCharge(warrior, archer, world, 0.05);
  assert.equal(rBlocked.charged, false);
  assert.equal(warrior.x, spot.x);
});

test('v0.40.5: adaga secundária implícita usa histerese <=32 / <52 px, 1d4+mod(AGI) e preserva equipment.weaponKind', () => {
  const world = createWorldState(40503);
  world.monsters = [];
  world.animals = [];

  const archer = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const foe = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  resetCombatTransientState(archer);

  // Isola demais agentes para testar apenas o par archer-foe
  for (const a of world.agents) {
    if (a.id !== archer.id && a.id !== foe.id) {
      a.x = 2000;
      a.y = 2000;
    }
  }
  archer.x = 500;
  archer.y = 500;
  archer.stats = { vig: 4, agi: 8, ast: 4, cor: 4 }; // mod(AGI) = +2 (não AGI=8!)
  archer.equipment = {
    ...archer.equipment!,
    weaponKind: 'bow',
    weaponTier: 'iron',
    weaponDurability: 40,
    weaponMaxDurability: 40,
  };
  foe.alive = true;
  foe.unconscious = false;

  // Distância 60px -> arco
  foe.x = 560;
  foe.y = 500;
  assert.equal(resolveArcherWeaponStance(archer, world), 'bow');

  // Distância 30px -> entra em adaga
  foe.x = 530;
  assert.equal(resolveArcherWeaponStance(archer, world), 'dagger');
  assert.equal(getArcherStanceMemory(archer), 'dagger');

  // Faixa intermediária 45px (32 < d < 52) -> mantém adaga (histerese!)
  foe.x = 545;
  assert.equal(resolveArcherWeaponStance(archer, world), 'dagger');

  // Distância >= 52px -> volta ao arco
  foe.x = 552;
  assert.equal(resolveArcherWeaponStance(archer, world), 'bow');
  assert.equal(archer.equipment.weaponKind, 'bow');

  // Métricas da adaga implícita usam 1d4 + mod(AGI) (nunca AGI inteira nem bônus de arco)
  const daggerMetrics = resolveHeroAttackMetrics(archer, { implicitDagger: true });
  assert.equal(daggerMetrics.baseDie, 4);
  assert.equal(daggerMetrics.isRanged, false);
  assert.equal(daggerMetrics.isBowAttack, false);
  const expectedAgiMod = getStatModifier(archer.stats.agi);
  assert.equal(daggerMetrics.attrMod, expectedAgiMod);
  assert.equal(daggerMetrics.damageBonus, Math.max(1, Math.floor(expectedAgiMod * 0.8)));
  assert.ok(daggerMetrics.damageBonus < archer.stats.agi);

  // Não altera equipment.weaponKind nem consome durabilidade do arco
  resolveAgentVsAgentAttack(archer, foe, world, () => 0.9, { implicitDagger: true });
  assert.equal(archer.equipment.weaponKind, 'bow');
  assert.equal(archer.equipment.weaponDurability, 40);
});

test('v0.40.5: desvantagem à queima-roupa aplica-se apenas a ataques à distância e nunca a curas', () => {
  assert.equal(applyPointBlankDisadvantage('advantage'), 'normal');
  assert.equal(applyPointBlankDisadvantage('normal'), 'disadvantage');
  assert.equal(applyPointBlankDisadvantage('disadvantage'), 'disadvantage');

  const world = createWorldState(40504);
  const cleric = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const ally = world.agents.find((a) => a.species === 'human' && a.alive && a.id !== cleric.id)!;
  const goblin = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  cleric.guildMember = true;
  cleric.guildClass = 'Clérigo';
  cleric.classSkillCooldown = 0;
  cleric.x = 500;
  cleric.y = 500;
  ally.x = 524;
  ally.y = 500;
  ally.hp = Math.max(1, Math.floor(ally.maxHp * 0.4));
  ally.needs.health = 40;
  // Goblin colado a 20 px do Clérigo durante a cura
  goblin.x = 520;
  goblin.y = 500;
  world.pendingSurfaceVfx = [];
  const healed = tryCastClericHealingPrayer(cleric, world, () => 0.6);
  assert.ok(healed);
  assert.ok(ally.hp > Math.floor(ally.maxHp * 0.4));
  assert.ok(world.pendingSurfaceVfx.some((c) => c.kind === 'holy_heal' && c.skillLabel === 'Prece de Cura'));
});

test('v0.40.5: sucessão do Hobgoblin (piso 3, Dia >=14, cooldown 3 dias, ordenação determinística e saveManager)', () => {
  const world = createWorldState(40505);
  const camp = world.goblinCamps![0];
  const campGoblins = world.agents.filter((a) => a.species === 'goblin' && a.goblinCampId === camp.id);

  // Dia 1 inicial mantém 0 Hobgoblins
  assert.equal(campGoblins.some((g) => g.goblinRole === 'hobgoblin'), false);

  // Seleção determinística: exclui Xamã; ordena por level desc -> xp desc -> age desc -> id asc
  const shaman = campGoblins.find((g) => g.goblinRole === 'shaman')!;
  const others = campGoblins.filter((g) => g.goblinRole !== 'shaman').slice(0, 3);
  shaman.level = 10;
  shaman.xp = 9999;
  others[0].level = 3;
  others[0].xp = 20;
  others[0].age = 18;
  others[1].level = 3;
  others[1].xp = 20;
  others[1].age = 24;
  others[2].level = 2;
  others[2].xp = 99;
  others[2].age = 40;

  assert.equal(selectHobgoblinSuccessor([shaman, ...others])?.id, others[1].id);

  // Dia >= 14 com exatamente 3 goblins vivos e sem lastHobgoblinDeathDay -> promove imediatamente
  world.time.totalDays = 14;
  for (const g of campGoblins) {
    g.alive = others.some((o) => o.id === g.id);
    if (g.alive) g.lifeStage = 'adult';
  }
  camp.lastHobgoblinDeathDay = null;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(others[1].goblinRole, 'hobgoblin');

  // Morte do Hobgoblin registra lastHobgoblinDeathDay e bloqueia sucessão por 3 dias
  const killer = world.agents.find((a) => a.species === 'human' && a.alive)!;
  killer.x = others[1].x + 20;
  killer.y = others[1].y;
  others[1].hp = 1;
  others[1].needs.health = 1;
  world.time.totalDays = 15;
  resolveAgentVsAgentAttack(killer, others[1], world, () => 0.99);
  assert.equal(others[1].alive, false);
  assert.equal(camp.lastHobgoblinDeathDay, 15);

  // Sanitização no saveManager preserva lastHobgoblinDeathDay numérico válido
  const env = buildWorldSaveEnvelope(world, null, '2026-01-01T00:00:00.000Z');
  const parsed = parseWorldSaveJson(JSON.stringify(env));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    assert.equal(parsed.envelope.world.goblinCamps?.[0]?.lastHobgoblinDeathDay, 15);
  }

  // Recruta/mantém 3 vivos (outros 2 + shaman) e avança apenas 2 dias (17 - 15 < 3) -> não promove
  shaman.alive = true;
  shaman.lifeStage = 'adult';
  world.time.totalDays = 17;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(others[0].goblinRole === 'hobgoblin' || others[2].goblinRole === 'hobgoblin', false);

  // Dia 18 (18 - 15 >= 3) -> promove o próximo determinístico (others[0])
  world.time.totalDays = 18;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(others[0].goblinRole, 'hobgoblin');
});

test('v0.40.5: 6 VFX distintos de classe, duração 1.5s de etiqueta, teto global de 2 falas+etiquetas e zero sprites novos', () => {
  const classes = ['Cavaleiro', 'Arqueiro', 'Mago', 'Ladrão', 'Paladino', 'Clérigo'] as const;
  const expectedKinds = ['shield_bash', 'precise_shot', 'arcane_bolt', 'backstab', 'holy_smite', 'holy_heal'];
  for (let i = 0; i < classes.length; i++) {
    const spec = resolveGuildSkillSurfaceVfx(classes[i]);
    assert.ok(spec);
    assert.equal(spec.kind, expectedKinds[i]);
    assert.ok(spec.label.length > 0);
  }
  assert.equal(SURFACE_SKILL_TAG_DURATION_SEC, 1.5);

  // Paladino com HP cheio ainda emite holy_smite com skillLabel contra monstro na superfície
  const world = createWorldState(40506);
  const paladin = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const monster = world.monsters!.find((m) => !m.dungeonId && m.state !== 'dead')!;
  paladin.guildMember = true;
  paladin.guildClass = 'Paladino';
  paladin.classSkillCooldown = 0;
  paladin.hp = paladin.maxHp;
  paladin.needs.health = 100;
  monster.hp = 80;
  monster.maxHp = 80;
  monster.x = paladin.x + 24;
  monster.y = paladin.y;
  world.pendingSurfaceVfx = [];
  resolveAgentAttackMonster(paladin, monster, 'sword', world, () => 0.99);
  assert.ok(world.pendingSurfaceVfx.some((c) => c.kind === 'holy_smite' && c.skillLabel === 'Golpe Sagrado'));

  // Etiquetas competem no MESMO limite máx. 2 com falas: 2 falas urgentes vencem etiqueta e fala comum selecionada
  const pool = createSurfaceVfxPool();
  spawnSurfaceVfx(pool, {
    kind: 'shield_bash',
    x: 500,
    y: 500,
    targetX: 520,
    targetY: 500,
    skillLabel: 'Golpe de Escudo',
    color: '#60A5FA',
  });
  const [a0, a1, a2] = world.agents.filter((a) => a.species === 'human' && a.alive);
  for (const a of world.agents) {
    a.speech = null;
    a.inDungeonId = null;
    a.isInsideHouse = false;
    a.activeCamp = null;
  }
  a0.x = 500;
  a0.y = 500;
  a0.speech = { text: 'Fala comum', timer: 3, priority: 2 };
  a1.x = 510;
  a1.y = 500;
  a1.speech = { text: 'Socorro! Às armas!', timer: 3, priority: 9 };
  a2.x = 520;
  a2.y = 500;
  a2.speech = { text: 'Vou curar você!', timer: 3, priority: 8 };

  const selected = { type: 'agent' as const, id: a0.id };
  const cam = { x: 510, y: 500, zoom: 1.5 };
  const bounds = { left: 0, right: 1200, top: 0, bottom: 1200 };

  const speechOnly = selectActiveTextSpeechIds(world, cam, selected, bounds);
  assert.equal(speechOnly.has(a1.id), true);
  assert.equal(speechOnly.has(a2.id), true);
  assert.equal(speechOnly.has(a0.id), false);

  const combined = selectActiveSurfaceBubbles(world, cam, selected, pool.skillTags, bounds);
  assert.equal(combined.speechIds.size + combined.skillTagIndices.length, 2);
  assert.equal(combined.skillTagIndices.length, 0);
  // Mesmo com a etiqueta omitida, o VFX do golpe continua ativo no pool!
  assert.equal(pool.slots.some((s) => s.active && s.kind === 'shield_bash'), true);

  // Sem falas urgentes, etiqueta entra junto com a fala comum (total <= 2)
  a1.speech = null;
  a2.speech = null;
  const combinedQuiet = selectActiveSurfaceBubbles(world, cam, selected, pool.skillTags, bounds);
  assert.equal(combinedQuiet.speechIds.size + combinedQuiet.skillTagIndices.length, 2);
  assert.equal(combinedQuiet.skillTagIndices.length, 1);

  // Garantia de ZERO sprites novos (292)
  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const count = Array.isArray(manifest.sprites)
    ? manifest.sprites.length
    : Object.keys(manifest.sprites ?? manifest).length;
  assert.equal(count, 292);
});
