import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  cancelSquadRallyOnDamage,
  classifyCombatantRole,
  computeSquadRallyPoint,
  DOCTRINE_PROFILES,
  evaluateSquadRuntime,
  getDoctrineForRace,
  SQUAD_EVAL_INTERVAL_SEC,
} from './squads';
import {
  createGoblinAgent,
  foundGoblinCamp,
  startGoblinRaid,
  stepGoblinWorld,
  updateHumanDefenseVsGoblins,
} from './goblins';
import { arePointsSameSideOfRiver, createRng, isBridgeActive } from './mapGenerator';
import { triggerClanMilitiaRally } from './manorLords';
import type { Agent, Structure } from '../types/world';

test('v0.35.5 (Corte 4C): doutrinas raciais, geometria de slots e estado 100% em WeakMap (zero bytes no save)', () => {
  assert.equal(DOCTRINE_PROFILES.goblin.formation, 'crescent');
  assert.ok(DOCTRINE_PROFILES.goblin.flankCurveDepth > 0);
  assert.equal(DOCTRINE_PROFILES.goblin.immediateLeaderRout, true);
  assert.equal(DOCTRINE_PROFILES.goblin.moraleRoutRatio, 0.48);

  assert.equal(DOCTRINE_PROFILES.human.formation, 'phalanx');
  assert.equal(DOCTRINE_PROFILES.human.flankCurveDepth, 0);
  assert.equal(DOCTRINE_PROFILES.human.moraleRoutRatio, 0.5);

  assert.equal(DOCTRINE_PROFILES.dwarf.formation, 'shield_wall');
  assert.equal(DOCTRINE_PROFILES.dwarf.moraleRoutRatio, 0.68);
  assert.ok(DOCTRINE_PROFILES.dwarf.lateralSpacing < DOCTRINE_PROFILES.elf.lateralSpacing);
  assert.ok(DOCTRINE_PROFILES.dwarf.bridgeTightenFactor < 0.85);

  assert.equal(DOCTRINE_PROFILES.elf.formation, 'open_arc');
  assert.ok(DOCTRINE_PROFILES.elf.backlineDepth >= 145);
  assert.equal(DOCTRINE_PROFILES.elf.moraleRoutRatio, 0.52);

  assert.equal(DOCTRINE_PROFILES.orc.formation, 'wedge');
  assert.ok(DOCTRINE_PROFILES.orc.flankCurveDepth < 0);
  assert.equal(DOCTRINE_PROFILES.orc.moraleRoutRatio, 0.6);

  assert.equal(getDoctrineForRace('dwarf'), 'dwarf');
  assert.equal(getDoctrineForRace('elf'), 'elf');
  assert.equal(getDoctrineForRace('orc'), 'orc');
  assert.equal(getDoctrineForRace('human'), 'human');
  assert.ok(SQUAD_EVAL_INTERVAL_SEC >= 0.6 && SQUAD_EVAL_INTERVAL_SEC <= 0.8);

  const world = createWorldState(35501, 'winding_river');
  const keysBefore = Object.keys(world).sort();
  const base = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  const members: Agent[] = [
    { ...base, id: 'sq_v1', x: 3000, y: 2400, needs: { ...base.needs, health: 90 } },
    { ...base, id: 'sq_v2', x: 3020, y: 2410, needs: { ...base.needs, health: 90 } },
    {
      ...base,
      id: 'sq_v3',
      x: 3040,
      y: 2390,
      needs: { ...base.needs, health: 90 },
    },
    {
      ...base,
      id: 'sq_r1',
      x: 2960,
      y: 2400,
      guildClass: 'Arqueiro',
      equipment: { weaponKind: 'bow', weaponTier: 'iron', armorTier: 'wood', hasShield: false, specialItem: null },
      needs: { ...base.needs, health: 90 },
    },
  ];
  assert.equal(classifyCombatantRole(members[0]), 'vanguard');
  assert.equal(classifyCombatantRole(members[3]), 'ranged');

  const orcView = evaluateSquadRuntime({
    world,
    squadId: 'test_orc_wedge',
    doctrineId: 'orc',
    members,
    initialCount: 4,
    targetX: 3500,
    targetY: 2400,
  })!;
  assert.equal(Object.keys(world).sort().join(','), keysBefore.join(','), 'WeakMap não pode adicionar campos no WorldState');

  const pMid = { x: 0, y: 0 };
  const pWing = { x: 0, y: 0 };
  const pArc = { x: 0, y: 0 };
  orcView.getSlotWorldPos('sq_v2', 3500, 2400, pMid);
  orcView.getSlotWorldPos('sq_v1', 3500, 2400, pWing);
  orcView.getSlotWorldPos('sq_r1', 3500, 2400, pArc);
  assert.ok(pMid.x > pWing.x, 'Cunha orc em V deve manter a ponta central à frente das asas');
  assert.ok(pArc.x < pWing.x - 70, 'Ranged deve ficar bem atrás da linha frontal');

  // Moral anão (0.68): 2/4 feridos graves (50%) NÃO quebram o esquadrão anão, mas quebram humano (0.50)
  members[0].needs.health = 20;
  members[1].needs.health = 20;
  world.elapsedRealSeconds = 10;
  const dwarfView = evaluateSquadRuntime({
    world,
    squadId: 'test_dwarf_hold',
    doctrineId: 'dwarf',
    members,
    initialCount: 4,
    targetX: 3500,
    targetY: 2400,
  })!;
  const humanView = evaluateSquadRuntime({
    world,
    squadId: 'test_human_break',
    doctrineId: 'human',
    members,
    initialCount: 4,
    targetX: 3500,
    targetY: 2400,
  })!;
  assert.equal(dwarfView.routing, false, 'Anões (0.68) devem segurar linha com 2/4 feridos');
  assert.equal(humanView.routing, true, 'Humanos (0.50) devem entrar em rout com 2/4 feridos');
});

