import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getCenterChunk,
  getFogGridDims,
  getMapGridDims,
  getTrailGridDims,
  type Agent,
  type Village,
} from '../types/world';
import { createWorldState, stepWorld } from './engine';
import {
  getMaxGlobalMonsters,
  getMaxRoamingMonsters,
  VILLAGE_MONSTER_SAFE_RADIUS,
} from './monsters';
import { getCachedFogBytes, isWorldPointExplored } from './fogOfWar';
import {
  getOrCreateDiplomaticRelation,
  stepDiplomaticMissions,
  updateDiplomacyDaily,
} from './diplomacy';
import { evaluateSquadRuntime } from './squads';
import { DEFAULT_WORLD_RULES } from './worldRules';
import {
  parseWorldSaveJson,
  sanitizeWorldForSave,
  serializeWorldSave,
} from '../storage/saveManager';

function makeVillage(id: string, overrides: Partial<Village> = {}): Village {
  return {
    id,
    name: id,
    centerX: 3600,
    centerY: 2400,
    food: 60,
    wood: 60,
    pelts: 6,
    nextHouseNumber: 1,
    race: 'human',
    ...overrides,
  };
}

function makeWarrior(
  world: ReturnType<typeof createWorldState>,
  id: string,
  villageId: string,
  x: number,
  y: number,
  overrides: Partial<Agent> = {}
): Agent {
  const base = world.agents.find((a) => a.species === 'human' && a.alive)!;
  return {
    ...structuredClone(base),
    id,
    name: id,
    villageId,
    alive: true,
    unconscious: false,
    isInsideHouse: false,
    inDungeonId: null,
    partyId: null,
    diplomaticMission: undefined,
    captiveInStructureId: null,
    profession: 'Caçador',
    lifeStage: 'adult',
    personality: 'Corajoso',
    hp: 60,
    maxHp: 60,
    needs: { hunger: 10, energy: 90, health: 100 },
    combatCooldown: 0,
    x,
    y,
    ...overrides,
  };
}

test('v0.36.0 (Bloco A): mapa 7x7 gera 49 chunks 16800x11200 com tetos dinamicos, simula e poda mortos no save', () => {
  const world = createWorldState(36001, 'winding_river', 'classic', { mapSize: '7x7' });

  assert.equal(world.map.width, 16800);
  assert.equal(world.map.height, 11200);
  assert.equal(world.map.chunks?.length, 49);
  assert.deepEqual(getMapGridDims(world.map), { cols: 7, rows: 7, totalChunks: 49 });
  assert.deepEqual(getCenterChunk(world.map), { col: 3, row: 3 });

  const expectedFog = getFogGridDims(world.map);
  assert.equal(world.fogOfWar?.cols, expectedFog.cols);
  assert.equal(world.fogOfWar?.rows, expectedFog.rows);
  assert.equal(world.fogOfWar?.cols, 140);
  assert.equal(world.fogOfWar?.rows, 94);

  const expectedTrails = getTrailGridDims(world.map);
  assert.equal(world.organicTrails?.cols, expectedTrails.cols);
  assert.equal(world.organicTrails?.rows, expectedTrails.rows);
  assert.equal(world.organicTrails?.cols, 210);
  assert.equal(world.organicTrails?.rows, 140);

  assert.equal(getMaxRoamingMonsters(world), 18);
  assert.ok(getMaxGlobalMonsters(world) >= 44);
  assert.ok((world.dungeons?.length ?? 0) >= 8, '7x7 deve hidratar masmorras perifericas extras');

  // Tetos contidos de recursos no Continente 7x7
  assert.ok(world.resources.length <= 1400, `Recursos contidos no 7x7: ${world.resources.length}`);

  stepWorld(world, 0.25);

  // Valida green_island em 7x7 com centro no chunk (3,3)
  const island = createWorldState(36004, 'green_island', 'classic', { mapSize: '7x7' });
  assert.equal(island.map.archetype, 'green_island');
  assert.equal(island.map.chunks?.length, 49);
  assert.ok(
    island.villages[0].centerX >= 3 * 2400 && island.villages[0].centerX < 4 * 2400,
    'Vila inicial da ilha 7x7 deve nascer no chunk central (3,3)'
  );

  // Poda de relationships de mortos nao-protagonistas + round-trip 7x7
  const deadCommon = world.agents[0];
  deadCommon.alive = false;
  deadCommon.isProtagonist = false;
  deadCommon.relationships = { other_1: { targetId: 'other_1', affinity: 80, relation: 'friend' } };

  const deadProt = world.agents[1];
  deadProt.alive = false;
  deadProt.isProtagonist = true;
  deadProt.relationships = { other_2: { targetId: 'other_2', affinity: 95, relation: 'partner' } };
  world.protagonistIds = [deadProt.id];

  const compacted = sanitizeWorldForSave(world, true);
  assert.deepEqual(
    compacted.agents.find((a) => a.id === deadCommon.id)?.relationships,
    {},
    'Morto comum compactado deve limpar relationships'
  );
  assert.equal(
    compacted.agents.find((a) => a.id === deadProt.id)?.relationships?.other_2?.affinity,
    95,
    'Morto protagonista deve preservar relationships'
  );

  const saved = serializeWorldSave(world);
  const parsed = parseWorldSaveJson(saved.json);
  assert.equal(parsed.ok, true);
  if (!parsed.ok) return;
  assert.equal(parsed.envelope.world.map.width, 16800);
  assert.equal(parsed.envelope.world.map.height, 11200);
  assert.equal(parsed.envelope.world.map.chunks?.length, 49);
});

