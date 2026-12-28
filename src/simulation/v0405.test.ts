import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import {
  applyPointBlankDisadvantage,
  findNearestActiveHostileDist,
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
import { stepVendettaMissions } from './warfareEthics';
import { isPointInWater, isPointOnBridge } from './mapGenerator';
import { buildWorldSaveEnvelope, parseWorldSaveJson } from '../storage/saveManager';
import {
  createSurfaceVfxPool,
  spawnSurfaceVfx,
  SURFACE_SKILL_TAG_DURATION_SEC,
} from '../render/surfaceCombatVfx';
import {
  consumeDungeonVisualEvent,
  createDungeonRoomChoreographyState,
} from '../render/dungeonChoreography';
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

  // Integridade da contagem de sprites no manifesto (300 base + 2 montarias Nêmesis na v0.41.5 Corte 2 Passo A = 302)
  const manifestPath = path.resolve(process.cwd(), 'public/sprites/manifest.json');
  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  const count = Array.isArray(manifest.sprites)
    ? manifest.sprites.length
    : Object.keys(manifest.sprites ?? manifest).length;
  assert.equal(count, 302);
});

// ---------------------------------------------------------------------------
// Endurecimento v0.40.5b (5 testes)
// ---------------------------------------------------------------------------
test('v0.40.5b (5): Duelo de vingança com arqueiro à curta distância e Tiro Preciso disponível respeita postura de adaga', () => {
  const world = createWorldState(40551);
  world.monsters = [];
  world.animals = [];

  const [archer, rival] = world.agents.filter((a) => a.species === 'human' && a.alive);
  for (const a of world.agents) {
    if (a.id !== archer.id && a.id !== rival.id) {
      a.x = 2200;
      a.y = 2200;
    }
  }
  resetCombatTransientState(archer);
  resetCombatTransientState(rival);

  archer.guildMember = true;
  archer.guildClass = 'Arqueiro';
  archer.classSkillCooldown = 0; // Tiro Preciso disponível!
  archer.combatCooldown = 0;
  archer.equipment = {
    ...archer.equipment!,
    weaponKind: 'bow',
    weaponTier: 'iron',
    weaponDurability: 50,
    weaponMaxDurability: 50,
  };
  archer.x = 600;
  archer.y = 600;
  archer.hp = archer.maxHp;
  archer.unconscious = false;

  rival.guildMember = false;
  rival.guildClass = undefined;
  rival.combatCooldown = 10; // Rival segura golpe para isolar ação do arqueiro
  rival.x = 626; // 26px <= 32px -> deve entrar em adaga implícita
  rival.y = 600;
  rival.hp = 200;
  rival.maxHp = 200;
  rival.unconscious = false;
  rival.villageId = archer.villageId; // Mesmo vilarejo -> valida hostilidade de duelo

  archer.vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: rival.id,
    targetVillageId: rival.villageId,
    phase: 'dueling',
    expiresSec: 40,
    blessedByAspect: undefined,
  };
  world.pendingSurfaceVfx = [];

  stepVendettaMissions(world, 0.1, () => 0.9);

  assert.equal(getArcherStanceMemory(archer), 'dagger', 'Arqueiro em duelo a <=32px deve assumir postura de adaga');
  assert.equal(archer.equipment.weaponKind, 'bow', 'equipment.weaponKind deve permanecer bow');
  assert.equal(archer.equipment.weaponDurability, 50, 'Arco não deve gastar durabilidade ao usar adaga implícita');
  assert.equal(archer.classSkillCooldown, 0, 'Tiro Preciso NÃO deve disparar nem anular penalidade à queima-roupa no duelo');
  assert.equal(
    world.pendingSurfaceVfx.some((c) => c.kind === 'precise_shot'),
    false,
    'Não deve emitir VFX de Tiro Preciso à queima-roupa no duelo'
  );
});

