import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import { spawnRacialSettlement } from './diplomacy';
import { createMonsterEntity, registerWorldCorpse } from './monsters';
import { foundGoblinCamp } from './goblins';
import {
  SAVE_VERSION,
  parseWorldSaveJson,
  serializeWorldSave,
} from '../storage/saveManager';
import type {
  AdventurerParty,
  GoblinRaidState,
  GuildParty,
  GuildQuest,
  InterVillageCaravan,
  MerchantCaravanState,
  WorldState,
} from '../types/world';

const CAM = { x: 2400, y: 2400, zoom: 1 };

function stripSavedAt(json: string): unknown {
  const parsed = JSON.parse(json) as Record<string, unknown>;
  delete parsed.savedAt;
  return parsed;
}

function collectJsonDiffs(
  a: unknown,
  b: unknown,
  path = '',
  out: string[] = [],
  maxDiffs = 30
): string[] {
  if (out.length >= maxDiffs) return out;
  if (Object.is(a, b)) return out;
  if (typeof a !== typeof b || a === null || b === null || typeof a !== 'object') {
    out.push(`${path}: ${JSON.stringify(a)} -> ${JSON.stringify(b)}`);
    return out;
  }
  if (Array.isArray(a) || Array.isArray(b)) {
    if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
      out.push(
        `${path}: length ${Array.isArray(a) ? a.length : 'non-array'} -> ${Array.isArray(b) ? b.length : 'non-array'}`
      );
      return out;
    }
    for (let i = 0; i < a.length; i++) {
      collectJsonDiffs(a[i], b[i], `${path}[${i}]`, out, maxDiffs);
      if (out.length >= maxDiffs) break;
    }
    return out;
  }
  const objA = a as Record<string, unknown>;
  const objB = b as Record<string, unknown>;
  const keys = new Set([...Object.keys(objA), ...Object.keys(objB)]);
  for (const k of keys) {
    if (k === 'savedAt') continue;
    collectJsonDiffs(objA[k], objB[k], path ? `${path}.${k}` : k, out, maxDiffs);
    if (out.length >= maxDiffs) break;
  }
  return out;
}

function clearWater(world: WorldState): void {
  world.map.river = [];
  world.map.lakes = [];
  if (world.map.archetype === 'green_island') {
    world.map.archetype = 'winding_river';
    world.map.islandCenter = undefined;
    world.map.islandRadii = undefined;
    world.map.coastHarmonics = undefined;
  }
}

function stabilizeBaseWorld(world: WorldState): WorldState {
  clearWater(world);
  const s = serializeWorldSave(world, CAM);
  const p = parseWorldSaveJson(s.json);
  assert.equal(p.ok, true, 'stabilizeBaseWorld: parse falhou');
  if (!p.ok) throw new Error('unreachable');
  return p.envelope.world;
}

function assertZeroGlobalDiff(
  world: WorldState,
  label: string
): { parsedWorld: WorldState; migrated: boolean; json1: string; json2: string } {
  const s1 = serializeWorldSave(world, CAM);
  const p1 = parseWorldSaveJson(s1.json);
  assert.equal(p1.ok, true, `${label}: parse #1 falhou`);
  if (!p1.ok) throw new Error('unreachable');

  const s2 = serializeWorldSave(p1.envelope.world, CAM);
  const diffs12 = collectJsonDiffs(stripSavedAt(s1.json), stripSavedAt(s2.json));
  assert.equal(
    diffs12.length,
    0,
    `${label}: serialize #1 -> parse #1 -> serialize #2 teve ${diffs12.length} diff(s):\n${diffs12.join('\n')}`
  );

  assert.equal(p1.envelope.saveVersion, SAVE_VERSION);
  assert.equal(SAVE_VERSION, 1);
  const rawSaveObj = JSON.parse(s1.json) as { world: Record<string, unknown> };
  assert.equal(
    Object.prototype.hasOwnProperty.call(rawSaveObj.world, 'dangerZones'),
    false,
    `${label}: world.dangerZones deve ocupar 0 bytes no JSON`
  );

  return {
    parsedWorld: p1.envelope.world,
    migrated: p1.migrated,
    json1: s1.json,
    json2: s2.json,
  };
}

