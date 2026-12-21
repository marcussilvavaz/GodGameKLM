import type { WorldRulesConfig, WorldRulesPresetId, WorldState } from '../types/world';

export type { WorldRulesConfig, WorldRulesPresetId };

export type WorldRulesCategoryId =
  | 'villages_races'
  | 'goblins_bandits'
  | 'combat_economy'
  | 'dungeons_monsters'
  | 'weather_events';

export const DEFAULT_WORLD_RULES: Readonly<WorldRulesConfig> = {
  // 1. Vilas & Raças
  racialVillagesEnabled: true,
  racialFirstSpawnDay: 10,
  racialSpawnCooldownDays: 6,
  diplomaticGraceDays: 10,
  borderTensionMultiplier: 1,
  // 2. Goblins, Bandidos & Raptos
  goblinsEnabled: true,
  captivityEnabled: true,
  captiveMaxDays: 5,
  banditsEnabled: true,
  // 3. Combate, Proficiência & Economia
  strictClassProficiency: true,
  durabilityEnabled: true,
  forgeSpeedMultiplier: 1,
  caravanRacialItemsEnabled: true,
  lootPouchExpireDays: 3,
  // 4. Masmorras & Monstros
  portalEntryGuardsEnabled: true,
  reducedEntryChestEnabled: true,
  maxGlobalMonsters: 36,
  monsterStatMultiplier: 1,
  shortcutRankLockEnabled: true,
  dungeonRespawnDays: 12,
  // 5. Clima & Eventos Mundiais
  extremeWeatherEnabled: true,
  worldBossEventsEnabled: true,
  earlyDeathProtection: true,
  // 6. Vida no Vale (v0.29.0)
  aiChatterEnabled: true,
};

export interface WorldRulePresetDefinition {
  id: WorldRulesPresetId;
  label: string;
  subtitle: string;
  rules: WorldRulesConfig;
}

export const WORLD_RULES_PRESETS: Record<WorldRulesPresetId, WorldRulePresetDefinition> = {
  default: {
    id: 'default',
    label: 'Padrão',
    subtitle: 'Equilíbrio oficial do vale',
    rules: { ...DEFAULT_WORLD_RULES },
  },
  relaxed: {
    id: 'relaxed',
    label: 'Relaxado / Sandbox',
    subtitle: 'Menos ameaças, mais forja e paz',
    rules: {
      ...DEFAULT_WORLD_RULES,
      diplomaticGraceDays: 16,
      borderTensionMultiplier: 0.5,
      captivityEnabled: false,
      durabilityEnabled: false,
      forgeSpeedMultiplier: 1.5,
      lootPouchExpireDays: 5,
      maxGlobalMonsters: 24,
      monsterStatMultiplier: 0.7,
      shortcutRankLockEnabled: false,
      dungeonRespawnDays: 18,
      extremeWeatherEnabled: false,
      worldBossEventsEnabled: false,
      earlyDeathProtection: true,
    },
  },
  survival: {
    id: 'survival',
    label: 'Sobrevivência / Difícil',
    subtitle: 'Fronteira hostil e masmorras letais',
    rules: {
      ...DEFAULT_WORLD_RULES,
      diplomaticGraceDays: 4,
      borderTensionMultiplier: 1.5,
      captiveMaxDays: 3,
      forgeSpeedMultiplier: 0.75,
      lootPouchExpireDays: 2,
      maxGlobalMonsters: 48,
      monsterStatMultiplier: 1.3,
      dungeonRespawnDays: 8,
      extremeWeatherEnabled: true,
      worldBossEventsEnabled: true,
      earlyDeathProtection: false,
    },
  },
};

export type WorldRuleFieldDescriptor =
  | {
      key: keyof WorldRulesConfig;
      kind: 'boolean';
      label: string;
      description: string;
    }
  | {
      key: keyof WorldRulesConfig;
      kind: 'number';
      label: string;
      description: string;
      min: number;
      max: number;
      step: number;
      unit?: string;
    };

export interface WorldRulesSectionMeta {
  id: WorldRulesCategoryId;
  title: string;
  subtitle: string;
  fields: WorldRuleFieldDescriptor[];
}