test('v0.40.5b (6): Adaga secundária ignora alvos inativos/não-hostis (inclusive extraTarget), seleciona hostil mais próximo e respeita fronteiras 32px/52px', () => {
  const world = createWorldState(40552);
  world.monsters = [];
  world.animals = [];

  const archer = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const goblins = world.agents.filter((a) => a.species === 'goblin');
  const [gobNear, gobFar, gobDead, gobDown] = goblins;
  for (const a of world.agents) {
    if (a.id !== archer.id) {
      a.x = 2400;
      a.y = 2400;
      if (a.species === 'goblin' && a.id !== gobNear.id && a.id !== gobFar.id) {
        a.alive = false;
      }
    }
  }
  resetCombatTransientState(archer);
  archer.x = 600;
  archer.y = 600;
  archer.equipment = { ...archer.equipment!, weaponKind: 'bow', weaponTier: 'iron' };

  // Alvo morto colado (10px), inconsciente colado (12px) e presa pacífica fugindo (15px) devem ser ignorados mesmo como extraTarget
  gobDead.alive = false;
  gobDead.x = 610;
  gobDead.y = 600;

  gobDown.alive = true;
  gobDown.unconscious = true;
  gobDown.x = 612;
  gobDown.y = 600;

  // Isola os dois goblins ativos enquanto valida que inativos e presa fugindo retornam Infinity
  gobNear.alive = false;
  gobFar.alive = false;

  const fleeingPrey = {
    id: 'an_flee_405b',
    species: 'deer' as const,
    x: 615,
    y: 600,
    vx: 0,
    vy: 0,
    facing: 1 as 1 | -1,
    walkPhase: 0,
    health: 20,
    maxHealth: 20,
    armorClass: 11,
    hasAntlers: false,
    scale: 1,
    coatColor: '#9C6B3C',
    fadeTimer: 0,
    state: 'fleeing' as const,
    stateTimer: 5,
    targetPos: null,
  };
  world.animals = [fleeingPrey];

  assert.equal(findNearestActiveHostileDist(archer, world, gobDead), Infinity);
  assert.equal(findNearestActiveHostileDist(archer, world, gobDown), Infinity);
  assert.equal(findNearestActiveHostileDist(archer, world, fleeingPrey), Infinity);
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: fleeingPrey }), 'bow');
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: gobDead }), 'bow');
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: gobDown }), 'bow');

  // Múltiplos inimigos ativos: gobFar a 80px e gobNear exatamente a 32px -> entra em dagger
  gobFar.alive = true;
  gobFar.unconscious = false;
  gobFar.x = 680;
  gobFar.y = 600;
  gobNear.alive = true;
  gobNear.unconscious = false;
  gobNear.x = 632; // exatamente 32px
  gobNear.y = 600;
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: gobFar }), 'dagger');

  // Exatamente 51.9px -> mantém dagger (histerese < 52px)
  gobNear.x = 651.9;
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: gobFar }), 'dagger');

  // Exatamente 52px -> retorna para bow
  gobNear.x = 652;
  assert.equal(resolveArcherWeaponStance(archer, world, { extraTarget: gobFar }), 'bow');
});

