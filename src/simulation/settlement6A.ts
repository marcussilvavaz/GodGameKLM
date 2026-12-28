import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  type Agent,
  type MemorialEntry,
  type Monster,
  type Structure,
  type Village,
  type WorldEventTarget,
  type WorldEventType,
  type WorldState,
} from '../types/world';
import { pushVisualEffectCue } from './combat';
import { addMoodMemory } from './mood';
import {
  arePointsSameSideOfRiver,
  isBridgeActive,
  isPointInAnyVillageChunk,
  isPointInWater,
  MOUNTAIN_BAND_Y,
} from './mapGenerator';
import { getHouseDoorPosition, pushVillageHistory } from './villages';
import { recordLedgerFlow, withBackstageCause } from './backstageHistory';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import { hasActiveMajorCrisis } from './storytellers';
import { addClanHistoryMilestone } from './clans';
import { triggerClanMilitiaRally } from './manorLords';
import { getMarshalMilitiaBonus } from './council';

export const WATCHTOWER_WOOD_COST = 14;
export const WATCHTOWER_MIN_POP = 8;
export const MAX_VILLAGE_WATCHTOWERS = 2;
export const WATCHTOWER_DETECT_RADIUS = 520;
export const WATCHTOWER_MANNED_DETECT_RADIUS = 640;

export const OUTPOST_MIN_DIST_FROM_VILLAGE = 900;
export const OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS = 450;
export const OUTPOST_MIN_CLEARANCE_FROM_POIS = 140;
export const OUTPOST_WOOD_COST = 12;
export const MAX_OUTPOSTS_PER_CHUNK = 1;
export const OUTPOST_REST_RADIUS = 520;

export function isRuinOrMonumentDecor(kind: string): boolean {
  return (
    kind === 'ruins_pillar' ||
    kind === 'ruins_flagstone' ||
    kind === 'ancient_waystone' ||
    kind === 'broken_statue' ||
    kind === 'bone_pile_camp'
  );
}

function areVillagesAtWarLocal(world: WorldState, villageAId?: string, villageBId?: string): boolean {
  if (!villageAId || !villageBId || villageAId === villageBId || !world.diplomacy) return false;
  const key = villageAId < villageBId ? `${villageAId}::${villageBId}` : `${villageBId}::${villageAId}`;
  return world.diplomacy[key]?.state === 'war';
}

export const MAX_MEMORIAL_GRAVESTONES = 5;
export const MAX_FAMILY_TOMBS = 8;
export const MAX_MEMORIAL_ENTRIES = 18;

export const FESTIVAL_DURATION_SEC = 28;
export const FESTIVAL_FAITH_BONUS = 12;

export type SettlementEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

export function getChunkKeyForPosition(x: number, y: number): string {
  const col = Math.floor(x / CHUNK_WIDTH);
  const row = Math.floor(y / CHUNK_HEIGHT);
  return `${col}_${row}`;
}

/* ============================================================================
 * 1. TORRE DE VIGIA (watchtower_wood)
 * ========================================================================== */

export function findWatchtowerSite(
  world: WorldState,
  village: Village,
  rng: () => number
): { x: number; y: number; needsClear: boolean } | null {
  const rings = [245, 295, 345, 390];
  const slots = 16;
  const startAngle = rng() * Math.PI * 2;
  const existingTowers = world.structures.filter(
    (s) => s.villageId === village.id && s.kind === 'watchtower_wood'
  );
  let best: { x: number; y: number; costScore: number; spacingScore: number } | null = null;

  for (const radius of rings) {
    for (let i = 0; i < slots; i++) {
      const angle = startAngle + (i / slots) * Math.PI * 2;
      const x = Math.round(village.centerX + Math.cos(angle) * radius);
      const y = Math.round(village.centerY + Math.sin(angle) * radius * 0.78);
      if (x < 160 || x > world.map.width - 160) continue;
      if (y < MOUNTAIN_BAND_Y + 110 || y > world.map.height - 160) continue;
      if (isPointInWater(x, y, world.map, 48)) continue;
      if (
        isBridgeActive(world.map.bridge) &&
        Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 120
      ) {
        continue;
      }
      if (overlapsBuiltObjects(x, y, 'watchtower_wood', world.structures, world.farmPlots)) {
        continue;
      }
      if (existingTowers.some((t) => Math.hypot(t.x - x, t.y - y) < 260)) {
        continue;
      }
      const obs = evaluateNaturalObstacles(
        x,
        y,
        'watchtower_wood',
        world.resources,
        world.map.decor
      );
      const spacingScore =
        existingTowers.length > 0
          ? Math.min(...existingTowers.map((t) => Math.hypot(t.x - x, t.y - y)))
          : radius;
      if (
        !best ||
        obs.costScore < best.costScore ||
        (obs.costScore === best.costScore && spacingScore > best.spacingScore)
      ) {
        best = { x, y, costScore: obs.costScore, spacingScore };
      }
    }
    if (best && best.costScore === 0) break;
  }

  if (!best) return null;
  return { x: best.x, y: best.y, needsClear: best.costScore > 0 };
}

export function startWatchtowerConstruction(
  world: WorldState,
  village: Village,
  rng: () => number
): Structure | null {
  const existing = world.structures.filter(
    (s) => s.villageId === village.id && s.kind === 'watchtower_wood'
  );
  if (existing.length >= MAX_VILLAGE_WATCHTOWERS) return null;
  if (village.wood < WATCHTOWER_WOOD_COST) return null;

  const site = findWatchtowerSite(world, village, rng);
  if (!site) return null;

  const prevWood = village.wood;
  village.wood = Math.max(0, village.wood - WATCHTOWER_WOOD_COST);
  const spent = prevWood - village.wood;
  if (spent > 0) {
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', spent, 'build_watchtower', {
      villageId: village.id,
    });
  }
  if (site.needsClear) {
    clearNaturalObstaclesInFootprint(world, site.x, site.y, 'watchtower_wood', village);
  }

  const tower: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'watchtower_wood',
    name: existing.length === 0 ? 'Torre de Vigia' : `Torre de Vigia ${existing.length + 1}`,
    villageId: village.id,
    x: site.x,
    y: site.y,
    buildProgress: 5,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 1,
    roofColor: '#765638',
    woodTone: '#8C623E',
    variant: existing.length,
    assignedWatcherId: null,
  };
  world.structures.push(tower);
  return tower;
}

/**
 * Revezamento de vigias nas Torres de Vigia concluídas.
 * Libera o vigia atual se ficar cansado/faminto/ferido ou se o turno acabou e escala outro adulto disponível.
 */
