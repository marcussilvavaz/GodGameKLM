import test from 'node:test';
import assert from 'node:assert/strict';
import type { Agent, CraftedItem, LostGodAspect, Monster, WorldState } from '../types/world';
import { createWorldState, pushWorldEvent, stepWorld } from './engine';
import { isPointInWater } from './mapGenerator';
import {
  LOST_GOD_ASPECTS,
  canSafelyPilgrimageToStatue,
  consecrateProphet,
  ensureLostGodStatuesInWorld,
  getVillageLivingProphet,
  hasVillageDiscoveredLostGod,
  isSacredProphet,
  processLostGodSuccessionDaily,
  tryCompleteSilentSuccessionAtStatue,
  updateLostGodDiscovery,
} from './lostGod';
import { maybeGeneratePrayerDaily } from './prayers';
import { addAcquiredTrait, getEquipmentSummary, grantMagicAffinity } from './traits';
import {
  canEquip,
  computeAgentArmorClass,
  getAgentColdResist,
  getAgentCombatBreakdown,
  getAgentEquipmentDefense,
  resolveHeroAttackMetrics,
} from './combat';
import { computeMoodScore } from './mood';
import { applyCraftedItemToAgent } from './monsters';
import { handleAgentLoss } from './social';
import { resolveSolidObstacleSlide } from './placement';
import { resolveHumanoidRigSheets } from '../render/villagerRig';
import { pickEntityAtWorldPos } from '../render/canvasRenderer';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import { PRICE_ANCHORS } from './economyTable';

function pickAdultResident(world: WorldState, villageId?: string): Agent {
  return world.agents.find(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.lifeStage === 'adult' &&
      (!villageId || a.villageId === villageId)
  )!;
}

function makeTestMonster(id: string, x: number, y: number): Monster {
  return {
    id,
    species: 'slime',
    name: 'Slime',
    isBoss: false,
    dangerTier: 1,
    dungeonId: null,
    homeX: x,
    homeY: y,
    leashRadius: 420,
    x,
    y,
    vx: 0,
    vy: 0,
    facing: 1,
    walkPhase: 0,
    state: 'patrolling',
    stateTimer: 0,
    targetPos: null,
    aggroTargetId: null,
    stats: { vig: 3, agi: 3, ast: 1, cor: 2 },
    hp: 20,
    maxHp: 20,
    armorClass: 11,
    attackBonus: 2,
    damageDie: 4,
    damageBonus: 1,
    attackCooldownMax: 1.6,
    combatCooldown: 0,
    attackAnimTimer: 0,
    hitAnimTimer: 0,
    attackCount: 0,
    regenTimer: 0,
    fireSuppressedTimer: 0,
    fadeTimer: 0,
  };
}

test('v0.36.10b: 4 estátuas em terra seca fora da névoa inicial sem alterar world.nextId/estruturas', () => {
  const world = createWorldState(4242, undefined, 'classic', { startingMode: 'single_village' });
  assert.ok(world.lostGodStatues, 'lostGodStatues deve existir');
  assert.equal(world.lostGodStatues!.length, 4);

  const aspects = new Set(world.lostGodStatues!.map((s) => s.aspect));
  assert.equal(aspects.size, 4);
  for (const aspect of LOST_GOD_ASPECTS) {
    assert.ok(aspects.has(aspect), `deve conter vertente ${aspect}`);
  }

  for (const st of world.lostGodStatues!) {
    assert.equal(
      isPointInWater(st.x, st.y, world.map, 48),
      false,
      `estátua ${st.aspect} não pode cair na água`
    );
    assert.equal(
      world.structures.some((s) => s.id === st.id),
      false,
      'estátua não deve entrar em world.structures'
    );
  }

  const cap = world.villages[0];
  const dists = world.lostGodStatues!.map((st) => Math.hypot(st.x - cap.centerX, st.y - cap.centerY));
  assert.ok(dists.every((d) => d > 520), 'todas as estátuas devem nascer fora da névoa inicial');
  assert.ok(Math.min(...dists) <= 1150, 'ao menos 1 estátua deve ficar em distância alcançável da capital');

  const nextIdBefore = world.nextId;
  const structCountBefore = world.structures.length;
  ensureLostGodStatuesInWorld(world);
  assert.equal(world.nextId, nextIdBefore);
  assert.equal(world.structures.length, structCountBefore);
  assert.equal(world.lostGodStatues!.length, 4);
});

