import test from 'node:test';
import assert from 'node:assert/strict';
import {
  canAgentHuntAnimal,
  createWorldState,
  getAnimalPeltYield,
  getAnimalSpeciesStats,
  stepWorld,
} from './engine';
import {
  ANIMAL_AIRBORNE_MELEE_IMMUNE_ALTITUDE,
  getAnimalCombatProfile,
  isAnimalAirborne,
  resolveAgentWeaponAttack,
  resolveAnimalRetaliationAttack,
} from './combat';
import {
  SUMMON_CREATURE_CATALOG,
  summonDivineCreature,
  type SummonFaunaId,
} from './divinePowers';
import {
  parseWorldSaveJson,
  SAVE_VERSION,
  serializeWorldSave,
} from '../storage/saveManager';
import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  getCenterChunk,
  type Animal,
} from '../types/world';
import { createRng } from './mapGenerator';

function makeTestAnimal(
  id: string,
  species: Animal['species'],
  x: number,
  y: number,
  overrides: Partial<Animal> = {}
): Animal {
  const stats = getAnimalSpeciesStats(species);
  const profile = getAnimalCombatProfile(species);
  return {
    id,
    species,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'grazing',
    stateTimer: 4,
    targetPos: null,
    health: stats.maxHealth,
    maxHealth: stats.maxHealth,
    armorClass: profile.armorClass,
    combatCooldown: 0,
    aggroTargetId: null,
    chargeTimer: 0,
    hasAntlers: species === 'deer' || species === 'elk' || species === 'goat',
    scale: 1,
    coatColor: '#8B6849',
    fadeTimer: 0,
    ...overrides,
  };
}

test('v0.41.3b: distribuição por bioma, orçamento neutro e exclusão estrita de urso natural do vale central', () => {
  const world7 = createWorldState(41301, 'winding_river', undefined, { mapSize: '7x7' });
  const alive7 = world7.animals.filter((a) => a.state !== 'dead');

  assert.ok(
    alive7.length >= 60 && alive7.length < 95,
    `orçamento neutro 7×7 esperado entre 60 e 94, obtido ${alive7.length}`
  );

  const speciesCounts = new Map<Animal['species'], number>();
  for (const a of alive7) {
    speciesCounts.set(a.species, (speciesCounts.get(a.species) ?? 0) + 1);
  }
  for (const sp of ['duck', 'pheasant', 'goat', 'elk', 'bear'] as const) {
    assert.ok(
      (speciesCounts.get(sp) ?? 0) >= 1,
      `esperado ao menos 1 exemplar natural de '${sp}' no mapa 7×7`
    );
  }

  // Checa proteção inicial do vale central e distância >= 650px para ursos naturais em múltiplas seeds
  for (const seed of [41301, 41302, 41303]) {
    const w = createWorldState(seed, 'winding_river', undefined, { mapSize: '7x7' });
    const centerChunk = getCenterChunk(w.map);
    const bears = w.animals.filter((a) => a.species === 'bear');
    for (const bear of bears) {
      const col = Math.floor(bear.x / CHUNK_WIDTH);
      const row = Math.floor(bear.y / CHUNK_HEIGHT);
      assert.ok(
        !(col === centerChunk.col && row === centerChunk.row),
        `urso natural ${bear.id} não pode nascer no chunk central (seed ${seed})`
      );
      for (const v of w.villages) {
        const d = Math.hypot(bear.x - v.centerX, bear.y - v.centerY);
        assert.ok(
          d >= 650,
          `urso natural ${bear.id} nasceu a ${d.toFixed(1)}px da vila ${v.name} (< 650px)`
        );
      }
      assert.equal(typeof bear.homeX, 'number', 'urso natural deve registrar homeX');
      assert.equal(typeof bear.homeY, 'number', 'urso natural deve registrar homeY');
    }
  }

  const world3 = createWorldState(41301, 'winding_river', undefined, { mapSize: '3x3' });
  const alive3 = world3.animals.filter((a) => a.state !== 'dead');
  assert.ok(
    alive3.length >= 24 && alive3.length <= 54,
    `orçamento neutro 3×3 esperado entre 24 e 54, obtido ${alive3.length}`
  );
});

