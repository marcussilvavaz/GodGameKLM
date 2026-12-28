import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, stepWorld } from './engine';
import {
  BOSS_SUMMON_IDS,
  EMERGENCY_MAX_ALIVE_AGENTS,
  EMERGENCY_MAX_ALIVE_MONSTERS,
  SUMMON_CREATURE_CATALOG,
  summonDivineCreature,
} from './divinePowers';
import { MONSTER_CATALOG } from './monsterCatalog';
import { createRng, isPointInWater } from './mapGenerator';
import { getAgentVillage } from './villages';
import { updateBanditCampsDaily } from './bandits';
import { trySalvationImmigration } from './worldEvents';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import {
  createMonsterEntity,
  dropNpcPreservedValuablesOnDeath,
  ensureSlimeFields,
  isProtectedLootPouch,
} from './monsters';
import { resolveEquipmentInheritance } from './guild';
import { DUNGEON_THEME_CATALOG } from './dungeons';
import type { CraftedItem, LootPouch, MonsterSpecies, WorldState } from '../types/world';

function findDrySpotFarFromVillages(world: WorldState, minDist = 1100): { x: number; y: number } {
  const { width, height } = world.map;
  for (let gy = 400; gy < height - 400; gy += 180) {
    for (let gx = 400; gx < width - 400; gx += 180) {
      if (isPointInWater(gx, gy, world.map, 48)) continue;
      const farEnough = world.villages.every(
        (v) => Math.hypot(v.centerX - gx, v.centerY - gy) >= minDist
      );
      if (farEnough) return { x: gx, y: gy };
    }
  }
  throw new Error('Não foi possível encontrar ponto seco distante das vilas');
}

function findWaterPointNearDryLand(world: WorldState): { x: number; y: number } {
  const { width, height } = world.map;
  for (let gy = 300; gy < height - 300; gy += 40) {
    for (let gx = 300; gx < width - 300; gx += 40) {
      if (isPointInWater(gx, gy, world.map, 18)) {
        // Confirma que existe terra seca próxima para deslocamento controlado
        const hasDryNear =
          !isPointInWater(gx + 140, gy, world.map, 16) ||
          !isPointInWater(gx - 140, gy, world.map, 16) ||
          !isPointInWater(gx, gy + 140, world.map, 16) ||
          !isPointInWater(gx, gy - 140, world.map, 16);
        if (hasDryNear) return { x: gx, y: gy };
      }
    }
  }
  throw new Error('Não foi possível encontrar ponto de água próximo à terra seca');
}

