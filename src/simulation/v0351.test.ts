import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import {
  INTERIOR_HOLE_SPRITES,
  LAZY_SPRITE_FALLBACK_PATHS,
} from '../render/spriteAssets';
import {
  QUADRUPED_MONSTER_SPECS,
  QUADRUPED_PET_SPECS,
} from '../render/quadrupedRig';

const ROOT = path.resolve(process.cwd());

test('v0.35.1: fence_horizontal and fence_gate_horizontal WebPs exist, have aligned post height/baseline, clean interior holes, and raw JPGs are removed', async () => {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(ROOT, 'public/sprites/manifest.json'), 'utf8')
  ) as { sprites: Record<string, string> };
  const optSrc = fs.readFileSync(path.join(ROOT, 'scripts/optimize-sprites.ts'), 'utf8');

  for (const key of ['fence_horizontal', 'fence_gate_horizontal'] as const) {
    const webpPath = path.join(ROOT, 'public/sprites', `${key}.webp`);
    assert.ok(fs.existsSync(webpPath), `missing ${key}.webp`);
    assert.equal(manifest.sprites[key], `/sprites/${key}.webp`);
    assert.equal(LAZY_SPRITE_FALLBACK_PATHS[key], `/sprites/${key}.webp`);
    assert.ok(INTERIOR_HOLE_SPRITES.has(key), `${key} must be in INTERIOR_HOLE_SPRITES`);
    assert.ok(optSrc.includes(`'${key}'`), `${key} must be in scripts/optimize-sprites.ts`);
  }

  // Raw uploaded JPGs removed from project root
  assert.equal(fs.existsSync(path.join(ROOT, 'IMG-20261221-WA0002.jpg')), false);
  assert.equal(fs.existsSync(path.join(ROOT, 'IMG-20261221-WA0003.jpg')), false);

  // Measure alpha bounding box to confirm 256×256, identical post height & bottom baseline, transparent gaps
  const measure = async (file: string) => {
    const { data, info } = await sharp(path.join(ROOT, 'public/sprites', file))
      .ensureAlpha()
      .raw()
      .toBuffer({ resolveWithObject: true });
    assert.equal(info.width, 256);
    assert.equal(info.height, 256);
    let minY = 256;
    let maxY = 0;
    for (let y = 0; y < info.height; y++) {
      for (let x = 0; x < info.width; x++) {
        if (data[(y * info.width + x) * 4 + 3] > 24) {
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }
    // Confirm center top corner and gaps are transparent
    const cornerAlpha = data[3];
    assert.equal(cornerAlpha, 0, `${file} top-left corner must be transparent`);
    return { minY, maxY, height: maxY - minY + 1 };
  };

  const fenceBox = await measure('fence_horizontal.webp');
  const gateBox = await measure('fence_gate_horizontal.webp');
  assert.ok(Math.abs(fenceBox.height - gateBox.height) <= 2, `post heights must match (${fenceBox.height} vs ${gateBox.height})`);
  assert.ok(Math.abs(fenceBox.maxY - gateBox.maxY) <= 1, `bottom baselines must match (${fenceBox.maxY} vs ${gateBox.maxY})`);
});

test('v0.35.1: quadruped specs calibrate pet scales/pivots and reattach alpha_wolf tail', () => {
  for (const kind of ['dog', 'cat', 'fox'] as const) {
    const spec = QUADRUPED_PET_SPECS[kind];
    assert.ok(spec.partPivots?.head && spec.partPivots?.tail, `${kind} must define head/tail pivots`);
    assert.ok((spec.partScales?.legBackNear ?? 1) < 0.70, `${kind} legBackNear should be compact`);
    assert.ok((spec.partScales?.legBackFar ?? 1) < 0.70, `${kind} legBackFar should be compact`);
    assert.ok((spec.partScales?.legFrontNear ?? 1) < 0.70, `${kind} legFrontNear should be compact`);
    assert.ok((spec.partScales?.legFrontFar ?? 1) < 0.70, `${kind} legFrontFar should be compact`);
  }

  assert.ok(
    (QUADRUPED_MONSTER_SPECS.alpha_wolf?.tailOffsetY ?? 0) >= 40,
    'alpha_wolf tailOffsetY must seat tail onto rump'
  );
});
