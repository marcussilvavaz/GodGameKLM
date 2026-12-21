import assert from 'node:assert/strict';
import test from 'node:test';
import { createWorldState } from './engine';
import { createRng } from './mapGenerator';
import {
  ALL_MONSTER_SPECIES,
  MONSTER_CATALOG,
  monsterHasTag,
  SINGLE_FRAME_MONSTER_SPECIES_SET,
  VALID_MONSTER_SPECIES_SET,
} from './monsterCatalog';
import { MAX_DUNGEON_MONSTER_AC, MONSTER_DROP_TABLE } from './economyTable';
import {
  DUNGEON_THEME_CATALOG,
  generateCurrentDungeonRoom,
  getDungeonShortcutStartFloor,
  scaleDungeonMonsterStats,
  startDungeonRun,
  stepDungeonRuns,
} from './dungeons';
import {
  resolveAgentAttackMonster,
  spawnPortalEntryGuards,
  tryLootDungeonChest,
} from './monsters';
import { DEFAULT_WORLD_RULES } from './worldRules';
import type { Agent, DungeonSite, Monster, MonsterSpecies } from '../types/world';

const NEW_28_SPECIES: readonly MonsterSpecies[] = [
  'spiderling',
  'stirge',
  'strangler_fungus',
  'giant_wasp',
  'mimic',
  'ettercap',
  'ankheg',
  'drider',
  'shadow',
  'animated_armor',
  'flameskull',
  'wraith',
  'gargoyle',
  'mummy',
  'kobold',
  'magmin',
  'obsidian_gargoyle',
  'xorn',
  'hell_hound',
  'earth_elemental',
  'salamander',
  'giant_leech',
  'mud_mephit',
  'bullywug',
  'lizardfolk',
  'gelatinous_cube',
  'shambling_mound',
  'green_hag',
];

function makeTestHero(
  id: string,
  overrides: Partial<Agent> & Pick<Agent, 'guildClass'>
): Agent {
  const world = createWorldState(90282);
  const base = world.agents.find((a: Agent) => a.species === 'human' && a.alive)!;
  return {
    ...structuredClone(base),
    id,
    name: id,
    alive: true,
    unconscious: false,
    hp: 60,
    maxHp: 60,
    coins: 10,
    level: 2,
    guildQuestsCompleted: 0,
    combatCooldown: 0,
    classSkillCooldown: 0,
    disadvantageTimer: 0,
    equipment: {
      weaponKind: 'sword',
      weaponTier: 'iron',
      armorTier: 'iron',
      hasShield: false,
      specialItem: null,
    },
    ...overrides,
  };
}

test('1. v0.28.2: monsterCatalog.ts é fonte única de verdade (46 espécies, 28 novas single-frame)', () => {
  assert.equal(ALL_MONSTER_SPECIES.length, 46, 'Catálogo deve conter 18 clássicas + 28 novas = 46');
  assert.equal(NEW_28_SPECIES.length, 28, 'Lista de novas espécies deve ter exatamente 28 entradas');

  for (const sp of NEW_28_SPECIES) {
    const entry = MONSTER_CATALOG[sp];
    assert.ok(entry, `${sp} deve existir em MONSTER_CATALOG`);
    assert.equal(entry.singleFrame, true, `${sp} deve ser single-frame (sem _attack/_hit)`);
    assert.ok(SINGLE_FRAME_MONSTER_SPECIES_SET.has(sp), `${sp} deve estar em SINGLE_FRAME_MONSTER_SPECIES_SET`);
    assert.ok(VALID_MONSTER_SPECIES_SET.has(sp), `${sp} deve estar em VALID_MONSTER_SPECIES_SET`);
    assert.ok(MONSTER_DROP_TABLE[sp], `${sp} deve existir automaticamente em MONSTER_DROP_TABLE`);
  }

  assert.equal(MONSTER_CATALOG.dragon.targetHeight, 112);
  assert.equal(MONSTER_CATALOG.lich.isBoss, true);
  assert.equal(monsterHasTag('mummy', 'undead'), true);
  assert.equal(monsterHasTag('drider', 'ranged'), true);
  assert.equal(monsterHasTag('shambling_mound', 'acid'), true);
});

