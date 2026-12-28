import type {
  ActiveWorldEventState,
  Agent,
  CivilizedRace,
  ResourceNode,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { createDefaultEquipment } from './economy';
import { computeAgentMaxHp, getAnimalCombatProfile, pushVisualEffectCue, rollAgentStats } from './combat';
import { createDefaultBag } from './inventory';
import { isPointInAnyVillageChunk, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { createAppearance, createNewbornAgent, getAgentVillage } from './villages';
import { getRaceProfile, rollRaceMaxAge } from './races';
import { addDiaryEntry } from './traits';
import { addMoodMemory } from './mood';
import {
  canStartMajorCrisis,
  getCrisisProbabilityMultiplier,
  getPositiveEventProbabilityMultiplier,
  getStorytellerId,
  markMajorCrisisTriggered,
} from './storytellers';
import { tryTriggerCaravanAmbush } from './caravan';
import { getWorldRules } from './worldRules';
import { markResourceSpatialIndexDirty } from './placement';
import { recordCoinDelta, withBackstageCause } from './backstageHistory';

export type WorldEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

function findPeripheralDryPoint(
  world: WorldState,
  rng: () => number,
  minDistFromVillage = 720,
  maxDistFromVillage = 1450,
  anchorVillage?: Village | null
): { x: number; y: number } | null {
  const village = anchorVillage ?? world.villages[0];
  const vx = village?.centerX ?? world.map.width * 0.5;
  const vy = village?.centerY ?? world.map.height * 0.5;

  for (let attempt = 0; attempt < 32; attempt++) {
    const angle = (rng() + attempt * 0.6180339887) * Math.PI * 2;
    const dist = minDistFromVillage + rng() * (maxDistFromVillage - minDistFromVillage);
    const x = Math.round(Math.max(180, Math.min(world.map.width - 180, vx + Math.cos(angle) * dist)));
    const y = Math.round(
      Math.max(MOUNTAIN_BAND_Y + 120, Math.min(world.map.height - 180, vy + Math.sin(angle) * dist * 0.8))
    );
    if (isPointInWater(x, y, world.map, 48)) continue;
    if (
      (world.goblinCamps ?? []).some(
        (c) => c.state === 'active' && Math.hypot(c.centerX - x, c.centerY - y) < 220
      )
    ) {
      continue;
    }
    return { x, y };
  }
  return null;
}

function createArrivingSurvivor(
  world: WorldState,
  x: number,
  y: number,
  rng: () => number,
  preferredGender?: 'male' | 'female',
  actionLabel = 'Chegando ao vale',
  targetVillage?: Village | null
): Agent {
  const village = targetVillage ?? world.villages[0];
  const race: CivilizedRace = village?.race ?? 'human';
  const gender: 'male' | 'female' = preferredGender ?? (rng() > 0.5 ? 'male' : 'female');
  const existingNames = new Set(world.agents.map((a) => a.name));
  const agent = createNewbornAgent(
    `ag_${world.nextId++}`,
    village.id,
    null,
    x,
    y,
    existingNames,
    rng,
    { gender, time: world.time, race }
  );
  agent.age = 20 + Math.floor(rng() * 8);
  agent.lifeStage = 'adult';
  agent.maxAge =
    race === 'human' ? 68 + Math.floor(rng() * 14) : Math.round(rollRaceMaxAge(race, rng));
  agent.appearance = createAppearance(rng, 'adult', gender);
  if (race !== 'human') {
    const profile = getRaceProfile(race);
    agent.appearance.skinTone = profile.skinTones[Math.floor(rng() * profile.skinTones.length)];
    agent.appearance.hairColor = profile.hairColors[Math.floor(rng() * profile.hairColors.length)];
    agent.appearance.originalHairColor = agent.appearance.hairColor;
  }
  agent.stats = rollAgentStats(agent.personality, agent.innateTraits, 'adult', rng, race);
  agent.equipment = createDefaultEquipment('Sobrevivente', 'adult');
  agent.coins = 10;
  recordCoinDelta('lifecycle_spawn', 10);
  agent.needs = { hunger: 26, energy: 78, health: 92 };
  agent.action = 'wandering';
  agent.actionLabel = actionLabel;
  agent.facing = x <= village.centerX ? 1 : -1;
  agent.targetPos = { x: village.centerX, y: village.centerY };
  agent.thought = 'Espero encontrar abrigo neste vale.';
  agent.bag = createDefaultBag();
  agent.bag.travelRations = 2;
  agent.maxHp = computeAgentMaxHp(agent);
  agent.hp = Math.round(agent.maxHp * 0.92);
  agent.diary = [];
  addDiaryEntry(agent, world.time, 'Chegou de terras distantes em busca de refúgio.', 'birth');
  return agent;
}

/**
 * Queda de Meteoro: cria veio temporário de Minério Arcano (`ore_vein_arcane`) por ~6 dias.
 */
export function triggerMeteorFallEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter
): ResourceNode | null {
  const activeMeteors = world.resources.filter((r) => r.isTemporaryMeteor && r.amount > 0);
  if (activeMeteors.length >= 2) return null;

  const villages = world.villages ?? [];
  const anchorVillage =
    villages.length > 1 ? villages[Math.floor(rng() * villages.length)] : villages[0];
  const spot = findPeripheralDryPoint(world, rng, 650, 1550, anchorVillage);
  if (!spot) return null;

  const node: ResourceNode = {
    id: `res_${world.nextId++}`,
    kind: 'ore_vein_arcane',
    variant: 'arcane',
    x: spot.x,
    y: spot.y,
    scale: 1.05,
    flipX: rng() > 0.5 ? 1 : -1,
    amount: 4,
    maxAmount: 4,
    regenTimer: 0,
    expiresDay: world.time.totalDays + 6,
    isTemporaryMeteor: true,
    swayOffset: rng() * Math.PI * 2,
    hitFlash: 0,
    treeStage: 'adult',
    fallProgress: 0,
    fallDirection: 1,
    growthProgress: 1,
    shakeTimer: 0,
  };
  world.resources.push(node);
  markResourceSpatialIndexDirty(world.resources);
  world.lastWorldEventDay = world.time.totalDays;

  pushVisualEffectCue(world, { kind: 'storm_bolt', x: spot.x, y: spot.y });
  pushVisualEffectCue(world, { kind: 'mastery_glow', x: spot.x, y: spot.y - 16 });
  withBackstageCause(
    'events',
    'meteor_fall',
    {
      targetId: node.id,
      time: world.time,
      summary: 'Queda de meteoro com veio de Cristal Arcano',
      data: { x: spot.x, y: spot.y, amount: node.amount },
    },
    () => {
      emitEvent?.(
        'discovery',
        'Um meteoro luminoso caiu além da clareira, expondo um veio temporário de Cristal Arcano!',
        { x: spot.x, y: spot.y }
      );
    }
  );
  return node;
}

/**
 * Viajante Perdido: gera um sobrevivente na borda caminhando até a vila.
 */
export function triggerLostTravelerEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter
): Agent | null {
  const villages = world.villages ?? [];
  if (villages.length === 0) return null;
  const defaultVillageId = villages[0].id;
  const eligibleVillages = villages.filter((v) => {
    const count = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        (a.villageId || defaultVillageId) === v.id
    ).length;
    return count < 18;
  });
  if (eligibleVillages.length === 0) return null;

  const targetVillage =
    eligibleVillages.length === 1
      ? eligibleVillages[0]
      : eligibleVillages[Math.floor(rng() * eligibleVillages.length)];

  const spot = findPeripheralDryPoint(world, rng, 640, 1180, targetVillage);
  if (!spot) return null;

  const traveler = createArrivingSurvivor(
    world,
    spot.x,
    spot.y,
    rng,
    undefined,
    'Viajante perdido',
    targetVillage
  );
  world.agents.push(traveler);
  world.lastWorldEventDay = world.time.totalDays;
  withBackstageCause(
    'events',
    'lost_traveler_arrived',
    {
      actorId: traveler.id,
      villageId: targetVillage.id,
      time: world.time,
      summary: `Viajante perdido ${traveler.name} chegou a ${targetVillage.name}`,
    },
    () => {
      emitEvent?.(
        'settlement',
        `Um viajante perdido chamado ${traveler.name} avistou a fumaça de ${targetVillage.name} e pediu abrigo.`,
        { agentId: traveler.id, x: traveler.x, y: traveler.y }
      );
    }
  );
  return traveler;
}

