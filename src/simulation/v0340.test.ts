import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  computeIndividualBodyScale,
  resolveHumanoidRigProfile,
  RIG_TEMPLATE_HUMANOID,
} from '../render/villagerRig';
import { tintRigSkinBuffer } from '../render/spriteTintCache';
import {
  getDecorFootY,
  getResourceFootY,
  getStructureFootY,
} from '../render/canvasRenderer';
import {
  circlesOverlap,
  clearNaturalObstaclesInFootprint,
  getDecorFootprintRadius,
  getSolidCollisionRadiusForDecor,
  getSolidCollisionRadiusForResource,
  getSolidCollisionRadiusForStructure,
  isPointInsideHill,
  resolveSolidObstacleSlide,
} from './placement';
import {
  createRng,
  generateValley,
  isPointInDrySandStrip,
  moveEntityTowardWithBridge,
} from './mapGenerator';
import { createWorldState, stepWorld } from './engine';
import { foundBanditCamp } from './bandits';
import type { DecorProp, ResourceNode, Structure } from '../types/world';

test('v0.34.0: computeIndividualBodyScale é determinístico, varia entre IDs e respeita faixas 0.92–1.08 / 0.94–1.06', () => {
  const neutral = computeIndividualBodyScale('');
  assert.deepEqual(neutral, { heightScale: 1, widthScale: 1 });

  const heights = new Set<number>();
  const widths = new Set<number>();
  for (let i = 1; i <= 40; i++) {
    const id = `ag_${i}`;
    const a = computeIndividualBodyScale(id);
    const b = computeIndividualBodyScale(id);
    assert.deepEqual(a, b, 'mesmo agent.id deve gerar exatamente a mesma proporção');
    assert.ok(a.heightScale >= 0.92 && a.heightScale <= 1.08, `heightScale fora da faixa: ${a.heightScale}`);
    assert.ok(a.widthScale >= 0.94 && a.widthScale <= 1.06, `widthScale fora da faixa: ${a.widthScale}`);
    heights.add(Math.round(a.heightScale * 1000));
    widths.add(Math.round(a.widthScale * 1000));
  }
  assert.ok(heights.size >= 15, 'deve haver variação perceptível de altura entre indivíduos');
  assert.ok(widths.size >= 15, 'deve haver variação perceptível de largura entre indivíduos');
});

test('v0.34.0: Hobgoblin tem escala maior que goblin comum e goblin criança permanece menor', () => {
  const commonGoblin = resolveHumanoidRigProfile('adult', 'male', 'human', 'goblin', 'scavenger');
  const hobgoblin = resolveHumanoidRigProfile('adult', 'male', 'human', 'goblin', 'hobgoblin');
  const goblinChild = resolveHumanoidRigProfile('child', 'male', 'human', 'goblin', 'scavenger');

  assert.equal(commonGoblin.bodyScaleX, RIG_TEMPLATE_HUMANOID.goblinScale.scaleX);
  assert.equal(commonGoblin.bodyScaleY, RIG_TEMPLATE_HUMANOID.goblinScale.scaleY);
  assert.ok(hobgoblin.bodyScaleX > commonGoblin.bodyScaleX, 'Hobgoblin deve ser mais largo que goblin comum');
  assert.ok(hobgoblin.bodyScaleY > commonGoblin.bodyScaleY, 'Hobgoblin deve ser mais alto que goblin comum');
  assert.ok(goblinChild.bodyScaleY < commonGoblin.bodyScaleY, 'Goblin criança deve ser menor que goblin adulto');
});