export const WORLD_RULES_SECTIONS: WorldRulesSectionMeta[] = [
  {
    id: 'villages_races',
    title: 'Vilas & Raças',
    subtitle: 'Assentamentos raciais e diplomacia',
    fields: [
      {
        key: 'racialVillagesEnabled',
        kind: 'boolean',
        label: 'Vilas Raciais Periféricas',
        description: 'Permite fundação orgânica de Elfos, Anões e Orcs.',
      },
      {
        key: 'racialFirstSpawnDay',
        kind: 'number',
        label: 'Primeiro Dia Racial',
        description: 'Dia mínimo para surgimento da primeira vila não-humana.',
        min: 6,
        max: 60,
        step: 1,
        unit: 'd',
      },
      {
        key: 'racialSpawnCooldownDays',
        kind: 'number',
        label: 'Intervalo entre Vilas Raciais',
        description: 'Dias mínimos entre novas fundações raciais.',
        min: 4,
        max: 20,
        step: 1,
        unit: 'd',
      },
      {
        key: 'diplomaticGraceDays',
        kind: 'number',
        label: 'Carência Diplomática Inicial',
        description: 'Dias de proteção contra declaração de guerra após fundação.',
        min: 0,
        max: 20,
        step: 1,
        unit: 'd',
      },
      {
        key: 'borderTensionMultiplier',
        kind: 'number',
        label: 'Tensão de Fronteira',
        description: 'Multiplicador de desgaste de confiança por chunks vizinhos.',
        min: 0,
        max: 2,
        step: 0.25,
        unit: 'x',
      },
    ],
  },
  {
    id: 'goblins_bandits',
    title: 'Goblins, Bandidos & Raptos',
    subtitle: 'Ameaças tribais, saques e cativeiro',
    fields: [
      {
        key: 'goblinsEnabled',
        kind: 'boolean',
        label: 'Acampamentos & Raids Goblins',
        description: 'Ativa patrulhas, saques e expansão tribal goblin.',
      },
      {
        key: 'captivityEnabled',
        kind: 'boolean',
        label: 'Cativeiro em Jaulas',
        description: 'Goblins podem capturar sobreviventes derrubados.',
      },
      {
        key: 'captiveMaxDays',
        kind: 'number',
        label: 'Prazo de Resgate do Cativo',
        description: 'Dias antes de o prisioneiro sucumbir sem resgate.',
        min: 3,
        max: 10,
        step: 1,
        unit: 'd',
      },
      {
        key: 'banditsEnabled',
        kind: 'boolean',
        label: 'Bando de Salteadores',
        description: 'Ativa acampamentos de bandidos e emboscadas à caravana.',
      },
    ],
  },
  {
    id: 'combat_economy',
    title: 'Combate, Proficiência & Economia',
    subtitle: 'Equipamentos D&D, forja e saques',
    fields: [
      {
        key: 'strictClassProficiency',
        kind: 'boolean',
        label: 'Proficiência Estrita D&D',
        description: 'Restringe armas, escudos e armaduras por classe da Guilda.',
      },
      {
        key: 'durabilityEnabled',
        kind: 'boolean',
        label: 'Desgaste de Durabilidade',
        description: 'Armas, armaduras e escudos desgastam em combate.',
      },
      {
        key: 'forgeSpeedMultiplier',
        kind: 'number',
        label: 'Velocidade da Forja',
        description: 'Multiplicador do ritmo de produção do ferreiro.',
        min: 0.5,
        max: 2,
        step: 0.25,
        unit: 'x',
      },
      {
        key: 'caravanRacialItemsEnabled',
        kind: 'boolean',
        label: 'Itens Raciais na Caravana',
        description: 'Habilita oferta de equipamentos raciais pelo mercador.',
      },
      {
        key: 'lootPouchExpireDays',
        kind: 'number',
        label: 'Validade dos Saquinhos',
        description: 'Dias antes de saquinhos comuns expirarem no chão.',
        min: 1,
        max: 7,
        step: 1,
        unit: 'd',
      },
    ],
  },
  {
    id: 'dungeons_monsters',
    title: 'Masmorras & Monstros',
    subtitle: 'Bestiário, portais e escala de poder',
    fields: [
      {
        key: 'portalEntryGuardsEnabled',
        kind: 'boolean',
        label: 'Guardas na Entrada de Portais',
        description: 'Permite sentinelas T1/T2 guardando a entrada das masmorras.',
      },
      {
        key: 'reducedEntryChestEnabled',
        kind: 'boolean',
        label: 'Baú Reduzido na Entrada',
        description: 'Equilibra o saque externo perto das entradas de portais.',
      },
      {
        key: 'maxGlobalMonsters',
        kind: 'number',
        label: 'Teto Global de Monstros',
        description: 'Limite máximo simultâneo de monstros na superfície.',
        min: 20,
        max: 64,
        step: 4,
      },
      {
        key: 'monsterStatMultiplier',
        kind: 'number',
        label: 'Força dos Monstros',
        description: 'Multiplicador de HP e poder de ataque das criaturas.',
        min: 0.5,
        max: 2,
        step: 0.1,
        unit: 'x',
      },
      {
        key: 'shortcutRankLockEnabled',
        kind: 'boolean',
        label: 'Trava de Rank para Atalhos',
        description: 'Exige Rank da Guilda compatível para descer via atalhos.',
      },
      {
        key: 'dungeonRespawnDays',
        kind: 'number',
        label: 'Respawn de Covis',
        description: 'Dias médios para repovoamento de covis na superfície.',
        min: 5,
        max: 30,
        step: 1,
        unit: 'd',
      },
    ],
  },
  {
    id: 'weather_events',
    title: 'Clima & Eventos Mundiais',
    subtitle: 'Tempestades, chefes e proteção inicial',
    fields: [
      {
        key: 'extremeWeatherEnabled',
        kind: 'boolean',
        label: 'Clima Extremo Natural',
        description: 'Tempestades severas, furacões e ondas de calor.',
      },
      {
        key: 'worldBossEventsEnabled',
        kind: 'boolean',
        label: 'Eventos de Chefe & Lua de Sangue',
        description: 'Permite Fenda do Lich e noites de Lua de Sangue.',
      },
      {
        key: 'earlyDeathProtection',
        kind: 'boolean',
        label: 'Proteção de População Baixa',
        description: 'Evita letalidade precoce quando há <= 6 sobreviventes.',
      },
      {
        key: 'aiChatterEnabled',
        kind: 'boolean',
        label: 'Falas Vivas com IA',
        description: 'Enriquece diálogos e fofocas via proxy IA (usa templates offline se desligado).',
      },
    ],
  },
];