/**
 * Imigração de Salvação: protege cada vila contra extinção quando há poucos adultos ou 0 casais férteis.
 */
export function trySalvationImmigration(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter
): Agent[] {
  if (world.startingMode === 'genesis') return [];
  if (world.time.totalDays < 8) return [];
  const villages = world.villages ?? [];
  if (villages.length === 0) return [];
  const defaultVillageId = villages[0].id;
  const allArrived: Agent[] = [];

  for (const village of villages) {
    const lastDay =
      villages.length === 1
        ? (world.lastSalvationImmigrationDay ?? 0)
        : (village.lastSalvationImmigrationDay ??
          (village.id === defaultVillageId ? world.lastSalvationImmigrationDay : undefined) ??
          0);
    if (world.time.totalDays - lastDay < 8) continue;

    const humans = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        !a.isUnsettled &&
        (a.villageId || defaultVillageId) === village.id
    );
    if (villages.length > 1 && humans.length === 0) continue;
    const aliveAdults = humans.filter((h) => h.lifeStage === 'adult').length;
    const fertileCouples = humans.filter((h) => {
      if (!h.partnerId || h.lifeStage !== 'adult') return false;
      const p = humans.find((x) => x.id === h.partnerId);
      return Boolean(p && p.lifeStage === 'adult' && p.gender !== h.gender);
    }).length;

    const needsSalvation = aliveAdults <= 3 || (fertileCouples === 0 && humans.length < 10);
    if (!needsSalvation) continue;

    const males = humans.filter((h) => h.lifeStage === 'adult' && h.gender === 'male').length;
    const females = humans.filter((h) => h.lifeStage === 'adult' && h.gender === 'female').length;
    const preferredGender: 'male' | 'female' = males <= females ? 'male' : 'female';

    const count = aliveAdults <= 3 ? 2 : 1;
    const arrived: Agent[] = [];
    for (let i = 0; i < count; i++) {
      const spot = findPeripheralDryPoint(world, rng, 460, 740, village);
      if (!spot) continue;
      const gender: 'male' | 'female' =
        i === 0 ? preferredGender : preferredGender === 'male' ? 'female' : 'male';
      const newcomer = createArrivingSurvivor(
        world,
        spot.x,
        spot.y,
        rng,
        gender,
        'Imigrante de salvação',
        village
      );
      world.agents.push(newcomer);
      arrived.push(newcomer);
    }

    if (arrived.length > 0) {
      village.lastSalvationImmigrationDay = world.time.totalDays;
      if (village.id === defaultVillageId || villages.length === 1) {
        world.lastSalvationImmigrationDay = world.time.totalDays;
      }
      allArrived.push(...arrived);
      withBackstageCause(
        'events',
        'salvation_immigration',
        {
          actorId: arrived[0].id,
          villageId: village.id,
          time: world.time,
          summary: `Imigração de salvação em ${village.name}: ${arrived.map((a) => a.name).join(', ')}`,
          data: { count: arrived.length, names: arrived.map((a) => a.name) },
        },
        () => {
          emitEvent?.(
            'settlement',
            `Sobreviventes errantes (${arrived.map((a) => a.name).join(' e ')}) se juntaram a ${village.name} em momento crítico!`,
            { agentId: arrived[0].id, x: arrived[0].x, y: arrived[0].y }
          );
        }
      );
    }
  }

  return allArrived;
}