export function assignOrRotateWatchtowerGuards(
  world: WorldState,
  excludeWatcherId?: string | null
): boolean {
  const towers = world.structures.filter((s) => s.kind === 'watchtower_wood' && s.complete);
  if (towers.length === 0) return false;

  let changed = false;
  const assignedSet = new Set<string>();
  const adultsByVillage = new Map<string, number>();
  for (const a of world.agents) {
    if (a.alive && a.species === 'human' && a.lifeStage !== 'child' && a.lifeStage !== 'youth') {
      const vid = a.villageId || world.villages[0]?.id || 'default';
      adultsByVillage.set(vid, (adultsByVillage.get(vid) ?? 0) + 1);
    }
  }
  const mannedByVillage = new Map<string, number>();
  const getMaxMannedForVillage = (vid: string): number => {
    const aliveAdultsCount = adultsByVillage.get(vid) ?? 0;
    return aliveAdultsCount >= 8 ? 2 : aliveAdultsCount >= 4 ? 1 : 0;
  };

  for (const tower of towers) {
    const towerVid = tower.villageId || world.villages[0]?.id || 'default';
    const maxMannedTowers = getMaxMannedForVillage(towerVid);
    const mannedCount = mannedByVillage.get(towerVid) ?? 0;
    const current = tower.assignedWatcherId
      ? world.agents.find((a) => a.id === tower.assignedWatcherId)
      : undefined;

    const currentStillValid = Boolean(
      current &&
        current.alive &&
        current.species === 'human' &&
        current.id !== excludeWatcherId &&
        !current.unconscious &&
        !current.captiveInStructureId &&
        !current.mentalBreak &&
        !current.isInsideHouse &&
        current.needs.energy >= 26 &&
        current.needs.hunger < 76 &&
        current.needs.health >= 55 &&
        current.action === 'watching' &&
        current.targetId === tower.id &&
        current.actionTimer > 0 &&
        mannedCount < maxMannedTowers
    );

    if (currentStillValid && current) {
      assignedSet.add(current.id);
      mannedByVillage.set(towerVid, mannedCount + 1);
      continue;
    }

    if (current && current.action === 'watching' && current.targetId === tower.id) {
      current.action = 'wandering';
      current.actionLabel = 'Encerrando turno de vigia';
      current.targetId = null;
      current.targetPos = null;
      current.actionTimer = 1.5;
    }

    const previousId = tower.assignedWatcherId ?? null;
    tower.assignedWatcherId = null;

    if (mannedCount >= maxMannedTowers) continue;

    // Busca próximo vigia disponível (preferindo alguém diferente do anterior para revezamento real)
    const eligible = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.villageId === tower.villageId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        !a.unconscious &&
        !a.captiveInStructureId &&
        !a.mentalBreak &&
        !a.isInsideHouse &&
        !a.partyId &&
        !assignedSet.has(a.id) &&
        a.needs.energy >= 42 &&
        a.needs.hunger < 68 &&
        a.needs.health >= 65 &&
        a.personality !== 'Pacífico' &&
        a.action !== 'defending' &&
        a.action !== 'fleeing' &&
        a.action !== 'eating' &&
        a.action !== 'healing' &&
        a.action !== 'rescuing' &&
        a.action !== 'building' &&
        a.action !== 'watching' &&
        Math.hypot(a.x - tower.x, a.y - tower.y) <= 560
    );

    if (eligible.length === 0) continue;

    eligible.sort((a, b) => {
      const score = (ag: Agent) =>
        (ag.id !== previousId && ag.id !== excludeWatcherId ? 40 : 0) +
        (ag.profession === 'Caçador' ? 18 : 0) +
        (ag.personality === 'Corajoso' || ag.personality === 'Cauteloso' ? 10 : 0) +
        ag.needs.energy * 0.25 -
        Math.hypot(ag.x - tower.x, ag.y - tower.y) * 0.04;
      return score(b) - score(a);
    });

    const chosen = eligible[0];
    tower.assignedWatcherId = chosen.id;
    assignedSet.add(chosen.id);
    mannedByVillage.set(towerVid, (mannedByVillage.get(towerVid) ?? 0) + 1);
    chosen.action = 'watching';
    chosen.actionLabel = 'De vigia na torre';
    chosen.targetId = tower.id;
    chosen.targetPos = { x: tower.x, y: tower.y + 14 };
    chosen.actionTimer = 22;
    chosen.thought = 'Observando o horizonte da torre de vigia.';
    changed = true;
  }

  return changed;
}

/**
 * Retorna o raio de detecção efetivo de uma torre (520px passivo, 640px com vigia ativo).
 */
export function getWatchtowerDetectionRadius(tower: Structure, world: WorldState): number {
  if (!tower.complete || tower.kind !== 'watchtower_wood') return 0;
  const manned = Boolean(
    tower.assignedWatcherId &&
      world.agents.some(
        (a) =>
          a.id === tower.assignedWatcherId &&
          a.alive &&
          a.action === 'watching' &&
          Math.hypot(a.x - tower.x, a.y - tower.y) <= 68
      )
  );
  return manned ? WATCHTOWER_MANNED_DETECT_RADIUS : WATCHTOWER_DETECT_RADIUS;
}

/**
 * Retorna monstros hostis detectados no perímetro de qualquer Torre de Vigia concluída.
 */
export function getWatchtowerDetectedMonsters(world: WorldState): Monster[] {
  const towers = world.structures.filter((s) => s.kind === 'watchtower_wood' && s.complete);
  if (towers.length === 0) return [];
  const monsters = world.monsters ?? [];
  const detected: Monster[] = [];

  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    // Ignora monstros territoriais passivos presos longe que não ameaçam nem o Chunk Central nem qualquer torre
    if (
      !m.canEnterCentralChunk &&
      !m.isDivineSummon &&
      !m.isBoss &&
      !isPointInAnyVillageChunk(world, m.x, m.y, 40) &&
      !towers.some((t) => Math.hypot(m.x - t.x, m.y - t.y) <= getWatchtowerDetectionRadius(t, world))
    ) {
      continue;
    }
    for (let t = 0; t < towers.length; t++) {
      const tower = towers[t];
      const radius = getWatchtowerDetectionRadius(tower, world);
      if (Math.hypot(m.x - tower.x, m.y - tower.y) <= radius) {
        detected.push(m);
        break;
      }
    }
  }
  return detected;
}