test('v0.36.10b: four_kingdoms distribui estátuas nas zonas acessíveis das capitais', () => {
  const world = createWorldState(7070, undefined, 'classic', { startingMode: 'four_kingdoms' });
  assert.equal(world.villages.length, 4);
  assert.equal(world.lostGodStatues?.length, 4);

  let capitalsCovered = 0;
  for (const cap of world.villages) {
    const hasNearby = world.lostGodStatues!.some((st) => {
      const d = Math.hypot(st.x - cap.centerX, st.y - cap.centerY);
      return d > 520 && d <= 1300;
    });
    if (hasNearby) capitalsCovered += 1;
  }
  assert.ok(
    capitalsCovered >= 3,
    `four_kingdoms deveria cobrir ao menos 3 capitais em zona acessível, cobriu ${capitalsCovered}`
  );
});

test('v0.36.10b: migração defensiva de save antigo recria as 4 estátuas e preserva profetas', () => {
  const world = createWorldState(9191);
  const resident = pickAdultResident(world);
  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds.push(resident.villageId);
  statue.firstDiscovererName = resident.name;
  consecrateProphet(resident, statue, world, (t, m, tgt) => pushWorldEvent(world, t, m, tgt));

  const saved = serializeWorldSave(world);
  const parsed = JSON.parse(saved.json);
  delete parsed.world.lostGodStatues;
  for (const v of parsed.world.villages) {
    delete v.discoveredStatues;
  }

  const migrated = parseWorldSaveJson(JSON.stringify(parsed));
  assert.equal(migrated.ok, true, 'save migrado deve ser válido');
  if (!migrated.ok) return;
  assert.equal(migrated.envelope.world.lostGodStatues?.length, 4);
  const restoredProphet = migrated.envelope.world.agents.find((a) => a.id === resident.id)!;
  assert.ok(isSacredProphet(restoredProphet));
  assert.equal(restoredProphet.prophet?.aspect, statue.aspect);
  assert.ok(restoredProphet.acquiredTraits.includes('Iluminado'));
});

test('v0.36.10b: orações só ocorrem após descoberta de estátua (preservando force:true)', () => {
  const world = createWorldState(1122);
  world.time.totalDays = 10;
  world.time.dayOfSeason = 10;

  assert.equal(hasVillageDiscoveredLostGod(world.villages[0], world), false);
  const preDiscovery = maybeGeneratePrayerDaily(world);
  assert.equal(preDiscovery, null, 'não deve gerar oração orgânica antes da descoberta');

  const forced = maybeGeneratePrayerDaily(world, { force: true });
  assert.ok(forced, 'force: true deve continuar gerando oração');
  world.pendingPrayers = [];

  const agent = pickAdultResident(world);
  const statue = world.lostGodStatues![0];
  agent.x = statue.x + 30;
  agent.y = statue.y + 10;
  updateLostGodDiscovery(world, (t, m, tgt) => pushWorldEvent(world, t, m, tgt));

  assert.equal(hasVillageDiscoveredLostGod(world.villages[0], world), true);
  assert.equal(statue.firstDiscovererName, agent.name);
  assert.ok(isSacredProphet(agent));
  assert.ok(agent.traits.includes('Iluminado'));

  let generatedAfter = false;
  for (let d = 11; d <= 25; d++) {
    world.time.totalDays = d;
    world.pendingPrayers = [];
    const pr = maybeGeneratePrayerDaily(world);
    if (pr) {
      generatedAfter = true;
      break;
    }
  }
  assert.equal(generatedAfter, true, 'após descobrir estátua, orações devem voltar a surgir');
});

test('v0.36.10b: traço Iluminado é protegido contra remoção e ofício produtivo é mantido', () => {
  const world = createWorldState(3344);
  const agent = pickAdultResident(world);
  agent.profession = 'Ferreiro';
  const statue = world.lostGodStatues!.find((s) => s.aspect === 'flame')!;

  const baseCor = agent.stats.cor;
  const baseVig = agent.stats.vig;
  consecrateProphet(agent, statue, world);

  assert.equal(agent.profession, 'Ferreiro', 'Profeta não deve perder ofício produtivo');
  assert.equal(agent.stats.cor, Math.min(10, baseCor + 1));
  assert.equal(agent.stats.vig, Math.min(10, baseVig + 1));

  addAcquiredTrait(agent, 'Veterano');
  addAcquiredTrait(agent, 'Cicatrizado');
  addAcquiredTrait(agent, 'Devoto');
  addAcquiredTrait(agent, 'Luto');
  grantMagicAffinity(agent);

  assert.ok(
    agent.acquiredTraits.includes('Iluminado'),
    'Iluminado jamais deve ser despejado do vetor de traços adquiridos'
  );
  assert.ok(agent.traits.includes('Iluminado'));
});