/**
 * Gera esporadicamente uma errante adulta perto da borda para permitir captura pelo cativeiro goblin
 * em qualquer vila/raça próxima sem esvaziar o núcleo de trabalhadores da vila.
 */
export function maybeSpawnStrayPeripheralWomanForCamp(
  world: WorldState,
  rng: () => number
): Agent | null {
  if (world.time.totalDays < 10) return null;
  if (world.time.totalDays - (world.lastStrayHumanDay ?? -999) < 8) return null;

  const activeCamp = (world.goblinCamps ?? []).find(
    (c) =>
      c.state === 'active' &&
      !world.structures.some(
        (s) => s.kind === 'goblin_cage' && s.villageId === c.id && Boolean(s.captiveAgentId)
      )
  );
  if (!activeCamp) return null;

  const nearestVillage =
    getAgentVillage(world, { x: activeCamp.centerX, y: activeCamp.centerY }) ?? world.villages[0];
  if (!nearestVillage) return null;
  const defaultVillageId = world.villages[0]?.id;
  const aliveHumans = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      (a.villageId || defaultVillageId) === nearestVillage.id
  ).length;
  if (aliveHumans >= 18) return null;

  const angle = rng() * Math.PI * 2;
  const dist = 140 + rng() * 70;
  const x = Math.round(
    Math.max(180, Math.min(world.map.width - 180, activeCamp.centerX + Math.cos(angle) * dist))
  );
  const y = Math.round(
    Math.max(
      MOUNTAIN_BAND_Y + 120,
      Math.min(world.map.height - 180, activeCamp.centerY + Math.sin(angle) * dist * 0.8)
    )
  );
  if (isPointInWater(x, y, world.map, 40) || isPointInAnyVillageChunk(world, x, y, 40)) return null;

  const wanderer = createArrivingSurvivor(
    world,
    x,
    y,
    rng,
    'female',
    'Viajante da fronteira',
    nearestVillage
  );
  wanderer.targetPos = { x: nearestVillage.centerX, y: nearestVillage.centerY };
  world.agents.push(wanderer);
  world.lastStrayHumanDay = world.time.totalDays;
  return wanderer;
}