test('v0.40.5b (7): Investida do guerreiro bloqueia contra água sem ponte ativa, ponte incompleta e obstáculo no meio do trajeto', () => {
  const world = createWorldState(40553);
  const warrior = world.agents.find((a) => a.species === 'human' && a.alive)!;
  const archer = world.agents.find((a) => a.species === 'goblin' && a.alive)!;
  world.structures = [];
  world.resources = [];
  world.map.decor = [];
  world.lostGodStatues = [];
  archer.alive = true;
  archer.unconscious = false;
  archer.goblinRole = 'archer';
  warrior.alive = true;
  warrior.unconscious = false;

  // Encontra um ponto seco imediatamente ao lado de água para testar água e ponte de forma determinística
  const river = world.map.river!;
  let bankX = 0;
  let bankY = 0;
  let waterDirX = 0;
  let waterDirY = 0;
  let foundBank = false;
  for (let y = 160; y < world.map.height - 160 && !foundBank; y += 20) {
    for (let x = 160; x < world.map.width - 160 && !foundBank; x += 20) {
      if (isPointInWater(x, y, world.map, 4)) continue;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        if (isPointInWater(x + dx * 18, y + dy * 18, world.map, 4)) {
          bankX = x;
          bankY = y;
          waterDirX = dx;
          waterDirY = dy;
          foundBank = true;
          break;
        }
      }
    }
  }
  assert.ok(river && foundBank, 'Mapa deve possuir margem de água para teste de bloqueio');

  // 7a) Água sem ponte ativa bloqueia avanço além da margem
  world.map.bridge = { ...world.map.bridge, enabled: false };
  resetCombatTransientState(warrior);
  warrior.x = bankX;
  warrior.y = bankY;
  archer.x = bankX + waterDirX * 110;
  archer.y = bankY + waterDirY * 110;
  const waterRes = tryWarriorGapCloserCharge(warrior, archer, world, 0.05);
  assert.equal(isPointInWater(warrior.x, warrior.y, world.map, 4), false, 'Investida não pode terminar dentro da água');
  if (waterRes.charged) {
    assert.ok(waterRes.movedDist < 24, 'Investida deve parar antes da borda da água');
  }

  // 7b) Ponte desativada sobre a água NÃO libera passagem
  const midBridgeX = bankX + waterDirX * 36;
  const midBridgeY = bankY + waterDirY * 36;
  world.map.bridge = {
    x: midBridgeX,
    y: midBridgeY,
    width: 120,
    height: 70,
    angle: 0,
    enabled: false,
  };
  assert.equal(isPointOnBridge(midBridgeX, midBridgeY, world.map.bridge), false);
  resetCombatTransientState(warrior);
  warrior.x = bankX;
  warrior.y = bankY;
  const incBridgeRes = tryWarriorGapCloserCharge(warrior, archer, world, 0.05);
  assert.equal(isPointInWater(warrior.x, warrior.y, world.map, 4), false, 'Ponte desativada não deve permitir atravessar água');
  if (incBridgeRes.charged) {
    assert.ok(incBridgeRes.movedDist < 24);
  }

  // 7c) Obstáculo sólido no meio do trajeto (início livre, bloqueado no meio) interrompe sem atravessar
  const spot = findDryFlatSpot(world, 600, 600);
  resetCombatTransientState(warrior);
  warrior.x = spot.x;
  warrior.y = spot.y;
  archer.x = spot.x + 120;
  archer.y = spot.y;
  // Veio de ferro colocado em spot.x + 42 (início em 6..18px livre, bloqueado antes de atravessar)
  world.resources.push({
    id: 'res_mid_obs',
    kind: 'ore_vein_iron',
    x: spot.x + 42,
    y: spot.y,
    amount: 100,
    maxAmount: 100,
    variant: 'iron',
    scale: 1,
    flipX: 1,
    regenTimer: 0,
    swayOffset: 0,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  });
  const obsRes = tryWarriorGapCloserCharge(warrior, archer, world, 0.05);
  assert.equal(obsRes.charged, true, 'Deve avançar o trecho inicial seguro');
  assert.ok(warrior.x < spot.x + 30, 'Deve interromper antes do obstáculo no meio do caminho sem atravessá-lo');
});