/**
 * Varredura antecipada das Torres de Vigia contra invasões goblins e monstros em aproximação.
 * Alerta a aldeia e convoca defensores antes da chegada ao núcleo da vila.
 */
export function checkWatchtowerEarlyDetection(
  world: WorldState,
  emitEvent?: SettlementEventEmitter
): {
  detectedRaid: boolean;
  detectedMonsterIds: string[];
  ralliedDefenders: number;
  shelteredYouthCount: number;
} {
  const towers = world.structures.filter((s) => s.kind === 'watchtower_wood' && s.complete);
  if (towers.length === 0) {
    return {
      detectedRaid: false,
      detectedMonsterIds: [],
      ralliedDefenders: 0,
      shelteredYouthCount: 0,
    };
  }

  let detectedRaid = false;
  let ralliedDefenders = 0;
  let shelteredYouthCount = 0;

  // Faz a varredura de monstros antes de mobilizar defensores para preservar o raio guarnecido (640px)
  const detectedMonsters = getWatchtowerDetectedMonsters(world);
  const detectedMonsterIds = detectedMonsters.map((m) => m.id);

  const shelterExposedYouth = (alertVillageId?: string, alertX?: number, alertY?: number) => {
    const completedHouses = world.structures.filter((s) => s.kind === 'house' && s.complete);
    if (completedHouses.length === 0) return;

    for (const a of world.agents) {
      if (
        !a.alive ||
        a.species !== 'human' ||
        (a.lifeStage !== 'child' && a.lifeStage !== 'youth') ||
        a.isInsideHouse ||
        a.unconscious ||
        a.captiveInStructureId ||
        a.action === 'eating' ||
        a.needs.hunger >= 80
      ) {
        continue;
      }
      if (alertVillageId || (typeof alertX === 'number' && typeof alertY === 'number')) {
        const sameVillage = Boolean(alertVillageId && a.villageId === alertVillageId);
        const nearAlert =
          typeof alertX === 'number' &&
          typeof alertY === 'number' &&
          Math.hypot(a.x - alertX, a.y - alertY) < 900;
        if (!sameVillage && !nearAlert) continue;
      }
      const preferredHome = a.homeId
        ? completedHouses.find((h) => h.id === a.homeId)
        : undefined;
      const villageHouses = a.villageId
        ? completedHouses.filter((h) => h.villageId === a.villageId)
        : completedHouses;
      const housePool = villageHouses.length > 0 ? villageHouses : completedHouses;
      const nearestHouse =
        preferredHome ??
        housePool
          .slice()
          .sort((h1, h2) => Math.hypot(h1.x - a.x, h1.y - a.y) - Math.hypot(h2.x - a.x, h2.y - a.y))[0];
      if (!nearestHouse) continue;

      const door = getHouseDoorPosition(nearestHouse);
      a.action = 'resting';
      a.targetId = nearestHouse.id;
      a.targetPos = { x: door.x, y: door.y };
      a.actionTimer = Math.max(a.actionTimer, 14);
      a.actionLabel = 'Recolhendo-se para abrigo';
      a.thought = 'A torre soou o alarme! Correndo para dentro de casa!';
      a.heldItem = 'none';
      shelteredYouthCount++;
    }
  };

  const rallyNearbyDefenders = (threatId: string, threatX: number, threatY: number, maxCount = 3) => {
    const nearestVillage = world.villages.reduce<WorldState['villages'][number] | null>((best, v) => {
      if (!best) return v;
      return Math.hypot(v.centerX - threatX, v.centerY - threatY) <
        Math.hypot(best.centerX - threatX, best.centerY - threatY)
        ? v
        : best;
    }, null);
    const marshalBonus = nearestVillage
      ? getMarshalMilitiaBonus(world, nearestVillage.id)
      : { active: false, energyBonus: 0, healthBonus: 0, rallyRadiusBonus: 0, extraDefenders: 0 };
    const rallyRadius = 780 + marshalBonus.rallyRadiusBonus;
    const effectiveMaxCount = maxCount + marshalBonus.extraDefenders;

    const candidates = world.agents
      .filter(
        (a) =>
          a.alive &&
          a.species === 'human' &&
          a.lifeStage !== 'child' &&
          a.lifeStage !== 'youth' &&
          a.personality !== 'Pacífico' &&
          !a.unconscious &&
          !a.captiveInStructureId &&
          !a.isInsideHouse &&
          a.needs.health > 45 &&
          a.action !== 'defending' &&
          a.action !== 'fleeing' &&
          a.action !== 'healing' &&
          a.action !== 'rescuing' &&
          a.action !== 'watching' &&
          Math.hypot(a.x - threatX, a.y - threatY) <= rallyRadius
      )
      .sort(
        (a, b) =>
          Math.hypot(a.x - threatX, a.y - threatY) - Math.hypot(b.x - threatX, b.y - threatY)
      );

    for (let i = 0; i < Math.min(effectiveMaxCount, candidates.length); i++) {
      const d = candidates[i];
      d.action = 'defending';
      d.targetId = threatId;
      d.targetPos = null;
      d.actionLabel = 'Interceptando ameaça';
      d.thought = marshalBonus.active
        ? 'O Marechal convocou a milícia! Vamos interceptar!'
        : 'A torre de vigia soou o alarme! Vamos interceptar!';
      triggerClanMilitiaRally(world, d, threatX, threatY);
      ralliedDefenders++;
    }
  };

  // 1. Detecção antecipada de invasão Goblin
  const raid = world.activeGoblinRaid;
  if (raid && raid.phase !== 'retreating') {
    const aliveRaiders = world.agents.filter(
      (a) => a.alive && a.species === 'goblin' && raid.raiderIds.includes(a.id)
    );
    let spottedRaider: Agent | null = null;
    let spottingTower: Structure | null = null;
    for (const tower of towers) {
      const radius = getWatchtowerDetectionRadius(tower, world);
      const found = aliveRaiders.find((r) => Math.hypot(r.x - tower.x, r.y - tower.y) <= radius);
      if (found) {
        spottedRaider = found;
        spottingTower = tower;
        break;
      }
    }
    if (spottedRaider) {
      detectedRaid = true;
      if (!raid.alertedVillage) {
        raid.alertedVillage = true;
        raid.phase = 'skirmishing';
        withBackstageCause(
          'combat',
          'watchtower_raid_alert',
          {
            actorId: spottedRaider.id,
            targetId: spottingTower?.id,
            villageId: spottingTower?.villageId,
            time: world.time,
            summary: 'Torre de Vigia alertou invasão goblin',
          },
          () => {
            emitEvent?.(
              'raid',
              'A Torre de Vigia avistou invasores goblins ao longe e alertou os defensores antecipadamente!',
              { agentId: spottedRaider.id, x: spottedRaider.x, y: spottedRaider.y }
            );
          }
        );
      }
      // Sinergia "Recolher Crianças": ordena apenas que crianças/jovens da vila em alerta (ou < 900px) corram para dentro das casas
      shelterExposedYouth(spottingTower?.villageId, spottingTower?.x ?? spottedRaider.x, spottingTower?.y ?? spottedRaider.y);
      rallyNearbyDefenders(spottedRaider.id, spottedRaider.x, spottedRaider.y, 4);
    }
  }

  // 2. Detecção antecipada de monstros hostis
  for (const m of detectedMonsters) {
    const alreadyEngaged = world.agents.some(
      (a) => a.alive && a.species === 'human' && a.action === 'defending' && a.targetId === m.id
    );
    if (!alreadyEngaged) {
      rallyNearbyDefenders(m.id, m.x, m.y, m.isBoss ? 4 : 2);
    }
  }

  return { detectedRaid, detectedMonsterIds, ralliedDefenders, shelteredYouthCount };
}