/**
 * Passo 6A.2 — Evento Positivo: Estação Farta / Migração de Caça (`bountiful_season`).
 * Favorecido pelo narrador `serene`; acelera hortas (+45%) e traz fauna amigável ao vale.
 */
export function triggerBountifulSeasonEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter,
  _options?: { force?: boolean }
): ActiveWorldEventState | null {
  const villages = world.villages ?? [];
  const village = villages[0];
  if (!village) return null;

  const evt: ActiveWorldEventState = {
    kind: 'bountiful_season',
    expiresDay: world.time.totalDays + 4,
  };
  world.activeWorldEvent = evt;

  // Migração amigável de cervos/coelhos distribuídos por todas as vilas vivas do vale
  const targetVillages = villages;
  const spawnCount =
    targetVillages.length > 1
      ? Math.min(targetVillages.length * 2, 8)
      : 2 + (rng() > 0.5 ? 1 : 0);
  for (let i = 0; i < spawnCount; i++) {
    const anchorV = targetVillages[i % targetVillages.length];
    const angle = rng() * Math.PI * 2;
    const dist = 260 + rng() * 340;
    const x = Math.max(140, Math.min(world.map.width - 140, anchorV.centerX + Math.cos(angle) * dist));
    const y = Math.max(
      MOUNTAIN_BAND_Y + 100,
      Math.min(world.map.height - 140, anchorV.centerY + Math.sin(angle) * dist * 0.78)
    );
    if (isPointInWater(x, y, world.map, 45)) continue;
    const species: 'deer' | 'rabbit' = i % 2 === 0 ? 'deer' : 'rabbit';
    const maxHealth = species === 'deer' ? 20 : 7;
    world.animals.push({
      id: `ani_${world.nextId++}`,
      species,
      x,
      y,
      vx: 0,
      vy: 0,
      facing: rng() > 0.5 ? 1 : -1,
      walkPhase: 0,
      state: 'grazing',
      stateTimer: 2,
      targetPos: null,
      health: maxHealth,
      maxHealth,
      armorClass: getAnimalCombatProfile(species).armorClass,
      combatCooldown: 0,
      aggroTargetId: null,
      chargeTimer: 0,
      hasAntlers: species === 'deer' && rng() > 0.4,
      scale: species === 'rabbit' ? 0.95 : 1.0,
      coatColor: species === 'rabbit' ? '#C29A70' : '#AE7549',
      fadeTimer: 0,
    });
  }

  const eventAnchor =
    villages.length > 1 ? villages[Math.floor(rng() * villages.length)] : village;
  withBackstageCause(
    'events',
    'bountiful_season',
    {
      villageId: eventAnchor.id,
      time: world.time,
      summary: `Estação Farta iniciada (${spawnCount} animais migraram)`,
      data: { spawnCount, expiresDay: evt.expiresDay },
    },
    () => {
      emitEvent?.(
        'season',
        'Estação Farta! Rebanhos de cervos migraram para o vale e as lavouras crescem com vigor extra.',
        { x: eventAnchor.centerX, y: eventAnchor.centerY }
      );
    }
  );
  return evt;
}