test('v0.36.10b: manto sagrado bloqueia troca de armadura, dá +3 CA, protege do frio e aplica bênçãos das 4 vertentes', () => {
  const aspects: LostGodAspect[] = ['light', 'flame', 'nature', 'shadow'];
  for (const aspect of aspects) {
    const world = createWorldState(5566);
    const agent = pickAdultResident(world);
    agent.stats = { vig: 6, agi: 6, ast: 6, cor: 6 };
    agent.equipment = {
      weaponTier: 'wood',
      weaponKind: 'sword',
      armorTier: 'none',
      hasShield: false,
      armorDurability: 0,
      specialItem: null,
    };

    const statue = world.lostGodStatues!.find((s) => s.aspect === aspect)!;
    consecrateProphet(agent, statue, world);

    assert.ok(getAgentEquipmentDefense(agent).armorBonus >= 3);
    assert.ok(getAgentColdResist(agent) >= 0.65);

    const ironArmor: CraftedItem = {
      id: 'test_armor_iron',
      recipeId: 'armor_iron',
      slot: 'armor',
      name: 'Peitoral de Ferro',
      tier: 'iron',
      armorCategory: 'heavy',
      rarity: 'Raro',
      craftedByName: 'Ferreiro',
      baseValue: 50,
      price: 60,
      requirements: {},
      durability: 100,
      maxDurability: 100,
      bonuses: { armorClassBonus: 2 },
    };
    const eqCheck = canEquip(agent, ironArmor);
    assert.equal(eqCheck.ok, false);
    assert.equal(applyCraftedItemToAgent(agent, ironArmor), false);

    const summary = getEquipmentSummary(agent, 'Inverno', false);
    assert.ok(summary.attire.startsWith('Manto Sacerdotal da '));
    assert.equal(summary.headgear, 'Descoberto');

    agent.inDungeonId = undefined;
    assert.ok(computeAgentArmorClass(agent) <= PRICE_ANCHORS.humanArmorClassSoftCap);

    agent.race = 'elf';
    const rig = resolveHumanoidRigSheets(agent, 'Inverno');
    assert.equal(rig.bodySheetKey, `robe_priest_${aspect}_rigsheet`);
    assert.equal(rig.headSheetKey, 'villager_elf_rigsheet');
    assert.equal(rig.armorSheetKey, null);
  }

  const wFlame = createWorldState(5567);
  const flameAgent = pickAdultResident(wFlame);
  flameAgent.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  const baseFlameMetrics = resolveHeroAttackMetrics(flameAgent);
  consecrateProphet(flameAgent, wFlame.lostGodStatues!.find((s) => s.aspect === 'flame')!, wFlame);
  const blessedFlameMetrics = resolveHeroAttackMetrics(flameAgent);
  assert.equal(blessedFlameMetrics.damageBonus, baseFlameMetrics.damageBonus + 1);
  assert.equal(blessedFlameMetrics.attackBonus, baseFlameMetrics.attackBonus + 1);

  const wLight = createWorldState(5568);
  const lightAgent = pickAdultResident(wLight);
  const baseLightMood = computeMoodScore(lightAgent, wLight.time.totalDays);
  consecrateProphet(lightAgent, wLight.lostGodStatues!.find((s) => s.aspect === 'light')!, wLight);
  const blessedLightMood = computeMoodScore(lightAgent, wLight.time.totalDays);
  assert.equal(blessedLightMood, Math.min(100, baseLightMood + 6));

  const wShadow = createWorldState(5569);
  const shadowAgent = pickAdultResident(wShadow);
  shadowAgent.stats = { vig: 4, agi: 4, ast: 4, cor: 4 };
  shadowAgent.equipment = {
    weaponTier: 'wood',
    weaponKind: 'sword',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };
  consecrateProphet(shadowAgent, wShadow.lostGodStatues!.find((s) => s.aspect === 'shadow')!, wShadow);
  assert.equal(getAgentCombatBreakdown(shadowAgent).ac, 16);

  shadowAgent.stats.agi = 6;
  shadowAgent.equipment.hasShield = true;
  shadowAgent.equipment.shieldKind = 'shield';
  shadowAgent.inDungeonId = undefined;
  assert.equal(computeAgentArmorClass(shadowAgent), 16);
  shadowAgent.inDungeonId = 'dung_1';
  assert.equal(computeAgentArmorClass(shadowAgent), 18);
});