/* ============================================================================
 * 2. POSTO AVANÇADO (outpost_shelter)
 * ========================================================================== */

export function canPlaceOutpostShelter(world: WorldState, x: number, y: number): boolean {
  if (!world.villages || world.villages.length === 0) return false;
  for (const village of world.villages) {
    if (Math.hypot(x - village.centerX, y - village.centerY) <= OUTPOST_MIN_DIST_FROM_VILLAGE) {
      return false;
    }
  }
  if (isPointInAnyVillageChunk(world, x, y, 40)) return false;
  if (x < 160 || x > world.map.width - 160) return false;
  if (y < MOUNTAIN_BAND_Y + 110 || y > world.map.height - 160) return false;
  if (isPointInWater(x, y, world.map, 48)) return false;

  const targetChunk = getChunkKeyForPosition(x, y);
  let countInChunk = 0;
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (s.kind !== 'outpost_shelter') continue;
    if (getChunkKeyForPosition(s.x, s.y) === targetChunk) countInChunk++;
    if (Math.hypot(s.x - x, s.y - y) < OUTPOST_MIN_DIST_BETWEEN_OUTPOSTS) return false;
  }
  if (countInChunk >= MAX_OUTPOSTS_PER_CHUNK) return false;

  // Folga mínima >= 140 px em relação a masmorras e seus baús/POIs fixos
  if (world.dungeons && world.dungeons.length > 0) {
    for (let i = 0; i < world.dungeons.length; i++) {
      const d = world.dungeons[i];
      if (Math.hypot(x - d.x, y - d.y) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
        return false;
      }
      if (d.chest && Math.hypot(x - d.chest.x, y - d.chest.y) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
        return false;
      }
    }
  }

  // Folga mínima >= 140 px em relação a estátuas do Deus Perdido
  if (world.lostGodStatues && world.lostGodStatues.length > 0) {
    for (let i = 0; i < world.lostGodStatues.length; i++) {
      const st = world.lostGodStatues[i];
      if (Math.hypot(x - st.x, y - st.y) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
        return false;
      }
    }
  }

  // Folga mínima >= 140 px em relação a ruínas e monumentos de terreno
  if (world.map?.decor && world.map.decor.length > 0) {
    for (let i = 0; i < world.map.decor.length; i++) {
      const dp = world.map.decor[i];
      if (isRuinOrMonumentDecor(dp.kind)) {
        if (Math.hypot(x - dp.x, y - dp.y) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
          return false;
        }
      }
    }
  }

  // Folga mínima >= 140 px em relação a acampamentos fixos de monstros/bandidos
  if (world.goblinCamps && world.goblinCamps.length > 0) {
    for (let i = 0; i < world.goblinCamps.length; i++) {
      const gc = world.goblinCamps[i];
      if (gc.state !== 'destroyed' && Math.hypot(x - gc.centerX, y - gc.centerY) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
        return false;
      }
    }
  }
  if (world.banditCamps && world.banditCamps.length > 0) {
    for (let i = 0; i < world.banditCamps.length; i++) {
      const bc = world.banditCamps[i];
      if (bc.state !== 'destroyed' && Math.hypot(x - bc.centerX, y - bc.centerY) < OUTPOST_MIN_CLEARANCE_FROM_POIS) {
        return false;
      }
    }
  }

  if (overlapsBuiltObjects(x, y, 'outpost_shelter', world.structures, world.farmPlots)) {
    return false;
  }

  return true;
}

export function buildOutpostShelter(
  world: WorldState,
  x: number,
  y: number,
  villageId?: string,
  options?: { complete?: boolean; consumeWood?: boolean }
): Structure | null {
  const village = villageId
    ? world.villages.find((v) => v.id === villageId) ?? world.villages[0]
    : world.villages[0];
  if (!village) return null;

  const rx = Math.round(x);
  const ry = Math.round(y);
  if (!canPlaceOutpostShelter(world, rx, ry)) return null;

  if (options?.consumeWood) {
    if (village.wood < OUTPOST_WOOD_COST) return null;
    const prevWood = village.wood;
    village.wood = Math.max(0, village.wood - OUTPOST_WOOD_COST);
    const spent = prevWood - village.wood;
    if (spent > 0) {
      recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', spent, 'build_outpost', {
        villageId: village.id,
      });
    }
  }

  const obs = evaluateNaturalObstacles(rx, ry, 'outpost_shelter', world.resources, world.map.decor);
  if (obs.count > 0) {
    clearNaturalObstaclesInFootprint(world, rx, ry, 'outpost_shelter', village);
  }

  const outpostCount = world.structures.filter((s) => s.kind === 'outpost_shelter').length;
  const complete = options?.complete ?? true;
  const outpost: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'outpost_shelter',
    name: `Posto Avançado ${outpostCount + 1}`,
    villageId: village.id,
    x: rx,
    y: ry,
    buildProgress: complete ? 100 : 25,
    complete,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 4,
    roofColor: '#6D543D',
    woodTone: '#866242',
    variant: outpostCount % 2,
  };
  world.structures.push(outpost);
  return outpost;
}