test('v0.34.0: tintRigSkinBuffer tinge pele humana preservando contorno #3b2f24, esclera branca e pele verde Orc', () => {
  // 4 pixels RGBA: [0]=pele clara, [1]=contorno #3b2f24, [2]=esclera branca, [3]=pele verde Orc
  const buf = new Uint8ClampedArray([
    240, 198, 162, 255, // pele clara típica do rigsheet
    59, 47, 36, 255,    // contorno #3b2f24
    250, 249, 246, 255, // branco do olho
    122, 168, 94, 255,  // pele verde Orc/Goblin
  ]);

  tintRigSkinBuffer(buf, '#8E5C3E', false);

  // Pixel 0 (pele) deve escurecer significativamente rumo a #8E5C3E
  assert.ok(buf[0] < 180 && buf[1] < 130 && buf[2] < 100, `pele deveria ter sido tingida: rgb(${buf[0]},${buf[1]},${buf[2]})`);
  // Pixel 1 (contorno) intacto
  assert.deepEqual([buf[4], buf[5], buf[6]], [59, 47, 36]);
  // Pixel 2 (esclera branca) intacto
  assert.deepEqual([buf[8], buf[9], buf[10]], [250, 249, 246]);
  // Pixel 3 (verde Orc) intacto
  assert.deepEqual([buf[12], buf[13], buf[14]], [122, 168, 94]);
});

test('v0.34.0: Y-sort unificado por footY ordena tocos atrás de casas e arbustos atrás de rochas', () => {
  const house: Pick<Structure, 'kind' | 'y' | 'level' | 'complete'> = {
    kind: 'house',
    y: 500,
    level: 1,
    complete: true,
  };
  const stumpBehindHouse: Pick<ResourceNode, 'kind' | 'y' | 'treeStage' | 'scale'> = {
    kind: 'tree',
    y: 512,
    treeStage: 'stump',
    scale: 1,
  };
  assert.ok(
    getResourceFootY(stumpBehindHouse) < getStructureFootY(house),
    'toco logo atrás da fachada da casa não pode desenhar por cima do telhado/fachada'
  );

  const rock: Pick<DecorProp, 'kind' | 'y' | 'scale'> = {
    kind: 'rock',
    y: 600,
    scale: 1,
  };
  const bushSameY: Pick<ResourceNode, 'kind' | 'y' | 'treeStage' | 'scale'> = {
    kind: 'berry_bush',
    y: 600,
    treeStage: 'adult',
    scale: 1,
  };
  assert.ok(
    getResourceFootY(bushSameY) < getDecorFootY(rock),
    'arbusto na mesma coordenada Y que rocha deve respeitar a base mais baixa da rocha'
  );
});

test('v0.34.0: geração de mapa respeita faixa de areia seca, colinas e footprintRadius entre rochas e vegetação', () => {
  const generated = generateValley(34001, 'winding_river');
  const { map } = generated;
  const solidRocks = map.decor.filter((d) => d.kind === 'rock' || d.kind === 'coastal_rock');

  for (const p of map.decor) {
    if (p.kind === 'tuft' || p.kind === 'flower' || p.kind === 'mushroom') {
      assert.equal(
        isPointInDrySandStrip(p.x, p.y, map),
        false,
        `decor ${p.kind} em (${p.x.toFixed(1)},${p.y.toFixed(1)}) não pode surgir na faixa de areia seca`
      );
      assert.equal(
        isPointInsideHill(p.x, p.y, map.hills, 0),
        false,
        `decor ${p.kind} em (${p.x.toFixed(1)},${p.y.toFixed(1)}) não pode surgir dentro de colina`
      );
      const pr = getDecorFootprintRadius(p);
      for (const rk of solidRocks) {
        assert.equal(
          circlesOverlap(p.x, p.y, pr, rk.x, rk.y, getDecorFootprintRadius(rk)),
          false,
          `decor ${p.kind} não pode sobrepor footprintRadius de rocha`
        );
      }
    }
    if (p.kind === 'reed') {
      assert.equal(
        isPointInsideHill(p.x, p.y, map.hills, 0),
        false,
        `junco em (${p.x.toFixed(1)},${p.y.toFixed(1)}) não pode surgir dentro de colina`
      );
    }
  }
});

