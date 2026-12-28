import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createWorldState } from './engine';
import {
  AMBIENT_BIRD_RIG_SPECS,
  GROUND_BIRD_RIG_SPECS,
  RIG_TEMPLATE_BIRD_AMBIENT,
  RIG_TEMPLATE_BIRD_GROUND,
  evaluateAmbientBirdFlapEnvelope,
  evaluateGroundBirdTargetPose,
} from '../render/birdRig';
import { QUADRUPED_ANIMAL_SPECS } from '../render/quadrupedRig';
import {
  MAX_BIRDS,
  MAX_SKY_BIRDS,
  createAmbientLifeState,
  updateAmbientLife,
} from '../render/ambientLife';

const NEW_FAUNA_BIRD_KEYS = [
  'bird_woodland_rigsheet',
  'bird_eagle_rigsheet',
  'bird_crow_rigsheet',
  'duck_rigsheet',
  'pheasant_rigsheet',
  'bear_rigsheet',
  'goat_rigsheet',
  'elk_rigsheet',
] as const;

function rectsOverlap(
  a: { sx: number; sy: number; sw: number; sh: number },
  b: { sx: number; sy: number; sw: number; sh: number }
): boolean {
  return (
    a.sx < b.sx + b.sw &&
    a.sx + a.sw > b.sx &&
    a.sy < b.sy + b.sh &&
    a.sy + a.sh > b.sy
  );
}

test('v0.41.3a (1): Os 8 WebP de fauna/aves existem em public/assets/characters, manifestos somam 300 e montarias permanecem na raiz', () => {
  const root = process.cwd();
  const charsDir = path.join(root, 'public/assets/characters');
  const assetsManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/manifest.json'), 'utf8')
  ) as { assets: Record<string, string> };
  const spritesManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'public/sprites/manifest.json'), 'utf8')
  ) as { sprites: Record<string, string> };

  assert.equal(Object.keys(spritesManifest.sprites).length, 300);

  for (const key of NEW_FAUNA_BIRD_KEYS) {
    const webpPath = path.join(charsDir, `${key}.webp`);
    const expectedUrl = `/assets/characters/${key}.webp`;
    assert.equal(fs.existsSync(webpPath), true, `Faltando ${key}.webp`);
    assert.ok(fs.statSync(webpPath).size > 4000, `${key}.webp muito pequeno`);

    // Manifestos sincronizados com a rota WebP correta
    assert.equal(assetsManifest.assets[key], expectedUrl);
    assert.equal(spritesManifest.sprites[key], expectedUrl);

    // PNG bruto removido da raiz após empacotamento
    assert.equal(
      fs.existsSync(path.join(root, `${key}.png`)),
      false,
      `${key}.png deveria ter sido removido da raiz`
    );
  }

  // Os 2 rigsheets de montarias permanecem intocados na raiz para o Corte 2
  assert.equal(fs.existsSync(path.join(root, 'mount_warg_rigsheet.png')), true);
  assert.equal(fs.existsSync(path.join(root, 'mount_warhorse_rigsheet.png')), true);
});

test('v0.41.3a (2): spriteAssets.ts mantém os 8 novos fora de INTERIOR_HOLE_SPRITES e sobe MAX_LOADED_SPRITES >= 320', () => {
  const src = fs.readFileSync(
    path.join(process.cwd(), 'src/render/spriteAssets.ts'),
    'utf8'
  );

  const maxMatch = src.match(/MAX_LOADED_SPRITES\s*=\s*(\d+)/);
  assert.ok(maxMatch, 'MAX_LOADED_SPRITES não encontrado');
  assert.ok(Number(maxMatch[1]) >= 320, `Esperado >= 320, obteve ${maxMatch[1]}`);

  const holeBlockMatch = src.match(
    /const INTERIOR_HOLE_SPRITES = new Set<SpriteKey>\(\[([\s\S]*?)\]\);/
  );
  assert.ok(holeBlockMatch, 'INTERIOR_HOLE_SPRITES não encontrado');
  const holeBlock = holeBlockMatch[1];

  for (const key of NEW_FAUNA_BIRD_KEYS) {
    assert.equal(src.includes(`'${key}'`), true, `${key} não registrado em spriteAssets.ts`);
    assert.equal(
      holeBlock.includes(`'${key}'`),
      false,
      `${key} NÃO deve entrar em INTERIOR_HOLE_SPRITES`
    );
  }
});