export function findNearestOutpostShelter(
  world: WorldState,
  x: number,
  y: number,
  maxDist = OUTPOST_REST_RADIUS,
  agentVillageId?: string
): Structure | null {
  let best: Structure | null = null;
  let bestDist = maxDist;
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (s.kind !== 'outpost_shelter' || !s.complete) continue;
    if (agentVillageId && s.villageId && areVillagesAtWarLocal(world, agentVillageId, s.villageId)) {
      continue;
    }
    const d = Math.hypot(s.x - x, s.y - y);
    if (d < bestDist) {
      bestDist = d;
      best = s;
    }
  }
  return best;
}

export function isNearCompletedOutpost(
  world: WorldState,
  x: number,
  y: number,
  radius = 120,
  agentVillageId?: string
): boolean {
  return findNearestOutpostShelter(world, x, y, radius, agentVillageId) !== null;
}

export function tryEstablishOutpostOnExpedition(
  world: WorldState,
  agent: Agent,
  emitEvent?: SettlementEventEmitter
): Structure | null {
  if (!agent.alive || agent.species !== 'human') return null;
  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
  if (!village) return null;
  if (world.time.totalDays < 10) return null;
  if (village.wood < OUTPOST_WOOD_COST + 16) return null;

  let targetX = Math.round(agent.x);
  let targetY = Math.round(agent.y);
  if (!canPlaceOutpostShelter(world, targetX, targetY)) {
    const candidateOffsets = [
      { dx: 50, dy: 0 },
      { dx: -50, dy: 0 },
      { dx: 0, dy: 50 },
      { dx: 0, dy: -50 },
      { dx: 70, dy: 70 },
      { dx: -70, dy: 70 },
      { dx: 70, dy: -70 },
      { dx: -70, dy: -70 },
      { dx: 120, dy: 0 },
      { dx: -120, dy: 0 },
      { dx: 0, dy: 120 },
      { dx: 0, dy: -120 },
      { dx: 150, dy: 0 },
      { dx: -150, dy: 0 },
      { dx: 0, dy: 150 },
      { dx: 0, dy: -150 },
    ];
    let found = false;
    for (const off of candidateOffsets) {
      const cx = targetX + off.dx;
      const cy = targetY + off.dy;
      if (canPlaceOutpostShelter(world, cx, cy)) {
        targetX = cx;
        targetY = cy;
        found = true;
        break;
      }
    }
    if (!found) return null;
  }

  const outpost = buildOutpostShelter(world, targetX, targetY, village.id, {
    complete: true,
    consumeWood: true,
  });
  if (!outpost) return null;

  withBackstageCause(
    'economy',
    'outpost_established',
    {
      actorId: agent.id,
      targetId: outpost.id,
      villageId: village.id,
      time: world.time,
      summary: `${agent.name} ergueu ${outpost.name}`,
    },
    () => {
      pushVillageHistory(
        village,
        `Ano ${world.time.year}: ${agent.name} ergueu ${outpost.name} nas terras periféricas.`
      );
    }
  );
  return outpost;
}

/* ============================================================================
 * 3. CEMITÉRIO POR FAMÍLIA (memorial_family_tomb & memorial_gravestone)
 * ========================================================================== */

function isNearTradeRoad(
  x: number,
  y: number,
  tradeRoad: Array<{ x: number; y: number }> | undefined,
  minDist = 55
): boolean {
  if (!tradeRoad || tradeRoad.length < 2) return false;
  for (let i = 0; i < tradeRoad.length - 1; i++) {
    const a = tradeRoad[i];
    const b = tradeRoad[i + 1];
    const dx = b.x - a.x;
    const dy = b.y - a.y;
    const lenSq = dx * dx + dy * dy;
    if (lenSq === 0) {
      if (Math.hypot(x - a.x, y - a.y) < minDist) return true;
      continue;
    }
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (y - a.y) * dy) / lenSq));
    const px = a.x + t * dx;
    const py = a.y + t * dy;
    if (Math.hypot(x - px, y - py) < minDist) return true;
  }
  return false;
}

export const CEMETERY_RING_MIN_PX = 340;
export const CEMETERY_RING_MAX_PX = 460;
const CEMETERY_COL_SPACING = 52;
const CEMETERY_ROW_SPACING = 44;

function isNearVillageCoreOrFarms(
  x: number,
  y: number,
  world: WorldState,
  villageId: string,
  minStructDist = 72,
  minFarmDist = 60
): boolean {
  for (let i = 0; i < world.structures.length; i++) {
    const s = world.structures[i];
    if (s.kind === 'memorial_family_tomb' || s.kind === 'memorial_gravestone') continue;
    if (Math.hypot(x - s.x, y - s.y) < minStructDist) return true;
  }
  for (let i = 0; i < world.farmPlots.length; i++) {
    const p = world.farmPlots[i];
    if (p.villageId !== villageId) continue;
    if (Math.hypot(x - p.x, y - p.y) < minFarmDist) return true;
  }
  return false;
}

function isValidCemeteryCandidate(
  x: number,
  y: number,
  world: WorldState,
  village: Village,
  kind: 'memorial_family_tomb' | 'memorial_gravestone',
  options: {
    roadClearance?: number;
    bridgeClearance?: number;
    requireMinCenterDist?: number;
    checkCoreClearance?: boolean;
    requireSameBankOrBridge?: boolean;
  } = {}
): boolean {
  const {
    roadClearance = 68,
    bridgeClearance = 135,
    requireMinCenterDist = 0,
    checkCoreClearance = true,
    requireSameBankOrBridge = true,
  } = options;
  if (x < 140 || x > world.map.width - 140) return false;
  if (y < MOUNTAIN_BAND_Y + 95 || y > world.map.height - 140) return false;
  if (requireMinCenterDist > 0 && Math.hypot(x - village.centerX, y - village.centerY) < requireMinCenterDist) {
    return false;
  }
  if (isPointInWater(x, y, world.map, 48)) return false;
  if (
    requireSameBankOrBridge &&
    !arePointsSameSideOfRiver(x, y, village.centerX, village.centerY, world.map) &&
    !isBridgeActive(world.map.bridge)
  ) {
    return false;
  }
  if (isNearTradeRoad(x, y, world.map.tradeRoad, roadClearance)) return false;
  if (
    isBridgeActive(world.map.bridge) &&
    Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < bridgeClearance
  ) {
    return false;
  }
  if (overlapsBuiltObjects(x, y, kind, world.structures, world.farmPlots)) return false;
  if (checkCoreClearance && isNearVillageCoreOrFarms(x, y, world, village.id)) return false;
  return true;
}