function createBaseCaravan(
  villageId: string,
  overrides?: Partial<MerchantCaravanState>
): MerchantCaravanState {
  return {
    id: 'caravan_test_1',
    merchantName: 'Bram Mercador',
    x: 2450,
    y: 2380,
    anchorX: 2400,
    anchorY: 2400,
    facing: 1,
    phase: 'parked',
    arrivedDay: 8,
    departDay: 11,
    coins: 120,
    markupMultiplier: 1.2,
    craftedStock: [],
    materialsOffer: { stone: 2 },
    medicineOffer: 1,
    fogMapOffer: 1,
    specialItem: null,
    lastTradeDay: -1,
    targetVillageId: villageId,
    travelerAlive: true,
    travelerHp: 36,
    travelerMaxHp: 36,
    travelerFacing: 1,
    travelerCombatCooldown: 0,
    travelerWalkPhase: 0,
    ambushActive: false,
    ...overrides,
  };
}

test('v0.41.2g-1: retirada da Guilda (adventurerParties[].state === "retreating") preserva estado sem migrated=true', () => {
  const world = stabilizeBaseWorld(createWorldState(412701, 'winding_river', 'classic', { mapSize: '5x5' }));
  const village = world.villages[0];
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const leader = aliveHumans[0];
  const member = aliveHumans[1];

  const gp: GuildParty = {
    id: 'gp_3164',
    name: 'Companhia do Cinza',
    villageId: village.id,
    fame: 42,
    history: ['Dia 4: Retirada tática após baixa.'],
    leaderId: leader.id,
    viceLeaderId: member.id,
    contractorIds: [],
    activeQuestId: 'q_retreat_1',
    status: 'retreating',
    inDungeonId: null,
    activeDungeonRunId: null,
  };
  const party: AdventurerParty = {
    id: 'ap_3164',
    leaderId: leader.id,
    memberIds: [leader.id, member.id],
    questId: 'q_retreat_1',
    state: 'retreating',
    targetX: village.centerX + 350,
    targetY: village.centerY - 120,
    startedDay: 4,
    maxDays: 3,
    retreatReason: 'viajante da caravana abatido',
    villageId: village.id,
  };
  leader.partyId = party.id;
  member.partyId = party.id;
  world.guildParties = [gp];
  world.adventurerParties = [party];
  world.guildQuests = [
    {
      id: 'q_retreat_1',
      kind: 'escort',
      title: 'Escolta da Caravana',
      dangerTier: 2,
      targetX: party.targetX,
      targetY: party.targetY,
      targetId: 'caravan',
      rewardCoins: 35,
      rewardXp: 40,
      createdDay: 4,
      expiresDay: 7,
      status: 'expired',
      assignedPartyId: null,
      villageId: village.id,
    },
  ];

  const res = assertZeroGlobalDiff(world, 'guild-retreating');
  assert.equal(res.migrated, false, 'adventurerParties[].state="retreating" não deve disparar migrated=true');
  assert.equal(res.parsedWorld.adventurerParties?.[0].state, 'retreating');
  assert.equal(res.parsedWorld.adventurerParties?.[0].retreatReason, 'viajante da caravana abatido');
  assert.equal(res.parsedWorld.guildParties?.[0].status, 'retreating');
});