test('v0.41.3b: tabela calibrada de stats, 0 peles para aves (mesmo com bônus Orc) e retaliação com rótulo real', () => {
  assert.equal(getAnimalSpeciesStats('duck').maxHealth, 6);
  assert.equal(getAnimalSpeciesStats('duck').peltYield, 0);
  assert.equal(getAnimalSpeciesStats('duck').xpReward, 5);

  assert.equal(getAnimalSpeciesStats('pheasant').maxHealth, 6);
  assert.equal(getAnimalSpeciesStats('pheasant').peltYield, 0);
  assert.equal(getAnimalSpeciesStats('pheasant').xpReward, 6);

  assert.equal(getAnimalSpeciesStats('goat').maxHealth, 18);
  assert.equal(getAnimalSpeciesStats('goat').peltYield, 2);
  assert.equal(getAnimalSpeciesStats('goat').xpReward, 9);

  assert.equal(getAnimalSpeciesStats('elk').maxHealth, 34);
  assert.equal(getAnimalSpeciesStats('elk').peltYield, 3);
  assert.equal(getAnimalSpeciesStats('elk').xpReward, 15);

  assert.equal(getAnimalSpeciesStats('bear').maxHealth, 55);
  assert.equal(getAnimalSpeciesStats('bear').peltYield, 4);
  assert.equal(getAnimalSpeciesStats('bear').xpReward, 24);
  assert.equal(getAnimalCombatProfile('bear').armorClass, 12);

  // Mesmo com bônus racial de caça (Orc +1), aves pequenas SEMPRE rendem 0 peles
  assert.equal(getAnimalPeltYield('duck', 1), 0);
  assert.equal(getAnimalPeltYield('pheasant', 1), 0);
  assert.equal(getAnimalPeltYield('bear', 1), 5);
  assert.equal(getAnimalPeltYield('elk', 0), 3);
  assert.equal(getAnimalPeltYield('goat', 0), 2);

  // Retaliação do urso emite heavy_impact e rótulo real ('Urso') no diário
  const world = createWorldState(41304, 'winding_river');
  const defender = world.agents.find((a) => a.lifeStage === 'adult')!;
  defender.stats.agi = 1;
  const bear = makeTestAnimal('bear_retal', 'bear', defender.x + 12, defender.y);
  world.pendingSurfaceVfx = [];
  const res = resolveAnimalRetaliationAttack(bear, defender, world, () => 0.99);
  assert.ok(
    res.resolution.outcome === 'hit' || res.resolution.outcome === 'crit',
    `urso deve acertar com rolagem máxima (outcome=${res.resolution.outcome})`
  );
  assert.equal(
    (world.pendingSurfaceVfx ?? []).some((v) => v.kind === 'heavy_impact'),
    true,
    'urso deve emitir VFX heavy_impact ao acertar'
  );

  // Com >6 agentes vivos, um golpe que derruba o alvo cita 'urso' (e não 'javali')
  defender.hp = 1;
  defender.needs.health = 5;
  defender.unconscious = false;
  world.agents.push(
    ...Array.from({ length: 6 }, (_, i) => ({
      ...world.agents[1],
      id: `pad_${i}`,
      alive: true,
      unconscious: false,
    }))
  );
  resolveAnimalRetaliationAttack(bear, defender, world, () => 0.99);
  assert.equal(
    defender.downedByLabel,
    'um urso',
    `retaliação do urso deve registrar downedByLabel = 'um urso' (e não 'um javali'), obtido: ${defender.downedByLabel}`
  );
});