function findMemorialGravestoneSiteFallback(
  world: WorldState,
  village: Village,
  kind: 'memorial_family_tomb' | 'memorial_gravestone',
  rng: () => number
): { x: number; y: number; needsClear: boolean } | null {
  const rings = [340, 380, 420, 460, 280, 240, 200];
  const slots = 20;
  const startAngle = rng() * Math.PI * 2;
  let best: { x: number; y: number; costScore: number; rank: number } | null = null;
  for (const radius of rings) {
    for (let i = 0; i < slots; i++) {
      const angle = startAngle + (i / slots) * Math.PI * 2;
      const x = Math.round(village.centerX + Math.cos(angle) * radius);
      const y = Math.round(village.centerY + Math.sin(angle) * radius * 0.84);
      if (
        !isValidCemeteryCandidate(x, y, world, village, kind, {
          roadClearance: 55,
          bridgeClearance: 120,
          checkCoreClearance: radius >= 260,
          requireSameBankOrBridge: false,
        })
      ) {
        continue;
      }
      const sameBank = arePointsSameSideOfRiver(x, y, village.centerX, village.centerY, world.map);
      const obs = evaluateNaturalObstacles(x, y, kind, world.resources, world.map.decor);
      const rank = (sameBank ? 0 : 100) + (radius >= CEMETERY_RING_MIN_PX ? 0 : 40) + obs.costScore;
      if (!best || rank < best.rank) {
        best = { x, y, costScore: obs.costScore, rank };
      }
    }
    if (best && best.rank === 0) break;
  }
  if (!best) return null;
  return { x: best.x, y: best.y, needsClear: best.costScore > 0 };
}

function findCemeterySite(
  world: WorldState,
  village: Village,
  kind: 'memorial_family_tomb' | 'memorial_gravestone',
  rng: () => number
): { x: number; y: number; needsClear: boolean } | null {
  const existing = world.structures.filter(
    (s) =>
      s.villageId === village.id &&
      (s.kind === 'memorial_family_tomb' || s.kind === 'memorial_gravestone')
  );

  // Se já existe memorial ou jazigo, organiza novas lápides em fileiras/colunas regulares ao redor da âncora
  if (existing.length > 0) {
    const anchor = existing[0];
    const rowOffsets: Array<{ dx: number; dy: number }> = [];
    // Grade regular: fileira 0 (central), fileira +1 (sul), fileira -1 (norte), fileira +2 (sul externo)
    const rows = [0, 1, -1, 2];
    const cols = [1, -1, 2, -2, 3, -3, 0];
    for (const r of rows) {
      for (const c of cols) {
        if (r === 0 && c === 0) continue;
        rowOffsets.push({
          dx: c * CEMETERY_COL_SPACING,
          dy: r * CEMETERY_ROW_SPACING,
        });
      }
    }

    let bestSlot: { x: number; y: number; costScore: number; needsClear: boolean } | null = null;
    for (const off of rowOffsets) {
      const x = Math.round(anchor.x + off.dx);
      const y = Math.round(anchor.y + off.dy);
      if (
        !isValidCemeteryCandidate(x, y, world, village, kind, {
          roadClearance: 55,
          bridgeClearance: 120,
          checkCoreClearance: true,
          requireSameBankOrBridge: true,
        })
      ) {
        continue;
      }
      const obs = evaluateNaturalObstacles(x, y, kind, world.resources, world.map.decor);
      if (obs.count === 0) {
        return { x, y, needsClear: false };
      }
      if (!bestSlot || obs.costScore < bestSlot.costScore) {
        bestSlot = { x, y, costScore: obs.costScore, needsClear: true };
      }
    }
    if (bestSlot) {
      return { x: bestSlot.x, y: bestSlot.y, needsClear: bestSlot.needsClear };
    }
  }

  // Primeiro túmulo: âncora periférica no anel externo (~340–460px da fogueira),
  // em quadrante seco oposto ao Distrito Agrícola, na mesma margem da vila e longe do núcleo/estrada/água.
  let farmAngle = -Math.PI * 0.25;
  const plots = world.farmPlots.filter((p) => p.villageId === village.id);
  if (plots.length > 0) {
    const avgDx = plots.reduce((acc, p) => acc + (p.x - village.centerX), 0) / plots.length;
    const avgDy = plots.reduce((acc, p) => acc + (p.y - village.centerY), 0) / plots.length;
    if (Math.hypot(avgDx, avgDy) > 10) {
      farmAngle = Math.atan2(avgDy, avgDx);
    }
  }
  const oppAngle = farmAngle + Math.PI;

  const rings = [360, 400, 440, 345, 455];
  const angleSteps = 20;
  let best: { x: number; y: number; score: number; costScore: number } | null = null;

  for (const radius of rings) {
    for (let i = 0; i < angleSteps; i++) {
      const spread = ((i - angleSteps / 2) / (angleSteps / 2)) * 1.15;
      const angle = oppAngle + spread;
      const x = Math.round(village.centerX + Math.cos(angle) * radius);
      const y = Math.round(village.centerY + Math.sin(angle) * radius);
      const dist = Math.hypot(x - village.centerX, y - village.centerY);
      if (dist < CEMETERY_RING_MIN_PX || dist > CEMETERY_RING_MAX_PX) continue;

      if (
        !isValidCemeteryCandidate(x, y, world, village, kind, {
          roadClearance: 68,
          bridgeClearance: 135,
          requireMinCenterDist: CEMETERY_RING_MIN_PX,
          checkCoreClearance: true,
          requireSameBankOrBridge: true,
        })
      ) {
        continue;
      }

      const sameBank = arePointsSameSideOfRiver(x, y, village.centerX, village.centerY, world.map);
      const obs = evaluateNaturalObstacles(x, y, kind, world.resources, world.map.decor);
      const targetDistPenalty = Math.abs(dist - 400) * 0.02;
      const bankPenalty = sameBank ? 0 : 120;
      const anglePenalty = Math.abs(spread) * 2;
      const score = bankPenalty + obs.costScore * 2 + targetDistPenalty + anglePenalty;

      if (!best || score < best.score) {
        best = { x, y, score, costScore: obs.costScore };
      }
    }
    if (best && best.score < 5 && best.costScore === 0) break;
  }

  if (!best) {
    return findMemorialGravestoneSiteFallback(world, village, kind, rng);
  }
  return { x: best.x, y: best.y, needsClear: best.costScore > 0 };
}

