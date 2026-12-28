import type {
  Agent,
  HealthConditionKind,
  ResourceNode,
  Structure,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { addMoodMemory } from './mood';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  markResourceSpatialIndexDirty,
  overlapsBuiltObjects,
} from './placement';
import { isBridgeActive, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { addDiaryEntry } from './traits';
import { getDiseaseSusceptibilityMultiplier } from './races';
import { recordLedgerFlow, withBackstageCause } from './backstageHistory';

export const HERBALIST_HUT_WOOD_COST = 12;
export const HERBALIST_HUT_MIN_POP = 7;
export const MAX_HERBALIST_HERBS = 12;
export const MAX_HERBALIST_MEDICINE = 8;
export const HERBS_PER_MEDICINE = 2;
export const MAX_HERBALIST_POTIONS = 6;
export const HERBS_PER_POTION = 2;
export const MIN_CLINIC_MEDICINE_RESERVE = 2;
export const BOTICA_POTION_PRICE = 8;
export const MAGIC_HEAL_COOLDOWN_MIN_SEC = 6;
export const MAGIC_HEAL_COOLDOWN_MAX_SEC = 8;

export function getConditionLabel(kind: HealthConditionKind): string {
  switch (kind) {
    case 'wound_severe':
      return 'Ferimento Grave';
    case 'winter_fever':
      return 'Febre de Inverno';
    case 'swamp_rot':
      return 'Praga do Pântano';
  }
}

export function getCompletedHerbalistHut(
  world: WorldState,
  villageId: string
): Structure | undefined {
  return world.structures.find(
    (s) => s.villageId === villageId && s.kind === 'herbalist_hut' && s.complete
  );
}

/**
 * Indica se o paciente exige/justifica consumo de unguento/antídoto da Botica
 * (reservado estritamente a doenças/ferimentos graves ou HP < 40%).
 */
export function shouldUseHerbalistMedicine(patient: Agent): boolean {
  return Boolean(patient.condition) || patient.needs.health < 40;
}

/**
 * Verifica se o Curandeiro pode aplicar cura mágica ativa (cooldown de 6–8s em HP < 65%).
 */
export function canUseMagicHeal(healer: Agent, patient: Agent): boolean {
  if ((healer.magicHealCooldown ?? 0) > 0) return false;
  return patient.unconscious || patient.needs.health < 65;
}

/**
 * Encontra um lote seco e livre para construir a Botica (`herbalist_hut`) perto do centro da vila.
 */
export function findHerbalistHutSite(
  world: WorldState,
  village: Village,
  rng: () => number
): { x: number; y: number; needsClear: boolean } | null {
  const rings = [195, 238, 285, 335];
  const slots = 16;
  const startAngle = rng() * Math.PI * 2;
  let best: { x: number; y: number; costScore: number; dist: number } | null = null;

  for (const radius of rings) {
    for (let i = 0; i < slots; i++) {
      const angle = startAngle + (i / slots) * Math.PI * 2;
      const x = Math.round(village.centerX + Math.cos(angle) * radius);
      const y = Math.round(village.centerY + Math.sin(angle) * radius * 0.78);
      if (x < 140 || x > world.map.width - 140) continue;
      if (y < MOUNTAIN_BAND_Y + 95 || y > world.map.height - 140) continue;
      if (isPointInWater(x, y, world.map, 48)) continue;
      if (
        isBridgeActive(world.map.bridge) &&
        Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 120
      ) {
        continue;
      }
      if (overlapsBuiltObjects(x, y, 'herbalist_hut', world.structures, world.farmPlots)) {
        continue;
      }
      const obs = evaluateNaturalObstacles(
        x,
        y,
        'herbalist_hut',
        world.resources,
        world.map.decor
      );
      const dist = Math.hypot(x - village.centerX, y - village.centerY);
      if (
        !best ||
        obs.costScore < best.costScore ||
        (obs.costScore === best.costScore && dist < best.dist)
      ) {
        best = { x, y, costScore: obs.costScore, dist };
      }
    }
    if (best && best.costScore === 0) break;
  }

  if (!best) return null;
  return { x: best.x, y: best.y, needsClear: best.costScore > 0 };
}

/**
 * Demarca o canteiro de construção da Botica (`herbalist_hut`), limpando obstáculos naturais.
 */
export function startHerbalistHutConstruction(
  world: WorldState,
  village: Village,
  rng: () => number
): Structure | null {
  const existing = world.structures.some(
    (s) => s.villageId === village.id && s.kind === 'herbalist_hut'
  );
  if (existing) return null;
  if (village.wood < HERBALIST_HUT_WOOD_COST) return null;

  const site = findHerbalistHutSite(world, village, rng);
  if (!site) return null;

  const prevWood = village.wood;
  village.wood = Math.max(0, village.wood - HERBALIST_HUT_WOOD_COST);
  recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', prevWood - village.wood, 'build_herbalist_hut', {
    villageId: village.id,
    time: world.time,
  });
  if (site.needsClear) {
    clearNaturalObstaclesInFootprint(world, site.x, site.y, 'herbalist_hut', village);
  }

  const hut: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'herbalist_hut',
    name: 'Botica de Ervas',
    villageId: village.id,
    x: site.x,
    y: site.y,
    buildProgress: 5,
    complete: false,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: '#5B7A4A',
    woodTone: '#7A5438',
    variant: 0,
    herbStock: 0,
    medicineStock: 2,
    potionStock: 1,
  };
  world.structures.push(hut);
  return hut;
}