test('v0.41.2g-2: os 7 campos do passo 10.000 preservam false/null explícitos, travelerWalkPhase >= 0 sem -0 e não injetam chaves em saves legados', () => {
  let world = createWorldState(412702, 'winding_river', 'classic', { mapSize: '5x5' });
  const dwarfV = spawnRacialSettlement(world, 'dwarf');
  assert.ok(dwarfV, 'deve criar vila anã para alvo diplomático válido');
  // Estabiliza slimeFields pré-existente (fora do escopo v0.41.2g, documentado na v0.41.2f)
  world = stabilizeBaseWorld(world);
  const v1 = world.villages[0];
  const humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v1.id);
  const thorin = humans[0];
  const dis = humans[1];
  const legacyAgent = humans[2];

  thorin.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: dwarfV!.id,
    expiresSec: 120,
    resolved: false,
    initialCount: 2,
    arrived: false,
  };
  thorin.equipment = {
    ...(thorin.equipment ?? {
      weaponKind: 'sword',
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    }),
    weaponKind: 'sword',
    weaponTwoHanded: false,
  };

  dis.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: dwarfV!.id,
    expiresSec: 120,
    resolved: false,
    initialCount: 2,
    arrived: false,
  };

  // Agente "legado" sem as chaves opcionais: não deve ganhar false artificial no load
  legacyAgent.diplomaticMission = {
    kind: 'ally_reinforce',
    targetVillageId: dwarfV!.id,
    expiresSec: 90,
  };
  legacyAgent.equipment = {
    ...(legacyAgent.equipment ?? {
      weaponKind: 'sword',
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    }),
    weaponKind: 'sword',
  };
  delete legacyAgent.equipment.weaponTwoHanded;

  world.merchantCaravan = createBaseCaravan(v1.id, {
    escortPartyId: null,
    travelerWalkPhase: 381.1390000000034,
  });

  const res = assertZeroGlobalDiff(world, 'passo-10000-explicitos');
  assert.equal(res.migrated, false);

  const loadedThorin = res.parsedWorld.agents.find((a) => a.id === thorin.id)!;
  assert.equal(loadedThorin.diplomaticMission?.arrived, false);
  assert.equal(loadedThorin.diplomaticMission?.resolved, false);
  assert.equal(Object.prototype.hasOwnProperty.call(loadedThorin.equipment ?? {}, 'weaponTwoHanded'), true);
  assert.equal(loadedThorin.equipment?.weaponTwoHanded, false);

  const loadedDis = res.parsedWorld.agents.find((a) => a.id === dis.id)!;
  assert.equal(loadedDis.diplomaticMission?.arrived, false);
  assert.equal(loadedDis.diplomaticMission?.resolved, false);

  const loadedLegacy = res.parsedWorld.agents.find((a) => a.id === legacyAgent.id)!;
  assert.equal(
    Object.prototype.hasOwnProperty.call(loadedLegacy.diplomaticMission ?? {}, 'arrived'),
    false,
    'save legado sem arrived não deve ganhar arrived: false artificial'
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(loadedLegacy.diplomaticMission ?? {}, 'resolved'),
    false,
    'save legado sem resolved não deve ganhar resolved: false artificial'
  );
  assert.equal(
    Object.prototype.hasOwnProperty.call(loadedLegacy.equipment ?? {}, 'weaponTwoHanded'),
    false,
    'save legado sem weaponTwoHanded (arma 1 mão) não deve ganhar weaponTwoHanded: false artificial'
  );

  assert.equal(Object.prototype.hasOwnProperty.call(res.parsedWorld.merchantCaravan ?? {}, 'escortPartyId'), true);
  assert.equal(res.parsedWorld.merchantCaravan?.escortPartyId, null);
  assert.equal(res.parsedWorld.merchantCaravan?.travelerWalkPhase, 381.1390000000034);

  // Variação escortPartyId string ativa
  world.merchantCaravan = createBaseCaravan(v1.id, {
    escortPartyId: 'party_1',
    travelerWalkPhase: 12.5,
  });
  const resEscort = assertZeroGlobalDiff(world, 'caravan-escort-string');
  assert.equal(resEscort.parsedWorld.merchantCaravan?.escortPartyId, 'party_1');
  assert.equal(resEscort.parsedWorld.merchantCaravan?.travelerWalkPhase, 12.5);

  // Variação legada sem escortPartyId + edge cases de travelerWalkPhase (-0, negativo, null/NaN)
  const rawBase = JSON.parse(serializeWorldSave(world, CAM).json) as {
    world: { merchantCaravan: Record<string, unknown> };
  };
  delete rawBase.world.merchantCaravan.escortPartyId;
  const rawNegZeroJson = JSON.stringify(rawBase).replace(
    '"travelerWalkPhase":12.5',
    '"travelerWalkPhase":-0'
  );
  const pNegZero = parseWorldSaveJson(rawNegZeroJson);
  assert.equal(pNegZero.ok, true);
  if (pNegZero.ok) {
    assert.equal(
      Object.prototype.hasOwnProperty.call(pNegZero.envelope.world.merchantCaravan ?? {}, 'escortPartyId'),
      false,
      'save legado sem escortPartyId não deve ganhar escortPartyId: null artificial'
    );
    assert.equal(
      Object.is(pNegZero.envelope.world.merchantCaravan?.travelerWalkPhase, 0),
      true,
      '-0 deve ser normalizado para +0'
    );
  }

  for (const invalidPhase of [-5, 'abc', null, undefined]) {
    const clone = JSON.parse(JSON.stringify(rawBase)) as {
      world: { merchantCaravan: Record<string, unknown> };
    };
    if (invalidPhase === undefined) {
      delete clone.world.merchantCaravan.travelerWalkPhase;
    } else {
      clone.world.merchantCaravan.travelerWalkPhase = invalidPhase;
    }
    const pInvalid = parseWorldSaveJson(JSON.stringify(clone));
    assert.equal(pInvalid.ok, true);
    if (pInvalid.ok) {
      assert.equal(Object.is(pInvalid.envelope.world.merchantCaravan?.travelerWalkPhase, 0), true);
    }
  }
});