test('v0.40.5b (8): Sucessão do Hobgoblin exige 3.0 dias contínuos completos, suporta save legado e desempata por id', () => {
  const world = createWorldState(40554);
  const camp = world.goblinCamps![0];
  const campGoblins = world.agents.filter((a) => a.species === 'goblin' && a.goblinCampId === camp.id);
  const nonShamans = campGoblins.filter((g) => g.goblinRole !== 'shaman').slice(0, 3);
  assert.equal(nonShamans.length, 3);

  // Desempate determinístico por id asc quando level, xp e age são idênticos
  for (const g of nonShamans) {
    g.level = 3;
    g.xp = 50;
    g.age = 20;
    g.alive = true;
    g.lifeStage = 'adult';
  }
  const expectedById = [...nonShamans].sort((a, b) => a.id.localeCompare(b.id))[0];
  assert.equal(selectHobgoblinSuccessor(nonShamans)?.id, expectedById.id);

  // Promove o primeiro no Dia 14 (0.0)
  for (const g of campGoblins) {
    g.alive = nonShamans.some((o) => o.id === g.id);
    if (g.alive) g.lifeStage = 'adult';
  }
  camp.lastHobgoblinDeathDay = null;
  camp.lastHobgoblinDeathTime = null;
  world.time.totalDays = 14;
  world.time.dayProgress = 0.0;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(expectedById.goblinRole, 'hobgoblin');

  // Morte no fim do Dia 15 (15.9) -> só pode promover em 18.9 (não em 18.0 nem 18.8!)
  const killer = world.agents.find((a) => a.species === 'human' && a.alive)!;
  killer.x = expectedById.x + 18;
  killer.y = expectedById.y;
  expectedById.hp = 1;
  expectedById.needs.health = 1;
  world.time.totalDays = 15;
  world.time.dayProgress = 0.9;
  resolveAgentVsAgentAttack(killer, expectedById, world, () => 0.99);
  assert.equal(expectedById.alive, false);
  assert.equal(camp.lastHobgoblinDeathDay, 15);
  assert.ok(Math.abs((camp.lastHobgoblinDeathTime ?? 0) - 15.9) < 1e-6);

  // Round-trip saveManager preserva fração exata de lastHobgoblinDeathTime
  const env = buildWorldSaveEnvelope(world, null, '2026-01-01T00:00:00.000Z');
  const parsed = parseWorldSaveJson(JSON.stringify(env));
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const savedCamp = parsed.envelope.world.goblinCamps?.[0];
    assert.ok(Math.abs((savedCamp?.lastHobgoblinDeathTime ?? 0) - 15.9) < 1e-6);
  }

  // Repõe 3º vivo (xamã) e testa fronteiras exatas
  const shaman = campGoblins.find((g) => g.goblinRole === 'shaman')!;
  shaman.alive = true;
  shaman.lifeStage = 'adult';
  const survivors = nonShamans.filter((g) => g.id !== expectedById.id);

  // Início do 3º dia (18.0 -> apenas 2.1 dias corridos) -> BLOQUEADO!
  world.time.totalDays = 18;
  world.time.dayProgress = 0.0;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(survivors.some((g) => g.goblinRole === 'hobgoblin'), false);

  // 18.8 (2.9 dias corridos) -> AINDA BLOQUEADO!
  world.time.totalDays = 18;
  world.time.dayProgress = 0.8;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(survivors.some((g) => g.goblinRole === 'hobgoblin'), false);

  // 18.9 (3.0 dias completos) -> DESBLOQUEADO!
  world.time.totalDays = 18;
  world.time.dayProgress = 0.9;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(survivors.some((g) => g.goblinRole === 'hobgoblin'), true);

  // Save legado sem nenhuma data -> elegível imediatamente no próximo ciclo
  for (const g of survivors) g.goblinRole = 'warrior';
  camp.lastHobgoblinDeathDay = null;
  camp.lastHobgoblinDeathTime = null;
  world.time.totalDays = 19;
  world.time.dayProgress = 0.1;
  updateGoblinCampsDaily(world, () => 0.5);
  assert.equal(survivors.some((g) => g.goblinRole === 'hobgoblin'), true);
});