test('v0.40.8 — 1. Gaveta WorldBox: catálogo completo, fauna calibrada, Lich 1 unidade, trava mobile e deslocamento de água', () => {
  const povos = SUMMON_CREATURE_CATALOG.filter((e) => e.category === 'povos');
  const fauna = SUMMON_CREATURE_CATALOG.filter((e) => e.category === 'fauna');
  const monsters = SUMMON_CREATURE_CATALOG.filter((e) => e.category === 'monsters');
  const bosses = SUMMON_CREATURE_CATALOG.filter((e) => e.category === 'bosses');

  assert.equal(povos.length, 6, 'Aba Povos deve expor exatamente 6 opções (Humano, Elfo, Anão, Orc, Goblin, Bandido)');
  assert.equal(fauna.length, 8, 'Aba Fauna deve expor exatamente 8 opções (Coelho, Pato, Faisão, Cervo, Cabra, Javali, Alce, Urso)');
  assert.equal(bosses.length, BOSS_SUMMON_IDS.length, 'Aba Chefes deve expor os 7 chefes canônicos');
  assert.ok(monsters.length >= 33, `Aba Monstros deve expor todos os monstros comuns do catálogo (obteve ${monsters.length})`);

  // Ordenação T1 -> T2 -> T3 na aba Monstros
  for (let i = 1; i < monsters.length; i++) {
    const prevTier = monsters[i - 1].dangerTier ?? 1;
    const currTier = monsters[i].dangerTier ?? 1;
    assert.ok(prevTier <= currTier, 'Monstros comuns devem estar ordenados por Tier (T1 -> T2 -> T3)');
  }
  for (const m of [...monsters, ...bosses]) {
    assert.ok(MONSTER_CATALOG[m.id as MonsterSpecies], `Espécie ${m.id} deve existir em MONSTER_CATALOG`);
  }

  const world = createWorldState(40801, 'winding_river');
  const village = world.villages[0];
  world.freeFaithMode = false;
  world.divineFaith = 200;

  // Fauna calibrada: Coelho HP 7 CA 10, Cervo HP 20 CA 11, Javali HP 30 CA 11
  const beforeAnimals = world.animals.length;
  const r1 = summonDivineCreature(world, 'rabbit', village.centerX + 120, village.centerY, false);
  const r2 = summonDivineCreature(world, 'deer', village.centerX + 150, village.centerY, false);
  const r3 = summonDivineCreature(world, 'boar', village.centerX + 180, village.centerY, false);
  assert.equal(r1.ok, true);
  assert.equal(r2.ok, true);
  assert.equal(r3.ok, true);
  const newAnimals = world.animals.slice(beforeAnimals);
  assert.equal(newAnimals.length, 3);
  assert.equal(newAnimals[0].species, 'rabbit');
  assert.equal(newAnimals[0].maxHealth, 7);
  assert.equal(newAnimals[0].armorClass, 10);
  assert.equal(newAnimals[1].species, 'deer');
  assert.equal(newAnimals[1].maxHealth, 20);
  assert.equal(newAnimals[1].armorClass, 11);
  assert.equal(newAnimals[2].species, 'boar');
  assert.equal(newAnimals[2].maxHealth, 30);
  assert.equal(newAnimals[2].armorClass, 11);

  // Lich manual: exatamente 1 unidade no clique (sem lacaios instantâneos)
  world.monsters = [];
  const lichRes = summonDivineCreature(world, 'lich', village.centerX + 260, village.centerY, true);
  assert.equal(lichRes.ok, true);
  assert.equal(world.monsters.length, 1, 'Invocação manual do Lich deve criar exatamente 1 unidade');
  assert.equal(world.monsters[0].species, 'lich');
  assert.equal(world.activeBossThreat?.minionIds.length ?? 0, 0);

  // Deslocamento controlado de clique na água para terra seca próxima
  const waterSpot = findWaterPointNearDryLand(world);
  const waterRes = summonDivineCreature(world, 'slime', waterSpot.x, waterSpot.y, true);
  assert.equal(waterRes.ok, true);
  assert.ok(
    waterRes.message.includes('(deslocado para terra seca próxima)'),
    `Esperava aviso discreto de deslocamento, obteve: ${waterRes.message}`
  );
  const displacedSlime = world.monsters[world.monsters.length - 1];
  assert.equal(isPointInWater(displacedSlime.x, displacedSlime.y, world.map, 14), false);

  // Trava alta de emergência mobile (150 monstros / 120 agentes) sem descontar Fé
  const rng = createRng(408011);
  let capIdx = 1;
  while (world.monsters.filter((m) => m.state !== 'dead' && m.hp > 0).length < EMERGENCY_MAX_ALIVE_MONSTERS) {
    world.monsters.push(
      createMonsterEntity(`cap_m_${capIdx++}`, 'slime', village.centerX + 300, village.centerY + 300, null, rng)
    );
  }
  const faithBeforeMonsterCap = world.divineFaith;
  const blockedMonster = summonDivineCreature(world, 'slime', village.centerX + 200, village.centerY, false);
  assert.equal(blockedMonster.ok, false);
  assert.equal(blockedMonster.blockedReason, 'safety_cap');
  assert.equal(world.divineFaith, faithBeforeMonsterCap, 'Trava de emergência não deve descontar Fé');

  world.monsters = [];
  const templateAgent = world.agents[0];
  while (world.agents.filter((a) => a.alive).length < EMERGENCY_MAX_ALIVE_AGENTS) {
    world.agents.push({
      ...templateAgent,
      id: `cap_agent_${world.agents.length}`,
      alive: true,
    });
  }
  const faithBeforeAgentCap = world.divineFaith;
  const blockedAgent = summonDivineCreature(world, 'human', village.centerX + 100, village.centerY, false);
  assert.equal(blockedAgent.ok, false);
  assert.equal(blockedAgent.blockedReason, 'safety_cap');
  assert.equal(world.divineFaith, faithBeforeAgentCap, 'Trava de agentes não deve descontar Fé');
});