test('v0.41.3b: voo rápido de pato/faisão, imunidade contra melee, desistência do caçador e abate aéreo por arqueiro', () => {
  const world = createWorldState(41305, 'winding_river');
  const hunter = world.agents.find((a) => a.lifeStage === 'adult')!;
  hunter.stats.agi = 8;
  const duck = makeTestAnimal('duck_fly', 'duck', hunter.x + 18, hunter.y, {
    altitude: 24,
    flightTimer: 3.5,
    state: 'fleeing',
  });
  world.animals = [duck];

  assert.equal(isAnimalAirborne(duck), true);
  assert.ok((duck.altitude ?? 0) > ANIMAL_AIRBORNE_MELEE_IMMUNE_ALTITUDE);

  // 1. Guardrail em combat.ts: ataque corpo a corpo contra ave no ar é bloqueado (0 dano)
  const meleeRes = resolveAgentWeaponAttack(hunter, duck, 'spear', world, () => 0.99);
  assert.equal(meleeRes.outcome, 'miss', 'arma corpo a corpo não pode acertar ave em voo');
  assert.equal(meleeRes.damage, 0);
  assert.equal(duck.health, duck.maxHealth, 'HP da ave deve permanecer intacto contra melee');

  // 2. Arqueiro à distância acerta ave no ar, mira em y - 10 - altitude e derruba altitude ao matar
  world.pendingEffects = [];
  const rangedRes = resolveAgentWeaponAttack(hunter, duck, 'bow', world, () => 0.99);
  assert.ok(
    rangedRes.outcome === 'hit' || rangedRes.outcome === 'crit',
    `arco deve acertar ave no ar (outcome=${rangedRes.outcome})`
  );
  const arrowFx = world.pendingEffects.find((v) => v.kind === 'arrow_shot');
  assert.ok(arrowFx, 'disparo à distância deve emitir arrow_shot');
  assert.equal(
    arrowFx!.toY,
    duck.y - 10 - 24,
    'flecha deve mirar na altura real da ave (y - 10 - altitude)'
  );
  if (duck.health <= 0) {
    assert.equal(duck.altitude, 0, 'ave abatida em voo deve cair ao chão (altitude = 0)');
    assert.equal(duck.flightTimer, 0, 'flightTimer deve zerar ao morrer');
  }

  // 3. Bônus +2 CA no ar (AC base 10 -> 12 no ar): um atacante com total 11 acerta no chão e erra no ar
  const lowHunter = world.agents.find((a) => a.lifeStage === 'adult')!;
  lowHunter.stats.agi = 2; // mod 1; com d20 = 10 -> total = 11
  lowHunter.acquiredTraits = [];
  lowHunter.race = 'human';
  const duckGround = makeTestAnimal('duck_ac_g', 'duck', lowHunter.x + 100, lowHunter.y, {
    altitude: 0,
  });
  const duckAir = makeTestAnimal('duck_ac_a', 'duck', lowHunter.x + 100, lowHunter.y, {
    altitude: 22,
    flightTimer: 3,
  });
  // rng = 0.46 -> Math.floor(0.46 * 20) + 1 = 10 (total = 10 + attackBonus)
  const airRoll = resolveAgentWeaponAttack(lowHunter, duckAir, 'bow', world, () => 0.46);
  const groundRoll = resolveAgentWeaponAttack(lowHunter, duckGround, 'bow', world, () => 0.46);
  assert.equal(
    airRoll.total,
    groundRoll.total,
    'mesma rolagem deve gerar o mesmo total para comparar CA chão vs ar'
  );
  if (airRoll.total === 10 || airRoll.total === 11) {
    assert.equal(groundRoll.outcome, 'hit', 'total 10–11 deve acertar no chão (CA 10)');
    assert.notEqual(airRoll.outcome, 'hit', 'total 10–11 deve errar no ar (CA 12)');
  }

  // 4. Decolagem rápida ao ser assustada + pouso suave ao zerar flightTimer
  const pheasant = makeTestAnimal('pheasant_takeoff', 'pheasant', hunter.x + 26, hunter.y, {
    state: 'grazing',
    altitude: 0,
    flightTimer: 0,
  });
  world.animals = [pheasant];
  hunter.action = 'wandering';
  for (let i = 0; i < 6; i++) {
    stepWorld(world, 0.1);
  }
  assert.ok(
    (pheasant.altitude ?? 0) > 15 && (pheasant.flightTimer ?? 0) > 0,
    `faisão assustado deve decolar rapidamente (altitude=${pheasant.altitude}, timer=${pheasant.flightTimer})`
  );

  // 5. Caçador corpo a corpo desiste imediatamente de ave no ar e escolhe presa no chão
  const meleeHunter = world.agents.find((a) => a.lifeStage === 'adult')!;
  meleeHunter.profession = 'Caçador';
  meleeHunter.guildClass = undefined;
  meleeHunter.equipmentSlots = {
    ...(meleeHunter.equipmentSlots ?? {}),
    mainHand: undefined,
  };
  meleeHunter.heldItem = 'spear';
  meleeHunter.action = 'hunting';
  const airDuck = makeTestAnimal('duck_air', 'duck', meleeHunter.x + 25, meleeHunter.y, {
    altitude: 26,
    flightTimer: 3.8,
    state: 'fleeing',
  });
  const groundRabbit = makeTestAnimal('rabbit_ground', 'rabbit', meleeHunter.x + 48, meleeHunter.y);
  world.animals = [airDuck, groundRabbit];
  meleeHunter.targetId = airDuck.id;

  stepWorld(world, 0.1);
  assert.notEqual(
    meleeHunter.targetId,
    airDuck.id,
    'caçador corpo a corpo deve abandonar imediatamente ave em voo'
  );
});

