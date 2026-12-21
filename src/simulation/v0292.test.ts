import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import {
  assignLifeGoalIfNeeded,
  createDailyLifeRng,
  evaluateLifeGoalCompletion,
  getActiveVillageRite,
  getLifeGoalUtilityBonus,
  leaveFlowerAtMemorial,
  LIFE_GOAL_UTILITY_BIAS,
  MAX_BOND_MEMORIES,
  MAX_MEMORIAL_FLOWERS,
  maybeGrantOrganicNickname,
  MENTOR_XP_BONUS,
  recordBondMemory,
  stepVillageRites,
  triggerVillageRite,
  tryRunElderMentoring,
} from './lifeMilestones';
import { resolveEquipmentInheritance } from './guild';
import { wearEquipmentDurability } from './combat';
import { clampShortSpeech, sanitizeItemNameForSpeech } from './dialogue';
import {
  parseWorldSaveJson,
  sanitizeWorldForSave,
  serializeWorldSave,
} from '../storage/saveManager';

test('v0.29.2 (1/6): sub-RNG isolado é determinístico e não consome RNG global', () => {
  const world = createWorldState(29201);
  world.time.totalDays = 12;
  const agent = world.agents.find((a) => a.alive && a.species === 'human')!;

  const rngA = createDailyLifeRng(world, agent.id, 77);
  const rngB = createDailyLifeRng(world, agent.id, 77);
  assert.deepEqual(
    [rngA(), rngA(), rngA()],
    [rngB(), rngB(), rngB()],
    'createDailyLifeRng deve ser 100% determinístico para mesma seed/dia/agente/salt'
  );

  // Guard dos Dias 1-7 impede atribuição precoce
  world.time.totalDays = 5;
  assert.equal(assignLifeGoalIfNeeded(agent, world), null);
  assert.equal(getLifeGoalUtilityBonus(agent, world, 'building'), 0);
});

test('v0.29.2 (2/6): Meta Pessoal ativa dá viés +5 na Utility AI e conclui com humor e Diário', () => {
  const world = createWorldState(29202);
  world.time.totalDays = 10;
  const agent = world.agents.find((a) => a.alive && a.species === 'human')!;
  agent.lifeStage = 'adult';
  agent.profession = 'Mercador';
  agent.coins = 10;

  agent.lifeGoal = { k: 'wealth', p: 0, target: 65 };
  assert.equal(
    getLifeGoalUtilityBonus(agent, world, 'trading'),
    LIFE_GOAL_UTILITY_BIAS,
    'Meta wealth deve somar +5 em trading após o Dia 7'
  );
  assert.equal(getLifeGoalUtilityBonus(agent, world, 'chopping'), 0);

  // Ainda não concluída
  assert.equal(evaluateLifeGoalCompletion(agent, world), false);
  assert.equal(agent.lifeGoal?.p, 10);

  // Atinge a meta
  const prevDiaryCount = agent.diary.length;
  agent.coins = 70;
  assert.equal(evaluateLifeGoalCompletion(agent, world), true);
  assert.equal(agent.lifeGoal, undefined, 'Meta concluída deve ser limpa (save esparso)');
  assert.ok(
    (agent.moodMemories ?? []).some((m) => m.kind === 'goal_fulfilled'),
    'Conclusão da meta deve conceder memória de humor goal_fulfilled'
  );
  assert.equal(agent.diary.length, prevDiaryCount + 1);
});