test('v0.40.8 — 2. Povos Civilizados: alternância de gênero, entrada em vila (<=600px), habitante provisório e auto-fundação (<=350px)', () => {
  const world = createWorldState(40802, 'winding_river', 'classic', { mapSize: '5x5' });
  const startVillage = world.villages[0];
  const initialVillageCount = world.villages.length;

  // 1. Invocação <= 600 px entra na vila existente e alterna gênero
  const joinRes1 = summonDivineCreature(world, 'elf', startVillage.centerX + 220, startVillage.centerY, true);
  const joinRes2 = summonDivineCreature(world, 'elf', startVillage.centerX + 250, startVillage.centerY, true);
  const joinRes3 = summonDivineCreature(world, 'elf', startVillage.centerX + 280, startVillage.centerY, true);
  assert.equal(joinRes1.ok, true);
  assert.equal(joinRes2.ok, true);
  assert.equal(joinRes3.ok, true);

  const elves = world.agents.filter((a) => a.alive && a.race === 'elf');
  assert.equal(elves.length, 3);
  assert.deepEqual(
    elves.map((e) => e.gender),
    ['male', 'female', 'male'],
    'Gênero invocado deve alternar determinísticamente por raça'
  );
  assert.equal(world.lastSummonedGenderByRace?.elf, 'male');
  assert.ok(
    elves.every((e) => e.villageId === startVillage.id && !e.isUnsettled && getAgentVillage(world, e)?.id === startVillage.id)
  );

  // 2. 1º toque longe de todas as vilas (>600 px) cria habitante provisório sem puxar para villages[0]
  const farSpot = findDrySpotFarFromVillages(world, 1200);
  const nomadRes = summonDivineCreature(world, 'orc', farSpot.x, farSpot.y, true);
  assert.equal(nomadRes.ok, true);
  const nomad = world.agents.find((a) => a.alive && a.race === 'orc');
  assert.ok(nomad, 'Habitante provisório Orc deve nascer');
  assert.equal(nomad.isUnsettled, true);
  assert.equal(nomad.villageId, '');
  assert.equal(getAgentVillage(world, nomad), undefined);

  // Avança 30 passos: provisório permanece na área local e não é puxado para villages[0]
  for (let i = 0; i < 30; i++) {
    stepWorld(world, 0.1);
  }
  assert.ok(
    Math.hypot(nomad.x - farSpot.x, nomad.y - farSpot.y) < 320,
    'Habitante provisório não deve ser puxado para villages[0]'
  );

  // Autodefesa 1v1 limpa contra Slime próximo
  const rng = createRng(408021);
  const nearSlime = createMonsterEntity('test_slime_1', 'slime', nomad.x + 28, nomad.y, null, rng);
  (world.monsters ??= []).push(nearSlime);
  const slimeHpBefore = nearSlime.hp;
  for (let i = 0; i < 40 && nearSlime.hp > 0 && nomad.alive; i++) {
    stepWorld(world, 0.12);
  }
  assert.ok(
    nearSlime.hp < slimeHpBefore || nearSlime.state === 'dead',
    'Habitante provisório deve se defender de monstro hostil próximo'
  );
  assert.equal(nomad.alive, true);

  // 3. 2º toque da mesma raça <= 350 px funda uma nova vila completa
  const pairRes = summonDivineCreature(world, 'orc', nomad.x + 90, nomad.y + 20, true);
  assert.equal(pairRes.ok, true);
  assert.equal(world.villages.length, initialVillageCount + 1, 'Casal provisório deve fundar nova vila');

  const newVillage = world.villages[world.villages.length - 1];
  assert.equal(newVillage.race, 'orc');
  assert.ok(newVillage.wood >= 35, `Esperava wood >= 35 na nova vila, obteve ${newVillage.wood}`);
  assert.ok(newVillage.food >= 35, `Esperava food >= 35 na nova vila, obteve ${newVillage.food}`);
  assert.equal(newVillage.pelts, 4);
  assert.equal(world.discoveries.fire, true);

  const campfire = world.structures.find(
    (s) => s.kind === 'campfire' && s.villageId === newVillage.id && s.complete
  );
  assert.ok(campfire, 'Nova vila fundada deve nascer com fogueira acesa concluída');

  const orcFounders = world.agents.filter((a) => a.alive && a.race === 'orc');
  assert.equal(orcFounders.length, 2);
  assert.ok(orcFounders.every((f) => !f.isUnsettled && f.villageId === newVillage.id));
  assert.ok(
    (orcFounders[0].relationships[orcFounders[1].id]?.affinity ?? 0) >= 35,
    'Fundadores devem iniciar com afinidade >= 35'
  );

  // Relação diplomática com vila existente + Campo de Slimes dedicado
  const hasDiplomacy = Object.values(world.diplomacy ?? {}).some(
    (d) =>
      (d.villageAId === startVillage.id && d.villageBId === newVillage.id) ||
      (d.villageAId === newVillage.id && d.villageBId === startVillage.id)
  );
  assert.equal(hasDiplomacy, true, 'Nova vila fundada deve registrar relação diplomática com vilas existentes');

  const hasSlimeField = Boolean(world.slimeFields?.[newVillage.id]);
  assert.equal(hasSlimeField, true, 'Nova vila fundada deve receber seu próprio Campo de Slimes');
});