test('2. v0.28.2: Progressão de andares T1/T2/T3, Vulcan 10=Golem / 20=Dragão e CA <= 18', () => {
  const world = createWorldState(90283);
  const portal = (world.dungeons ?? []).find(
    (d: DungeonSite) => d.isInfinitePortal && d.theme === 'volcanic_cavern'
  ) as DungeonSite;
  assert.ok(portal, 'Portal volcanic_cavern deve existir');
  const hero = makeTestHero('hero_v2', { guildClass: 'Cavaleiro' });
  world.agents.push(hero);

  // Andar 1–4 usa tier1Pool
  const run1 = startDungeonRun(world, portal, [hero], createRng(1001), { startFloor: 1 })!;
  assert.ok(run1);
  run1.roomIndex = 0;
  run1.totalRooms = 5;
  generateCurrentDungeonRoom(run1);
  for (const m of run1.roomMonsters ?? []) {
    assert.ok(
      DUNGEON_THEME_CATALOG.volcanic_cavern.tier1Pool.includes(m.species),
      `Andar 1 deve usar tier1Pool, recebeu ${m.species}`
    );
  }

  // Andar 10 vulcânico = Golem; Andar 20 vulcânico = Dragão
  run1.floor = 10;
  run1.totalRooms = 5;
  run1.roomIndex = 3; // penultimate -> boss
  generateCurrentDungeonRoom(run1);
  assert.equal(run1.roomMonsters?.[0]?.species, 'golem', 'Caverna Vulcânica Andar 10 deve ter Golem');

  run1.floor = 20;
  run1.totalRooms = 5;
  run1.roomIndex = 3;
  generateCurrentDungeonRoom(run1);
  assert.equal(run1.roomMonsters?.[0]?.species, 'dragon', 'Caverna Vulcânica Andar 20 deve ter Dragão');

  // CA <= 18 em todas as espécies até andar 50
  for (const sp of ALL_MONSTER_SPECIES) {
    const scaled = scaleDungeonMonsterStats(sp, 50, { isBoss: true, enraged: true });
    assert.ok(
      scaled.ac <= MAX_DUNGEON_MONSTER_AC,
      `${sp} no andar 50 excedeu CA 18 (obteve ${scaled.ac})`
    );
  }
});

test('3. v0.28.2: Arquétipos data-driven (stagger, summoner Bruxa Verde, explode Magmin, richest Xorn)', () => {
  const world = createWorldState(90284);
  const portal = (world.dungeons ?? []).find(
    (d: DungeonSite) => d.isInfinitePortal && d.theme === 'toxic_pit'
  )!;
  const knight = makeTestHero('h_knight', { guildClass: 'Cavaleiro', coins: 10, hp: 80, maxHp: 80 });
  const richMage = makeTestHero('h_mage', { guildClass: 'Mago', coins: 250, hp: 80, maxHp: 80 });
  world.agents.push(knight, richMage);

  const run = startDungeonRun(world, portal, [knight, richMage], createRng(2024), { startFloor: 15 })!;
  // 1) Verifica ataques escalonados entre monstros gerados
  if ((run.roomMonsters?.length ?? 0) >= 2) {
    const cds = run.roomMonsters!.map((m) => m.attackCooldown ?? 0);
    assert.notEqual(cds[0], cds[1], 'Monstros da sala devem ter attackCooldown escalonado');
  }

  // 2) Bruxa Verde invoca 1 lacaio uma única vez
  run.roomMonsters = [
    {
      ...scaleDungeonMonsterStats('green_hag', 15, { isBoss: true }),
      id: 'hag_test',
      attackCooldown: 0.01,
    },
  ];
  knight.combatCooldown = 10;
  richMage.combatCooldown = 10;
  stepDungeonRuns(world, 0.2, () => 0.99);
  assert.equal(run.roomMonsters.length, 2, 'Bruxa Verde deve invocar exatamente 1 lacaio');
  const hag = run.roomMonsters.find((m) => m.id === 'hag_test')!;
  hag.attackCooldown = 0.01;
  stepDungeonRuns(world, 0.2, () => 0.99);
  assert.equal(run.roomMonsters.length, 2, 'Bruxa Verde não deve invocar mais de 1 vez por sala');

  // 3) Xorn foca herói mais rico (richMage)
  const knightHpBefore = knight.hp;
  const mageHpBefore = richMage.hp;
  run.roomMonsters = [
    {
      ...scaleDungeonMonsterStats('xorn', 7),
      id: 'xorn_test',
      attackCooldown: 0.01,
    },
  ];
  stepDungeonRuns(world, 0.2, () => 0.95);
  assert.equal(knight.hp, knightHpBefore, 'Xorn não deve priorizar o cavaleiro mais pobre');
  assert.ok(richMage.hp < mageHpBefore, 'Xorn deve acertar o herói com mais moedas');

  // 4) Magmin explode ao morrer causando 1d4 de fogo no atacante
  knight.hp = 80;
  knight.combatCooldown = 0;
  richMage.combatCooldown = 10;
  run.roomMonsters = [
    {
      ...scaleDungeonMonsterStats('magmin', 3),
      id: 'magmin_test',
      hp: 1,
      ac: 5,
      attackCooldown: 10,
    },
  ];
  stepDungeonRuns(world, 0.2, () => 0.9);
  assert.ok(knight.hp < 80, 'Explosão de morte do Magmin deve causar dano ao herói');
});