/**
 * Popula canteiros silvestres de ervas medicinais (`herb_patch_wild`) em terra seca
 * ao redor do vale e em florestas/pântanos/planícies.
 */
export function ensureWildHerbPatches(world: WorldState, rng: () => number): number {
  const existingCount = world.resources.filter((r) => r.kind === 'herb_patch_wild').length;
  const targetCount = 10;
  if (existingCount >= targetCount) return 0;

  const villages = world.villages.length > 0 ? world.villages : [];
  let added = 0;

  for (let attempt = 0; attempt < 90 && existingCount + added < targetCount; attempt++) {
    const anchorVillage =
      villages.length > 0 ? villages[(existingCount + added) % villages.length] : null;
    const vx = anchorVillage?.centerX ?? world.map.width * 0.5;
    const vy = anchorVillage?.centerY ?? world.map.height * 0.5;
    // 4 primeiros próximos às vilas (360..760px) para o Curandeiro alcançar sem sair longe demais
    const nearVillage = existingCount + added < Math.max(4, villages.length * 2);
    const minDist = nearVillage ? 340 : 760;
    const maxDist = nearVillage ? 760 : 1950;
    const angle = rng() * Math.PI * 2;
    const dist = minDist + rng() * (maxDist - minDist);
    const x = Math.round(Math.max(160, Math.min(world.map.width - 160, vx + Math.cos(angle) * dist)));
    const y = Math.round(
      Math.max(MOUNTAIN_BAND_Y + 110, Math.min(world.map.height - 160, vy + Math.sin(angle) * dist * 0.78))
    );

    if (isPointInWater(x, y, world.map, 42)) continue;
    if (
      isBridgeActive(world.map.bridge) &&
      Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 110
    ) {
      continue;
    }
    if (
      world.resources.some(
        (r) => r.kind === 'herb_patch_wild' && Math.hypot(r.x - x, r.y - y) < 220
      )
    ) {
      continue;
    }

    world.resources.push({
      id: `herb_wild_${existingCount + added}_${x}_${y}`,
      kind: 'herb_patch_wild',
      variant: 'herb',
      x,
      y,
      scale: 0.92 + rng() * 0.24,
      flipX: rng() > 0.5 ? 1 : -1,
      amount: 3,
      maxAmount: 3,
      regenTimer: 0,
      swayOffset: rng() * Math.PI * 2,
      hitFlash: 0,
      treeStage: 'adult',
      fallProgress: 0,
      fallDirection: 1,
      growthProgress: 1,
      shakeTimer: 0,
    });
    markResourceSpatialIndexDirty(world.resources);
    added++;
  }

  return added;
}

/**
 * Localiza o canteiro silvestre de ervas mais próximo com estoque disponível.
 */
export function findNearestWildHerbPatch(
  world: WorldState,
  fromX: number,
  fromY: number,
  maxDist = 1150,
  respectDangerZones = false
): ResourceNode | null {
  const zones = respectDangerZones ? world.dangerZones : undefined;
  const totalDays = world.time.totalDays;
  let best: ResourceNode | null = null;
  let bestDist = maxDist;
  for (let i = 0; i < world.resources.length; i++) {
    const r = world.resources[i];
    if (r.kind !== 'herb_patch_wild' || r.amount <= 0) continue;
    if (zones && zones.length > 0) {
      let inDanger = false;
      for (let zi = 0; zi < zones.length; zi++) {
        const z = zones[zi];
        if (z.expiresDay >= totalDays && Math.hypot(r.x - z.x, r.y - z.y) <= z.radius) {
          inDanger = true;
          break;
        }
      }
      if (inDanger) continue;
    }
    const d = Math.hypot(r.x - fromX, r.y - fromY);
    if (d < bestDist) {
      bestDist = d;
      best = r;
    }
  }
  return best;
}

/**
 * Converte ervas depositadas na Botica em unguentos/antídotos (`medicineStock`) e
 * poções de cura portáteis (`potionStock`), preservando reserva mínima da clínica (`medicineStock >= 2`).
 */