test('v0.36.0 (Bloco B): modo four_kingdoms funda Humanos, Elfos, Anoes e Orcs no Dia 1 com nevoa revelada e masmorras seguras', () => {
  const world = createWorldState(36002, 'winding_river', 'classic', {
    mapSize: '5x5',
    startingMode: 'four_kingdoms',
  });

  assert.equal(world.time.totalDays, 1);
  assert.equal(world.villages.length, 4);
  const races = new Set(world.villages.map((v) => v.race));
  assert.deepEqual(races, new Set(['human', 'elf', 'dwarf', 'orc']));

  const fogBytes = getCachedFogBytes(world.fogOfWar!);
  for (const v of world.villages) {
    assert.ok(
      isWorldPointExplored(world.fogOfWar!, v.centerX, v.centerY, fogBytes),
      `Nevoa inicial deve estar revelada ao redor de ${v.name} (${v.race})`
    );
    const localPop = world.agents.filter((a) => a.alive && a.species === 'human' && a.villageId === v.id);
    assert.ok(localPop.length >= 4, `${v.name} deve ter populacao inicial >= 4`);
    if (v.race !== 'human') {
      const campfire = world.structures.find((s) => s.villageId === v.id && s.kind === 'campfire');
      assert.ok(campfire, `${v.name} (${v.race}) deve ter fogueira inicial`);
      const houses = world.structures.filter((s) => s.villageId === v.id && s.kind === 'house');
      assert.equal(houses.length, 2, `${v.name} (${v.race}) deve ter 2 casas iniciais`);
    }
  }

  // Todas as 6 relacoes diplomaticas entre os 4 reinos iniciam criadas
  assert.equal(Object.keys(world.diplomacy ?? {}).length, 6);

  // Masmorras geradas depois das 4 fundacoes mantem raio seguro >= 920px de TODAS as capitais
  for (const d of world.dungeons ?? []) {
    for (const v of world.villages) {
      const dist = Math.hypot(d.x - v.centerX, d.y - v.centerY);
      assert.ok(
        dist >= VILLAGE_MONSTER_SAFE_RADIUS,
        `Masmorra ${d.name} nasceu perto demais de ${v.name} (${Math.round(dist)}px)`
      );
    }
  }

  stepWorld(world, 0.25);
});

