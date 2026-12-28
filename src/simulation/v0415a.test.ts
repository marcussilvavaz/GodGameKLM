import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import { createGoblinAgent, foundGoblinCamp } from './goblins';
import { foundBanditCamp, getBanditsOfCamp } from './bandits';
import {
  NEMESIS_MOUNT_KINDS,
  getValidNemesisMountKind,
  sanitizeNemesisMountKind,
} from './nemesis';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import {
  INTERIOR_HOLE_SPRITES,
} from '../render/spriteAssets';
import {
  QUADRUPED_MOUNT_SPECS,
  RIG_TEMPLATE_QUADRUPED,
  drawMountedQuadrupedRig,
  getMountRiderHeightLiftPx,
  isMountRigReady,
} from '../render/quadrupedRig';
import { estimateNemesisTopOffsetY } from '../render/nemesisVisuals';
import type { Agent, NemesisProfile } from '../types/world';

function makeNemesis(overrides: Partial<NemesisProfile> = {}): NemesisProfile {
  return {
    rank: 2,
    epithet: 'o Montado',
    strength: 'bloodthirsty',
    weakness: 'weak_to_ranged',
    promotedDay: 12,
    notoriety: 45,
    killsCount: 2,
    guildEncountersSurvived: 1,
    cheatedDeathUsed: false,
    deeds: [{ day: 12, text: 'Massacrou uma patrulha' }],
    ...overrides,
  };
}

test('v0.41.5a (1): 2 WebPs de montaria 512×512 válidos, 7 slots povoados, manifesto 302/320 e raiz limpa', async () => {
  const root = process.cwd();
  const mountKeys = ['mount_warg_rigsheet', 'mount_warhorse_rigsheet'] as const;

  // Confirma remoção dos 2 PNGs brutos da raiz
  for (const key of mountKeys) {
    assert.equal(
      fs.existsSync(path.join(root, `${key}.png`)),
      false,
      `${key}.png bruto deve ter sido removido da raiz`
    );
  }

  // Confirma manifesto sincronizado (302 sprites) e ambos fora de INTERIOR_HOLE_SPRITES
  const spritesManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'public/sprites/manifest.json'), 'utf8')
  ) as { sprites: Record<string, string> };
  const assetsManifest = JSON.parse(
    fs.readFileSync(path.join(root, 'public/assets/manifest.json'), 'utf8')
  ) as { assets: Record<string, string> };
  const spriteAssetsSrc = fs.readFileSync(path.join(root, 'src/render/spriteAssets.ts'), 'utf8');

  assert.equal(Object.keys(spritesManifest.sprites).length, 302);
  for (const key of mountKeys) {
    const expectedUrl = `/assets/characters/${key}.webp`;
    assert.equal(spritesManifest.sprites[key], expectedUrl);
    assert.equal(assetsManifest.assets[key], expectedUrl);
    assert.ok(spriteAssetsSrc.includes(`${key}: '${expectedUrl}'`));
    assert.equal(
      INTERIOR_HOLE_SPRITES.has(key),
      false,
      `${key} não pode estar em INTERIOR_HOLE_SPRITES (presas/ossos claros da sela)`
    );

    const absWebp = path.join(root, 'public', expectedUrl);
    assert.equal(fs.existsSync(absWebp), true, `${absWebp} deve existir`);
    const meta = await sharp(absWebp).metadata();
    assert.equal(meta.format, 'webp');
    assert.equal(meta.width, 512);
    assert.equal(meta.height, 512);
    assert.equal(meta.hasAlpha, true);

    // Verifica que todos os 7 slots de RIG_TEMPLATE_QUADRUPED contêm pixels visíveis
    const { data, info } = await sharp(absWebp)
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    for (const [partId, part] of Object.entries(RIG_TEMPLATE_QUADRUPED.parts)) {
      let opaqueCount = 0;
      for (let py = part.sy; py < part.sy + part.sh; py++) {
        for (let px = part.sx; px < part.sx + part.sw; px++) {
          const alpha = data[(py * info.width + px) * 4 + 3];
          if (alpha >= 40) opaqueCount++;
        }
      }
      assert.ok(
        opaqueCount >= 400,
        `${key} slot "${partId}" deve conter arte válida (encontrado ${opaqueCount} px opacos)`
      );
    }
  }
});

