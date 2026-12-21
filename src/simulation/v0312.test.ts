import test from 'node:test';
import assert from 'node:assert/strict';
import { computeZoomAudioTargets } from '../audio/soundEngine';
import {
  clearCorpses,
  getBloodColorForEntity,
  getCorpses,
  registerCorpse,
  resolveCorpseVisualSpec,
} from '../render/corpseManager';
import {
  createAmbientLifeState,
  updateAmbientLife,
} from '../render/ambientLife';
import {
  createWorldRenderer,
  MAX_ZOOM,
  MIN_ZOOM,
  pickEntityAtWorldPos,
  selectActiveTextSpeechIds,
} from '../render/canvasRenderer';
import { getChunkTextureSignature } from '../render/drawTerrain';
import { buildDungeonBackdropCacheKey } from '../render/dungeonRoomRenderer';
import { createWorldState } from './engine';
import { CHUNK_HEIGHT, CHUNK_WIDTH } from '../types/world';
import { createInitialFog } from './fogOfWar';

test('v0.31.2: computeZoomAudioTargets usa MAX_ZOOM=3.4 e suporta maxZoom customizado', () => {
  const wide = computeZoomAudioTargets({
    zoom: MIN_ZOOM,
    hasCampfire: true,
    campfireDistancePx: 50,
    isPlaying: true,
    muted: false,
    weather: 'none',
  });
  const closeDefault = computeZoomAudioTargets({
    zoom: MAX_ZOOM,
    hasCampfire: true,
    campfireDistancePx: 50,
    isPlaying: true,
    muted: false,
    weather: 'none',
  });
  const closeMid = computeZoomAudioTargets({
    zoom: 2.35,
    hasCampfire: true,
    campfireDistancePx: 50,
    isPlaying: true,
    muted: false,
    weather: 'none',
  });
  const closeCustom = computeZoomAudioTargets({
    zoom: 2.35,
    maxZoom: 2.35,
    hasCampfire: true,
    campfireDistancePx: 50,
    isPlaying: true,
    muted: false,
    weather: 'none',
  });

  assert.ok(closeDefault.masterLowpassHz > closeMid.masterLowpassHz);
  assert.ok(closeMid.masterLowpassHz > wide.masterLowpassHz);
  assert.equal(closeDefault.sfxScale, 1);
  assert.equal(closeCustom.sfxScale, 1);
  assert.ok(wide.sfxScale < closeMid.sfxScale);
});

test('v0.31.2: corpseManager cobre sangues elementais/chefes, specs por raça/espécie e clearCorpses', () => {
  clearCorpses();
  assert.equal(getCorpses().length, 0);

  const slimeFire = getBloodColorForEntity('monster', 'slime_fire');
  const slimeIce = getBloodColorForEntity('monster', 'slime_ice');
  const slimeToxic = getBloodColorForEntity('monster', 'slime_toxic');
  const kingSlime = getBloodColorForEntity('monster', 'king_slime');
  const skelKnight = getBloodColorForEntity('monster', 'skeleton_knight');
  const golem = getBloodColorForEntity('monster', 'golem');
  const ghoul = getBloodColorForEntity('monster', 'ghoul');
  const spiderMat = getBloodColorForEntity('monster', 'spider_matriarch');
  const ancientTroll = getBloodColorForEntity('monster', 'ancient_troll');
  const dragon = getBloodColorForEntity('monster', 'dragon');
  const alphaWolf = getBloodColorForEntity('monster', 'alpha_wolf');

  assert.notEqual(slimeFire.bloodColor, slimeIce.bloodColor);
  assert.notEqual(slimeIce.bloodColor, slimeToxic.bloodColor);
  assert.equal(kingSlime.bloodColor, '#4ADE80');
  assert.equal(skelKnight.bloodColor, '#E4DAC6');
  assert.equal(golem.bloodColor, '#8B857B');
  assert.equal(ghoul.bloodColor, '#3D2E42');
  assert.equal(spiderMat.bloodColor, '#4E5B3C');
  assert.equal(ancientTroll.bloodColor, '#465A38');
  assert.equal(dragon.bloodColor, '#A8321F');
  assert.equal(alphaWolf.bloodColor, '#7A1F24');

  const rabbitSpec = resolveCorpseVisualSpec({ kind: 'animal', subKind: 'rabbit', scale: 1 });
  assert.equal(rabbitSpec.spriteKey, 'rabbit');
  assert.equal(rabbitSpec.fallbackKey, 'deer');

  const dragonSpec = resolveCorpseVisualSpec({ kind: 'monster', subKind: 'dragon', scale: 1 });
  assert.equal(dragonSpec.spriteKey, 'boss_dragon');
  assert.ok(dragonSpec.targetHeight >= 40);

  const elfSpec = resolveCorpseVisualSpec({ kind: 'human', race: 'elf', clanColor: '#4A745E', scale: 1 });
  const orcSpec = resolveCorpseVisualSpec({ kind: 'human', race: 'orc', scale: 1 });
  const dwarfSpec = resolveCorpseVisualSpec({ kind: 'human', race: 'dwarf', scale: 1 });
  assert.equal(elfSpec.spriteKey, 'body_elf');
  assert.equal(elfSpec.tintHex, '#4A745E');
  assert.equal(orcSpec.spriteKey, 'body_orc');
  assert.equal(dwarfSpec.spriteKey, 'body_dwarf');

  registerCorpse({
    entityId: 'test_e1',
    x: 100,
    y: 120,
    kind: 'human',
    race: 'elf',
    facing: 1,
    rotation: 0.2,
    scale: 1,
    bloodColor: '#8F2424',
    duration: 25,
  });
  assert.equal(getCorpses().length, 1);
  clearCorpses();
  assert.equal(getCorpses().length, 0);
});