function clampRuleNumber(value: unknown, min: number, max: number, step: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const clamped = Math.max(min, Math.min(max, value));
  const snapped = Math.round(clamped / step) * step;
  return Number(snapped.toFixed(2));
}

export function sanitizePartialWorldRules(raw: unknown): Partial<WorldRulesConfig> {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const obj = raw as Record<string, unknown>;
  const full = sanitizeWorldRulesConfig(obj);
  return extractCustomWorldRulesDiff(full);
}

export function sanitizeWorldRulesConfig(raw: unknown): WorldRulesConfig {
  const obj = raw && typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : {};
  const d = DEFAULT_WORLD_RULES;
  return {
    racialVillagesEnabled:
      typeof obj.racialVillagesEnabled === 'boolean' ? obj.racialVillagesEnabled : d.racialVillagesEnabled,
    racialFirstSpawnDay: clampRuleNumber(obj.racialFirstSpawnDay, 6, 60, 1, d.racialFirstSpawnDay),
    racialSpawnCooldownDays: clampRuleNumber(obj.racialSpawnCooldownDays, 4, 20, 1, d.racialSpawnCooldownDays),
    diplomaticGraceDays: clampRuleNumber(obj.diplomaticGraceDays, 0, 20, 1, d.diplomaticGraceDays),
    borderTensionMultiplier: clampRuleNumber(obj.borderTensionMultiplier, 0, 2, 0.25, d.borderTensionMultiplier),
    goblinsEnabled: typeof obj.goblinsEnabled === 'boolean' ? obj.goblinsEnabled : d.goblinsEnabled,
    captivityEnabled: typeof obj.captivityEnabled === 'boolean' ? obj.captivityEnabled : d.captivityEnabled,
    captiveMaxDays: clampRuleNumber(obj.captiveMaxDays, 3, 10, 1, d.captiveMaxDays),
    banditsEnabled: typeof obj.banditsEnabled === 'boolean' ? obj.banditsEnabled : d.banditsEnabled,
    strictClassProficiency:
      typeof obj.strictClassProficiency === 'boolean' ? obj.strictClassProficiency : d.strictClassProficiency,
    durabilityEnabled: typeof obj.durabilityEnabled === 'boolean' ? obj.durabilityEnabled : d.durabilityEnabled,
    forgeSpeedMultiplier: clampRuleNumber(obj.forgeSpeedMultiplier, 0.5, 2, 0.25, d.forgeSpeedMultiplier),
    caravanRacialItemsEnabled:
      typeof obj.caravanRacialItemsEnabled === 'boolean'
        ? obj.caravanRacialItemsEnabled
        : d.caravanRacialItemsEnabled,
    lootPouchExpireDays: clampRuleNumber(obj.lootPouchExpireDays, 1, 7, 1, d.lootPouchExpireDays),
    portalEntryGuardsEnabled:
      typeof obj.portalEntryGuardsEnabled === 'boolean' ? obj.portalEntryGuardsEnabled : d.portalEntryGuardsEnabled,
    reducedEntryChestEnabled:
      typeof obj.reducedEntryChestEnabled === 'boolean' ? obj.reducedEntryChestEnabled : d.reducedEntryChestEnabled,
    maxGlobalMonsters: clampRuleNumber(obj.maxGlobalMonsters, 20, 64, 4, d.maxGlobalMonsters),
    monsterStatMultiplier: clampRuleNumber(obj.monsterStatMultiplier, 0.5, 2, 0.1, d.monsterStatMultiplier),
    shortcutRankLockEnabled:
      typeof obj.shortcutRankLockEnabled === 'boolean' ? obj.shortcutRankLockEnabled : d.shortcutRankLockEnabled,
    dungeonRespawnDays: clampRuleNumber(obj.dungeonRespawnDays, 5, 30, 1, d.dungeonRespawnDays),
    extremeWeatherEnabled:
      typeof obj.extremeWeatherEnabled === 'boolean' ? obj.extremeWeatherEnabled : d.extremeWeatherEnabled,
    worldBossEventsEnabled:
      typeof obj.worldBossEventsEnabled === 'boolean' ? obj.worldBossEventsEnabled : d.worldBossEventsEnabled,
    earlyDeathProtection:
      typeof obj.earlyDeathProtection === 'boolean' ? obj.earlyDeathProtection : d.earlyDeathProtection,
    aiChatterEnabled:
      typeof obj.aiChatterEnabled === 'boolean' ? obj.aiChatterEnabled : d.aiChatterEnabled,
  };
}