test('v0.41.2g-3: estados transitórios ativos (interVillageCaravans, vendettaMission, activeGoblinRaid e guildQuests) têm 0 diffs', () => {
  let world = createWorldState(412704, 'winding_river', 'classic', { mapSize: '5x5' });
  const elfV = spawnRacialSettlement(world, 'elf');
  assert.ok(elfV, 'deve criar vila élfica');
  const gCamp = foundGoblinCamp(world, createRng(412706));
  assert.ok(gCamp, 'deve criar acampamento goblin');
  // Estabiliza slimeFields pré-existente (fora do escopo v0.41.2g, documentado na v0.41.2f)
  world = stabilizeBaseWorld(world);
  const v1 = world.villages[0];
  const raiders = world.agents.filter((a) => a.alive && a.species === 'goblin' && a.goblinCampId === gCamp!.id);
  const v1Humans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v1.id);
  const elfHumans = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === elfV!.id);

  const caravans: InterVillageCaravan[] = [
    {
      id: 'ivc_1',
      fromVillageId: v1.id,
      toVillageId: elfV!.id,
      x: (v1.centerX + elfV!.centerX) * 0.5,
      y: (v1.centerY + elfV!.centerY) * 0.5,
      progress: 0.42,
      cargoKind: 'wood',
      returning: false,
      startedDay: 10,
    },
    {
      id: 'ivc_2',
      fromVillageId: elfV!.id,
      toVillageId: v1.id,
      x: v1.centerX + 200,
      y: v1.centerY + 100,
      progress: 0.42,
      cargoKind: 'herbs',
      returning: true,
      startedDay: 9,
    },
  ];
  world.interVillageCaravans = caravans;

  v1Humans[0].vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: elfHumans[0].id,
    targetVillageId: elfV!.id,
    clanRelationKey: 'clan_a::clan_b',
    expiresSec: 180,
    phase: 'traveling',
  };
  v1Humans[1].vendettaMission = {
    kind: 'duel_challenge',
    targetAgentId: elfHumans[1].id,
    targetVillageId: elfV!.id,
    clanRelationKey: 'clan_a::clan_c',
    expiresSec: 95,
    phase: 'dueling',
  };

  const quests: GuildQuest[] = [
    {
      id: 'q_open_1',
      kind: 'hunt',
      title: 'Caçada na Estrada',
      dangerTier: 1,
      targetX: v1.centerX + 400,
      targetY: v1.centerY + 200,
      targetId: 'mob_x',
      targetEntityKind: 'monster',
      rewardCoins: 20,
      rewardXp: 25,
      createdDay: 10,
      expiresDay: 14,
      status: 'open',
      assignedPartyId: null,
      villageId: v1.id,
      questRank: 'C',
    },
    {
      id: 'q_active_1',
      kind: 'clear_camp',
      title: 'Limpar Acampamento',
      dangerTier: 2,
      targetX: gCamp!.centerX,
      targetY: gCamp!.centerY,
      targetCampId: gCamp!.id,
      targetZoneId: 'dz_camp_1',
      targetEntityKind: 'camp',
      rewardCoins: 50,
      rewardXp: 60,
      createdDay: 10,
      expiresDay: 15,
      status: 'active',
      assignedPartyId: 'ap_active_1',
      villageId: v1.id,
      questRank: 'B',
      hasDealtDamageToTarget: true,
    },
  ];
  world.guildQuests = quests;

  for (const phase of ['marching', 'skirmishing', 'retreating'] as const) {
    const raid: GoblinRaidState = {
      id: `raid_${phase}`,
      campId: gCamp!.id,
      targetVillageId: v1.id,
      phase,
      raiderIds: raiders.map((r) => r.id),
      initialRaiderCount: raiders.length,
      startedDay: 10,
      lootStolen: phase === 'retreating' ? 4 : 0,
      alertedVillage: phase !== 'marching',
    };
    world.activeGoblinRaid = raid;
    const res = assertZeroGlobalDiff(world, `transitorios-${phase}`);
    assert.equal(res.parsedWorld.activeGoblinRaid?.phase, phase);
    assert.equal(res.parsedWorld.interVillageCaravans?.length, 2);
    assert.equal(res.parsedWorld.interVillageCaravans?.[0].returning, false);
    assert.equal(res.parsedWorld.interVillageCaravans?.[1].returning, true);
    assert.equal(res.parsedWorld.interVillageCaravans?.[0].progress, 0.42);
    assert.equal(
      res.parsedWorld.agents.find((a) => a.id === v1Humans[0].id)?.vendettaMission?.phase,
      'traveling'
    );
    assert.equal(
      res.parsedWorld.agents.find((a) => a.id === v1Humans[1].id)?.vendettaMission?.phase,
      'dueling'
    );
    assert.equal(res.parsedWorld.guildQuests?.[0].status, 'open');
    assert.equal(res.parsedWorld.guildQuests?.[1].status, 'active');
    assert.equal(res.parsedWorld.guildQuests?.[1].hasDealtDamageToTarget, true);
  }
});