test('v0.41.3b: caçador Nv.1 ignora urso e leash territorial de urso natural funciona', () => {
  const world = createWorldState(41307, 'winding_river');
  const lv1Hunter = world.agents.find((a) => a.lifeStage === 'adult')!;
  lv1Hunter.level = 1;
  lv1Hunter.guildClass = undefined;
  lv1Hunter.profession = 'Caçador';

  const bear = makeTestAnimal('bear_guard', 'bear', lv1Hunter.x + 40, lv1Hunter.y, {
    homeX: lv1Hunter.x + 40,
    homeY: lv1Hunter.y,
  });
  assert.equal(
    canAgentHuntAnimal(lv1Hunter, bear),
    false,
    'caçador comum Nv.1 não deve caçar urso'
  );

  lv1Hunter.level = 3;
  assert.equal(
    canAgentHuntAnimal(lv1Hunter, bear),
    true,
    'caçador veterano (Nv.3+) pode encarar urso'
  );

  // Urso natural puxado além do leash (~280px) larga aggro e retorna à toca
  const homeX = 200;
  const homeY = 200;
  const farBear = makeTestAnimal('bear_leash', 'bear', homeX + 360, homeY, {
    homeX,
    homeY,
    state: 'fighting',
    aggroTargetId: lv1Hunter.id,
  });
  world.animals = [farBear];
  stepWorld(world, 0.1);
  assert.equal(farBear.aggroTargetId, null, 'urso natural além do leash deve soltar aggro');
  assert.equal(farBear.state, 'wandering', 'urso natural além do leash deve retornar ao território');
  assert.ok(farBear.targetPos && farBear.targetPos.x === homeX && farBear.targetPos.y === homeY);
});