test('v0.41.3a (3): Templates de aves (5 e 7 peças) têm slots disjuntos em 512x512 e quadrúpedes bear/goat/elk calibrados', () => {
  // 1. RIG_TEMPLATE_BIRD_AMBIENT: 5 slots disjuntos dentro de 512x512
  const ambientParts = Object.values(RIG_TEMPLATE_BIRD_AMBIENT.parts);
  assert.equal(ambientParts.length, 5);
  for (let i = 0; i < ambientParts.length; i++) {
    const p = ambientParts[i];
    assert.ok(p.sx >= 0 && p.sy >= 0 && p.sx + p.sw <= 512 && p.sy + p.sh <= 512);
    for (let j = i + 1; j < ambientParts.length; j++) {
      assert.equal(
        rectsOverlap(p, ambientParts[j]),
        false,
        `Sobreposição em RIG_TEMPLATE_BIRD_AMBIENT: ${p.id} vs ${ambientParts[j].id}`
      );
    }
  }

  // 2. RIG_TEMPLATE_BIRD_GROUND: 7 slots disjuntos dentro de 512x512
  const groundParts = Object.values(RIG_TEMPLATE_BIRD_GROUND.parts);
  assert.equal(groundParts.length, 7);
  for (let i = 0; i < groundParts.length; i++) {
    const p = groundParts[i];
    assert.ok(p.sx >= 0 && p.sy >= 0 && p.sx + p.sw <= 512 && p.sy + p.sh <= 512);
    for (let j = i + 1; j < groundParts.length; j++) {
      assert.equal(
        rectsOverlap(p, groundParts[j]),
        false,
        `Sobreposição em RIG_TEMPLATE_BIRD_GROUND: ${p.id} vs ${groundParts[j].id}`
      );
    }
  }

  // 3. Ritmos distintos: águia plana mais tempo que pássaro da mata e bate asas mais devagar
  assert.ok(AMBIENT_BIRD_RIG_SPECS.eagle.glideDuty > AMBIENT_BIRD_RIG_SPECS.woodland.glideDuty);
  assert.ok(AMBIENT_BIRD_RIG_SPECS.eagle.flapSpeed < AMBIENT_BIRD_RIG_SPECS.woodland.flapSpeed);
  assert.equal(
    evaluateAmbientBirdFlapEnvelope(AMBIENT_BIRD_RIG_SPECS.eagle, 0.2, 0) < 0.5,
    true
  );

  // 4. Pose de voo de aves caçáveis recolhe patas e abre asas; pose 'dead' neutra para corpseManager
  const flyPose = evaluateGroundBirdTargetPose('fly', 0.4, 0, 0, GROUND_BIRD_RIG_SPECS.duck);
  assert.ok(flyPose.legNear > 0.7 && flyPose.legFar > 0.7);
  const deadPose = evaluateGroundBirdTargetPose('dead', 0.4, 0, 0, GROUND_BIRD_RIG_SPECS.pheasant);
  assert.equal(deadPose.wingNear, 0);
  assert.equal(deadPose.wingFar, 0);

  // 5. Quadrúpedes bear, goat e elk em QUADRUPED_ANIMAL_SPECS com baseHeightPx 48..54 para bear/elk
  const bearSpec = QUADRUPED_ANIMAL_SPECS.bear;
  const goatSpec = QUADRUPED_ANIMAL_SPECS.goat;
  const elkSpec = QUADRUPED_ANIMAL_SPECS.elk;
  assert.ok(bearSpec && goatSpec && elkSpec);
  assert.equal(bearSpec.sheetKey, 'bear_rigsheet');
  assert.equal(goatSpec.sheetKey, 'goat_rigsheet');
  assert.equal(elkSpec.sheetKey, 'elk_rigsheet');
  assert.ok(bearSpec.baseHeightPx >= 48 && bearSpec.baseHeightPx <= 54);
  assert.ok(elkSpec.baseHeightPx >= 48 && elkSpec.baseHeightPx <= 54);

  // 6. Zero atribuição `ctx.filter =` em birdRig.ts e ambientLife.ts
  const birdRigSrc = fs.readFileSync(path.join(process.cwd(), 'src/render/birdRig.ts'), 'utf8');
  const ambientSrc = fs.readFileSync(path.join(process.cwd(), 'src/render/ambientLife.ts'), 'utf8');
  assert.equal(/ctx\.filter\s*=/.test(birdRigSrc), false);
  assert.equal(/ctx\.filter\s*=/.test(ambientSrc), false);
});

test('v0.41.3a (4): ambientLife.skyBirds usa pool fixo de 8 aves (0 bytes em WorldState), preserva birds e orbita carcaças/acampamentos', () => {
  const world = createWorldState(41301, 'winding_river', 'classic', { mapSize: '5x5' });
  const state = createAmbientLifeState();

  assert.equal(state.birds.length, MAX_BIRDS);
  assert.equal(state.skyBirds.length, MAX_SKY_BIRDS);
  assert.equal(MAX_SKY_BIRDS, 8);
  // Zero bytes adicionados em WorldState
  assert.equal('skyBirds' in world, false);

  const skyRef = state.skyBirds;
  const birdsRef = state.birds;

  const speciesSet = new Set(state.skyBirds.map((sb) => sb.species));
  assert.deepEqual([...speciesSet].sort(), ['crow', 'eagle', 'woodland']);

  // Dia claro: todas as 8 aves ativas
  updateAmbientLife(state, world, 1.0, 0.25, 0.05);
  assert.equal(state.skyBirdsActiveCount, MAX_SKY_BIRDS);
  assert.strictEqual(state.skyBirds, skyRef);
  assert.strictEqual(state.birds, birdsRef);

  // Corvos redirecionam suavemente para carcaças frescas quando presentes
  world.corpses = [
    { id: 'c_test_1', entityId: 'ag_1', x: 1850, y: 1420, kind: 'goblin', ttl: 40 },
  ];
  const crow = state.skyBirds.find((sb) => sb.species === 'crow')!;
  const prevDist = Math.hypot(crow.anchorX - 1850, crow.anchorY - 1420);
  updateAmbientLife(state, world, 2.0, 1.0, 0.1);
  assert.equal(crow.targetAnchorX, 1850);
  assert.equal(crow.targetAnchorY, 1420);
  const nextDist = Math.hypot(crow.anchorX - 1850, crow.anchorY - 1420);
  assert.ok(nextDist <= prevDist, 'Âncora do corvo deveria se aproximar da carcaça');

  // Tempestade desativa todas as aves ambientais sem realocar pools
  world.naturalWeather = {
    kind: 'severe_storm',
    remainingSeconds: 30,
    durationSeconds: 30,
    startedDay: 1,
    intensity: 1,
  };
  updateAmbientLife(state, world, 3.0, 0.2, 0.1);
  assert.equal(state.skyBirdsActiveCount, 0);
  assert.strictEqual(state.skyBirds, skyRef);
});