/**
 * Passo 6A.2 — Crise Sazonal: Praga na Lavoura (`crop_blight`).
 * Respeita proteção inicial (Dias 1–7 / <= 6 humanos) e `globalCrisisCooldownUntilDay`.
 */
export function triggerCropBlightEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter,
  options?: { force?: boolean }
): ActiveWorldEventState | null {
  if (!options?.force && !canStartMajorCrisis(world)) return null;
  const village = world.villages[0];
  if (!village) return null;

  const evt: ActiveWorldEventState = {
    kind: 'crop_blight',
    expiresDay: world.time.totalDays + 3,
  };
  world.activeWorldEvent = evt;
  markMajorCrisisTriggered(world, rng);

  let firstAffectedPlot: (typeof world.farmPlots)[number] | null = null;
  for (let i = 0; i < world.farmPlots.length; i++) {
    const plot = world.farmPlots[i];
    if (plot.stage === 'empty') continue;
    if (!firstAffectedPlot) firstAffectedPlot = plot;
    plot.growth = Math.max(8, Math.round(plot.growth * 0.65));
    plot.tended = Math.max(5, Math.round(plot.tended * 0.6));
    if (plot.growth < 45) plot.stage = 'planted';
    else if (plot.growth < 100) plot.stage = 'growing';
  }
  const blightVillage =
    (firstAffectedPlot
      ? world.villages.find((v) => v.id === firstAffectedPlot!.villageId) ??
        getAgentVillage(world, { x: firstAffectedPlot.x, y: firstAffectedPlot.y })
      : null) ?? village;

  withBackstageCause(
    'events',
    'crop_blight',
    {
      villageId: blightVillage.id,
      time: world.time,
      summary: 'Praga na Lavoura iniciada',
      data: { expiresDay: evt.expiresDay },
    },
    () => {
      emitEvent?.(
        'season',
        'Praga na Lavoura! Uma ferrugem atingiu os canteiros, reduzindo o crescimento das colheitas por alguns dias.',
        { x: blightVillage.centerX, y: blightVillage.centerY }
      );
    }
  );
  return evt;
}

/**
 * Passo 6A.2 — Crise Sazonal: Surto de Febre de Inverno (`winter_fever_outbreak`).
 * Conectado diretamente à Botica (`herbalist_hut`) e ao sistema de medicina natural.
 */
export function triggerWinterFeverOutbreakEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter,
  options?: { force?: boolean }
): ActiveWorldEventState | null {
  if (!options?.force && !canStartMajorCrisis(world)) return null;
  const village = world.villages[0];
  if (!village) return null;

  const healthyAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth' &&
      !a.condition &&
      !a.unconscious &&
      !a.inDungeonId &&
      !a.captiveInStructureId
  );
  if (healthyAdults.length === 0) {
    return null;
  }
  // Embaralhamento determinístico para distribuir o surto entre vilas e raças sem viciar em `villages[0]`
  for (let i = healthyAdults.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    const tmp = healthyAdults[i];
    healthyAdults[i] = healthyAdults[j];
    healthyAdults[j] = tmp;
  }

  const infectCount = Math.min(2, Math.max(1, Math.floor(healthyAdults.length * 0.2)));
  let infected = 0;
  let firstVictim: (typeof healthyAdults)[number] | null = null;
  for (let i = 0; i < healthyAdults.length && infected < infectCount; i++) {
    const victim = healthyAdults[i];
    if (!firstVictim) firstVictim = victim;
    victim.condition = {
      kind: 'winter_fever',
      severity: 52,
      daysLeft: 3,
    };
    addMoodMemory(victim, 'injured', world.time.totalDays, {
      label: 'Febre de Inverno',
      delta: -10,
      durationDays: 3,
    });
    infected++;
  }
  if (infected === 0) {
    return null;
  }

  const evt: ActiveWorldEventState = {
    kind: 'winter_fever_outbreak',
    expiresDay: world.time.totalDays + 4,
  };
  world.activeWorldEvent = evt;
  markMajorCrisisTriggered(world, rng);

  const outbreakVillage =
    (firstVictim ? getAgentVillage(world, firstVictim) : null) ?? village;

  withBackstageCause(
    'events',
    'winter_fever_outbreak',
    {
      villageId: outbreakVillage.id,
      time: world.time,
      summary: `Surto de Febre de Inverno (${infected} infectados)`,
      data: { infected, expiresDay: evt.expiresDay },
    },
    () => {
      emitEvent?.(
        'season',
        'Surto de Febre de Inverno! O frio rigoroso espalhou febre pelo vale — os remédios da Botica serão vitais.',
        { x: outbreakVillage.centerX, y: outbreakVillage.centerY }
      );
    }
  );
  return evt;
}

/**
 * Passo 6A.2 — Crise Noturna: Lua de Sangue (`blood_moon`).
 * Amplia agressividade dos monstros e risco noturno, com atmosfera carmesim leve no Canvas.
 */
export function triggerBloodMoonEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter,
  options?: { force?: boolean }
): ActiveWorldEventState | null {
  if (!options?.force && !getWorldRules(world).worldBossEventsEnabled) return null;
  if (!options?.force && !canStartMajorCrisis(world)) return null;
  const villages = world.villages ?? [];
  const village =
    villages.length > 1
      ? villages[Math.floor(rng() * villages.length)]
      : villages[0];
  if (!village) return null;

  const evt: ActiveWorldEventState = {
    kind: 'blood_moon',
    expiresDay: world.time.totalDays + 2,
  };
  world.activeWorldEvent = evt;
  markMajorCrisisTriggered(world, rng);

  withBackstageCause(
    'events',
    'blood_moon',
    {
      villageId: village.id,
      time: world.time,
      summary: 'Lua de Sangue iniciada',
      data: { expiresDay: evt.expiresDay },
    },
    () => {
      emitEvent?.(
        'monster',
        'Lua de Sangue! Um brilho carmesim desperta a fúria das criaturas selvagens na escuridão.',
        { x: village.centerX, y: village.centerY }
      );
    }
  );
  return evt;
}

/**
 * Avalia diariamente expiração e disparo orgânico dos Eventos Pt.2 integrados aos perfis de Narrador.
 */
export function maybeTriggerWorldEventPt2(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter
): ActiveWorldEventState | null {
  if (world.activeWorldEvent && world.time.totalDays >= world.activeWorldEvent.expiresDay) {
    world.activeWorldEvent = null;
  }

  if (world.time.totalDays < 8) return null;

  const storyteller = getStorytellerId(world);
  if (world.activeWorldEvent && storyteller !== 'chaos') {
    return null;
  }

  const posMult = getPositiveEventProbabilityMultiplier(world);
  const crisisMult = getCrisisProbabilityMultiplier(world);

  // Sereno favorece fortemente Estação Farta; Clássico equilibra; Caos rola ambos com alta frequência
  const positiveChance = Math.min(0.32, (storyteller === 'serene' ? 0.14 : 0.08) * posMult);
  const crisisChance = Math.min(0.28, (storyteller === 'serene' ? 0.05 : 0.09) * crisisMult);

  const roll = rng();
  if (roll < positiveChance) {
    return triggerBountifulSeasonEvent(world, rng, emitEvent);
  }

  if (roll < positiveChance + crisisChance && canStartMajorCrisis(world)) {
    const bossEventsEnabled = getWorldRules(world).worldBossEventsEnabled;
    const crisisRoll = rng();
    if (world.time.season === 'Inverno') {
      return !bossEventsEnabled || crisisRoll < 0.6
        ? triggerWinterFeverOutbreakEvent(world, rng, emitEvent)
        : triggerBloodMoonEvent(world, rng, emitEvent);
    }
    if (world.farmPlots.length > 0 && (!bossEventsEnabled || crisisRoll < 0.48)) {
      return triggerCropBlightEvent(world, rng, emitEvent);
    }
    return bossEventsEnabled ? triggerBloodMoonEvent(world, rng, emitEvent) : null;
  }

  return null;
}

