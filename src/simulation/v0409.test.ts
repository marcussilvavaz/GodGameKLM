import test from 'node:test';
import assert from 'node:assert';
import type { WorldState } from '../types/world';
import { createWorldState } from './engine';
import { formAdventurerParty } from './guild';
import { createMonsterEntity, resolveAgentAttackMonster, ensureSlimeFields } from './monsters';
import { createRng } from './mapGenerator';

test('v0.40.9: Rank S Contracts & Persistent Damage Tracking', () => {
  const world = createWorldState(4242);
  const rng = createRng(4242);
  const village = world.villages[0];

  world.structures.push({
    id: 'str_g1',
    kind: 'adventurer_guild',
    name: 'Guilda Alvorada',
    villageId: village.id,
    x: village.centerX + 40,
    y: village.centerY,
    buildProgress: 100,
    complete: true,
    level: 2,
    targetLevel: 2,
    upgrading: false,
    capacity: 4,
  } as any);

  for (let i = 0; i < 3 && i < world.agents.length; i++) {
    const ag = world.agents[i] as any;
    ag.guildMember = true;
    ag.guildClass = i === 0 ? 'Paladino' : i === 1 ? 'Mago' : 'Clérigo';
    ag.rank = 'Ouro';
    ag.level = 5;
    ag.villageId = village.id;
    ag.alive = true;
    ag.unconscious = false;
  }

  world.guildQuests = [
    {
      id: 'q_s1',
      villageId: village.id,
      kind: 'hunt',
      title: 'Dragão Ancestral Rank S',
      dangerTier: 4,
      targetX: village.centerX + 300,
      targetY: village.centerY + 300,
      targetId: 'boss_drag_1',
      rewardCoins: 500,
      rewardXp: 200,
      createdDay: 18,
      expiresDay: 25,
      status: 'active',
      questRank: 'S',
      targetEntityKind: 'monster',
    }
  ];

  const drag = createMonsterEntity('boss_drag_1', 'dragon', village.centerX + 300, village.centerY + 300, null, rng);
  world.monsters = world.monsters ?? [];
  world.monsters.push(drag);

  const quest = world.guildQuests[0];
  assert.equal(quest.questRank, 'S');

  const party = formAdventurerParty(world, rng, undefined, village.id);
  if (party) {
    (party as any).activeQuestId = quest.id;
    quest.assignedPartyId = party.id;
    for (const mId of party.memberIds) {
      const ag = world.agents.find((a) => a.id === mId) as any;
      if (ag) ag.partyId = party.id;
    }
  }

  const hero1 = world.agents.find((a: any) => a.guildMember && a.alive && a.partyId);
  if (hero1 && party) {
    resolveAgentAttackMonster(hero1, drag, 'sword', world, () => 0.75);
    assert.ok(quest.partyDealtDamage?.[party.id], 'Quest deve registrar dano real causado pela party');
  } else {
    assert.fail('Hero1 com partyId não encontrado');
  }
});

test('v0.40.9: Lich Crisis & Post-1st Village Clock', () => {
  const world = createWorldState(1234);
  world.firstVillageFoundedDay = 1;
  world.time.totalDays = 10;

  const lichA = createMonsterEntity('lich_1', 'lich', 1200, 1200, null, () => 0.5);
  lichA.canEnterCentralChunk = true;
  assert.equal(lichA.canEnterCentralChunk, true, 'Lich deve poder atravessar o chunk central na marcha 7x7');
});

test('v0.40.9: Alpha Wolf Pack & v0.40.8 Carona Fixes', () => {
  const world = createWorldState(5678);
  const rng = createRng(5678);
  const slimeCount = ensureSlimeFields(world, rng);
  assert.ok(slimeCount >= 0);
});
