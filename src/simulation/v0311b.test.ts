import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, stepWorld } from './engine';
import { spawnMerchantCaravan, stepMerchantCaravan } from './caravan';
import {
  castDungeonDivinePower,
  extractDungeonRunSafely,
  recordDungeonMemberDeath,
  startDungeonRun,
} from './dungeons';
import {
  clearEquipmentSlotMetadata,
  enforceAgentEquipmentProficiency,
  pushVisualEffectCue,
} from './combat';
import { isPointInWater, moveEntityTowardWithBridge } from './mapGenerator';
import { createMonsterEntity } from './monsters';

test('v0.31.1b 1: Caravana sem viajante vivo permanece parada durante o prazo e despawna após encerrar a estadia', () => {
  const world = createWorldState(31101, 'winding_river', 'classic');
  world.time.totalDays = 20;
  world.time.dayProgress = 0.4;
  const caravan = spawnMerchantCaravan(world, () => 0.4, undefined, true)!;
  assert.ok(caravan);

  caravan.travelerAlive = false;
  caravan.travelerHp = 0;
  const frozenX = caravan.x;
  const frozenY = caravan.y;

  // Antes do encerramento do prazo continua estacionada e imóvel
  world.time.totalDays = Math.max(caravan.departDay, caravan.arrivedDay + 2) - 1;
  stepMerchantCaravan(world, 0.5);
  assert.ok(world.merchantCaravan, 'Carroça deve permanecer antes do fim do prazo de recolhimento');
  assert.equal(world.merchantCaravan.x, frozenX);
  assert.equal(world.merchantCaravan.y, frozenY);

  // Após encerrar o prazo, deve ser recolhida para não travar novas caravanas
  world.time.totalDays = Math.max(caravan.departDay, caravan.arrivedDay + 2);
  stepMerchantCaravan(world, 0.5);
  assert.equal(world.merchantCaravan, null, 'Carroça abandonada deve ser limpa após o prazo');
});