export function getWorldRules(world?: Pick<WorldState, 'rules'> | null): WorldRulesConfig {
  if (!world?.rules) return DEFAULT_WORLD_RULES;
  return {
    ...DEFAULT_WORLD_RULES,
    ...world.rules,
  };
}

export function extractCustomWorldRulesDiff(
  rules: Partial<WorldRulesConfig> | undefined | null
): Partial<WorldRulesConfig> {
  if (!rules) return {};
  const diff: Partial<WorldRulesConfig> = {};
  (Object.keys(DEFAULT_WORLD_RULES) as Array<keyof WorldRulesConfig>).forEach((key) => {
    const val = rules[key];
    if (val !== undefined && val !== DEFAULT_WORLD_RULES[key]) {
      (diff as Record<string, unknown>)[key] = val;
    }
  });
  return diff;
}

export function setWorldRules(world: WorldState, nextRules: Partial<WorldRulesConfig>): WorldRulesConfig {
  const sanitized = sanitizeWorldRulesConfig({ ...getWorldRules(world), ...nextRules });
  const diff = extractCustomWorldRulesDiff(sanitized);
  if (Object.keys(diff).length === 0) {
    delete world.rules;
  } else {
    world.rules = diff;
  }
  return sanitized;
}

export function applyWorldRulesPreset(world: WorldState, presetId: WorldRulesPresetId): WorldRulesConfig {
  const preset = WORLD_RULES_PRESETS[presetId] ?? WORLD_RULES_PRESETS.default;
  const diff = extractCustomWorldRulesDiff(preset.rules);
  if (Object.keys(diff).length === 0) {
    delete world.rules;
  } else {
    world.rules = diff;
  }
  return { ...preset.rules };
}

export function resetWorldRulesSection(
  world: WorldState,
  sectionId: WorldRulesCategoryId
): WorldRulesConfig {
  const section = WORLD_RULES_SECTIONS.find((s) => s.id === sectionId);
  if (!section) return getWorldRules(world);
  const current = { ...getWorldRules(world) };
  for (const field of section.fields) {
    (current as Record<string, unknown>)[field.key] = DEFAULT_WORLD_RULES[field.key];
  }
  return setWorldRules(world, current);
}

export function detectActivePreset(rules: WorldRulesConfig): WorldRulesPresetId | 'custom' {
  for (const presetId of ['default', 'relaxed', 'survival'] as const) {
    const target = WORLD_RULES_PRESETS[presetId].rules;
    const matches = (Object.keys(DEFAULT_WORLD_RULES) as Array<keyof WorldRulesConfig>).every(
      (k) => rules[k] === target[k]
    );
    if (matches) return presetId;
  }
  return 'custom';
}