function addMemorialEntryToStructure(
  structure: Structure,
  entry: MemorialEntry,
  world: WorldState
): void {
  if (!structure.memorialEntries) {
    structure.memorialEntries = [];
  }
  if (!structure.memorialNames) {
    structure.memorialNames = [];
  }

  if (structure.memorialEntries.some((e) => e.name === entry.name)) {
    return;
  }

  structure.memorialEntries.push(entry);
  if (!structure.memorialNames.includes(entry.name)) {
    structure.memorialNames.push(entry.name);
  }

  // Teto ~18 registros por túmulo, preservando Protagonistas e Líderes
  if (structure.memorialEntries.length > MAX_MEMORIAL_ENTRIES) {
    const protagSet = new Set(world.protagonistIds ?? []);
    let evictIdx = -1;
    for (let i = 0; i < structure.memorialEntries.length; i++) {
      const e = structure.memorialEntries[i];
      if (e.protected) continue;
      const isLeader = (world.clans ?? []).some(
        (c) => c.leaderId && world.agents.some((a) => a.id === c.leaderId && a.name === e.name)
      );
      const isProtag = (world.agents ?? []).some((a) => protagSet.has(a.id) && a.name === e.name);
      if (!isLeader && !isProtag) {
        evictIdx = i;
        break;
      }
    }
    if (evictIdx >= 0) {
      structure.memorialEntries.splice(evictIdx, 1);
    } else {
      structure.memorialEntries.shift();
    }
  }

  if (structure.kind === 'memorial_gravestone' && structure.memorialEntries.length > 1) {
    structure.name = `Lápide Comum dos Viajantes (${structure.memorialEntries.length})`;
  }
}

/**
 * Registra o falecimento de um humano no memorial/cemitério da aldeia.
 * Famílias com clã ganham 1 Jazigo da Família (teto ~8 jazigos no lote).
 * Aldeões sem clã ou excedentes vão para 1 Lápide Comum dos Viajantes.
 */
export function recordDeceasedInMemorial(
  world: WorldState,
  deceased: Agent,
  causeOrRng?: string | (() => number),
  maybeRng?: () => number,
  options?: { protected?: boolean }
): Structure | null {
  if (deceased.species !== 'human') return null;
  const village = world.villages.find((v) => v.id === deceased.villageId) ?? world.villages[0];
  if (!village) return null;

  let cause = 'Causas naturais';
  let rng: () => number = () => 0.37;
  if (typeof causeOrRng === 'string') {
    cause = causeOrRng;
    if (maybeRng) rng = maybeRng;
  } else if (typeof causeOrRng === 'function') {
    rng = causeOrRng;
    cause = deceased.downedByLabel
      ? `Combate (${deceased.downedByLabel})`
      : deceased.age >= 60
        ? 'Velhice'
        : (deceased.needs?.hunger ?? 0) >= 95
          ? 'Inanição'
          : 'Causas naturais';
  } else {
    cause = deceased.downedByLabel
      ? `Combate (${deceased.downedByLabel})`
      : deceased.age >= 60
        ? 'Velhice'
        : (deceased.needs?.hunger ?? 0) >= 95
          ? 'Inanição'
          : 'Causas naturais';
  }

  const isProtected = Boolean(
    options?.protected ||
      deceased.isProtagonist ||
      (world.protagonistIds ?? []).includes(deceased.id) ||
      (deceased.clanId &&
        (world.clans ?? []).some((c) => c.id === deceased.clanId && c.leaderId === deceased.id))
  );
  const entry: MemorialEntry = {
    name: deceased.name,
    age: deceased.age,
    deathYear: deceased.deathYear ?? world.time.year,
    cause,
    ...(isProtected ? { protected: true } : {}),
  };

  // 1. Se pertence a um Clã, procura/ergue o Jazigo da Família (máximo 8 jazigos no lote)
  if (deceased.clanId) {
    const clan = world.clans?.find((c) => c.id === deceased.clanId);
    const existingFamilyTomb = world.structures.find(
      (s) =>
        s.villageId === village.id &&
        s.kind === 'memorial_family_tomb' &&
        s.memorialClanId === deceased.clanId
    );

    if (existingFamilyTomb) {
      addMemorialEntryToStructure(existingFamilyTomb, entry, world);
      if (clan) {
        addClanHistoryMilestone(
          clan,
          `Morte de ${deceased.name} (${deceased.age} anos, ${cause}) no Ano ${world.time.year}`
        );
      }
      return existingFamilyTomb;
    }

    const familyTombsCount = world.structures.filter(
      (s) => s.villageId === village.id && s.kind === 'memorial_family_tomb'
    ).length;

    if (familyTombsCount < MAX_FAMILY_TOMBS) {
      const site = findCemeterySite(world, village, 'memorial_family_tomb', rng);
      if (site) {
        if (site.needsClear) {
          clearNaturalObstaclesInFootprint(world, site.x, site.y, 'memorial_family_tomb', village);
        }
        const tomb: Structure = {
          id: `tomb_${deceased.clanId}_${world.time.totalDays}`,
          kind: 'memorial_family_tomb',
          name: `Jazigo da Família ${clan?.surname ?? clan?.name ?? ''}`.trim(),
          villageId: village.id,
          x: site.x,
          y: site.y,
          buildProgress: 100,
          complete: true,
          level: 1,
          targetLevel: 1,
          upgrading: false,
          capacity: 0,
          roofColor: clan?.crest?.primaryColor ?? '#7C7A74',
          woodTone: clan?.crest?.secondaryColor ?? '#6A6760',
          variant: familyTombsCount,
          memorialClanId: deceased.clanId,
          memorialEntries: [entry],
          memorialNames: [deceased.name],
        };
        world.structures.push(tomb);
        if (clan) {
          addClanHistoryMilestone(clan, `Erguido o Jazigo da Família no Ano ${world.time.year}`);
          addClanHistoryMilestone(
            clan,
            `Morte de ${deceased.name} (${deceased.age} anos, ${cause}) no Ano ${world.time.year}`
          );
        }
        return tomb;
      }
    }
  }

  // 2. Sem clã ou teto de jazigos atingido: 1 Lápide Comum dos Viajantes
  const commonGravestone = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'memorial_gravestone'
  );

  if (commonGravestone) {
    addMemorialEntryToStructure(commonGravestone, entry, world);
    return commonGravestone;
  }

  // Cria a Lápide Comum se ainda não existir
  const site = findCemeterySite(world, village, 'memorial_gravestone', rng);
  if (site) {
    if (site.needsClear) {
      clearNaturalObstaclesInFootprint(world, site.x, site.y, 'memorial_gravestone', village);
    }
    const stone: Structure = {
      id: `memorial_common_${village.id}_${world.time.totalDays}`,
      kind: 'memorial_gravestone',
      name: 'Lápide Comum dos Viajantes',
      villageId: village.id,
      x: site.x,
      y: site.y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: '#7C7A74',
      woodTone: '#6A6760',
      variant: 0,
      memorialClanId: null,
      memorialEntries: [entry],
      memorialNames: [deceased.name],
    };
    world.structures.push(stone);
    return stone;
  }

  // Fallback para qualquer memorial existente
  const anyMemorial = world.structures.find(
    (s) =>
      s.villageId === village.id &&
      (s.kind === 'memorial_gravestone' || s.kind === 'memorial_family_tomb')
  );
  if (anyMemorial) {
    addMemorialEntryToStructure(anyMemorial, entry, world);
    return anyMemorial;
  }

  return null;
}