test('v0.40.5b (9): Prioridade estrita de balões vence selecionado na fogueira e etiqueta (mantendo VFX); dungeon emite precise_shot', () => {
  const world = createWorldState(40555);
  const [selectedAg, urgentA, urgentB] = world.agents.filter((a) => a.species === 'human' && a.alive);
  for (const a of world.agents) {
    a.speech = null;
    a.inDungeonId = null;
    a.isInsideHouse = false;
    a.activeCamp = null;
  }

  // Fogueira exatamente junto ao agente selecionado + socializing para maximizar bônus antigo (nearFire+selected+socializing)
  world.structures.push({
    id: 'str_fire_405b',
    kind: 'campfire',
    name: 'Fogueira Central',
    villageId: world.villages[0]?.id,
    x: 500,
    y: 500,
    complete: true,
    buildProgress: 100,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B5A2B',
    woodTone: '#8B5A2B',
    variant: 0,
  });

  selectedAg.x = 505;
  selectedAg.y = 500;
  selectedAg.action = 'socializing';
  selectedAg.speech = { text: 'Bela noite perto da fogueira.', timer: 4, priority: 5 };

  urgentA.x = 640; // longe da fogueira
  urgentA.y = 500;
  urgentA.action = 'defending';
  urgentA.speech = { text: 'Socorro! Às armas!', timer: 3, priority: 6 };

  urgentB.x = 660; // longe da fogueira
  urgentB.y = 500;
  urgentB.action = 'defending';
  urgentB.speech = { text: 'Vou curar você!', timer: 3, priority: 6 };

  const pool = createSurfaceVfxPool();
  spawnSurfaceVfx(pool, {
    kind: 'precise_shot',
    x: 510,
    y: 510,
    targetX: 600,
    targetY: 510,
    skillLabel: 'Tiro Preciso',
    color: '#FBBF24',
  });

  const sel = { type: 'agent' as const, id: selectedAg.id };
  const cam = { x: 520, y: 500, zoom: 1.5 };
  const bounds = { left: 0, right: 1200, top: 0, bottom: 1200 };

  // 2 falas urgentes (priority 6, longe da fogueira) DEVEM vencer o selecionado na fogueira E a etiqueta
  const speechIds = selectActiveTextSpeechIds(world, cam, sel, bounds);
  assert.equal(speechIds.has(urgentA.id), true);
  assert.equal(speechIds.has(urgentB.id), true);
  assert.equal(speechIds.has(selectedAg.id), false);

  const combined = selectActiveSurfaceBubbles(world, cam, sel, pool.skillTags, bounds);
  assert.equal(combined.speechIds.size, 2);
  assert.equal(combined.speechIds.has(urgentA.id), true);
  assert.equal(combined.speechIds.has(urgentB.id), true);
  assert.equal(combined.speechIds.has(selectedAg.id), false);
  assert.equal(combined.skillTagIndices.length, 0);
  // Mesmo com a etiqueta omitida, o VFX do golpe continua ativo!
  assert.equal(pool.slots.some((s) => s.active && s.kind === 'precise_shot'), true);

  // Sem falas urgentes, a etiqueta (Faixa 2) vence o agente selecionado perto da fogueira (Faixa 1)!
  urgentB.speech = null;
  const oneUrgent = selectActiveSurfaceBubbles(world, cam, sel, pool.skillTags, bounds);
  assert.equal(oneUrgent.speechIds.has(urgentA.id), true);
  assert.equal(oneUrgent.skillTagIndices.length, 1);
  assert.equal(oneUrgent.speechIds.has(selectedAg.id), false);

  // Na masmorra, Tiro Preciso usa kind visual distinto 'precise_shot'
  const dgnChoreo = createDungeonRoomChoreographyState();
  consumeDungeonVisualEvent(dgnChoreo, {
    seq: 1,
    vfxKind: 'precise_shot',
    sourceId: selectedAg.id,
    targetId: urgentA.id,
    skillLabel: 'Tiro Preciso',
    floatText: '-12',
    floatColor: '#FDE047',
    atMs: 1000,
  });
  assert.equal(dgnChoreo.vfxPool.some((s) => s.active && s.kind === 'precise_shot'), true);
  assert.equal(dgnChoreo.floatPool.some((s) => s.active && s.text === 'Tiro Preciso' && s.color === '#FBBF24'), true);
});