test('v0.41.3b: Gaveta WorldBox permite invocar as 5 novas espécies com isDivineSummon: true sem travas', () => {
  const faunaIds = SUMMON_CREATURE_CATALOG.filter((e) => e.category === 'fauna').map((e) => e.id);
  for (const sp of ['duck', 'pheasant', 'goat', 'elk', 'bear'] as const) {
    assert.ok(faunaIds.includes(sp), `catálogo WorldBox Fauna deve incluir '${sp}'`);
  }

  const world = createWorldState(41309, 'winding_river');
  world.divineFaith = 500;
  const v = world.villages[0];
  const initialCount = world.animals.length;

  const toSummon: SummonFaunaId[] = ['duck', 'pheasant', 'goat', 'elk', 'bear'];
  for (let i = 0; i < toSummon.length; i++) {
    const sp = toSummon[i];
    const res = summonDivineCreature(
      world,
      sp,
      v.centerX + 20 + i * 10,
      v.centerY + 20,
      false,
      createRng(41310 + i)
    );
    assert.equal(res.ok, true, `invocação divina de '${sp}' deve ter sucesso: ${res.message}`);
  }

  assert.equal(world.animals.length, initialCount + 5);
  const summoned = world.animals.slice(initialCount);
  for (let i = 0; i < toSummon.length; i++) {
    const an = summoned[i];
    assert.equal(an.species, toSummon[i]);
    assert.equal(an.isDivineSummon, true, `animal invocado '${an.species}' deve ter isDivineSummon: true`);
    if (an.species === 'bear') {
      assert.equal(typeof an.homeX, 'number');
      assert.equal(typeof an.homeY, 'number');
    }
  }
});

test('v0.41.3b: saveManager preserva 8 espécies e campos esparsos, omite zeros/false no JSON e mantém retrocompatibilidade SAVE_VERSION=1', () => {
  const world = createWorldState(41311, 'winding_river');
  const v = world.villages[0];
  const airborneDuck = makeTestAnimal('duck_save', 'duck', v.centerX + 60, v.centerY, {
    altitude: 31.4,
    flightTimer: 2.75,
    state: 'fleeing',
  });
  const groundedPheasant = makeTestAnimal('pheasant_save', 'pheasant', v.centerX + 80, v.centerY, {
    altitude: 0,
    flightTimer: 0,
    isDivineSummon: false,
  });
  const divineBear = makeTestAnimal('bear_save', 'bear', v.centerX + 100, v.centerY, {
    homeX: v.centerX + 100,
    homeY: v.centerY,
    isDivineSummon: true,
  });
  const goat = makeTestAnimal('goat_save', 'goat', v.centerX + 120, v.centerY);
  const elk = makeTestAnimal('elk_save', 'elk', v.centerX + 140, v.centerY);

  world.animals = [airborneDuck, groundedPheasant, divineBear, goat, elk];

  const { json } = serializeWorldSave(world);
  const rawParsed = JSON.parse(json) as {
    saveVersion?: number;
    version?: number;
    world: { animals: Record<string, unknown>[] };
  };
  assert.equal(rawParsed.saveVersion ?? rawParsed.version, SAVE_VERSION);
  assert.equal(SAVE_VERSION, 1);

  const rawPheasant = rawParsed.world.animals.find((a) => a.id === 'pheasant_save')!;
  assert.equal('altitude' in rawPheasant, false, 'altitude 0 deve ser omitido no JSON');
  assert.equal('flightTimer' in rawPheasant, false, 'flightTimer 0 deve ser omitido no JSON');
  assert.equal('isDivineSummon' in rawPheasant, false, 'isDivineSummon false deve ser omitido no JSON');
  assert.equal('homeX' in rawPheasant, false, 'homeX ausente deve ser omitido no JSON');

  const restored = parseWorldSaveJson(json);
  assert.equal(restored.ok, true);
  if (!restored.ok) return;
  assert.equal(restored.migrated, false, 'save atual não deve sinalizar migração');

  const byId = new Map(restored.envelope.world.animals.map((a) => [a.id, a]));
  assert.equal(byId.get('duck_save')?.species, 'duck');
  assert.equal(byId.get('duck_save')?.altitude, 31.4);
  assert.equal(byId.get('duck_save')?.flightTimer, 2.75);
  assert.equal(byId.get('pheasant_save')?.species, 'pheasant');
  assert.equal(byId.get('pheasant_save')?.altitude, undefined);
  assert.equal(byId.get('bear_save')?.species, 'bear');
  assert.equal(byId.get('bear_save')?.isDivineSummon, true);
  assert.equal(byId.get('bear_save')?.homeX, Math.round((v.centerX + 100) * 10) / 10);
  assert.equal(byId.get('goat_save')?.species, 'goat');
  assert.equal(byId.get('elk_save')?.species, 'elk');
});