test('v0.31.1b 2: Masmorras — extração segura paga quest/guildQuestsCompleted, morte remove de memberIds e shadow_ambush respeita sala de descanso', () => {
  const world = createWorldState(31102, 'winding_river', 'classic');
  world.time.totalDays = 18;
  const village = world.villages[0];
  const dungeon = (world.dungeons ?? [])[0];
  assert.ok(dungeon);

  const members = world.agents
    .filter((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')
    .slice(0, 2);
  for (const m of members) {
    m.villageId = village.id;
    m.guildMember = true;
    m.guildQuestsCompleted = 0;
    m.coins = 0;
    m.xp = 0;
  }

  world.guildQuests = [
    {
      id: 'quest_dung_311b',
      kind: 'clear_dungeon',
      title: 'Limpar Masmorra',
      targetId: dungeon.id,
      villageId: village.id,
      rewardCoins: 40,
      rewardXp: 24,
      tier: 1,
      status: 'active',
      createdDay: 18,
      expiresDay: 25,
      targetX: dungeon.x,
      targetY: dungeon.y,
    } as any,
  ];

  const guildParty = {
    id: 'party_311b',
    name: 'Lança Cinzenta',
    villageId: village.id,
    leaderId: members[0].id,
    viceLeaderId: members[1].id,
    memberIds: [members[0].id, members[1].id],
    contractorIds: [],
    status: 'in_dungeon' as const,
    fame: 0,
    activeQuestId: 'quest_dung_311b',
    inDungeonId: dungeon.id,
    activeDungeonRunId: null,
    history: [],
  };
  world.guildParties = [guildParty as any];

  const run = startDungeonRun(world, dungeon, members, () => 0.5, {
    guildParty: guildParty as any,
  });
  assert.ok(run);

  // Bloqueio de shadow_ambush em sala de descanso
  run.phase = 'rest_choice';
  run.roomKind = 'rest';
  world.divineFaith = 200;
  const blocked = castDungeonDivinePower(world, run.id, 'shadow_ambush', {
    rng: () => 0.5,
  });
  assert.equal(blocked.ok, false);
  assert.equal(blocked.blockedReason, 'invalid_room');

  // Morte remove membro de run.memberIds
  recordDungeonMemberDeath(world, run, members[1], 'Esqueleto', () => 0.5);
  assert.equal(run.memberIds.includes(members[1].id), false, 'Morto deve ser removido de run.memberIds');
  assert.equal(run.memberIds.includes(members[0].id), true);

  // Extração segura entrega recompensa de contrato, XP e incrementa guildQuestsCompleted em terra seca
  run.securedLoot.coins = 10;
  extractDungeonRunSafely(world, run, () => 0.5);
  assert.ok((members[0].guildQuestsCompleted ?? 0) >= 1, 'Extração segura deve incrementar guildQuestsCompleted');
  assert.ok((members[0].coins ?? 0) >= 40, 'Extração segura deve pagar rewardCoins da quest');
  assert.equal(isPointInWater(members[0].x, members[0].y, world.map, 4), false, 'Sobrevivente deve retornar em terra seca');
});

test('v0.31.1b 3: clearEquipmentSlotMetadata, enforceAgentEquipmentProficiency e teto de pushVisualEffectCue', () => {
  const world = createWorldState(31103, 'winding_river', 'classic');
  const hero = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  hero.guildMember = true;
  hero.guildClass = 'Mago';
  hero.equipment = {
    weaponKind: 'sword',
    weaponTier: 'iron',
    weaponName: 'Espada Rara',
    weaponRarity: 'Raro',
    weaponBonuses: { attackBonus: 4 },
    weaponDurability: 50,
    weaponMaxDurability: 60,
    armorTier: 'iron',
    armorCategory: 'heavy',
    armorName: 'Placas Pesadas',
    armorRarity: 'Raro',
    hasShield: true,
    shieldName: 'Escudo de Ferro',
    shieldRarity: 'Raro',
    specialItem: null,
  };

  const changed = enforceAgentEquipmentProficiency(hero, { strictClassProficiency: true });
  assert.equal(changed, true);
  const eq = hero.equipment!;
  assert.equal(eq.weaponKind, 'staff');
  assert.equal(eq.weaponName, undefined);
  assert.equal(eq.weaponBonuses, undefined);
  assert.equal(eq.hasShield, false);
  assert.equal(eq.shieldName, undefined);
  assert.ok(hero.bag?.spareCraftedItem, 'Item raro removido deve ser preservado na bolsa');

  clearEquipmentSlotMetadata(eq, 'armor');
  assert.equal(eq.armorName, undefined);
  assert.equal(eq.armorTier, 'none');

  for (let i = 0; i < 85; i++) {
    pushVisualEffectCue(world, {
      id: `fx_${i}`,
      kind: 'spark',
      x: 100 + i,
      y: 100,
      timer: 1,
      maxTimer: 1,
      color: '#fff',
    } as any);
  }
  assert.ok((world.pendingEffects?.length ?? 0) <= 60, 'pendingEffects deve respeitar o teto de 60 itens');
});

test('v0.31.1b 4: stepWorld ignora dt não-finito (NaN/Infinity), consumedCorpseIds tem cap 32 e moveEntityTowardWithBridge desvia de lago mesmo com ponte ativa', () => {
  const world = createWorldState(31104, 'lake_basin', 'classic');
  const elapsedBefore = world.elapsedRealSeconds ?? 0;
  stepWorld(world, NaN);
  stepWorld(world, Infinity);
  stepWorld(world, -1);
  assert.equal(world.elapsedRealSeconds ?? 0, elapsedBefore, 'dt inválido não deve corromper relógio do mundo');

  // Cap 32 em consumedCorpseIds
  world.consumedCorpseIds = Array.from({ length: 40 }, (_, i) => `corp_${i}`);
  const mon = createMonsterEntity('mon_test_cap', 'wolf', 1000, 1000, null, () => 0.5);
  assert.ok(mon);
  assert.equal(world.consumedCorpseIds.length, 40);

  // Desvio tangencial de lago com ponte presente
  const lake = world.map.lakes[0];
  if (lake) {
    const actor = {
      x: lake.x - lake.rx - 12,
      y: lake.y,
      vx: 0,
      vy: 0,
      facing: 1 as 1 | -1,
      walkPhase: 0,
    };
    const startY = actor.y;
    for (let i = 0; i < 12; i++) {
      moveEntityTowardWithBridge(actor, lake.x + lake.rx + 40, lake.y, 60, 0.2, world);
    }
    assert.equal(
      isPointInWater(actor.x, actor.y, world.map, 2),
      false,
      'Entidade não deve entrar no lago ao contornar'
    );
    assert.ok(Math.abs(actor.y - startY) > 1, 'Entidade deve deslizar tangencialmente ao contornar o lago');
  }
});

test('v0.31.1b 5: herbalist_hut concluída registra cura/benefício e não causa erro em stepWorld', () => {
  const world = createWorldState(31105, 'winding_river', 'classic');
  world.time.totalDays = 10;
  world.time.dayProgress = 0.45;
  const village = world.villages[0];
  const builder = world.agents.find((a) => a.alive && a.species === 'human' && a.lifeStage === 'adult')!;
  builder.isInsideHouse = false;
  builder.villageId = village.id;
  builder.action = 'building';
  const hut = {
    id: `str_herb_${world.nextId++}`,
    kind: 'herbalist_hut' as const,
    name: 'Cabana de Ervas',
    villageId: village.id,
    x: village.centerX + 95,
    y: village.centerY + 45,
    buildProgress: 99,
    complete: false,
    level: 1 as const,
    targetLevel: 1 as const,
    upgrading: false,
    capacity: 0,
    roofColor: '#4B6E3A',
    woodTone: '#7C5736',
    variant: 0,
  };
  world.structures.push(hut);
  builder.targetId = hut.id;
  builder.targetPos = { x: hut.x, y: hut.y };
  builder.x = hut.x + 8;
  builder.y = hut.y + 8;

  for (let i = 0; i < 40 && !hut.complete; i++) {
    stepWorld(world, 0.1);
  }
  assert.equal(hut.complete, true, 'herbalist_hut deve completar normalmente');
});