export function findMemorialToVisit(
  world: WorldState,
  villageId: string,
  agent?: Agent
): Structure | null {
  if (agent?.clanId) {
    const familyTomb = world.structures.find(
      (s) =>
        s.villageId === villageId &&
        s.kind === 'memorial_family_tomb' &&
        s.memorialClanId === agent.clanId &&
        s.complete
    );
    if (familyTomb) return familyTomb;
  }
  return (
    world.structures.find(
      (s) =>
        s.villageId === villageId &&
        (s.kind === 'memorial_family_tomb' || s.kind === 'memorial_gravestone') &&
        s.complete
    ) ?? null
  );
}

/**
 * Conclui uma visita de luto ao memorial, concedendo memória de conforto em `mood.ts`.
 */
export function completeMemorialVisit(
  agent: Agent,
  gravestone: Structure,
  world: WorldState
): void {
  addMoodMemory(agent, 'memorial_comfort', world.time.totalDays);
  const honored = gravestone.memorialNames?.[0] ?? 'nossos ancestrais';
  agent.thought = `Homenageei a memória de ${honored}. Sinto o coração mais leve.`;
  pushVisualEffectCue(world, {
    kind: 'love_heart',
    x: gravestone.x,
    y: gravestone.y - 18,
  });
}

/* ============================================================================
 * 4. FESTIVAIS SAZONAIS (activeFestival)
 * ========================================================================== */

export function canStartSeasonalFestival(world: WorldState): boolean {
  if (world.activeFestival) return false;
  if (world.time.totalDays < 8) return false;
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
  if (aliveHumans <= 6) return false;
  if (hasActiveMajorCrisis(world)) return false;
  if ((world.lastFestivalYear ?? 0) >= world.time.year) return false;
  const hasCampfire = world.structures.some((s) => s.kind === 'campfire');
  return hasCampfire;
}

export function startSeasonalFestival(
  world: WorldState,
  emitEvent?: SettlementEventEmitter
): boolean {
  const campfires = world.structures.filter((s) => s.kind === 'campfire');
  const primaryCampfire = campfires[0];
  if (!primaryCampfire) return false;

  const campfireByVillageId = new Map<string, Structure>();
  for (const cf of campfires) {
    if (!campfireByVillageId.has(cf.villageId)) {
      campfireByVillageId.set(cf.villageId, cf);
    }
  }

  world.activeFestival = {
    season: world.time.season,
    remainingSec: FESTIVAL_DURATION_SEC,
    startedDay: world.time.totalDays,
  };
  world.lastFestivalYear = world.time.year;
  world.divineFaith = Math.min(100, (world.divineFaith ?? 100) + FESTIVAL_FAITH_BONUS);

  let participants = 0;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive || a.species !== 'human' || a.unconscious || a.captiveInStructureId || a.inDungeonId) continue;

    const campfire = campfireByVillageId.get(a.villageId) ?? primaryCampfire;
    addMoodMemory(a, 'festival', world.time.totalDays);
    participants++;

    // Reúne habitantes disponíveis ao redor da fogueira de sua própria aldeia
    const canJoinNow =
      !a.isInsideHouse &&
      !a.mentalBreak &&
      !a.partyId &&
      a.needs.hunger < 75 &&
      a.needs.health >= 55 &&
      a.action !== 'defending' &&
      a.action !== 'fleeing' &&
      a.action !== 'healing' &&
      a.action !== 'rescuing' &&
      Math.hypot(a.x - campfire.x, a.y - campfire.y) <= 680;

    if (canJoinNow) {
      const angle = (participants * 1.15) % (Math.PI * 2);
      const radius = 56 + (participants % 3) * 16;
      a.action = 'celebrating';
      a.actionLabel = `Celebrando o Festival de ${world.time.season}`;
      a.targetId = campfire.id;
      a.targetPos = {
        x: Math.round(campfire.x + Math.cos(angle) * radius),
        y: Math.round(campfire.y + Math.sin(angle) * radius * 0.72),
      };
      a.actionTimer = FESTIVAL_DURATION_SEC;
      a.thought = `Que alegria celebrar o Festival de ${world.time.season}!`;
    }
  }

  for (const cf of campfireByVillageId.values()) {
    pushVisualEffectCue(world, {
      kind: 'mastery_glow',
      x: cf.x,
      y: cf.y - 24,
    });
    pushVisualEffectCue(world, {
      kind: 'divine_blessing',
      x: cf.x,
      y: cf.y - 14,
    });
  }

  withBackstageCause(
    'social',
    'seasonal_festival',
    {
      targetId: primaryCampfire.id,
      villageId: primaryCampfire.villageId,
      time: world.time,
      summary: `Festival de ${world.time.season} (${participants} participantes)`,
      data: { season: world.time.season, participants, faithBonus: FESTIVAL_FAITH_BONUS },
    },
    () => {
      emitEvent?.(
        'social',
        `A aldeia celebrou o Festival de ${world.time.season} ao redor da fogueira (+${FESTIVAL_FAITH_BONUS} Fé e espírito festivo)!`,
        { structureId: primaryCampfire.id, x: primaryCampfire.x, y: primaryCampfire.y }
      );
    }
  );

  return true;
}

export function stepSeasonalFestival(world: WorldState, simDt: number): void {
  const fest = world.activeFestival;
  if (!fest) return;

  fest.remainingSec = Math.max(0, fest.remainingSec - simDt);

  if (fest.remainingSec <= 0) {
    world.activeFestival = null;
    for (let i = 0; i < world.agents.length; i++) {
      const a = world.agents[i];
      if (a.alive && a.action === 'celebrating') {
        a.action = 'wandering';
        a.actionLabel = 'Voltando à rotina';
        a.targetId = null;
        a.targetPos = null;
        a.actionTimer = 1.0;
      }
    }
  }
}