test('v0.34.0: foundBanditCamp limpa obstáculos naturais no footprint da bandit_tent', () => {
  const world = createWorldState(34002);
  const cx = 3600;
  const cy = 2400;
  world.resources.push({
    id: 'res_test_stump_bandit',
    kind: 'tree',
    variant: 'oak',
    treeStage: 'stump',
    x: cx + 8,
    y: cy + 4,
    amount: 1,
    maxAmount: 1,
    scale: 1,
    regenTimer: 0,
    flipX: 1,
    swayOffset: 0,
    hitFlash: 0,
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  });
  world.map.decor.push({
    x: cx - 10,
    y: cy + 2,
    kind: 'rock',
    color: '#938D80',
    scale: 1,
  });

  const beforeRockCount = world.map.decor.filter(
    (d) => d.kind === 'rock' && Math.hypot(d.x - cx, d.y - cy) < 20
  ).length;
  assert.ok(beforeRockCount >= 1);

  const camp = foundBanditCamp(world, createRng(34003), { x: cx, y: cy });
  assert.ok(camp !== null, 'acampamento bandido forçado em terra seca deve ser criado');
  assert.equal(
    world.resources.some((r) => r.id === 'res_test_stump_bandit'),
    false,
    'toco sob bandit_tent deve ser limpo automaticamente'
  );
  assert.equal(
    world.map.decor.some((d) => d.kind === 'rock' && Math.hypot(d.x - cx, d.y - cy) < 20),
    false,
    'rocha sob bandit_tent deve ser limpa automaticamente'
  );

  // Confirma também clearNaturalObstaclesInFootprint direto
  world.resources.push({
    id: 'res_test_bush_clear',
    kind: 'berry_bush',
    variant: 'oak',
    treeStage: 'adult',
    x: cx + 200,
    y: cy,
    amount: 4,
    maxAmount: 4,
    scale: 1,
    regenTimer: 0,
    flipX: 1,
    swayOffset: 0,
    hitFlash: 0,
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  });
  const cleared = clearNaturalObstaclesInFootprint(world, cx + 200, cy, 'house');
  assert.equal(cleared.removedResources, 1);
});