test('v0.41.5a (2): Sanitização estrita de mountKind por espécie (goblin↔warg, bandit↔warhorse)', () => {
  assert.deepEqual([...NEMESIS_MOUNT_KINDS], ['warg', 'warhorse']);

  assert.equal(sanitizeNemesisMountKind('warg', 'goblin'), 'warg');
  assert.equal(sanitizeNemesisMountKind('warhorse', 'bandit'), 'warhorse');

  // Combinações inválidas descartadas
  assert.equal(sanitizeNemesisMountKind('warhorse', 'goblin'), undefined);
  assert.equal(sanitizeNemesisMountKind('warg', 'bandit'), undefined);
  assert.equal(sanitizeNemesisMountKind('warg', 'human'), undefined);
  assert.equal(sanitizeNemesisMountKind('warhorse', 'human'), undefined);
  assert.equal(sanitizeNemesisMountKind('dragon', 'goblin'), undefined);
  assert.equal(sanitizeNemesisMountKind(null, 'goblin'), undefined);
  assert.equal(sanitizeNemesisMountKind(undefined, 'bandit'), undefined);

  assert.equal(
    getValidNemesisMountKind({ species: 'goblin', nemesis: makeNemesis({ mountKind: 'warg' }) }),
    'warg'
  );
  assert.equal(
    getValidNemesisMountKind({ species: 'goblin', nemesis: makeNemesis({ mountKind: 'warhorse' }) }),
    undefined
  );
  assert.equal(
    getValidNemesisMountKind({ species: 'bandit', nemesis: makeNemesis({ mountKind: 'warhorse' }) }),
    'warhorse'
  );
  assert.equal(
    getValidNemesisMountKind({ species: 'bandit', nemesis: makeNemesis({ mountKind: 'warg' }) }),
    undefined
  );
  assert.equal(getValidNemesisMountKind({ species: 'goblin', nemesis: undefined }), undefined);
});

test('v0.41.5a (3): Persistência SAVE_VERSION=1 esparsa (0 bytes desmontado) e sanitização em save/load', () => {
  assert.equal(SAVE_VERSION, 1);
  const world = createWorldState(41501);
  const rng = createRng(41501);
  world.time.totalDays = 25;

  const gCamp = foundGoblinCamp(world, rng);
  assert.ok(gCamp);
  const gobMounted = createGoblinAgent(
    world,
    gCamp,
    'hobgoblin',
    gCamp.centerX + 12,
    gCamp.centerY + 8,
    null,
    rng
  );
  gobMounted.nemesis = makeNemesis({ mountKind: 'warg' });

  const gobUnmounted = createGoblinAgent(
    world,
    gCamp,
    'warrior',
    gCamp.centerX - 16,
    gCamp.centerY + 10,
    null,
    rng
  );
  gobUnmounted.nemesis = makeNemesis();

  world.agents.push(gobMounted, gobUnmounted);

  const bCamp = foundBanditCamp(world, rng);
  assert.ok(bCamp);
  const bandits = getBanditsOfCamp(world, bCamp.id);
  assert.ok(bandits.length >= 1);
  const banditMounted = bandits[0];
  banditMounted.nemesis = makeNemesis({ mountKind: 'warhorse' });

  // Serializa e verifica ausência física da chave `mountKind` em Nêmesis desmontado (0 bytes)
  const serialized = serializeWorldSave(world);
  const parsedObj = JSON.parse(serialized.json) as {
    world: { agents: Array<{ id: string; nemesis?: Record<string, unknown> }> };
  };
  const savedUnmounted = parsedObj.world.agents.find((a) => a.id === gobUnmounted.id);
  assert.ok(savedUnmounted?.nemesis);
  assert.equal('mountKind' in savedUnmounted.nemesis, false, 'desmontado não deve gravar mountKind no JSON');

  // Round-trip válido preserva warg/warhorse
  const reloaded = parseWorldSaveJson(serialized.json);
  assert.equal(reloaded.ok, true);
  if (!reloaded.ok) return;
  const loadedGob = reloaded.envelope.world.agents.find((a) => a.id === gobMounted.id);
  const loadedGobOff = reloaded.envelope.world.agents.find((a) => a.id === gobUnmounted.id);
  const loadedBandit = reloaded.envelope.world.agents.find((a) => a.id === banditMounted.id);
  assert.equal(loadedGob?.nemesis?.mountKind, 'warg');
  assert.equal(loadedGobOff?.nemesis?.mountKind, undefined);
  assert.equal(loadedBandit?.nemesis?.mountKind, 'warhorse');

  // Injeta combinações corrompidas no JSON e confirma descarte silencioso na carga
  const corruptedGob = parsedObj.world.agents.find((a) => a.id === gobMounted.id);
  const corruptedBandit = parsedObj.world.agents.find((a) => a.id === banditMounted.id);
  assert.ok(corruptedGob?.nemesis && corruptedBandit?.nemesis);
  corruptedGob.nemesis.mountKind = 'warhorse';
  corruptedBandit.nemesis.mountKind = 'warg';

  const reloadedCorrupt = parseWorldSaveJson(JSON.stringify(parsedObj));
  assert.equal(reloadedCorrupt.ok, true);
  if (!reloadedCorrupt.ok) return;
  assert.equal(
    reloadedCorrupt.envelope.world.agents.find((a) => a.id === gobMounted.id)?.nemesis?.mountKind,
    undefined,
    'goblin com warhorse corrompido deve ser sanitizado para undefined'
  );
  assert.equal(
    reloadedCorrupt.envelope.world.agents.find((a) => a.id === banditMounted.id)?.nemesis?.mountKind,
    undefined,
    'bandido com warg corrompido deve ser sanitizado para undefined'
  );
});