test('v0.36.0 (Bloco C): atrito inter-racial escala para guerra pos-graca e stepDiplomaticMissions coordena esquadroes dinamicos via squads.ts', () => {
  // 1. Escalada diplomatica organica pos-periodo de graca
  const world = createWorldState(36003);
  world.rules = { ...DEFAULT_WORLD_RULES, diplomaticGraceDays: 5 };

  const vOrc = world.villages[0];
  vOrc.race = 'orc';
  vOrc.foundedDay = 1;
  vOrc.claimedChunks = ['1,1'];
  vOrc.council = {
    chiefAgentId: null,
    marshalAgentId: null,
    treasurerAgentId: null,
    chiefClanId: null,
    nextElectionYear: 2,
    rulingFocus: 'expansion',
  };

  const vElf = makeVillage('vil_elf_rival', {
    name: 'Bosque de Prata',
    race: 'elf',
    foundedDay: 1,
    centerX: vOrc.centerX + 2200,
    centerY: vOrc.centerY,
    claimedChunks: ['2,1'],
    council: {
      chiefAgentId: null,
      marshalAgentId: null,
      treasurerAgentId: null,
      chiefClanId: null,
      nextElectionYear: 2,
      rulingFocus: 'defense',
    },
  });
  world.villages.push(vElf);

  const rel = getOrCreateDiplomaticRelation(world, vOrc.id, vElf.id);
  rel.state = 'neutral';
  rel.trust = -20;

  for (let day = 6; day <= 30; day++) {
    world.time.totalDays = day;
    updateDiplomacyDaily(world);
    if (getOrCreateDiplomaticRelation(world, vOrc.id, vElf.id).state === 'war') break;
  }
  assert.equal(
    getOrCreateDiplomaticRelation(world, vOrc.id, vElf.id).state,
    'war',
    'Orc expansionista vs Elfo adjacente deve escalar para guerra pos-graca'
  );

  // 2. Despacho dinamico de esquadrao (4 guerreiros em reserva de 6, 3 aliados em reserva de 4) + rally + rout coletivo
  const vAlly = makeVillage('vil_ally_guard', {
    name: 'Fortaleza Aliada',
    race: 'dwarf',
    centerX: vElf.centerX + 1800,
    centerY: vElf.centerY,
  });
  world.villages.push(vAlly);

  // Alianca defensiva protege vElf quando vOrc dispara war_raid contra vElf
  const allyRel = getOrCreateDiplomaticRelation(world, vElf.id, vAlly.id);
  allyRel.state = 'defensive_alliance';
  allyRel.trust = 80;

  rel.state = 'war';
  rel.lastSkirmishDay = -999;
  world.time.totalDays = 35;

  const orcWarriors = Array.from({ length: 6 }, (_, i) =>
    makeWarrior(world, `orc_w_${i}`, vOrc.id, vOrc.centerX + i * 8, vOrc.centerY, {
      race: 'orc',
    })
  );
  const dwarfAllies = Array.from({ length: 4 }, (_, i) =>
    makeWarrior(world, `dw_a_${i}`, vAlly.id, vAlly.centerX + i * 8, vAlly.centerY, {
      race: 'dwarf',
    })
  );
  world.agents = [...orcWarriors, ...dwarfAllies];

  stepDiplomaticMissions(world, 0.1, () => 0.5);

  const dispatchedWar = orcWarriors.filter((a) => a.diplomaticMission?.kind === 'war_raid');
  assert.equal(dispatchedWar.length, 4, 'Reserva de 6 guerreiros deve despachar esquadrao de 4');
  assert.ok(
    dispatchedWar[0].diplomaticMission!.expiresSec > 45,
    'Prazo da marcha deve escalar pela distancia entre vilas'
  );

  const dispatchedAlly = dwarfAllies.filter((a) => a.diplomaticMission?.kind === 'ally_reinforce');
  assert.equal(dispatchedAlly.length, 3, 'Reserva de 4 aliados deve despachar esquadrao de 3');
  assert.equal(dispatchedAlly[0].diplomaticMission?.targetVillageId, vElf.id);

  // Move o esquadrao para campo aberto (500px de casa) para validar rally e recuo coletivo
  for (let i = 0; i < dispatchedWar.length; i++) {
    dispatchedWar[i].x = vOrc.centerX + 500 + i * 8;
    dispatchedWar[i].y = vOrc.centerY;
  }

  // Primeiro passo em distancia > 260px entra em rallying e posiciona via squads.ts
  world.elapsedRealSeconds = 10;
  stepDiplomaticMissions(world, 0.1, () => 0.5);
  const viewDuringRally = evaluateSquadRuntime({
    world,
    squadId: `dip_war_raid::${vOrc.id}::${vElf.id}`,
    doctrineId: 'orc',
    members: dispatchedWar,
    initialCount: dispatchedWar.length,
    targetX: vElf.centerX,
    targetY: vElf.centerY,
    minSize: 2,
  });
  assert.ok(viewDuringRally);
  assert.equal(viewDuringRally!.phase, 'rallying');
  assert.ok(
    dispatchedWar.every((a) => a.actionLabel.includes('Reagrupando')),
    'Esquadrao diplomatico distante deve reagrupar em formacao racial antes de investir'
  );

  // Quando a maioria fica gravemente ferida (< 35% health), dispara rout coletivo de volta para casa
  for (let i = 0; i < 3; i++) {
    dispatchedWar[i].needs.health = 20;
    dispatchedWar[i].hp = 20;
  }
  world.elapsedRealSeconds = 12;
  stepDiplomaticMissions(world, 0.1, () => 0.5);
  assert.ok(
    dispatchedWar.every((a) => a.action === 'retreating'),
    'Esquadrao diplomatico com baixas acima do limiar deve recuar coletivamente'
  );
});