test('v0.40.8 — 3. Goblin e Bandido: 1 unidade exata no clique e acampamento âncora mínimo preservado', () => {
  const world = createWorldState(40803, 'winding_river');
  world.banditCamps = [];
  world.goblinCamps = [];
  world.agents = world.agents.filter((a) => a.species === 'human');
  world.structures = world.structures.filter(
    (s) => s.kind !== 'bandit_tent' && s.kind !== 'goblin_tent' && s.kind !== 'goblin_banner'
  );

  const spot = findDrySpotFarFromVillages(world, 950);

  // Bandido #1: 1 unidade exata, 0 tendas, 1 âncora mínima
  const b1 = summonDivineCreature(world, 'bandit', spot.x, spot.y, true);
  assert.equal(b1.ok, true);
  const bandits1 = world.agents.filter((a) => a.alive && a.species === 'bandit');
  assert.equal(bandits1.length, 1, '1º toque de Bandido deve criar exatamente 1 unidade');
  assert.equal(world.structures.filter((s) => s.kind === 'bandit_tent').length, 0);
  assert.equal(world.banditCamps?.length, 1);
  assert.equal(world.banditCamps?.[0].isDivineAnchor, true);

  // Virada de dia não pode dissolver nem matar bandido solitário em âncora divina
  world.time.totalDays += 1;
  updateBanditCampsDaily(world, createRng(408031));
  assert.equal(world.banditCamps?.[0].state, 'active', 'Âncora divina de 1 bandido não deve dissolver no rollover diário');
  assert.equal(bandits1[0].alive, true);

  // Bandido #2: vincula ao mesmo acampamento ativo sem criar 2º acampamento ou tendas
  const b2 = summonDivineCreature(world, 'bandit', spot.x + 80, spot.y, true);
  assert.equal(b2.ok, true);
  const bandits2 = world.agents.filter((a) => a.alive && a.species === 'bandit');
  assert.equal(bandits2.length, 2);
  assert.equal(world.banditCamps?.length, 1);
  assert.equal(bandits2[1].banditCampId, bandits2[0].banditCampId);
  assert.equal(world.structures.filter((s) => s.kind === 'bandit_tent').length, 0);

  // Goblin #1 e #2: 1 unidade por clique, 0 tendas/estandartes, âncora compartilhada
  const g1 = summonDivineCreature(world, 'goblin', spot.x, spot.y + 180, true);
  assert.equal(g1.ok, true);
  assert.equal(world.agents.filter((a) => a.alive && a.species === 'goblin').length, 1);
  assert.equal(world.goblinCamps?.length, 1);
  assert.equal(world.goblinCamps?.[0].isDivineAnchor, true);
  assert.equal(
    world.structures.filter((s) => s.kind === 'goblin_tent' || s.kind === 'goblin_banner').length,
    0
  );

  const g2 = summonDivineCreature(world, 'goblin', spot.x + 70, spot.y + 180, true);
  assert.equal(g2.ok, true);
  const goblins = world.agents.filter((a) => a.alive && a.species === 'goblin');
  assert.equal(goblins.length, 2);
  assert.equal(world.goblinCamps?.length, 1);
  assert.equal(goblins[1].goblinCampId, goblins[0].goblinCampId);
});