test('v0.36.10b: guarda de segurança de peregrinação bloqueia em fome, ferimento ou ataque próximo', () => {
  const world = createWorldState(7788);
  const village = world.villages[0];
  const agent = pickAdultResident(world);
  const statue = world.lostGodStatues![0];
  statue.discoveredByVillageIds.push(village.id);
  agent.x = village.centerX;
  agent.y = village.centerY;
  statue.x = agent.x + 260;
  statue.y = agent.y;

  agent.needs.hunger = 20;
  agent.needs.energy = 85;
  agent.needs.health = 90;
  assert.equal(canSafelyPilgrimageToStatue(agent, statue, world, village), true);

  agent.needs.hunger = 80;
  assert.equal(canSafelyPilgrimageToStatue(agent, statue, world, village), false);

  agent.needs.hunger = 20;
  world.monsters = [makeTestMonster('m_test', statue.x + 40, statue.y)];
  assert.equal(canSafelyPilgrimageToStatue(agent, statue, world, village), false);
});

test('v0.36.10b: sucessão por discípulo ligado ou janela de silêncio após morte do Profeta', () => {
  const worldA = createWorldState(8811);
  const adultsA = worldA.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult');
  const prophetA = adultsA[0];
  const discipleA = adultsA[1];
  const statueA = worldA.lostGodStatues![0];
  statueA.discoveredByVillageIds.push(prophetA.villageId);
  consecrateProphet(prophetA, statueA, worldA);

  prophetA.relationships[discipleA.id] = {
    targetId: discipleA.id,
    affinity: 50,
    relation: 'friend',
  };
  discipleA.relationships[prophetA.id] = {
    targetId: prophetA.id,
    affinity: 50,
    relation: 'friend',
  };

  prophetA.alive = false;
  handleAgentLoss(prophetA, worldA);

  assert.equal(isSacredProphet(discipleA), true, 'discípulo próximo deve assumir imediatamente');
  assert.equal(discipleA.prophet?.aspect, statueA.aspect);

  const worldB = createWorldState(8822);
  const adultsB = worldB.agents.filter((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult');
  const prophetB = adultsB[0];
  const candidateB = adultsB[1];
  for (const a of adultsB) {
    a.relationships = {};
  }
  const statueB = worldB.lostGodStatues![1];
  statueB.discoveredByVillageIds.push(prophetB.villageId);
  consecrateProphet(prophetB, statueB, worldB);

  prophetB.alive = false;
  handleAgentLoss(prophetB, worldB);

  assert.equal(
    getVillageLivingProphet(worldB, prophetB.villageId),
    null,
    'sem discípulo não deve consagrar durante janela de silêncio'
  );
  const silentUntil = statueB.silentUntilDayByVillage?.[prophetB.villageId] ?? 0;
  assert.ok(silentUntil >= worldB.time.totalDays + 2);

  worldB.time.totalDays = silentUntil;
  const ordained = tryCompleteSilentSuccessionAtStatue(candidateB, statueB, worldB);
  assert.equal(ordained, true);
  assert.equal(isSacredProphet(candidateB), true);
  processLostGodSuccessionDaily(worldB);
  assert.ok(getVillageLivingProphet(worldB, prophetB.villageId));
});

test('v0.36.10b: colisão sólida ao redor da estátua e seleção/hit-test no canvas respeitando névoa', () => {
  const world = createWorldState(9944);
  const st = world.lostGodStatues![0];

  const slide = resolveSolidObstacleSlide(
    st.x - 28,
    st.y,
    st.x - 10,
    st.y,
    st.x + 120,
    st.y,
    18,
    6,
    world
  );
  assert.equal(slide.slid, true);

  const approach = resolveSolidObstacleSlide(
    st.x - 28,
    st.y,
    st.x - 10,
    st.y,
    st.x,
    st.y,
    18,
    6,
    world
  );
  assert.equal(approach.slid, false);

  world.divineEyeActive = false;
  assert.equal(pickEntityAtWorldPos(world, st.x, st.y - 24), null);
  world.divineEyeActive = true;
  assert.deepEqual(pickEntityAtWorldPos(world, st.x, st.y - 24), {
    type: 'lost_god_statue',
    id: st.id,
  });

  for (let i = 0; i < 6; i++) {
    stepWorld(world, 0.5);
  }
  assert.equal(world.lostGodStatues?.length, 4);
});
