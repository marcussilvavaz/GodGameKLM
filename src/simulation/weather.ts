import type {
  Agent,
  NaturalWeatherKind,
  NaturalWeatherState,
  WorldEventType,
  WorldEventTarget,
  WorldState,
} from '../types/world';
import {
  canStartMajorCrisis,
  getCrisisProbabilityMultiplier,
  markMajorCrisisTriggered,
} from './storytellers';
import { getWorldRules } from './worldRules';
import { withBackstageCause } from './backstageHistory';

export const NATURAL_WEATHER_MIN_DAY = 8;
export const NATURAL_WEATHER_MIN_HUMANS = 7;
export const NATURAL_WEATHER_COOLDOWN_DAYS = 10;

export const NATURAL_WEATHER_DURATIONS: Record<NaturalWeatherKind, number> = {
  severe_storm: 45,
  passing_hurricane: 36,
  heatwave_drought: 60,
};

export type WeatherEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

/**
 * Avalia diariamente se um evento climático extremo natural deve se manifestar.
 * Respeita a proteção do Ano 1 (dias 1-7) e proteção para populações <= 6.
 */
export function updateNaturalWeatherDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: WeatherEventEmitter,
  options?: { respectGlobalCrisisGate?: boolean }
): void {
  if (!getWorldRules(world).extremeWeatherEnabled) return;
  if (world.naturalWeather) return;

  const currentDay = world.time.totalDays;
  if (currentDay < NATURAL_WEATHER_MIN_DAY) return;

  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  if (aliveHumans.length < NATURAL_WEATHER_MIN_HUMANS) return;

  if (options?.respectGlobalCrisisGate && !canStartMajorCrisis(world)) {
    return;
  }

  const lastDay = world.lastNaturalWeatherDay ?? -999;
  if (currentDay - lastDay < NATURAL_WEATHER_COOLDOWN_DAYS) return;

  const weatherChance = Math.min(0.45, 0.22 * getCrisisProbabilityMultiplier(world));
  if (rng() > weatherChance) return;

  const season = world.time.season;
  let kind: NaturalWeatherKind;

  if (season === 'Inverno') {
    kind = 'severe_storm';
  } else if (season === 'Verão') {
    kind = rng() < 0.65 ? 'heatwave_drought' : 'severe_storm';
  } else if (season === 'Outono') {
    kind = rng() < 0.6 ? 'passing_hurricane' : 'severe_storm';
  } else {
    // Primavera
    kind = rng() < 0.7 ? 'severe_storm' : 'passing_hurricane';
  }

  const durationSeconds = NATURAL_WEATHER_DURATIONS[kind];
  world.naturalWeather = {
    kind,
    remainingSeconds: durationSeconds,
    durationSeconds,
    intensity: 1.0,
    startedDay: currentDay,
  };
  world.lastNaturalWeatherDay = currentDay;
  if (options?.respectGlobalCrisisGate) {
    markMajorCrisisTriggered(world, rng);
  }

  const village =
    world.villages.length > 0
      ? world.villages[Math.floor(rng() * world.villages.length)]
      : undefined;
  const target = village ? { x: village.centerX, y: village.centerY } : undefined;

  let msg = '';
  if (kind === 'severe_storm') {
    msg =
      season === 'Inverno'
        ? 'Uma nevasca severa assola o vale! Ventos gelados e trovões forçam os habitantes a buscarem abrigo.'
        : 'Uma tempestade violenta atinge o vale! Rajadas de vento e relâmpagos reduzem a velocidade ao ar livre.';
  } else if (kind === 'passing_hurricane') {
    msg = 'Um furacão passageiro atinge as colinas do vale com ventos uivantes! O movimento externo fica perigoso.';
  } else {
    msg = 'Uma intensa onda de calor e seca castiga a região! As plantações ressecam rápido e o poço d’água se torna vital.';
  }

  withBackstageCause(
    'weather',
    'natural_weather_started',
    {
      villageId: village?.id,
      summary: `Clima severo iniciado: ${kind}`,
      data: { kind, durationSeconds, season },
      time: world.time,
    },
    () => {
      emitEvent?.('weather', msg, target);
    }
  );
}

/**
 * Atualiza o temporizador e efeitos contínuos de clima natural a cada frame.
 */
export function stepNaturalWeather(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent?: WeatherEventEmitter
): void {
  if (!world.naturalWeather) return;

  world.naturalWeather.remainingSeconds -= simDt;

  // Efeitos pontuais de som e raios para tempestades
  if (
    world.naturalWeather.kind === 'severe_storm' ||
    world.naturalWeather.kind === 'passing_hurricane'
  ) {
    if (rng() < 0.04 * simDt * 10) {
      const village =
        world.villages.length > 0
          ? world.villages[Math.floor(rng() * world.villages.length)]
          : undefined;
      const cx = village ? village.centerX : world.map.width * 0.5;
      const cy = village ? village.centerY : world.map.height * 0.5;
      const rx = cx + (rng() - 0.5) * 600;
      const ry = cy + (rng() - 0.5) * 500;

      if (!world.pendingSounds.includes('storm')) {
        world.pendingSounds.push('storm');
      }
      if (world.pendingEffects.length < 8) {
        world.pendingEffects.push({
          kind: 'storm_bolt',
          x: rx,
          y: ry,
          color: '#E0F2FE',
        });
      }
    }
  }

  if (world.naturalWeather.remainingSeconds <= 0) {
    const expiredKind = world.naturalWeather.kind;
    world.naturalWeather = null;

    const village =
      world.villages.length > 0
        ? world.villages[Math.floor(rng() * world.villages.length)]
        : undefined;
    const target = village ? { x: village.centerX, y: village.centerY } : undefined;
    const msg =
      expiredKind === 'heatwave_drought'
        ? 'A onda de calor se dissipa e ventos amenos voltam a refrescar o vale.'
        : 'A tempestade perde força e as nuvens carregadas se abrem sobre o vale.';

    emitEvent?.('weather', msg, target);
  }
}

/**
 * Retorna o multiplicador de velocidade de locomoção de um habitante sob clima.
 * Habitantes abrigados em casas ou estruturas fechadas não sofrem lentidão climática.
 */
export function getNaturalWeatherSpeedMultiplier(
  agent: Agent,
  weather?: NaturalWeatherState | null
): number {
  if (!weather || agent.isInsideHouse) return 1.0;

  switch (weather.kind) {
    case 'passing_hurricane':
      return 0.65;
    case 'severe_storm':
      return 0.76;
    case 'heatwave_drought':
      return 0.95;
    default:
      return 1.0;
  }
}