test('v0.29.2 (3/6): bondMemories compacto (<= 4), esparso no save e limpo em mortos', () => {
  const world = createWorldState(29203);
  world.time.totalDays = 12;
  const humans = world.agents.filter((a) => a.alive && a.species === 'human');
  const a = humans[0];
  const b = humans[1];
  const c = humans[2];
  const d = humans[3];
  const e = humans[4];

  // Sem vínculos, save não inclui chave bondMemories
  const emptySanitized = sanitizeWorldForSave(world);
  const savedA0 = emptySanitized.agents.find((x) => x.id === a.id)!;
  assert.equal(savedA0.bondMemories, undefined);

  // Teto rígido de 4 + deduplicação
  recordBondMemory(a, b.id, 'long_talk', 10);
  recordBondMemory(a, c.id, 'shared_danger', 11);
  recordBondMemory(a, d.id, 'saved_life', 12);
  recordBondMemory(a, e.id, 'mentored', 12);
  recordBondMemory(a, b.id, 'married', 13);
  assert.equal(a.bondMemories?.length, MAX_BOND_MEMORIES);
  assert.equal(a.bondMemories?.[0].k, 'married');
  assert.equal(a.bondMemories?.[0].t, b.id);

  // Round-trip de save mantém para vivos e remove para mortos
  b.alive = false;
  recordBondMemory(b, a.id, 'married', 13); // ignorado pois b está morto
  b.bondMemories = [{ t: a.id, k: 'married', d: 13 }];

  const sanitized = sanitizeWorldForSave(world);
  const deadSaved = sanitized.agents.find((x) => x.id === b.id)!;
  assert.equal(deadSaved.bondMemories, undefined, 'bondMemories deve ser removido de mortos');

  const raw = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(raw.json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const loadedA = parsed.envelope.world.agents.find((x) => x.id === a.id)!;
    const loadedB = parsed.envelope.world.agents.find((x) => x.id === b.id)!;
    assert.equal(loadedA.bondMemories?.length, 4);
    assert.equal(loadedB.bondMemories, undefined);
  }
});

test('v0.29.2 (4/6): heirloomFromName propaga na herança e reação de quebra dispara 1x em >0 -> 0', () => {
  const world = createWorldState(29204);
  world.time.totalDays = 15;
  const [parent, heir] = world.agents.filter((a) => a.alive && a.species === 'human');
  parent.lifeStage = 'adult';
  parent.childrenIds = [heir.id];
  parent.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
    weaponRarity: 'Raro',
    weaponName: 'Espada do Vale',
    weaponDurability: 2,
    weaponMaxDurability: 80,
    weaponBonuses: { attackBonus: 1, damageBonus: 1 },
    weaponRequirements: {},
  };

  heir.lifeStage = 'adult';
  heir.guildClass = 'Cavaleiro';
  heir.stats = { vig: 7, agi: 5, ast: 4, cor: 6 };
  heir.equipment = {
    weaponKind: 'spear',
    weaponTier: 'wood',
    armorTier: 'none',
    hasShield: false,
    specialItem: null,
  };

  parent.alive = false;
  resolveEquipmentInheritance(parent, world);

  assert.equal(heir.equipment?.weaponName, 'Espada do Vale');
  assert.equal(heir.equipment?.weaponHeirloomFrom, parent.name);
  assert.equal(parent.equipment?.weaponHeirloomFrom, undefined);
  assert.ok((heir.moodMemories ?? []).some((m) => m.kind === 'heirloom_equipped'));
  assert.ok((heir.bondMemories ?? []).some((m) => m.t === parent.id && m.k === 'inherited'));

  // Desgaste 2 -> 0 dispara reação exatamente UMA vez
  const diaryBefore = heir.diary.length;
  wearEquipmentDurability(heir, 'weapon', 2, world);
  assert.equal(heir.equipment?.weaponDurability, 0);
  assert.ok((heir.moodMemories ?? []).some((m) => m.kind === 'heirloom_broken'));
  assert.equal(heir.diary.length, diaryBefore + 1);

  // Golpe extra já em 0 NÃO repete a reação
  wearEquipmentDurability(heir, 'weapon', 2, world);
  assert.equal(heir.diary.length, diaryBefore + 1);

  // Reparo > 0 (rearma via wear > 0) e nova quebra em outro dia volta a reagir
  world.time.totalDays += 1;
  heir.equipment!.weaponDurability = 2;
  wearEquipmentDurability(heir, 'weapon', 1, world); // 2 -> 1 limpa flag
  wearEquipmentDurability(heir, 'weapon', 1, world); // 1 -> 0 dispara novamente
  assert.equal(heir.diary.length, diaryBefore + 2);
});