test('v0.41.2g-4: testes diagnósticos explícitos (travelerCombatCooldown, 2H inconsistente, feeding/corpses e raid órfão)', () => {
  const world = stabilizeBaseWorld(createWorldState(412707, 'winding_river', 'classic', { mapSize: '5x5' }));
  const v1 = world.villages[0];
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');

  // 1) travelerCombatCooldown em emboscada: reset intencional para 0 (não alterado nesta versão)
  world.merchantCaravan = createBaseCaravan(v1.id, {
    ambushActive: true,
    travelerCombatCooldown: 1.25,
    travelerWalkPhase: 77.25,
  });

  // 2) Arma intrinsecamente 2H com weaponTwoHanded: false e hasShield: true (não mascarar bug de runtime)
  const archer = aliveHumans[0];
  archer.guildMember = true;
  archer.guildClass = 'Arqueiro';
  archer.equipment = {
    ...(archer.equipment ?? {
      weaponKind: 'bow',
      weaponTier: 'wood',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    }),
    weaponKind: 'bow',
    weaponTwoHanded: false,
    hasShield: true,
  };
  const halberdier = aliveHumans[1];
  halberdier.guildMember = true;
  halberdier.guildClass = 'Cavaleiro';
  halberdier.equipment = {
    ...(halberdier.equipment ?? {
      weaponKind: 'spear',
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
    }),
    weaponKind: 'spear',
    weaponSpriteKey: 'weapon_halberd',
    weaponTwoHanded: false,
    hasShield: true,
  };

  // 3) Monstro em 'feeding' + world.corpses preenchido (Opção B: reset documentado, Teste 78 preservado)
  const wolf = createMonsterEntity(
    `mon_diag_${world.nextId++}`,
    'wolf',
    v1.centerX + 500,
    v1.centerY + 200,
    null,
    createRng(412708)
  );
  const corpse = registerWorldCorpse(world, {
    entityId: 'prey_diag_1',
    kind: 'animal',
    subKind: 'rabbit',
    x: wolf.x + 8,
    y: wolf.y,
  });
  wolf.state = 'feeding';
  wolf.feedingCorpseId = corpse.id;
  wolf.feedingTimer = 2.8;
  world.monsters = [wolf];

  // 4) activeGoblinRaid com targetVillageId obsoleto (fora do escopo de goblins.ts neste patch)
  world.activeGoblinRaid = {
    id: 'raid_orphan_diag',
    campId: 'camp_missing',
    targetVillageId: 'village_deleted_99',
    phase: 'marching',
    raiderIds: ['gob_missing_1'],
    initialRaiderCount: 1,
    startedDay: 10,
    lootStolen: 0,
    alertedVillage: false,
  };

  const s = serializeWorldSave(world, CAM);
  const p = parseWorldSaveJson(s.json);
  assert.equal(p.ok, true);
  if (!p.ok) return;

  // Diagnóstico 1 (v0.41.2i: travelerCombatCooldown finito preservado simetricamente no load)
  assert.equal(p.envelope.world.merchantCaravan?.travelerCombatCooldown, 1.25);
  assert.equal(p.envelope.world.merchantCaravan?.ambushActive, true);
  assert.equal(p.envelope.world.merchantCaravan?.travelerWalkPhase, 77.25);

  // Diagnóstico 2: documenta o comportamento real pós-load (sem alterar saveManager/combat neste patch):
  // - Para 'bow', enforceAgentEquipmentProficiency (combat.ts:424) corrige weaponTwoHanded: false -> true e remove escudo.
  // - Para 'weapon_halberd' em 'spear', combat.ts:424 omite o 3º arg weaponSpriteKey em isWeaponTwoHanded(...),
  //   então weaponTwoHanded: false e hasShield: true passam silenciosamente pelo load.
  const loadedArcher = p.envelope.world.agents.find((a) => a.id === archer.id)!;
  assert.equal(loadedArcher.equipment?.weaponTwoHanded, true);
  assert.equal(loadedArcher.equipment?.hasShield, false);
  const loadedHalb = p.envelope.world.agents.find((a) => a.id === halberdier.id)!;
  assert.equal(loadedHalb.equipment?.weaponTwoHanded, false);
  assert.equal(loadedHalb.equipment?.hasShield, true);

  // Diagnóstico 3: documenta perda/reset transitório de 'feeding' e world.corpses
  assert.equal(p.envelope.world.corpses?.length, 0);
  assert.equal(p.envelope.world.consumedCorpseIds?.length, 0);
  const loadedWolf = (p.envelope.world.monsters ?? []).find((m) => m.id === wolf.id)!;
  assert.equal(loadedWolf.state, 'patrolling');
  assert.equal(loadedWolf.feedingCorpseId, null);
  assert.equal(loadedWolf.feedingTimer, 0);

  // Diagnóstico 4: documenta que load preserva raid órfão sem alterar goblins.ts
  assert.equal(p.envelope.world.activeGoblinRaid?.targetVillageId, 'village_deleted_99');
  assert.equal(p.envelope.world.activeGoblinRaid?.phase, 'marching');
});