test('4. v0.28.2: Guardas de entrada de portal (leash <= 175, não limpa portal) + baú reduzido', () => {
  const world = createWorldState(90285);
  world.rules = {
    ...DEFAULT_WORLD_RULES,
    portalEntryGuardsEnabled: true,
    reducedEntryChestEnabled: true,
  };
  const portal = (world.dungeons ?? []).find((d: DungeonSite) => d.isInfinitePortal)!;
  assert.ok(portal);

  // Remove guardas existentes para testar spawn controlado
  world.monsters = (world.monsters ?? []).filter((m: Monster) => m.dungeonId !== portal.id);
  const guards = spawnPortalEntryGuards(world, portal, createRng(333));
  assert.ok(guards.length >= 1 && guards.length <= 2, 'Portal deve spawnar 1–2 guardas');
  for (const g of guards) {
    assert.ok(g.leashRadius <= 175, `Leash curto obrigatório (obteve ${g.leashRadius})`);
    assert.equal(g.isPortalGuard, true);
  }
  world.monsters.push(...guards);

  const hero = makeTestHero('h_looter', { guildClass: 'Cavaleiro', coins: 0 });
  world.agents.push(hero);

  // Com guarda vivo, não é possível saquear o baú
  assert.equal(tryLootDungeonChest(hero, portal, world), false, 'Baú bloqueado enquanto guarda está vivo');

  // Abate guardas via resolveAgentAttackMonster — portal infinito NÃO pode virar 'cleared'
  for (const g of guards) {
    g.hp = 1;
    g.armorClass = 5;
    resolveAgentAttackMonster(hero, g, 'sword', world, () => 0.95);
    assert.equal(g.state, 'dead');
  }
  assert.equal(portal.state, 'active', 'Portal infinito deve permanecer active após queda dos guardas');

  // Saqueia baú reduzido: 6–18 moedas e SEM SpecialItem / Lâmina Solar
  const looted = tryLootDungeonChest(hero, portal, world);
  assert.equal(looted, true);
  assert.ok(hero.coins >= 6 && hero.coins <= 18, `Baú reduzido deve dar 6–18 moedas (deu ${hero.coins})`);
  assert.equal(hero.equipment?.specialItem ?? null, null, 'Baú de entrada não deve dar SpecialItem');
  assert.notEqual(hero.equipment?.weaponName, 'Lâmina Solar', 'Lâmina Solar não sai no baú de entrada');
});

test('5. v0.28.2: shortcutRankLockEnabled trava atalho por Rank (Bronze <= 5, Prata <= 10, Ouro livre)', () => {
  const world = createWorldState(90286);
  world.rules = { ...DEFAULT_WORLD_RULES, shortcutRankLockEnabled: true };
  world.deepestFloorByTheme = {
    spider_den: 25,
    cursed_crypt: 0,
    volcanic_cavern: 0,
    toxic_pit: 0,
  };

  assert.equal(getDungeonShortcutStartFloor(world, 'spider_den', 'Bronze'), 5);
  assert.equal(getDungeonShortcutStartFloor(world, 'spider_den', 'Prata'), 10);
  assert.equal(getDungeonShortcutStartFloor(world, 'spider_den', 'Ouro'), 25);

  world.rules.shortcutRankLockEnabled = false;
  assert.equal(getDungeonShortcutStartFloor(world, 'spider_den', 'Bronze'), 25);
});