export function brewMedicineAtHerbalistHut(hut: Structure): number {
  if (!hut.complete || hut.kind !== 'herbalist_hut') return 0;
  hut.herbStock = Math.max(0, hut.herbStock ?? 0);
  hut.medicineStock = Math.max(0, hut.medicineStock ?? 0);
  hut.potionStock = Math.max(0, Math.min(MAX_HERBALIST_POTIONS, hut.potionStock ?? 0));
  let brewed = 0;

  // 1. Garante primeiro a reserva mínima da clínica (`medicineStock >= 2`) para nunca secar o tratamento de doenças
  while (hut.herbStock >= HERBS_PER_MEDICINE && hut.medicineStock < MIN_CLINIC_MEDICINE_RESERVE) {
    hut.herbStock -= HERBS_PER_MEDICINE;
    hut.medicineStock += 1;
    recordLedgerFlow('herbs', 'consumed', 'apothecary', 'external', HERBS_PER_MEDICINE, 'brew_medicine', {
      villageId: hut.villageId,
    });
    recordLedgerFlow('medicine', 'created', 'external', 'apothecary', 1, 'brew_medicine', {
      villageId: hut.villageId,
    });
    brewed += 1;
  }

  // 2. Com a clínica resguardada, destila poções portáteis (`potionStock`) para expedições da Guilda
  while (
    hut.herbStock >= HERBS_PER_POTION &&
    hut.medicineStock >= MIN_CLINIC_MEDICINE_RESERVE &&
    hut.potionStock < MAX_HERBALIST_POTIONS
  ) {
    hut.herbStock -= HERBS_PER_POTION;
    hut.potionStock += 1;
    recordLedgerFlow('herbs', 'consumed', 'apothecary', 'external', HERBS_PER_POTION, 'brew_potion', {
      villageId: hut.villageId,
    });
    brewed += 1;
  }

  // 3. Completa o estoque clínico até o teto caso sobre ervas
  while (hut.herbStock >= HERBS_PER_MEDICINE && hut.medicineStock < MAX_HERBALIST_MEDICINE) {
    hut.herbStock -= HERBS_PER_MEDICINE;
    hut.medicineStock += 1;
    recordLedgerFlow('herbs', 'consumed', 'apothecary', 'external', HERBS_PER_MEDICINE, 'brew_medicine', {
      villageId: hut.villageId,
    });
    recordLedgerFlow('medicine', 'created', 'external', 'apothecary', 1, 'brew_medicine', {
      villageId: hut.villageId,
    });
    brewed += 1;
  }
  return brewed;
}

/**
 * Pode infligir `wound_severe` quando um aldeão sofre golpe forte em combate (> 30% do maxHp ou fica < 45% HP).
 * Protegido nos Dias 1–7 ou quando há <= 6 humanos vivos.
 */
export function tryInflictSevereWound(
  agent: Agent,
  damage: number,
  world: WorldState,
  rng: () => number
): boolean {
  if (!agent.alive || agent.species !== 'human' || agent.condition) return false;
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human').length;
  if (world.time.totalDays < 8 || aliveHumans <= 6) return false;

  const heavyHit = damage >= agent.maxHp * 0.3 || agent.needs.health < 45;
  if (!heavyHit) return false;
  if (rng() > 0.32) return false;

  agent.condition = {
    kind: 'wound_severe',
    severity: 55,
    daysLeft: 3,
  };
  addMoodMemory(agent, 'injured', world.time.totalDays);
  return true;
}

/**
 * Aplica doenças sazonais leves/moderadas no início de cada dia:
 * - Proteção rígida nos Dias 1–7 e <= 6 humanos vivos.
 * - `winter_fever` no Inverno (maior chance em quem dormiu ao relento ou com energia/saúde baixa).
 * - `swamp_rot` para quem esteve em região de pântano (`sunken_marshes`).
 * - Também regenera `herb_patch_wild` lentamente (exceto no Inverno) e avança `daysLeft`.
 */
export function updateSeasonalDiseasesDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  // 1. Regenera canteiros de ervas (exceto Inverno)
  if (world.time.season !== 'Inverno') {
    for (let i = 0; i < world.resources.length; i++) {
      const r = world.resources[i];
      if (r.kind !== 'herb_patch_wild') continue;
      if (r.amount < r.maxAmount) {
        r.amount = Math.min(r.maxAmount, r.amount + 1);
      }
    }
  }

  // 2. Avança recuperação natural de condições existentes
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive || a.species !== 'human' || !a.condition) continue;
    a.condition.daysLeft -= 1;
    if (a.condition.daysLeft <= 0) {
      const curedLabel = getConditionLabel(a.condition.kind);
      a.condition = null;
      withBackstageCause(
        'medicine',
        'disease_recovered',
        {
          actorId: a.id,
          villageId: a.villageId,
          summary: `${a.name} recuperou-se de ${curedLabel}`,
          time: world.time,
        },
        () => {
          addMoodMemory(a, 'recovered_illness', world.time.totalDays);
          addDiaryEntry(a, world.time, `Recuperou-se de ${curedLabel.toLowerCase()}.`, 'milestone');
        }
      );
    }
  }

  // 3. Proteção inicial contra doenças novas nos Dias 1–7 ou <= 6 vivos
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  if (world.time.totalDays < 8 || aliveHumans.length <= 6) return;

  const alreadySickCount = aliveHumans.filter((a) => Boolean(a.condition)).length;
  // Teto orgânico para não paralisar a vila inteira em dias normais
  const maxConcurrentSick = Math.max(1, Math.floor(aliveHumans.length * 0.25));
  if (alreadySickCount >= maxConcurrentSick) return;

  const isWinter = world.time.season === 'Inverno';
  const chunks = world.map.chunks ?? [];

  for (let i = 0; i < aliveHumans.length; i++) {
    const a = aliveHumans[i];
    if (a.condition || a.unconscious || a.inDungeonId || a.lifeStage === 'child' || a.lifeStage === 'youth') continue;

    // Febre de Inverno
    if (isWinter) {
      const vigMitigation = Math.max(0, (a.stats.vig - 5) * 0.015);
      const baseChance = !a.homeId ? 0.14 : 0.06;
      const feverChance = Math.max(0.02, baseChance - vigMitigation) * getDiseaseSusceptibilityMultiplier(a, 'winter_fever');
      if (rng() < feverChance) {
        a.condition = {
          kind: 'winter_fever',
          severity: 45,
          daysLeft: 3,
        };
        withBackstageCause(
          'medicine',
          'disease_infected',
          {
            actorId: a.id,
            villageId: a.villageId,
            summary: `${a.name} contraiu Febre de Inverno`,
            data: { kind: 'winter_fever' },
            time: world.time,
          },
          () => {
            addMoodMemory(a, 'injured', world.time.totalDays, {
              label: 'Febre de Inverno',
              delta: -10,
              durationDays: 3,
            });
            emitEvent?.(
              'season',
              `${a.name} contraiu Febre de Inverno e precisa de cuidados.`,
              { agentId: a.id, x: a.x, y: a.y }
            );
          }
        );
        break;
      }
    }

    // Praga do Pântano (se está em chunk sunken_marshes)
    const col = Math.floor(a.x / 2400);
    const row = Math.floor(a.y / 1600);
    const chunk = chunks.find((c) => c.col === col && c.row === row);
    const swampChance = 0.18 * getDiseaseSusceptibilityMultiplier(a, 'swamp_rot');
    if (chunk?.theme === 'sunken_marshes' && rng() < swampChance) {
      a.condition = {
        kind: 'swamp_rot',
        severity: 50,
        daysLeft: 3,
      };
      withBackstageCause(
        'medicine',
        'disease_infected',
        {
          actorId: a.id,
          villageId: a.villageId,
          summary: `${a.name} contraiu Praga do Pântano`,
          data: { kind: 'swamp_rot' },
          time: world.time,
        },
        () => {
          addMoodMemory(a, 'injured', world.time.totalDays, {
            label: 'Praga do Pântano',
            delta: -11,
            durationDays: 3,
          });
          emitEvent?.(
            'season',
            `${a.name} contraiu Praga do Pântano ao cruzar as brumas.`,
            { agentId: a.id, x: a.x, y: a.y }
          );
        }
      );
      break;
    }
  }
}

/**
 * Efeito contínuo suave de ferimentos graves / doenças (dreno leve de energia/saúde, nunca letal com <= 6 vivos).
 */
export function stepAgentHealthCondition(
  agent: Agent,
  simDt: number,
  aliveHumanCount: number
): void {
  if (!agent.alive || !agent.condition) return;

  // Dreno suave de energia; saúde nunca cai abaixo de 20% só por doença se houver <= 6 humanos
  const energyDrain = agent.condition.kind === 'winter_fever' ? 0.75 : 0.55;
  agent.needs.energy = Math.max(8, agent.needs.energy - energyDrain * simDt);

  const healthFloor = aliveHumanCount <= 6 ? 25 : 15;
  if (agent.needs.health > healthFloor) {
    const hpDrain = agent.condition.kind === 'wound_severe' ? 0.42 : 0.28;
    agent.needs.health = Math.max(healthFloor, agent.needs.health - hpDrain * simDt);
  }
}