test('v0.34.0: colisão circular desliza tangencialmente ao redor de casa/rocha e isenta destino na porta/árvore', () => {
  const world = createWorldState(34004);
  const obsX = world.villages[0].centerX + 260;
  const obsY = world.villages[0].centerY;
  const house: Structure = {
    id: 'house_slide_test',
    kind: 'house',
    name: 'Casa Teste',
    villageId: world.villages[0].id,
    x: obsX,
    y: obsY,
    buildProgress: 100,
    complete: true,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 3,
    roofColor: '#9A4A38',
    woodTone: '#8C6849',
    variant: 0,
  };
  world.structures.push(house);

  const solidR = getSolidCollisionRadiusForStructure(house);
  const entityR = 10;
  const combinedR = solidR + entityR;

  // 1. Caminhando através da casa para um destino distante: deve deslizar fora do círculo sólido
  const startX = obsX - combinedR - 2;
  const startY = obsY + 4;
  const targetFarX = obsX + 180;
  const targetFarY = obsY + 4;
  const slid = resolveSolidObstacleSlide(
    startX,
    startY,
    startX + 14,
    startY,
    targetFarX,
    targetFarY,
    14,
    entityR,
    world
  );
  assert.equal(slid.slid, true, 'deve detectar colisão e acionar deslizamento tangencial');
  const distAfter = Math.hypot(slid.x - obsX, slid.y - (obsY - 4));
  assert.ok(distAfter >= combinedR - 0.5, `entidade não deve penetrar a casa (dist=${distAfter.toFixed(2)}, min=${combinedR})`);
  assert.ok(Math.abs(slid.y - startY) > 0.5, 'deslizamento deve deslocar lateralmente ao redor da parede');

  // 2. Caminhando para a porta da própria casa: obstáculo é isento para permitir entrada
  const doorTargetX = obsX;
  const doorTargetY = obsY + 12;
  const exempt = resolveSolidObstacleSlide(
    startX,
    startY,
    startX + 14,
    startY,
    doorTargetX,
    doorTargetY,
    14,
    entityR,
    world
  );
  assert.equal(exempt.slid, false, 'destino dentro da própria casa deve isentar colisão para permitir entrada');

  // 3. Verifica que moveEntityTowardWithBridge contorna obstáculo (entityRadius=6 e núcleo em y-4) e monstros se separam
  const moveMinR = solidR + 6;
  const walker = { x: obsX - moveMinR - 6, y: obsY - 1, vx: 0, vy: 0, facing: 1 as 1 | -1, walkPhase: 0 };
  for (let s = 0; s < 12; s++) {
    moveEntityTowardWithBridge(walker, obsX + 140, obsY - 1, 55, 0.1, world);
  }
  assert.ok(
    Math.hypot(walker.x - obsX, walker.y - (obsY - 4)) >= moveMinR - 2,
    'moveEntityTowardWithBridge deve manter entidade fora da área sólida ao contornar'
  );

  // 4. Raios sólidos de árvore adulta vs. toco e rocha vs. tufo
  assert.ok(getSolidCollisionRadiusForResource({ kind: 'tree', treeStage: 'adult', scale: 1 }) > 0);
  assert.equal(getSolidCollisionRadiusForResource({ kind: 'tree', treeStage: 'stump', scale: 1 }), 0);
  assert.ok(getSolidCollisionRadiusForDecor({ kind: 'rock', scale: 1 }) > 0);
  assert.equal(getSolidCollisionRadiusForDecor({ kind: 'tuft', scale: 1 }), 0);

  // 5. Separação entre monstros ativos no stepWorld
  const mx = world.villages[0].centerX + 420;
  const my = world.villages[0].centerY;
  const testMonsters = [
    {
      id: 'm_sep_1',
      species: 'slime' as const,
      name: 'Slime A',
      isBoss: false,
      dangerTier: 1 as const,
      dungeonId: null,
      homeX: mx,
      homeY: my,
      leashRadius: 200,
      x: mx,
      y: my,
      vx: 0,
      vy: 0,
      facing: 1 as const,
      walkPhase: 0,
      state: 'idle' as const,
      stateTimer: 5,
      targetPos: null,
      aggroTargetId: null,
      stats: { vig: 4, agi: 4, ast: 2, cor: 4 },
      hp: 20,
      maxHp: 20,
      armorClass: 10,
      attackBonus: 2,
      damageDie: 4,
      damageBonus: 1,
      attackCooldownMax: 1.5,
      combatCooldown: 0,
      attackAnimTimer: 0,
      hitAnimTimer: 0,
      attackCount: 0,
      regenTimer: 0,
      fireSuppressedTimer: 0,
      fadeTimer: 3.5,
    },
    {
      id: 'm_sep_2',
      species: 'slime' as const,
      name: 'Slime B',
      isBoss: false,
      dangerTier: 1 as const,
      dungeonId: null,
      homeX: mx + 2,
      homeY: my + 1,
      leashRadius: 200,
      x: mx + 2,
      y: my + 1,
      vx: 0,
      vy: 0,
      facing: 1 as const,
      walkPhase: 0,
      state: 'idle' as const,
      stateTimer: 5,
      targetPos: null,
      aggroTargetId: null,
      stats: { vig: 4, agi: 4, ast: 2, cor: 4 },
      hp: 20,
      maxHp: 20,
      armorClass: 10,
      attackBonus: 2,
      damageDie: 4,
      damageBonus: 1,
      attackCooldownMax: 1.5,
      combatCooldown: 0,
      attackAnimTimer: 0,
      hitAnimTimer: 0,
      attackCount: 0,
      regenTimer: 0,
      fireSuppressedTimer: 0,
      fadeTimer: 3.5,
    },
  ];
  world.monsters = testMonsters;
  const initialDist = Math.hypot(
    testMonsters[1].x - testMonsters[0].x,
    testMonsters[1].y - testMonsters[0].y
  );
  for (let i = 0; i < 6; i++) {
    stepWorld(world, 0.1);
  }
  const finalDist = Math.hypot(
    testMonsters[1].x - testMonsters[0].x,
    testMonsters[1].y - testMonsters[0].y
  );
  assert.ok(finalDist > initialDist + 1, `monstros sobrepostos devem se separar suavemente (${initialDist.toFixed(2)} -> ${finalDist.toFixed(2)})`);
});