export function updateWorldEventsDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter
): void {
  // 1. Limpa veios temporários de meteoro expirados ou exauridos
  for (let i = world.resources.length - 1; i >= 0; i--) {
    const r = world.resources[i];
    if (!r.isTemporaryMeteor) continue;
    if (
      r.amount <= 0 ||
      (typeof r.expiresDay === 'number' && world.time.totalDays >= r.expiresDay)
    ) {
      world.resources.splice(i, 1);
      markResourceSpatialIndexDirty(world.resources);
    }
  }

  // 2. Imigração de salvação (com travas de dia >= 8 e população baixa / 0 casais)
  trySalvationImmigration(world, rng, emitEvent);

  // 3. Eventos aleatórios do mundo (somente após Dia 10 e abrigo construído)
  if (world.time.totalDays >= 10 && world.discoveries.shelter) {
    const daysSinceLast = world.time.totalDays - (world.lastWorldEventDay ?? 0);
    if (daysSinceLast >= 10) {
      const posMult = getPositiveEventProbabilityMultiplier(world);
      const meteorThreshold = Math.min(0.28, 0.14 * posMult);
      const travelerThreshold = Math.min(0.46, meteorThreshold + 0.11 * posMult);
      const roll = rng();
      if (roll < meteorThreshold) {
        triggerMeteorFallEvent(world, rng, emitEvent);
      } else if (roll < travelerThreshold) {
        triggerLostTravelerEvent(world, rng, emitEvent);
      }
    }
  }

  // 4. Eventos Pt.2 integrados aos perfis de Narrador e cooldown global de crises
  maybeTriggerWorldEventPt2(world, rng, emitEvent);

  // 5. Errante esporádica próxima a acampamento goblin ativo sem cativa
  const rules = getWorldRules(world);
  if (rules.goblinsEnabled && rules.captivityEnabled && rng() < 0.38) {
    maybeSpawnStrayPeripheralWomanForCamp(world, rng);
  }
}

/**
 * Evento mundial "Caravana Emboscada" (Passo 7A), controlado pelo Narrador/cooldown global.
 * Usa patrulha real de Bandidos ou Goblins antes do fallback T1–T2 (nunca T3/Chefe).
 */
export function triggerCaravanAmbushEvent(
  world: WorldState,
  rng: () => number,
  emitEvent?: WorldEventEmitter,
  force = false
): { triggered: boolean; ambusherCount: number; escortQuestId?: string } {
  const caravan = world.merchantCaravan;
  if (!caravan || caravan.travelerAlive === false) {
    return { triggered: false, ambusherCount: 0 };
  }
  if (!force) {
    if (!canStartMajorCrisis(world)) return { triggered: false, ambusherCount: 0 };
    if (world.time.totalDays - (world.lastCaravanAmbushEventDay ?? -999) < 8) {
      return { triggered: false, ambusherCount: 0 };
    }
  }
  const result = tryTriggerCaravanAmbush(world, rng, emitEvent, force);
  if (result.triggered) {
    world.lastCaravanAmbushEventDay = world.time.totalDays;
    markMajorCrisisTriggered(world, rng);
  }
  return result;
}