test('v0.35.5 (Corte 4C): Rally Point (180-240px / saída de ponte), cancelamento por dano e <= 220px', () => {
  const world = createWorldState(35502, 'winding_river');
  const v = world.villages[0];
  const base = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;

  // Mesmo lado do rio -> ponto entre 180 e 240px do alvo
  const sameSidePt = computeSquadRallyPoint(
    v.centerX + 520,
    v.centerY,
    v.centerX,
    v.centerY,
    world,
    DOCTRINE_PROFILES.goblin
  );
  const dTarget = Math.hypot(sameSidePt.x - v.centerX, sameSidePt.y - v.centerY);
  assert.equal(sameSidePt.afterBridge, false);
  assert.ok(dTarget >= 180 && dTarget <= 240, `Rally deve ficar entre 180-240px (atual: ${dTarget})`);

  // Lados opostos de rio com ponte ativa -> saída da ponte no lado do alvo
  assert.ok(isBridgeActive(world.map.bridge));
  const b = world.map.bridge!;
  const crossPt = computeSquadRallyPoint(
    b.x - 420,
    b.y,
    b.x + 420,
    b.y,
    world,
    DOCTRINE_PROFILES.human
  );
  if (!arePointsSameSideOfRiver(b.x - 420, b.y, b.x + 420, b.y, world.map)) {
    assert.equal(crossPt.afterBridge, true);
    assert.equal(
      arePointsSameSideOfRiver(crossPt.x, crossPt.y, b.x + 420, b.y, world.map),
      true,
      'Rally de ponte deve cair do lado de saída voltado ao alvo'
    );
  }

  // Cancelamento imediato por dano
  const squadAgents: Agent[] = [
    { ...base, id: 'rl_1', x: v.centerX + 480, y: v.centerY, needs: { ...base.needs, health: 100 } },
    { ...base, id: 'rl_2', x: v.centerX + 500, y: v.centerY + 20, needs: { ...base.needs, health: 100 } },
    { ...base, id: 'rl_3', x: v.centerX + 520, y: v.centerY - 20, needs: { ...base.needs, health: 100 } },
  ];
  const r1 = evaluateSquadRuntime({
    world,
    squadId: 'test_rally_cancel',
    doctrineId: 'goblin',
    members: squadAgents,
    initialCount: 3,
    targetX: v.centerX,
    targetY: v.centerY,
  })!;
  assert.equal(r1.phase, 'rallying');

  cancelSquadRallyOnDamage(world, 'rl_2');
  const r2 = evaluateSquadRuntime({
    world,
    squadId: 'test_rally_cancel',
    doctrineId: 'goblin',
    members: squadAgents,
    initialCount: 3,
    targetX: v.centerX,
    targetY: v.centerY,
  })!;
  assert.equal(r2.phase, 'engaging', 'Dano em membro deve cancelar rally imediatamente');
});