test('v0.29.2 (5/6): mentoria de idosos, apelido orgânico, rito na fogueira e flores no túmulo (<= 2)', () => {
  const world = createWorldState(29205);
  world.time.totalDays = 14;
  world.elapsedRealSeconds = 100;
  world.activeGoblinRaid = null;

  const village = world.villages[0];
  let campfire = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'campfire'
  );
  if (!campfire) {
    campfire = {
      id: 'camp_v0292',
      kind: 'campfire',
      name: 'Fogueira Central',
      villageId: village.id,
      x: village.centerX,
      y: village.centerY,
      complete: true,
      buildProgress: 1,
      level: 1 as const,
      targetLevel: 1 as const,
      capacity: 0,
      upgrading: false,
      roofColor: '#8B5A2B',
      woodTone: '#6B4423',
      variant: 0,
    };
    world.structures.push(campfire);
  }
  const [elder, learner] = world.agents.filter((a) => a.alive && a.species === 'human');
  elder.villageId = village.id;
  elder.lifeStage = 'elder';
  elder.needs.hunger = 20;
  elder.needs.health = 90;
  elder.x = campfire.x + 20;
  elder.y = campfire.y + 10;

  learner.villageId = village.id;
  learner.lifeStage = 'youth';
  learner.xp = 0;
  learner.x = campfire.x + 42;
  learner.y = campfire.y + 14;

  const session = tryRunElderMentoring(elder, world, { bypassCooldown: true });
  assert.ok(session);
  assert.equal(learner.xp, MENTOR_XP_BONUS);
  assert.ok((learner.bondMemories ?? []).some((m) => m.t === elder.id && m.k === 'mentored'));
  assert.ok((learner.moodMemories ?? []).some((m) => m.kind === 'mentored'));

  // Apelido orgânico único e esparso
  const nick = maybeGrantOrganicNickname(elder, 'master_smith', world);
  assert.equal(nick, 'Mão de Ferro');
  assert.equal(maybeGrantOrganicNickname(elder, 'boss_slayer', world), null);

  // Rito breve (4.5s) e cancelamento imediato durante raid
  const rite = triggerVillageRite(world, village, 'wedding', 'União na fogueira');
  assert.ok(rite);
  stepVillageRites(world, 2.0);
  assert.ok(getActiveVillageRite(village, world));
  stepVillageRites(world, 3.0);
  assert.equal(getActiveVillageRite(village, world), null);

  triggerVillageRite(world, village, 'birth', 'Chegada');
  world.activeGoblinRaid = {
    id: 'raid_test',
    campId: 'camp_test',
    targetVillageId: village.id,
    raiderIds: [],
    initialRaiderCount: 1,
    startedDay: 14,
    phase: 'skirmishing',
    lootStolen: 0,
    alertedVillage: true,
  };
  assert.equal(getActiveVillageRite(village, world), null);

  // Flores no cemitério capadas em 2 e salvas esparsamente
  const grave = {
    id: 'mem_test',
    kind: 'memorial_gravestone' as const,
    name: 'Lápide',
    villageId: village.id,
    x: campfire.x + 80,
    y: campfire.y + 80,
    complete: true,
    buildProgress: 1,
    level: 1 as const,
    targetLevel: 1 as const,
    capacity: 0,
    upgrading: false,
    roofColor: '#8E8B84',
    woodTone: '#6B6862',
    variant: 0,
    memorialEntries: [],
  };
  world.structures.push(grave);
  assert.equal(leaveFlowerAtMemorial(grave), 1);
  assert.equal(leaveFlowerAtMemorial(grave), 2);
  assert.equal(leaveFlowerAtMemorial(grave), MAX_MEMORIAL_FLOWERS);
  const raw = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(raw.json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const savedGrave = parsed.envelope.world.structures.find((s) => s.id === 'mem_test');
    assert.equal(savedGrave?.flowersCount, 2);
  }
});

test('v0.29.2 (6/6): sanitizeItemNameForSpeech e clampShortSpeech nunca truncam tags [L...', () => {
  assert.equal(
    sanitizeItemNameForSpeech('★ Lâmina Solar [Único]'),
    'Lâmina Solar'
  );
  assert.equal(
    sanitizeItemNameForSpeech('Machado Grande Ancestral das Montanhas [Lendário]', 24),
    'Machado Grande…'
  );
  assert.equal(
    sanitizeItemNameForSpeech('Espada Rúnica [Lendário').includes('['),
    false
  );

  const clamped = clampShortSpeech(
    'Ouvi um rumor: Forjaram a Espada Rúnica Antiga do Norte [Lendário] ontem na vila!',
    58
  );
  assert.equal(clamped.includes('['), false, `Nunca deve deixar colchete aberto: "${clamped}"`);
  assert.ok(clamped.length <= 58);

  const openTagCut = clampShortSpeech(
    'Já soube? Kaelen encontrou a Lâmina Solar Suprema [Lendário]',
    52
  );
  assert.equal(openTagCut.includes('[L'), false, `Não pode truncar no meio de [L...: "${openTagCut}"`);
  assert.equal(openTagCut.includes('['), false);
});