test('v0.40.8 — 4. Modo Gênesis, preset legado 5x5 e round-trip de save/load sem perda', () => {
  // Modo Gênesis em 7x7: mundo vazio, Fé Livre e Olho Divino ativos
  const genesis = createWorldState(40804, undefined, 'classic', {
    mapSize: '7x7',
    startingMode: 'genesis',
  });
  assert.equal(genesis.startingMode, 'genesis');
  assert.equal(genesis.villages.length, 0);
  assert.equal(genesis.structures.length, 0);
  assert.equal(genesis.agents.length, 0);
  assert.equal(genesis.freeFaithMode, true);
  assert.equal(genesis.divineEyeActive, true);

  // Simulação e Imigração de Salvação no Dia 8 não quebram nem injetam imigrantes no Modo Gênesis
  for (let i = 0; i < 20; i++) {
    stepWorld(genesis, 0.1);
  }
  genesis.time.totalDays = 8;
  const salvationFired = trySalvationImmigration(genesis, createRng(408041));
  assert.equal(salvationFired.length, 0, 'Imigração de Salvação deve ficar desabilitada no Modo Gênesis');
  assert.equal(genesis.agents.length, 0);

  // Round-trip de save/load em mundo Gênesis 100% vazio
  const emptySave = serializeWorldSave(genesis);
  const parsedEmpty = parseWorldSaveJson(emptySave.json);
  assert.equal(parsedEmpty.ok, true, 'Save/load de mundo Gênesis vazio deve ser aceito');
  if (parsedEmpty.ok) {
    assert.equal(parsedEmpty.envelope.world.startingMode, 'genesis');
    assert.equal(parsedEmpty.envelope.world.villages.length, 0);
    assert.equal(parsedEmpty.envelope.world.agents.length, 0);
    assert.equal(parsedEmpty.envelope.world.freeFaithMode, true);
  }

  // Round-trip preservando isUnsettled, lastSummonedGenderByRace e isDivineAnchor
  const spot = findDrySpotFarFromVillages(genesis, 0);
  assert.equal(summonDivineCreature(genesis, 'human', spot.x, spot.y, true).ok, true);
  assert.equal(summonDivineCreature(genesis, 'goblin', spot.x + 140, spot.y, true).ok, true);
  assert.equal(summonDivineCreature(genesis, 'bandit', spot.x - 140, spot.y, true).ok, true);

  const populatedSave = serializeWorldSave(genesis);
  const parsedPop = parseWorldSaveJson(populatedSave.json);
  assert.equal(parsedPop.ok, true);
  if (parsedPop.ok) {
    const savedNomad = parsedPop.envelope.world.agents.find((a) => a.species === 'human');
    assert.ok(savedNomad);
    assert.equal(savedNomad.isUnsettled, true);
    assert.equal(savedNomad.villageId, '');
    assert.equal(parsedPop.envelope.world.lastSummonedGenderByRace?.human, 'male');
    assert.equal(parsedPop.envelope.world.goblinCamps?.[0]?.isDivineAnchor, true);
    assert.equal(parsedPop.envelope.world.banditCamps?.[0]?.isDivineAnchor, true);
  }

  // Preset legado 5x5 permanece funcional no motor
  const legacy5x5 = createWorldState(408042, 'winding_river', 'classic', { mapSize: '5x5' });
  assert.equal(legacy5x5.map.width, 12000);
  assert.equal(legacy5x5.map.height, 8000);
});