test('v0.35.5 (Corte 4C): precedência clan_banner, rout imediato em queda de Hobgoblin e scavenger preservado', () => {
  const world = createWorldState(35503, 'winding_river');
  const v = world.villages[0];
  const base = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;

  const banner: Structure = {
    id: 'str_banner_355',
    kind: 'clan_banner',
    name: 'Estandarte do Clã',
    x: v.centerX - 10,
    y: v.centerY,
    buildProgress: 100,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#8B5A2B',
    woodTone: '#6B4423',
    variant: 0,
    villageId: v.id,
    clanId: 'clan_355',
    complete: true,
  };
  world.structures.push(banner);

  const d1: Agent = {
    ...base,
    id: 'def_b1',
    villageId: v.id,
    clanId: 'clan_355',
    x: v.centerX + 180,
    y: v.centerY,
    action: 'defending',
    personality: 'Corajoso',
  };
  const d2: Agent = {
    ...base,
    id: 'def_b2',
    villageId: v.id,
    clanId: 'clan_355',
    x: v.centerX + 190,
    y: v.centerY + 20,
    action: 'defending',
    personality: 'Corajoso',
  };
  const d3: Agent = {
    ...base,
    id: 'def_b3',
    villageId: v.id,
    clanId: 'clan_355',
    x: v.centerX + 190,
    y: v.centerY - 20,
    action: 'defending',
    personality: 'Corajoso',
  };

  const camp = foundGoblinCamp(world, createRng(35504))!;
  const farGob = createGoblinAgent(world, camp, 'warrior', v.centerX + 520, v.centerY, null, () => 0.5, 'adult');
  farGob.goblinRaidState = 'raiding';
  d1.targetId = farGob.id;
  d2.targetId = farGob.id;
  d3.targetId = farGob.id;

  world.agents = [d1, d2, d3, farGob];
  assert.equal(triggerClanMilitiaRally(world, d1, farGob.x, farGob.y), true);
  updateHumanDefenseVsGoblins(world, 0.25, createRng(35505));
  assert.equal(
    d1.actionLabel,
    'Reunindo milícia no estandarte',
    'clan_banner deve ter precedência sobre o rally do esquadrão enquanto ameaça estiver longe'
  );
  assert.ok(d1.x < v.centerX + 180, 'Defensor deve recuar em direção ao clan_banner');

  // Raid goblin: queda do Hobgoblin quebra esquadrão imediatamente; scavenger com saque foge p/ acampamento
  camp.state = 'active';
  world.activeGoblinRaid = null;
  const hob = createGoblinAgent(world, camp, 'hobgoblin', camp.centerX + 40, camp.centerY, null, () => 0.5, 'adult');
  const w1 = createGoblinAgent(world, camp, 'warrior', camp.centerX + 50, camp.centerY + 10, null, () => 0.5, 'adult');
  const w2 = createGoblinAgent(world, camp, 'warrior', camp.centerX + 55, camp.centerY - 10, null, () => 0.5, 'adult');
  const scav = createGoblinAgent(world, camp, 'scavenger', v.centerX + 100, v.centerY, null, () => 0.5, 'adult');
  world.agents = [d1, d2, d3, hob, w1, w2, scav];
  const raid = startGoblinRaid(world, camp, createRng(35506), undefined, { force: true })!;
  assert.equal(raid.raiderIds.length, 3);

  // Força inclusão de scav com saque e mata hob
  raid.raiderIds = [hob.id, w1.id, w2.id, scav.id];
  raid.initialRaiderCount = 4;
  scav.goblinRaidState = 'raiding';
  scav.carryingFood = 4;
  hob.alive = false;
  hob.hp = 0;

  stepGoblinWorld(world, 0.2, () => 0.5);
  assert.equal(raid.phase, 'retreating', 'Queda do Hobgoblin deve disparar rout imediato do raid');
  assert.equal(w1.goblinRaidState, 'retreating');
  assert.equal(scav.action, 'retreating');
});
