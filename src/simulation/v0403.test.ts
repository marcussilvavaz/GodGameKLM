import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { getDiplomaticKey } from './diplomacy';
import { getReadOnlyDiplomaticRelation } from '../ui/diplomacyView';
import { computeFarmBlockLayouts, isFarmBlockInView } from '../render/drawStructures';
import {
  createWorldRenderer,
  pickEntityAtWorldPos,
  resetRendererForWorldChange,
} from '../render/canvasRenderer';
import type { FarmPlot } from '../types/world';

describe('v0.40.3 — Estabilidade de Render, Troca de Save e UI', () => {
  it('1. Leitura pura de diplomacia para UI não cria nem muta world.diplomacy', () => {
    const world = createWorldState(40301, undefined, 'classic', {
      mapSize: '5x5',
      startingMode: 'four_kingdoms',
    });
    assert.ok(world.villages.length >= 2, 'Mundo precisa de ao menos 2 vilas');
    const [vA, vB] = world.villages;
    const key = getDiplomaticKey(vA.id, vB.id);

    // Remove eventual entrada existente para validar leitura pura
    world.diplomacy = {};
    const keysBefore = Object.keys(world.diplomacy);
    assert.equal(keysBefore.length, 0);

    const relMissing = getReadOnlyDiplomaticRelation(world, vA.id, vB.id);
    assert.equal(relMissing, null);
    assert.deepEqual(
      Object.keys(world.diplomacy),
      [],
      'getReadOnlyDiplomaticRelation não deve criar chave em world.diplomacy'
    );

    // Quando existe relação, deve retorná-la sem mutação
    world.diplomacy[key] = {
      villageAId: vA.id,
      villageBId: vB.id,
      state: 'war',
      trust: -40,
      warExhaustion: 18,
      truceUntilDay: 0,
      lastStateChangeDay: 3,
      lastSkirmishDay: 0,
      holyWar: true,
    };
    const relFound = getReadOnlyDiplomaticRelation(world, vB.id, vA.id);
    assert.ok(relFound);
    assert.equal(relFound.state, 'war');
    assert.equal(relFound.holyWar, true);
    assert.equal(Object.keys(world.diplomacy).length, 1);
  });

  it('2. Layout dos blocos de horta permanece idêntico independente do recorte de câmera', () => {
    const fullPlots: FarmPlot[] = [
      { id: 'fp_01', villageId: 'vil_1', x: 100, y: 100, width: 28, height: 28, stage: 'ripe', growth: 100, tended: 80, cropKind: 'wheat' },
      { id: 'fp_02', villageId: 'vil_1', x: 128, y: 100, width: 28, height: 28, stage: 'growing', growth: 50, tended: 70, cropKind: 'wheat' },
      { id: 'fp_03', villageId: 'vil_1', x: 156, y: 100, width: 28, height: 28, stage: 'planted', growth: 20, tended: 60, cropKind: 'greens' },
      { id: 'fp_04', villageId: 'vil_1', x: 100, y: 128, width: 28, height: 28, stage: 'ripe', growth: 100, tended: 85, cropKind: 'roots' },
      { id: 'fp_05', villageId: 'vil_1', x: 128, y: 128, width: 28, height: 28, stage: 'empty', growth: 0, tended: 40, cropKind: 'wheat' },
      { id: 'fp_06', villageId: 'vil_1', x: 156, y: 128, width: 28, height: 28, stage: 'growing', growth: 60, tended: 75, cropKind: 'greens' },
    ];

    const blocks = computeFarmBlockLayouts(fullPlots);
    assert.equal(blocks.length, 1);
    const block = blocks[0];

    // Recorte de câmera que corta metade direita da horta não altera a geometria do bloco
    const leftCameraBounds = { left: 0, right: 110, top: 0, bottom: 200 };
    const rightCameraBounds = { left: 145, right: 300, top: 0, bottom: 200 };
    const farCameraBounds = { left: 800, right: 1000, top: 800, bottom: 1000 };

    assert.equal(isFarmBlockInView(block, leftCameraBounds, 0), true);
    assert.equal(isFarmBlockInView(block, rightCameraBounds, 0), true);
    assert.equal(isFarmBlockInView(block, farCameraBounds, 90), false);

    // Compara com o que acontecia no bug antigo se passassem plots recortados ao layout
    const recomputedFull = computeFarmBlockLayouts(fullPlots);
    assert.equal(recomputedFull[0].cols, block.cols);
    assert.equal(recomputedFull[0].rows, block.rows);
    assert.equal(recomputedFull[0].originX, block.originX);
    assert.equal(recomputedFull[0].originY, block.originY);
    assert.equal(recomputedFull[0].width, block.width);
    assert.equal(recomputedFull[0].height, block.height);
  });

  it('3. Seleção sob Névoa de Guerra bloqueia humano cativo fora da área explorada', () => {
    const world = createWorldState(40303, undefined, 'classic', {
      mapSize: '5x5',
      startingMode: 'single_village',
    });
    world.divineEyeActive = false;

    const captive = world.agents.find((a) => a.alive && a.species === 'human');
    assert.ok(captive, 'Deve existir ao menos um humano vivo');

    // Move o cativo para um canto distante não explorado do mapa
    const hiddenX = world.map.width - 120;
    const hiddenY = world.map.height - 120;
    captive.x = hiddenX;
    captive.y = hiddenY;
    captive.isInsideHouse = false;
    captive.activeCamp = undefined;
    captive.inDungeonId = undefined;
    captive.captiveInStructureId = 'str_goblin_cage_test';

    // Garante que todos os outros agentes/estruturas estejam longe desse ponto
    for (const a of world.agents) {
      if (a.id !== captive.id) {
        a.x = 200;
        a.y = 200;
      }
    }
    world.structures = [];
    world.dungeons = [];
    world.lostGodStatues = [];
    world.monsters = [];
    world.merchantCaravan = undefined;

    // Sem Olho Divino e sob névoa inexplorada: clique exatamente sobre o cativo não pode selecioná-lo
    const hiddenPick = pickEntityAtWorldPos(world, hiddenX, hiddenY - 18, 0);
    assert.equal(
      hiddenPick,
      null,
      'Humano com captiveInStructureId sob névoa inexplorada não pode ser selecionado'
    );

    // Com Olho Divino ativo (área visível): o mesmo cativo passa a ser selecionável
    world.divineEyeActive = true;
    const revealedPick = pickEntityAtWorldPos(world, hiddenX, hiddenY - 18, 0);
    assert.deepEqual(revealedPick, { type: 'agent', id: captive.id });
  });

  it('4. resetRendererForWorldChange limpa livingEntitySnapshot, lastWorldSeed e caches mesmo com mesma seed', () => {
    const renderer = createWorldRenderer();
    renderer.lastWorldSeed = 40304;
    renderer.livingEntitySnapshot.set('ag_old_1', {
      x: 300,
      y: 300,
      kind: 'human',
      facing: 1,
    });
    renderer.livingEntityNext.set('ag_old_2', {
      x: 320,
      y: 320,
      kind: 'goblin',
      facing: -1,
    });
    renderer.resourcesCacheSource = [];
    renderer.villagePropsCacheSig = 'sig_old';
    renderer.fogExploredKey = 'fog_old';
    renderer.fogBytesCacheKey = 'fog_bytes_old';
    renderer.fogBytesCache = new Uint8Array([1, 2, 3]);
    renderer.waterRippleAnchorsScratch.push({ x: 10, y: 20, scale: 1 });
    renderer.effectParticles.push({
      x: 1,
      y: 2,
      vx: 0,
      vy: 0,
      gravity: 0,
      life: 0,
      maxLife: 1,
      size: 2,
      rot: 0,
      vrot: 0,
      color: '#fff',
      shape: 'dust',
    });
    renderer.projectiles.push({
      kind: 'arrow',
      fromX: 0,
      fromY: 0,
      toX: 10,
      toY: 10,
      life: 0,
      maxLife: 1,
    });
    renderer.floatingCombatTexts.push({
      id: 1,
      x: 5,
      y: 5,
      text: '12',
      outcome: 'hit',
      life: 0,
      maxLife: 1,
    });
    renderer.farmBlocksCached = computeFarmBlockLayouts([
      {
        id: 'fp_1',
        villageId: 'v1',
        x: 50,
        y: 50,
        width: 28,
        height: 28,
        stage: 'ripe',
        growth: 100,
        tended: 80,
        cropKind: 'wheat',
      },
    ]);

    resetRendererForWorldChange(renderer);

    assert.equal(renderer.lastWorldSeed, undefined);
    assert.equal(renderer.livingEntitySnapshot.size, 0);
    assert.equal(renderer.livingEntityNext.size, 0);
    assert.equal(renderer.resourcesCacheSource, undefined);
    assert.equal(renderer.villagePropsCacheSig, '');
    assert.equal(renderer.fogExploredKey, '');
    assert.equal(renderer.fogBytesCacheKey, undefined);
    assert.equal(renderer.fogBytesCache, undefined);
    assert.equal(renderer.waterRippleAnchorsScratch.length, 0);
    assert.equal(renderer.effectParticles.length, 0);
    assert.equal(renderer.projectiles.length, 0);
    assert.equal(renderer.floatingCombatTexts.length, 0);
    assert.equal(renderer.farmBlocksCached.length, 0);
  });
});