test('v0.41.5a (4): RIDER_SOCKET, elevação de badge em estimateNemesisTopOffsetY e zero ctx.filter nos rigs', () => {
  // Valida RIDER_SOCKET normalizado e specs de montaria
  const socket = RIG_TEMPLATE_QUADRUPED.sockets.RIDER_SOCKET;
  assert.ok(socket.nx > 0.2 && socket.nx < 0.8);
  assert.ok(socket.ny > 0.1 && socket.ny < 0.7);
  assert.equal(QUADRUPED_MOUNT_SPECS.warg.sheetKey, 'mount_warg_rigsheet');
  assert.equal(QUADRUPED_MOUNT_SPECS.warhorse.sheetKey, 'mount_warhorse_rigsheet');
  assert.equal(getMountRiderHeightLiftPx('warg'), 22);
  assert.equal(getMountRiderHeightLiftPx('warhorse'), 26);
  assert.equal(getMountRiderHeightLiftPx(undefined), 0);

  // Em ambiente headless (sem DOM/canvas carregado), fallback seguro sem exceção
  assert.equal(isMountRigReady('warg'), false);
  assert.equal(
    drawMountedQuadrupedRig(
      {} as CanvasRenderingContext2D,
      {
        entityId: 'qmnt_test',
        mountKind: 'warg',
        facing: 1,
        state: 'run',
        stridePhase: 0.5,
        animTime: 1.0,
      },
      () => true
    ),
    false
  );

  // Elevação vertical da insígnia acima da cabeça do Nêmesis montado
  const world = createWorldState(41502);
  const rng = createRng(41502);
  const gCamp = foundGoblinCamp(world, rng);
  assert.ok(gCamp);
  const gob = createGoblinAgent(world, gCamp, 'hobgoblin', gCamp.centerX, gCamp.centerY, null, rng);
  gob.nemesis = makeNemesis();
  const baseTop = estimateNemesisTopOffsetY(gob, false);

  gob.nemesis.mountKind = 'warg';
  const mountedTop = estimateNemesisTopOffsetY(gob, false);
  assert.equal(mountedTop, baseTop - 22, 'Warg deve elevar a insígnia em 22px');

  // Descansando ou inconsciente não aplica elevação de montaria
  gob.action = 'resting';
  assert.equal(estimateNemesisTopOffsetY(gob, false), baseTop);
  gob.action = 'wandering';
  gob.unconscious = true;
  assert.equal(estimateNemesisTopOffsetY(gob, false), baseTop);

  // Bandido em cavalo de guerra eleva 26px
  const bCamp = foundBanditCamp(world, rng);
  assert.ok(bCamp);
  const bandit = getBanditsOfCamp(world, bCamp.id)[0] as Agent;
  bandit.nemesis = makeNemesis();
  const banditBaseTop = estimateNemesisTopOffsetY(bandit, false);
  bandit.nemesis.mountKind = 'warhorse';
  assert.equal(
    estimateNemesisTopOffsetY(bandit, false),
    banditBaseTop - 26,
    'Cavalo de guerra deve elevar a insígnia em 26px'
  );

  // Garante zero `ctx.filter =` em quadrupedRig.ts e nemesisVisuals.ts
  const root = process.cwd();
  const quadSrc = fs.readFileSync(path.join(root, 'src/render/quadrupedRig.ts'), 'utf8');
  const nemVisSrc = fs.readFileSync(path.join(root, 'src/render/nemesisVisuals.ts'), 'utf8');
  assert.equal(/ctx\.filter\s*=/.test(quadSrc), false, 'quadrupedRig.ts não pode usar ctx.filter');
  assert.equal(/ctx\.filter\s*=/.test(nemVisSrc), false, 'nemesisVisuals.ts não pode usar ctx.filter');
});