test('v0.40.8 — 5. Bloco E: espaçamento >=42px nos Campos de Slimes, proteção de Raro/Lendário no saque e remoção de king_slime das masmorras', () => {
  // E#3: king_slime removido de elitePool em spider_den e toxic_pit
  assert.equal(
    DUNGEON_THEME_CATALOG.spider_den.elitePool.includes('king_slime'),
    false,
    'spider_den não deve ter king_slime em elitePool'
  );
  assert.equal(
    DUNGEON_THEME_CATALOG.toxic_pit.elitePool.includes('king_slime'),
    false,
    'toxic_pit não deve ter king_slime em elitePool'
  );

  // E#1: espaçamento >= 42 px entre Slimes do mesmo campo
  const world = createWorldState(40805, 'winding_river');
  world.monsters = [];
  world.slimeFields = {};
  ensureSlimeFields(world, createRng(408051));
  const fieldSlimes = world.monsters.filter((m) => m.species === 'slime' && m.slimeFieldVillageId);
  assert.ok(fieldSlimes.length >= 4, `Campo de Slimes deve gerar slimes ativos (obteve ${fieldSlimes.length})`);
  for (let i = 0; i < fieldSlimes.length; i++) {
    for (let j = i + 1; j < fieldSlimes.length; j++) {
      const dist = Math.hypot(fieldSlimes[i].x - fieldSlimes[j].x, fieldSlimes[i].y - fieldSlimes[j].y);
      assert.ok(
        dist >= 42,
        `Slimes do mesmo campo não devem empilhar no centro (dist=${dist.toFixed(1)}px)`
      );
    }
  }

  // E#2: isProtectedLootPouch cobre Raro, Lendário e item forjado valioso
  const rareCrafted: CraftedItem = {
    id: 'test_rare_sword',
    recipeId: 'iron_sword',
    name: 'Espada de Ferro Rara',
    slot: 'weapon',
    weaponKind: 'sword',
    tier: 'iron',
    rarity: 'Raro',
    craftedByName: 'Ferreiro Teste',
    durability: 100,
    maxDurability: 100,
    baseValue: 24,
    price: 48,
    bonuses: { attackBonus: 1, damageBonus: 1 },
    requirements: {},
  };
  const commonPouch: LootPouch = {
    id: 'pouch_common',
    x: 100,
    y: 100,
    createdDay: 1,
    expiresDay: 5,
    coins: 3,
    dungeonLoot: 0,
    isHighRarity: false,
    claimed: false,
    rarity: 'Comum',
  };
  const rarePouch: LootPouch = {
    id: 'pouch_rare',
    x: 110,
    y: 100,
    createdDay: 1,
    expiresDay: 5,
    coins: 0,
    dungeonLoot: 0,
    isHighRarity: true,
    claimed: false,
    rarity: 'Raro',
    craftedItem: rareCrafted,
  };
  const legendaryPouch: LootPouch = {
    id: 'pouch_legendary',
    x: 120,
    y: 100,
    createdDay: 1,
    expiresDay: 5,
    coins: 0,
    dungeonLoot: 0,
    isHighRarity: true,
    claimed: false,
    rarity: 'Lendário',
  };
  assert.equal(isProtectedLootPouch(commonPouch), false);
  assert.equal(isProtectedLootPouch(rarePouch), true);
  assert.equal(isProtectedLootPouch(legendaryPouch), true);

  // dropNpcPreservedValuablesOnDeath gera e confirma bolsinha no chão antes de limpar o inventário do NPC
  const spot = findDrySpotFarFromVillages(world, 900);
  assert.equal(summonDivineCreature(world, 'bandit', spot.x, spot.y, true).ok, true);
  const bandit = world.agents.find((a) => a.alive && a.species === 'bandit')!;
  bandit.equippedValuableItems = { weapon: { ...rareCrafted, id: 'bandit_rare_sword' } };
  const pouchesBefore = (world.lootPouches ?? []).length;
  dropNpcPreservedValuablesOnDeath(bandit, world);
  const banditPouch = (world.lootPouches ?? []).find((p) => p.craftedItem?.id === 'bandit_rare_sword');
  assert.ok(banditPouch, 'Item raro do bandido deve aparecer em world.lootPouches');
  assert.equal((world.lootPouches ?? []).length, pouchesBefore + 1);
  assert.equal(bandit.equippedValuableItems?.weapon, undefined);

  // resolveEquipmentInheritance preserva item raro no chão quando não há herdeiro nem cofre
  const lone = world.agents.find((a) => a.alive && a.species === 'human')!;
  for (const a of world.agents) {
    if (a.id !== lone.id && a.species === 'human') a.alive = false;
  }
  lone.equipment = {
    ...(lone.equipment ?? {
      weaponTier: 'iron',
      armorTier: 'none',
      hasShield: false,
      specialItem: null,
      weaponDurability: 100,
      weaponMaxDurability: 100,
      armorDurability: 0,
      armorMaxDurability: 0,
      shieldDurability: 0,
      shieldMaxDurability: 0,
    }),
    weaponTier: 'iron',
    weaponKind: 'sword',
    weaponRarity: 'Raro',
    weaponName: 'Espada Real Rara',
    weaponCraftedBy: 'Ferreiro Teste',
  };
  lone.alive = false;
  resolveEquipmentInheritance(lone, world);
  const heroPouch = (world.lootPouches ?? []).find((p) => p.craftedItem?.name === 'Espada Real Rara');
  assert.ok(heroPouch, 'Herança sem herdeiro/cofre deve preservar o item raro em world.lootPouches');
  assert.equal(lone.equipment?.weaponRarity, 'Comum');
  assert.equal(lone.equipment?.weaponName, undefined);
});