test('v0.31.2: ambientLife reinicializa ao trocar map ref/dimensões e posiciona vaga-lumes fora do lago', () => {
  const world = createWorldState(4202);
  world.map.lakes = [
    {
      x: 1500,
      y: 1200,
      rx: 120,
      ry: 80,
      rotation: 0,
    },
  ];
  const state = createAmbientLifeState();
  updateAmbientLife(state, world, 1.0, 0.016, 0.9);
  const firstRef = state.initializedMapRef;
  assert.equal(firstRef, world.map);

  // Vaga-lumes ancorados próximos ao lago devem ficar fora do raio rx/ry (margem seca)
  const nearLake = state.fireflies.filter((f) => {
    const dx = f.anchorX - 1500;
    const dy = f.anchorY - 1200;
    return dx * dx + dy * dy < 220 * 220;
  });
  assert.ok(nearLake.length > 0);
  for (const ff of nearLake) {
    const nx = (ff.anchorX - 1500) / 120;
    const ny = (ff.anchorY - 1200) / 80;
    assert.ok(nx * nx + ny * ny > 1, 'vaga-lume deve nascer na margem seca do lago');
  }

  // Novo objeto map com mesmo seed deve disparar re-seed
  const clonedMap = {
    ...world.map,
    width: world.map.width + CHUNK_WIDTH,
    lakes: [{ x: 2400, y: 1800, rx: 100, ry: 70, rotation: 0 }],
  };
  const world2 = { ...world, map: clonedMap };
  updateAmbientLife(state, world2, 2.0, 0.016, 0.9);
  assert.equal(state.initializedMapRef, clonedMap);
  assert.equal(state.initializedMapWidth, clonedMap.width);
});

test('v0.31.2: selectActiveTextSpeechIds exclui agentes dentro de masmorra e reutiliza candidatesScratch', () => {
  const world = createWorldState(4203);
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.isInsideHouse = false;
  hero.activeCamp = undefined;
  hero.inDungeonId = 'dungeon_abc';
  hero.speech = { text: 'Em combate!', timer: 5, priority: 2 };

  const scratch: Array<{ id: string; score: number }> = [];
  const out = new Set<string>();
  selectActiveTextSpeechIds(
    world,
    { x: hero.x, y: hero.y, zoom: 2.0 },
    { type: 'agent', id: hero.id },
    undefined,
    out,
    scratch
  );
  assert.equal(out.has(hero.id), false);

  hero.inDungeonId = undefined;
  selectActiveTextSpeechIds(
    world,
    { x: hero.x, y: hero.y, zoom: 2.0 },
    { type: 'agent', id: hero.id },
    undefined,
    out,
    scratch
  );
  assert.equal(out.has(hero.id), true);
});

test('v0.31.2: pickEntityAtWorldPos esconde outpost_shelter na névoa e desempata por maior sortY', () => {
  const world = createWorldState(4204);
  const renderer = createWorldRenderer();
  world.divineEyeActive = false;
  world.fogOfWar = createInitialFog(world.map.width * 0.5, world.map.height * 0.5, 480, world.map);

  // Move todas as entidades longe do ponto de teste
  for (const a of world.agents) {
    a.x = 100;
    a.y = 100;
  }
  const hiddenX = world.map.width - 200;
  const hiddenY = world.map.height - 200;
  world.structures.push({
    id: 'outpost_fog',
    kind: 'outpost_shelter',
    x: hiddenX,
    y: hiddenY,
    level: 1,
    complete: true,
    buildProgress: 1,
    hp: 100,
    maxHp: 100,
  } as any);
  assert.equal(
    pickEntityAtWorldPos(world, hiddenX, hiddenY - 10, 0, renderer),
    null,
    'outpost_shelter atrás da névoa não deve ser clicável'
  );

  // Desempate por maior sortY em duas casas sobrepostas no centro revelado
  world.divineEyeActive = true;
  world.structures.push(
    {
      id: 'house_back',
      kind: 'house',
      x: 3600,
      y: 2390,
      level: 1,
      complete: true,
      buildProgress: 1,
      hp: 100,
      maxHp: 100,
    } as any,
    {
      id: 'house_front',
      kind: 'house',
      x: 3600,
      y: 2410,
      level: 1,
      complete: true,
      buildProgress: 1,
      hp: 100,
      maxHp: 100,
    } as any
  );
  const picked = pickEntityAtWorldPos(world, 3600, 2380, 0, renderer);
  assert.deepEqual(picked, { type: 'structure', id: 'house_front' });
});

test('v0.31.2: getChunkTextureSignature aceita mapa 5x5 (4,4) e buildDungeonBackdropCacheKey é estável', () => {
  const world = createWorldState(4205, 'winding_river', 'classic', { mapSize: '5x5' });
  const sigCorner = getChunkTextureSignature(world, 4, 4);
  const sigInner = getChunkTextureSignature(world, 2, 2);
  assert.equal(typeof sigCorner, 'string');
  assert.ok(sigCorner.length > 0);
  assert.equal(typeof sigInner, 'string');

  const keyA = buildDungeonBackdropCacheKey('cursed_crypt', 1, 0, 5, 'combat');
  const keyB = buildDungeonBackdropCacheKey('cursed_crypt', 1, 0, 5, 'combat');
  const keyC = buildDungeonBackdropCacheKey('cursed_crypt', 1, 2, 5, 'rest');
  assert.equal(keyA, keyB);
  assert.notEqual(keyA, keyC);
  assert.ok(CHUNK_HEIGHT > 0);
});
