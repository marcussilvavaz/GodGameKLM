import type {
  Agent,
  Clan,
  ClanCrest,
  ClanCrestPattern,
  ClanCrestSymbol,
  ClanRelationEntry,
  ClanRelationReason,
  ClanShieldShape,
  Structure,
  Village,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { pushVisualEffectCue } from './combat';
import { createRng, isBridgeActive, isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import { addDiaryEntry, hasAcquiredTrait, hasInnateTrait, hasMagicAffinity } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { getAgentVillage, MAX_HISTORY_LINE_CHARS, pushVillageHistory } from './villages';
import { emitBackstageEvent, withBackstageCause } from './backstageHistory';
import { recordBackstageAttachment } from './backstageHistory';
import { createDailyLifeRng } from './lifeMilestones';

export const MAX_ACTIVE_CLANS = 4;
export const MAX_CLAN_HISTORY = 12;
export const CLAN_FAMILY_MIN_DAY = 4;
export const CLAN_RENOWN_MIN_DAY = 6;
export const CLAN_REBELLION_MIN_DAY = 7;
export const CLAN_REBELLION_MIN_AGE_DAYS = 3;
export const CLAN_REBELLION_MIN_MEMBERS = 4;
export const CLAN_REBELLION_COOLDOWN_DAYS = 5;

export type ClanEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget,
  crest?: ClanCrest,
  options?: { isMilestone?: boolean }
) => void;

/**
 * Paleta heráldica curada de 8 cores terrosas compatível com o cache O(1) do Paper Doll
 * (`spriteTintCache.ts`), mantendo total harmonia com a estética de livro ilustrado `#3b2f24`.
 */
export const CLAN_PALETTE: ReadonlyArray<{ main: string; accent: string }> = [
  { main: '#BA5A3D', accent: '#E8C58E' }, // Terracota terrosa
  { main: '#4A745E', accent: '#D4E0BF' }, // Verde sálvia
  { main: '#4A6992', accent: '#D0DFEC' }, // Azul linho
  { main: '#B07D35', accent: '#F2DDA8' }, // Ocre dourado
  { main: '#844B5D', accent: '#E4C7CF' }, // Vinho suave
  { main: '#68794A', accent: '#DAE2C6' }, // Musgo claro
  { main: '#9E5E47', accent: '#ECCFB9' }, // Barro queimado
  { main: '#546F84', accent: '#D4E0E8' }, // Ardósia clara
];

const CLAN_SURNAMES = [
  'do Carvalho',
  'da Clareira',
  'Brava-Chama',
  'Pedra-Alta',
  'Água-Clara',
  'Folha-Dourada',
  'Vento-Norte',
  'Lança-Firme',
  'Pinho-Forte',
  'Vale-Sereno',
  'Cervo-Branco',
  'Sol-Nascente',
  'Raiz-Funda',
  'Rio-Velho',
  'Pedra-Cinza',
  'Ramo-Livre',
];

const SHIELD_SHAPES: ClanShieldShape[] = ['heater', 'round', 'kite', 'banner'];
const CREST_PATTERNS: ClanCrestPattern[] = ['solid', 'split', 'chevron', 'cross', 'band'];
const GENERIC_SYMBOLS: ClanCrestSymbol[] = ['oak', 'flame', 'bird', 'star', 'antler', 'wheat', 'axe', 'wave'];

export function getClanById(world: Pick<WorldState, 'clans'>, clanId: string | null | undefined): Clan | null {
  if (!clanId) return null;
  return world.clans.find((c) => c.id === clanId) ?? null;
}

export function getClanRelationKey(idA: string, idB: string): string {
  return idA < idB ? `${idA}::${idB}` : `${idB}::${idA}`;
}

export const CLAN_RELATION_REASON_LABELS: Record<ClanRelationReason, string> = {
  marriage: 'Casamento',
  brawl: 'Briga',
  sabotage: 'Sabotagem',
  duel: 'Duelo',
  exile: 'Exílio',
  blood_feud: 'Rixa de sangue',
  rebellion: 'Cisão',
  coup: 'Golpe',
  rivalry: 'Rivalidade',
  peace: 'Reconciliação',
};

export function getClanRelationLabel(score: number): string {
  if (score >= 50) return 'Aliado';
  if (score >= 15) return 'Cordial';
  if (score > -15) return 'Neutro';
  if (score > -45) return 'Tenso';
  if (score > -75) return 'Rival';
  return 'Rixa de Sangue';
}

export function getClanRelationEntry(
  world: Pick<WorldState, 'clanRelations'>,
  idA: string,
  idB: string
): ClanRelationEntry | null {
  if (!idA || !idB || idA === idB || !world.clanRelations) return null;
  return world.clanRelations[getClanRelationKey(idA, idB)] ?? null;
}

export function adjustClanRelation(
  world: WorldState,
  idA: string | null | undefined,
  idB: string | null | undefined,
  delta: number,
  reason?: ClanRelationReason
): ClanRelationEntry | null {
  if (!idA || !idB || idA === idB || !Number.isFinite(delta) || delta === 0) return null;
  const clanA = getClanById(world, idA);
  const clanB = getClanById(world, idB);
  if (!clanA || !clanB || clanA.extinct || clanB.extinct) return null;

  if (!world.clanRelations) {
    world.clanRelations = {};
  }
  const key = getClanRelationKey(idA, idB);
  const prev = world.clanRelations[key]?.score ?? 0;
  const next = Math.round(Math.max(-100, Math.min(100, prev + delta)) * 10) / 10;

  if (Math.abs(next) < 0.1) {
    delete world.clanRelations[key];
    if (Object.keys(world.clanRelations).length === 0) {
      delete world.clanRelations;
    }
    return null;
  }

  const entry: ClanRelationEntry = {
    score: next,
    ...(reason
      ? { lastReason: reason, lastDay: world.time.totalDays }
      : world.clanRelations[key]?.lastReason
        ? {
            lastReason: world.clanRelations[key].lastReason,
            lastDay: world.clanRelations[key].lastDay,
          }
        : {}),
  };
  world.clanRelations[key] = entry;
  emitBackstageEvent('clans', 'clan_relation_delta', {
    actorId: idA,
    targetId: idB,
    summary: `Relação ${clanA.name} <-> ${clanB.name}: ${prev} -> ${next} (${reason ?? 'unspecified'})`,
    data: { prev, next, delta, reason: reason ?? null },
    time: world.time,
  });
  return entry;
}

export function pruneClanRelations(world: WorldState): void {
  if (!world.clanRelations) return;
  const activeIds = new Set(world.clans.filter((c) => !c.extinct).map((c) => c.id));
  for (const [key, entry] of Object.entries(world.clanRelations)) {
    const parts = key.split('::');
    if (
      parts.length !== 2 ||
      parts[0] === parts[1] ||
      !activeIds.has(parts[0]) ||
      !activeIds.has(parts[1]) ||
      !entry ||
      !Number.isFinite(entry.score) ||
      Math.abs(entry.score) < 0.1
    ) {
      delete world.clanRelations[key];
    } else {
      entry.score = Math.round(Math.max(-100, Math.min(100, entry.score)) * 10) / 10;
    }
  }
  if (Object.keys(world.clanRelations).length === 0) {
    delete world.clanRelations;
  }
}

export function getClanCohesion(
  world: Pick<WorldState, 'agents'>,
  clan: Pick<Clan, 'id' | 'leaderId'>
): number {
  const members = getLivingClanMembers(world, clan.id);
  if (members.length <= 1) return 65;
  const leader = members.find((m) => m.id === clan.leaderId);
  if (!leader) return 40;
  let sum = 0;
  let count = 0;
  for (const m of members) {
    if (m.id === leader.id) continue;
    sum += m.relationships[leader.id]?.affinity ?? 0;
    count++;
  }
  if (count === 0) return 65;
  const avg = sum / count;
  return Math.round(Math.max(0, Math.min(100, 50 + avg * 0.5)));
}

export function getActiveClans(world: Pick<WorldState, 'clans'>, villageId?: string): Clan[] {
  return world.clans.filter((c) => {
    if (c.extinct) return false;
    if (!villageId) return true;
    const ownerVillageId = c.villageId;
    return ownerVillageId ? ownerVillageId === villageId : true;
  });
}

export function getClanVillage(world: Pick<WorldState, 'villages' | 'agents'>, clan: Clan): Village | undefined {
  if (clan.villageId) {
    const direct = world.villages.find((v) => v.id === clan.villageId);
    if (direct) return direct;
  }
  const leader = world.agents.find((a) => a.id === clan.leaderId && a.alive);
  if (leader) {
    return getAgentVillage(world, leader);
  }
  const member = world.agents.find((a) => a.clanId === clan.id && a.alive);
  if (member) {
    return getAgentVillage(world, member);
  }
  return world.villages[0];
}

export function getLivingClanMembers(world: Pick<WorldState, 'agents'>, clanId: string): Agent[] {
  return world.agents.filter((a) => a.alive && a.clanId === clanId);
}

/**
 * Registra um marco relevante no histórico do clã (teto 12 marcos, preservando o primeiro marco de fundação, <= 120 chars).
 */
export function addClanHistoryMilestone(clan: Clan, milestone: string): void {
  const clean = milestone.trim().slice(0, MAX_HISTORY_LINE_CHARS);
  if (!clean) return;
  if (!clan.history) {
    clan.history = [];
  }
  if (clan.history[clan.history.length - 1] === clean) return;
  clan.history.push(clean);
  if (clan.history.length > MAX_CLAN_HISTORY) {
    const first = clan.history[0];
    clan.history = [
      first,
      ...clan.history.slice(clan.history.length - (MAX_CLAN_HISTORY - 1)),
    ];
  }
  recordBackstageAttachment('clan.history', clean, {
    villageId: clan.villageId,
    data: { clanId: clan.id, clanName: clan.name },
  });
}

/**
 * Compõe o nome com sobrenome do clã apenas para exibição (Inspetor/Crônica),
 * mantendo `agent.name` imutável e curto para diálogos e compatibilidade.
 */
export function getAgentDisplayName(
  agent: Pick<Agent, 'name' | 'clanId'>,
  worldOrClan: Pick<WorldState, 'clans'> | Clan | null
): string {
  if (!agent.clanId || !worldOrClan) return agent.name;
  const clan = 'clans' in worldOrClan ? getClanById(worldOrClan, agent.clanId) : worldOrClan;
  if (!clan || clan.id !== agent.clanId) return agent.name;
  return `${agent.name} ${clan.surname}`;
}

/**
 * Vincula um habitante a um clã e aplica a cor heráldica da Casa na túnica
 * (usada no Paper Doll de Primavera/Verão via cache O(1), mantendo Outono/Inverno fiéis à arte).
 */
export function assignAgentToClan(agent: Agent, clan: Clan): void {
  agent.clanId = clan.id;
  agent.appearance.tunicColor = clan.crest.primaryColor;
  agent.appearance.tunicAccent = clan.crest.secondaryColor;
}

function pickUniqueSurname(world: WorldState, rng: () => number): string {
  const used = new Set(world.clans.map((c) => c.surname));
  const free = CLAN_SURNAMES.filter((s) => !used.has(s));
  if (free.length > 0) {
    return free[Math.floor(rng() * free.length)];
  }
  const base = CLAN_SURNAMES[Math.floor(rng() * CLAN_SURNAMES.length)];
  const romans = ['II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X'];
  for (const suffix of romans) {
    const candidate = `${base} ${suffix}`;
    if (!used.has(candidate)) return candidate;
  }
  let n = 11;
  while (used.has(`${base} ${n}`)) n++;
  return `${base} ${n}`;
}

function pickProfessionSymbol(
  founder: Agent,
  rng: () => number,
  avoidSymbol?: ClanCrestSymbol
): ClanCrestSymbol {
  let preferred: ClanCrestSymbol | null = null;
  if (founder.profession === 'Caçador') preferred = 'antler';
  else if (founder.profession === 'Fazendeiro') preferred = 'wheat';
  else if (founder.profession === 'Construtor') preferred = 'axe';
  else if (founder.profession === 'Pescador') preferred = 'wave';
  else if (founder.profession === 'Curandeiro' || hasMagicAffinity(founder)) preferred = 'star';

  if (preferred && preferred !== avoidSymbol) {
    return preferred;
  }

  const pool = GENERIC_SYMBOLS.filter((s) => s !== avoidSymbol);
  return pool[Math.floor(rng() * pool.length)];
}

export function generateProceduralCrest(
  founder: Agent,
  world: WorldState,
  rng: () => number,
  originClan: Clan | null = null
): ClanCrest {
  const founderVillageId = founder.villageId ?? world.villages[0]?.id;
  const activeColors = new Set(
    getActiveClans(world)
      .filter((c) => !founderVillageId || (c.villageId ?? founderVillageId) === founderVillageId)
      .map((c) => c.crest.primaryColor.toUpperCase())
  );
  if (originClan) {
    activeColors.add(originClan.crest.primaryColor.toUpperCase());
  }

  const freeColors = CLAN_PALETTE.filter((p) => !activeColors.has(p.main.toUpperCase()));
  const palettePool = freeColors.length > 0 ? freeColors : CLAN_PALETTE;
  const chosenPalette = palettePool[Math.floor(rng() * palettePool.length)];

  const shields = originClan
    ? SHIELD_SHAPES.filter((s) => s !== originClan.crest.shield)
    : SHIELD_SHAPES;
  const shield = shields[Math.floor(rng() * shields.length)];

  const patterns = originClan
    ? CREST_PATTERNS.filter((p) => p !== originClan.crest.pattern)
    : CREST_PATTERNS;
  const pattern = patterns[Math.floor(rng() * patterns.length)];

  const symbol = pickProfessionSymbol(founder, rng, originClan?.crest.symbol);

  return {
    shield,
    pattern,
    symbol,
    primaryColor: chosenPalette.main,
    secondaryColor: chosenPalette.accent,
  };
}

/**
 * Resolve o pertencimento a clã quando dois adultos se tornam parceiros (`formCouple`):
 * - Se apenas um pertence a um clã, o outro adota esse clã (e filhos menores sem clã).
 * - Se ambos pertencem a clãs diferentes, o cônjuge que NÃO é líder adota o clã do parceiro.
 *   (Se nenhum for líder, adota o clã com mais membros vivos; se ambos forem líderes, cada um preserva o seu.)
 */
export function resolveCoupleClanMerge(a: Agent, b: Agent, world: WorldState): void {
  const clanA = getClanById(world, a.clanId);
  const clanB = getClanById(world, b.clanId);

  const adoptClanWithMinorChildren = (agent: Agent, targetClan: Clan) => {
    assignAgentToClan(agent, targetClan);
    for (const childId of agent.childrenIds) {
      const child = world.agents.find((c) => c.id === childId && c.alive);
      if (child && child.lifeStage === 'child' && !child.clanId) {
        assignAgentToClan(child, targetClan);
      }
    }
  };

  if (clanA && !clanB) {
    adoptClanWithMinorChildren(b, clanA);
    return;
  }
  if (clanB && !clanA) {
    adoptClanWithMinorChildren(a, clanB);
    return;
  }
  if (!clanA || !clanB || clanA.id === clanB.id) return;

  // Casamento entre casas distintas fortalece a aliança política Clã × Clã
  adjustClanRelation(world, clanA.id, clanB.id, 18, 'marriage');

  const aIsLeader = clanA.leaderId === a.id;
  const bIsLeader = clanB.leaderId === b.id;

  if (aIsLeader && !bIsLeader) {
    adoptClanWithMinorChildren(b, clanA);
  } else if (bIsLeader && !aIsLeader) {
    adoptClanWithMinorChildren(a, clanB);
  } else if (!aIsLeader && !bIsLeader) {
    const countA = getLivingClanMembers(world, clanA.id).length;
    const countB = getLivingClanMembers(world, clanB.id).length;
    if (countB > countA) {
      adoptClanWithMinorChildren(a, clanB);
    } else {
      adoptClanWithMinorChildren(b, clanA);
    }
  }
}

export function inheritChildClan(child: Agent, parentA: Agent, parentB: Agent, world: WorldState): void {
  const clanA = getClanById(world, parentA.clanId);
  const clanB = getClanById(world, parentB.clanId);
  const chosen = clanA ?? clanB;
  if (chosen) {
    assignAgentToClan(child, chosen);
  }
}

export interface FoundClanOptions {
  reason: 'family' | 'renown' | 'rebellion';
  originClan?: Clan | null;
  initialMembers?: Agent[];
  emitEvent?: ClanEventEmitter;
}

/**
 * Cria um novo clã com sobrenome e brasão procedural, aplica sua cor heráldica
 * aos membros iniciais, emite efeito visual e registra no Diário Vivo e na Crônica.
 */
export function foundClan(
  founder: Agent,
  world: WorldState,
  rng: () => number,
  options: FoundClanOptions
): Clan | null {
  if (!founder.alive) return null;
  const founderVillage = getAgentVillage(world, founder);
  const villageId = founderVillage?.id ?? founder.villageId ?? world.villages[0]?.id;
  if (villageId) {
    const villageActiveCount = world.clans.filter(
      (c) => !c.extinct && (c.villageId ?? world.villages[0]?.id) === villageId
    ).length;
    if (villageActiveCount >= MAX_ACTIVE_CLANS) return null;
  } else if (getActiveClans(world).length >= MAX_ACTIVE_CLANS) {
    return null;
  }

  const surname = pickUniqueSurname(world, rng);
  const crest = generateProceduralCrest(founder, world, rng, options.originClan ?? null);

  const clan: Clan = {
    id: `cln_${world.nextId++}`,
    name: `Casa ${surname}`,
    surname,
    founderId: founder.id,
    leaderId: founder.id,
    originClanId: options.originClan?.id ?? null,
    villageId,
    foundedDay: world.time.totalDays,
    foundedYear: world.time.year,
    crest,
    extinct: false,
    history: [
      options.reason === 'rebellion' && options.originClan
        ? `Dissidência da ${options.originClan.name} no Ano ${world.time.year}`
        : `Fundado por ${founder.name} no Ano ${world.time.year}`,
    ],
  };

  world.clans.push(clan);

  const memberSet = new Set<Agent>([founder, ...(options.initialMembers ?? [])]);
  for (const member of memberSet) {
    if (!member.alive) continue;
    assignAgentToClan(member, clan);
  }

  pushVisualEffectCue(world, {
    kind: 'mastery_glow',
    x: founder.x,
    y: founder.y - 30,
    color: crest.primaryColor,
  });

  if (options.reason === 'rebellion' && options.originClan) {
    founder.speech = {
      text: `Basta! A ${clan.name} seguirá seu próprio caminho!`,
      timer: 5.0,
      priority: 10,
    };
    addDiaryEntry(
      founder,
      world.time,
      `Rebelou-se contra a ${options.originClan.name} e fundou o clã dissidente ${clan.name}.`,
      'clan'
    );
    notifyProtagonistEvent(
      world,
      founder,
      'clan',
      `${founder.name} rebelou-se contra a ${options.originClan.name} e fundou a ${clan.name}!`
    );
    for (const member of memberSet) {
      if (member.id === founder.id || !member.alive) continue;
      addDiaryEntry(
        member,
        world.time,
        `Acompanhou ${founder.name} na cisão e passou a integrar a ${clan.name}.`,
        'clan'
      );
      notifyProtagonistEvent(
        world,
        member,
        'clan',
        `${member.name} seguiu ${founder.name} na cisão e entrou na ${clan.name}.`
      );
    }

    const oldLeader = world.agents.find((a) => a.id === options.originClan?.leaderId && a.alive);
    if (oldLeader) {
      addDiaryEntry(
        oldLeader,
        world.time,
        `${founder.name} rompeu com a ${options.originClan.name} e ergueu a ${clan.name}.`,
        'clan'
      );
      notifyProtagonistEvent(
        world,
        oldLeader,
        'clan',
        `${founder.name} rompeu com sua liderança na ${options.originClan.name}!`
      );
    }

    if (options.emitEvent) {
      options.emitEvent(
        'clan',
        `Rebelião! ${founder.name} rompeu com a ${options.originClan.name} e fundou a ${clan.name}!`,
        { agentId: founder.id, x: founder.x, y: founder.y },
        clan.crest
      );
    }
  } else {
    founder.speech = {
      text: `Que a ${clan.name} floresça por gerações!`,
      timer: 4.8,
      priority: 9,
    };
    const reasonText =
      options.reason === 'family'
        ? `Fundou a ${clan.name} para unir sua família e seus descendentes.`
        : `Por seu renome como ${founder.profession}, fundou a ${clan.name}.`;
    addDiaryEntry(founder, world.time, reasonText, 'clan');
    notifyProtagonistEvent(world, founder, 'clan', `${founder.name} fundou a ${clan.name}!`);

    for (const member of memberSet) {
      if (member.id === founder.id || !member.alive) continue;
      addDiaryEntry(
        member,
        world.time,
        `Passou a carregar o brasão da recém-fundada ${clan.name}.`,
        'clan'
      );
      notifyProtagonistEvent(
        world,
        member,
        'clan',
        `${member.name} passou a integrar a recém-fundada ${clan.name}.`
      );
    }

    if (options.emitEvent) {
      const villageName = founderVillage?.name ?? world.villages[0]?.name ?? 'o vale';
      const msg =
        options.reason === 'family'
          ? `${founder.name} fundou a ${clan.name} com sua família em ${villageName}.`
          : `Por seu renome, ${founder.name} fundou a ${clan.name} em ${villageName}.`;
      options.emitEvent(
        'clan',
        msg,
        { agentId: founder.id, x: founder.x, y: founder.y },
        clan.crest
      );
    }
  }

  syncClanBanners(world, rng);

  return clan;
}

export function findClanBannerSite(
  village: Village,
  world: Pick<WorldState, 'structures' | 'farmPlots' | 'resources' | 'map'>,
  rng: () => number
): { x: number; y: number } | null {
  const campfire = world.structures.find(
    (s) => s.villageId === village.id && s.kind === 'campfire'
  );
  const refX = campfire?.x ?? village.centerX;
  const refY = campfire?.y ?? village.centerY;
  const rings = [98, 128, 162, 198, 236];
  const slots = 16;

  for (const strictClean of [true, false]) {
    let bestSite: { x: number; y: number } | null = null;
    let bestCost = Infinity;
    for (const radius of rings) {
      for (let i = 0; i < slots; i++) {
        const angle = (i / slots) * Math.PI * 2 + (rng() - 0.5) * 0.18;
        const x = Math.round(refX + Math.cos(angle) * radius);
        const y = Math.round(refY + Math.sin(angle) * radius * 0.78);
        if (x < 120 || x > world.map.width - 120) continue;
        if (y < MOUNTAIN_BAND_Y + 95 || y > world.map.height - 120) continue;
        if (isPointInWater(x, y, world.map, 42)) continue;
        if (
          isBridgeActive(world.map.bridge) &&
          Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 115
        ) {
          continue;
        }
        if (overlapsBuiltObjects(x, y, 'clan_banner', world.structures, world.farmPlots)) {
          continue;
        }
        const obs = evaluateNaturalObstacles(
          x,
          y,
          'clan_banner',
          world.resources,
          world.map.decor
        );
        if (strictClean && obs.count > 0) continue;
        if (!bestSite || obs.costScore < bestCost) {
          bestSite = { x, y };
          bestCost = obs.costScore;
        }
      }
      if (bestSite && strictClean) return bestSite;
    }
    if (bestSite) return bestSite;
  }

  return null;
}

/**
 * Mantém exatamente 1 `clan_banner` na praça da aldeia para cada clã ativo
 * e remove estandartes de clãs extintos (idempotente para saves e novos mundos).
 */
export function syncClanBanners(
  world: WorldState,
  providedRng?: () => number
): boolean {
  if (!Array.isArray(world.structures) || !Array.isArray(world.villages) || world.villages.length === 0) {
    return false;
  }
  if (!world.map) return false;

  const rng = providedRng ?? createRng(((world.seed || 1) ^ 0x61a9b4c3) >>> 0);
  const activeClanIds = new Set(getActiveClans(world).map((c) => c.id));
  let mutated = false;

  const prevLen = world.structures.length;
  world.structures = world.structures.filter((s) => {
    if (s.kind !== 'clan_banner') return true;
    const ownerClanId = s.clanId ?? s.villageId;
    return activeClanIds.has(ownerClanId);
  });
  if (world.structures.length !== prevLen) {
    mutated = true;
  }

  for (const clan of getActiveClans(world)) {
    const village = getClanVillage(world, clan);
    if (!village) continue;
    if (!clan.villageId) {
      clan.villageId = village.id;
      mutated = true;
    }

    const existing = world.structures.find(
      (s) => s.kind === 'clan_banner' && (s.clanId ?? s.villageId) === clan.id
    );
    if (existing) {
      if (existing.clanId !== clan.id || existing.villageId !== village.id) {
        existing.clanId = clan.id;
        existing.villageId = village.id;
        mutated = true;
      }
      if (
        existing.roofColor !== clan.crest.primaryColor ||
        existing.woodTone !== clan.crest.secondaryColor
      ) {
        existing.roofColor = clan.crest.primaryColor;
        existing.woodTone = clan.crest.secondaryColor;
        mutated = true;
      }
      continue;
    }

    const site = findClanBannerSite(village, world, rng);
    if (!site) continue;
    clearNaturalObstaclesInFootprint(world, site.x, site.y, 'clan_banner', village);
    const banner: Structure = {
      id: `str_${world.nextId++}`,
      kind: 'clan_banner',
      name: `Estandarte — ${clan.name}`,
      villageId: village.id,
      clanId: clan.id,
      x: site.x,
      y: site.y,
      buildProgress: 100,
      complete: true,
      level: 1,
      targetLevel: 1,
      upgrading: false,
      capacity: 0,
      roofColor: clan.crest.primaryColor,
      woodTone: clan.crest.secondaryColor,
      variant: 0,
    };
    world.structures.push(banner);
    withBackstageCause(
      'clans',
      'clan_banner_raised',
      {
        targetId: clan.id,
        villageId: village.id,
        time: world.time,
        summary: `Estandarte heráldico erguido para ${clan.name}`,
        data: { bannerId: banner.id, clanId: clan.id },
      },
      () => {
        addClanHistoryMilestone(clan, `Estandarte heráldico erguido no Ano ${world.time.year}`);
      }
    );
    mutated = true;
  }

  return mutated;
}

/**
 * Atrito orgânico discreto de liderança/ambição dentro de clãs estabelecidos (>= 4 membros vivos):
 * permite que membros Ambiciosos/Gananciosos ou com choque de valores desenvolvam tensão real
 * com o líder do clã ao longo dos dias sem depender apenas de Generoso vs. Ganancioso.
 */
export function applyIntraClanAmbitionFriction(
  a: Agent,
  b: Agent,
  world: WorldState,
  simDt: number,
  precomputedMemberCount?: number
): void {
  if (!a.alive || !b.alive || !a.clanId || a.clanId !== b.clanId) return;
  if (a.lifeStage === 'child' || b.lifeStage === 'child') return;
  if (a.partnerId === b.id) return;

  const clan = getClanById(world, a.clanId);
  if (!clan || clan.extinct) return;

  let leader: Agent | null = null;
  let challenger: Agent | null = null;
  if (clan.leaderId === a.id) {
    leader = a;
    challenger = b;
  } else if (clan.leaderId === b.id) {
    leader = b;
    challenger = a;
  } else {
    return;
  }

  const memberCount = precomputedMemberCount ?? getLivingClanMembers(world, clan.id).length;
  if (memberCount < CLAN_REBELLION_MIN_MEMBERS) return;

  let tensionRate = 0;
  if (challenger.personality === 'Ambicioso') tensionRate += 1.55;
  if (hasInnateTrait(challenger, 'Ganancioso')) tensionRate += 1.0;

  const personalityClash =
    (challenger.personality === 'Corajoso' && leader.personality === 'Cauteloso') ||
    (challenger.personality === 'Cauteloso' && leader.personality === 'Corajoso') ||
    (challenger.personality === 'Ambicioso' && leader.personality === 'Pacífico');
  if (personalityClash) tensionRate += 0.9;

  if (
    (challenger.mastery === 'Experiente' || challenger.mastery === 'Mestre') &&
    (challenger.personality === 'Ambicioso' || hasInnateTrait(challenger, 'Ganancioso'))
  ) {
    tensionRate += 0.7;
  }

  if (tensionRate <= 0) return;

  const delta = -tensionRate * simDt;
  const relC = challenger.relationships[leader.id] ?? {
    targetId: leader.id,
    affinity: 0,
    relation: 'stranger' as const,
  };
  const relL = leader.relationships[challenger.id] ?? {
    targetId: challenger.id,
    affinity: 0,
    relation: 'stranger' as const,
  };
  challenger.relationships[leader.id] = relC;
  leader.relationships[challenger.id] = relL;

  relC.affinity = Math.max(-100, Math.min(100, relC.affinity + delta));
  relL.affinity = Math.max(-100, Math.min(100, relL.affinity + delta));

  if (relC.affinity <= -10 && (!relC.lastFriction || world.time.totalDays - relC.lastFriction.day >= 3)) {
    relC.lastFriction = { code: 'ambition_clash', day: world.time.totalDays };
    relL.lastFriction = { code: 'ambition_clash', day: world.time.totalDays };
  }

  if (relC.affinity <= -24) relC.relation = 'rival';
  if (relL.affinity <= -24) relL.relation = 'rival';
}

/**
 * Avalia se algum membro adulto de um clã consolidado rompe com o líder e funda
 * um clã dissidente, respeitando todas as travas anti-spam e levando seu núcleo próximo.
 */
export function tryTriggerClanRebellion(
  world: WorldState,
  rng: () => number,
  emitEvent?: ClanEventEmitter,
  forceRoll = false
): Clan | null {
  if (world.time.totalDays < CLAN_REBELLION_MIN_DAY) return null;
  const villages = world.villages ?? [];
  const defaultVid = villages[0]?.id;
  if (villages.length <= 1 && world.time.totalDays - world.lastRebellionDay < CLAN_REBELLION_COOLDOWN_DAYS) {
    return null;
  }

  for (const clan of getActiveClans(world)) {
    const clanVillageId = clan.villageId ?? defaultVid;
    const clanVillage = clanVillageId ? villages.find((v) => v.id === clanVillageId) : undefined;
    const villageLastRebellionDay =
      villages.length <= 1
        ? world.lastRebellionDay
        : (clanVillage?.lastRebellionDay ??
          (clanVillageId === defaultVid ? world.lastRebellionDay : -999));
    if (world.time.totalDays - villageLastRebellionDay < CLAN_REBELLION_COOLDOWN_DAYS) {
      continue;
    }
    if (clanVillageId) {
      const villageClanCount = world.clans.filter(
        (c) => !c.extinct && (c.villageId ?? defaultVid) === clanVillageId
      ).length;
      if (villageClanCount >= MAX_ACTIVE_CLANS) continue;
    }
    if (world.time.totalDays - clan.foundedDay < CLAN_REBELLION_MIN_AGE_DAYS) continue;
    const members = getLivingClanMembers(world, clan.id);
    if (members.length < CLAN_REBELLION_MIN_MEMBERS) continue;

    const leader = members.find((m) => m.id === clan.leaderId);
    if (!leader) continue;

    for (const member of members) {
      if (member.id === leader.id) continue;
      if (member.lifeStage === 'child') continue;
      if (member.partnerId === leader.id) continue;

      const affWithLeader = member.relationships[leader.id]?.affinity ?? 0;
      const isRivalBreak = affWithLeader <= -18;
      const isAmbitiousBreak =
        (member.personality === 'Ambicioso' || hasInnateTrait(member, 'Ganancioso')) &&
        affWithLeader < 20 &&
        (member.mastery === 'Experiente' ||
          member.mastery === 'Mestre' ||
          member.tasksCompleted >= 8);

      if (!isRivalBreak && !isAmbitiousBreak) continue;

      const dailyChance = isRivalBreak ? 0.65 : 0.22;
      if (!forceRoll && rng() >= dailyChance) continue;

      // Coleta seguidores leais ao rebelde: parceiro (não-líder), filhos menores e até 1 amigo próximo
      const followers: Agent[] = [];

      if (member.partnerId && member.partnerId !== leader.id) {
        const partner = members.find((m) => m.id === member.partnerId && m.alive);
        if (partner) followers.push(partner);
      }

      for (const childId of member.childrenIds) {
        const child = world.agents.find((c) => c.id === childId && c.alive);
        if (child && child.lifeStage === 'child' && child.clanId === clan.id) {
          followers.push(child);
        }
      }

      // Até 1 amigo próximo dentro do mesmo clã que prefira o rebelde ao líder atual
      const friendCandidate = members.find((m) => {
        if (m.id === leader.id || m.id === member.id) return false;
        if (m.partnerId === leader.id) return false;
        if (followers.includes(m)) return false;
        const affRebel = m.relationships[member.id]?.affinity ?? 0;
        const affLeader = m.relationships[leader.id]?.affinity ?? 0;
        return affRebel >= 28 && affRebel > affLeader + 10;
      });
      if (friendCandidate) {
        followers.push(friendCandidate);
      }

      // Garante que o clã original não fique vazio (líder permanece; mantém pelo menos líder + 1 se possível)
      const relMember = member.relationships[leader.id] ?? {
        targetId: leader.id,
        affinity: 0,
        relation: 'rival' as const,
      };
      const relLeader = leader.relationships[member.id] ?? {
        targetId: member.id,
        affinity: 0,
        relation: 'rival' as const,
      };
      member.relationships[leader.id] = relMember;
      leader.relationships[member.id] = relLeader;

      relMember.affinity = Math.max(-100, relMember.affinity - 35);
      relLeader.affinity = Math.max(-100, relLeader.affinity - 35);
      relMember.relation = 'rival';
      relLeader.relation = 'rival';

      const dissident = withBackstageCause(
        'clans',
        'clan_rebellion',
        {
          actorId: member.id,
          targetId: clan.id,
          villageId: clanVillage?.id,
          summary: `Rebelião de ${member.name} na ${clan.name}`,
          time: world.time,
        },
        () => {
          const created = foundClan(member, world, rng, {
            reason: 'rebellion',
            originClan: clan,
            initialMembers: followers,
            emitEvent,
          });
          if (created) {
            adjustClanRelation(world, clan.id, created.id, -35, 'rebellion');
            addClanHistoryMilestone(
              clan,
              `Rebelião de ${member.name} originou ${created.name} no Ano ${world.time.year}`
            );
            pushVillageHistory(
              clanVillage,
              `Ano ${world.time.year}: Rebelião interna na ${clan.name} originou ${created.name}.`
            );
          }
          return created;
        }
      );

      if (dissident) {
        if (clanVillage) {
          clanVillage.lastRebellionDay = world.time.totalDays;
        }
        world.lastRebellionDay = world.time.totalDays;
        return dissident;
      }
    }
  }

  return null;
}

/**
 * Trata sucessão automática de liderança (ou extinção) quando um habitante morre.
 */
export function handleClanSuccession(
  deceased: Agent,
  world: WorldState,
  emitEvent?: ClanEventEmitter
): void {
  if (!deceased.clanId) return;
  const clan = getClanById(world, deceased.clanId);
  if (!clan || clan.extinct) return;

  const rawLivingMembers = getLivingClanMembers(world, clan.id).filter((m) => m.id !== deceased.id);
  const clanVillageId = clan.villageId ?? world.villages[0]?.id;
  const sameVillageMembers = clanVillageId
    ? rawLivingMembers.filter((m) => (m.villageId ?? clanVillageId) === clanVillageId)
    : rawLivingMembers;
  const livingMembers = sameVillageMembers.length > 0 ? sameVillageMembers : rawLivingMembers;

  if (livingMembers.length === 0) {
    clan.extinct = true;
    pruneClanRelations(world);
    withBackstageCause(
      'clans',
      'clan_extinct',
      {
        actorId: clan.id,
        targetId: deceased.id,
        villageId: clanVillageId,
        summary: `Clã ${clan.name} extinto após morte de ${deceased.name}`,
        time: world.time,
      },
      () => {
        addClanHistoryMilestone(clan, `Linhagem extinta com a partida de ${deceased.name} no Ano ${world.time.year}`);
        if (Array.isArray(world.structures)) {
          world.structures = world.structures.filter(
            (s) => !(s.kind === 'clan_banner' && (s.clanId ?? s.villageId) === clan.id)
          );
        }
        if (emitEvent) {
          emitEvent(
            'clan',
            `Com a partida de ${deceased.name}, a linhagem da ${clan.name} chegou ao fim.`,
            { x: deceased.x, y: deceased.y },
            clan.crest
          );
        }
      }
    );
    return;
  }

  if (clan.leaderId !== deceased.id) return;

  const rankMember = (m: Agent): number =>
    (m.mastery === 'Mestre' ? 30 : m.mastery === 'Experiente' ? 15 : 0) +
    m.tasksCompleted +
    m.age * 0.4;

  // Prioridade: 1) filho adulto do líder no clã -> 2) parceiro vivo no clã -> 3) adulto mais experiente -> 4) membro mais velho
  const adultChildren = livingMembers
    .filter((m) => m.lifeStage !== 'child' && deceased.childrenIds.includes(m.id))
    .sort((a, b) => b.age - a.age);

  const livingPartner = deceased.partnerId
    ? livingMembers.find((m) => m.id === deceased.partnerId && m.lifeStage !== 'child')
    : undefined;

  const adults = livingMembers
    .filter((m) => m.lifeStage !== 'child')
    .sort((a, b) => rankMember(b) - rankMember(a));

  const successor =
    adultChildren[0] ??
    livingPartner ??
    adults[0] ??
    [...livingMembers].sort((a, b) => b.age - a.age)[0];

  if (!successor) return;

  clan.leaderId = successor.id;
  withBackstageCause(
    'clans',
    'clan_succession',
    {
      actorId: successor.id,
      targetId: deceased.id,
      villageId: clanVillageId,
      summary: `${successor.name} assumiu liderança de ${clan.name}`,
      time: world.time,
    },
    () => {
      addClanHistoryMilestone(clan, `${successor.name} assumiu a liderança no Ano ${world.time.year}`);
      addDiaryEntry(
        successor,
        world.time,
        `Assumiu a liderança da ${clan.name} após a partida de ${deceased.name}.`,
        'clan'
      );
      notifyProtagonistEvent(
        world,
        successor,
        'clan',
        `${successor.name} assumiu a liderança da ${clan.name}!`
      );

      if (emitEvent) {
        emitEvent(
          'clan',
          `${successor.name} assumiu a liderança da ${clan.name} após a partida de ${deceased.name}.`,
          { agentId: successor.id, x: successor.x, y: successor.y },
          clan.crest
        );
      }
    }
  );
}

/**
 * Avalia fundação orgânica por núcleo familiar (Dia >= 4, casa concluída e >= 1 filho),
 * fundação por renome (Dia >= 6, Mestre ou Veterano) e rebelião interna (Dia >= 7).
 */
export function updateClansDaily(
  world: WorldState,
  rng: () => number,
  emitEvent?: ClanEventEmitter
): void {
  const alive = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      !a.unconscious &&
      !a.captiveInStructureId &&
      !a.inDungeonId
  );
  const getVid = (ag: Agent): string =>
    getAgentVillage(world, ag)?.id ?? ag.villageId ?? world.villages[0]?.id ?? 'default';
  const hasRoomInVillage = (ag: Agent): boolean => {
    const vid = getAgentVillage(world, ag)?.id ?? ag.villageId ?? world.villages[0]?.id;
    if (!vid) return getActiveClans(world).length < MAX_ACTIVE_CLANS;
    const count = world.clans.filter(
      (c) => !c.extinct && (c.villageId ?? world.villages[0]?.id) === vid
    ).length;
    return count < MAX_ACTIVE_CLANS;
  };
  const foundedVillagesToday = new Set<string>();

  // 1. Fundação por Núcleo Familiar (Dia >= 4, casal sem clã, casa concluída e >= 1 filho vivo)
  if (world.time.totalDays >= CLAN_FAMILY_MIN_DAY) {
    const checked = new Set<string>();
    for (const agent of alive) {
      if (agent.clanId || !agent.partnerId || checked.has(agent.id)) continue;
      const vid = getVid(agent);
      if (foundedVillagesToday.has(vid)) continue;
      if (!hasRoomInVillage(agent)) continue;
      const partner = alive.find((p) => p.id === agent.partnerId);
      if (!partner || partner.clanId) continue;
      checked.add(agent.id);
      checked.add(partner.id);

      const hasCompletedHome = world.structures.some(
        (s) =>
          (s.id === agent.homeId || s.id === partner.homeId) &&
          s.kind === 'house' &&
          s.complete
      );
      if (!hasCompletedHome) continue;

      const livingChildren = alive.filter(
        (c) =>
          (agent.childrenIds.includes(c.id) || partner.childrenIds.includes(c.id)) &&
          !c.clanId
      );
      if (livingChildren.length === 0) continue;

      // Escolhe o fundador mais experiente/ambicioso do casal
      const scoreFounder = (ag: Agent) =>
        (ag.personality === 'Ambicioso' ? 20 : 0) +
        (ag.mastery === 'Mestre' ? 20 : ag.mastery === 'Experiente' ? 10 : 0) +
        ag.tasksCompleted;
      const founder = scoreFounder(partner) > scoreFounder(agent) ? partner : agent;
      const spouse = founder.id === agent.id ? partner : agent;

      const created = foundClan(founder, world, rng, {
        reason: 'family',
        initialMembers: [spouse, ...livingChildren],
        emitEvent,
      });
      if (created) {
        foundedVillagesToday.add(vid);
      }
    }
  }

  // 2. Fundação por Renome (Dia >= 6, adulto sem clã que alcançou Mestre ou Veterano + >= 1 amigo)
  if (world.time.totalDays >= CLAN_RENOWN_MIN_DAY) {
    for (const renowned of alive) {
      if (renowned.clanId || renowned.lifeStage === 'child') continue;
      const vid = getVid(renowned);
      if (foundedVillagesToday.has(vid)) continue;
      if (!hasRoomInVillage(renowned)) continue;

      const qualified =
        renowned.mastery === 'Mestre' ||
        (hasAcquiredTrait(renowned, 'Veterano') &&
          Object.values(renowned.relationships).some((r) => r.affinity >= 28));
      if (!qualified) continue;

      const initialMembers: Agent[] = [];
      if (renowned.partnerId) {
        const spouse = alive.find((p) => p.id === renowned.partnerId && !p.clanId);
        if (spouse) initialMembers.push(spouse);
      }
      for (const cid of renowned.childrenIds) {
        const child = alive.find((c) => c.id === cid && !c.clanId);
        if (child) initialMembers.push(child);
      }
      if (initialMembers.length === 0) {
        const friend = alive.find(
          (other) =>
            other.id !== renowned.id &&
            !other.clanId &&
            (renowned.relationships[other.id]?.affinity ?? 0) >= 28
        );
        if (friend) initialMembers.push(friend);
      }

      const created = foundClan(renowned, world, rng, {
        reason: 'renown',
        initialMembers,
        emitEvent,
      });
      if (created) {
        foundedVillagesToday.add(vid);
      }
    }
  }

  // 3a. Golpe de liderança (mesmo com teto de 4 clãs) ou expulsão segura (sub-RNG isolado)
  tryTriggerClanCoupOrExpulsion(world, emitEvent);

  // 3b. Rebelião Interna (Clã Dissidente) — avaliada quando ainda há vaga para cisão
  tryTriggerClanRebellion(world, rng, emitEvent);

  // 3c. Poda esparsa de relações Clã × Clã órfãs ou neutras
  pruneClanRelations(world);

  // 4. Sincroniza estandartes de clãs ativos na praça de cada aldeia
  syncClanBanners(world, rng);
}

/**
 * Avalia golpes internos de liderança (quando coesão cai ou o teto de clãs da vila impede cisão)
 * e expulsão segura de dissidentes isolados para `clanId = null`, usando sub-RNG isolado.
 */
export function tryTriggerClanCoupOrExpulsion(
  world: WorldState,
  emitEvent?: ClanEventEmitter,
  forceRoll = false
): 'coup' | 'expulsion' | null {
  if (world.time.totalDays < CLAN_REBELLION_MIN_DAY) return null;
  const subRng = createDailyLifeRng(world, 'clans_coup', 731);
  const villages = world.villages ?? [];
  const defaultVid = villages[0]?.id;

  for (const clan of getActiveClans(world)) {
    const clanVillageId = clan.villageId ?? defaultVid;
    const clanVillage = clanVillageId ? villages.find((v) => v.id === clanVillageId) : undefined;
    const lastDay =
      villages.length <= 1
        ? world.lastRebellionDay
        : (clanVillage?.lastRebellionDay ??
          (clanVillageId === defaultVid ? world.lastRebellionDay : -999));
    if (!forceRoll && world.time.totalDays - lastDay < CLAN_REBELLION_COOLDOWN_DAYS) {
      continue;
    }
    if (world.time.totalDays - clan.foundedDay < CLAN_REBELLION_MIN_AGE_DAYS) continue;

    const members = getLivingClanMembers(world, clan.id);
    if (members.length < CLAN_REBELLION_MIN_MEMBERS) continue;

    const leader = members.find((m) => m.id === clan.leaderId);
    if (!leader) continue;

    const villageClanCount = clanVillageId
      ? world.clans.filter((c) => !c.extinct && (c.villageId ?? defaultVid) === clanVillageId).length
      : getActiveClans(world).length;
    const cohesion = getClanCohesion(world, clan);

    const challengers = members
      .filter((m) => {
        if (m.id === leader.id || m.lifeStage === 'child' || m.partnerId === leader.id) return false;
        const aff = m.relationships[leader.id]?.affinity ?? 0;
        return aff <= -28;
      })
      .sort(
        (a, b) =>
          (a.relationships[leader.id]?.affinity ?? 0) -
          (b.relationships[leader.id]?.affinity ?? 0)
      );

    const challenger = challengers[0];
    if (!challenger) continue;

    const supporters = members.filter((m) => {
      if (m.id === leader.id || m.id === challenger.id || m.lifeStage === 'child') return false;
      const affC = m.relationships[challenger.id]?.affinity ?? 0;
      const affL = m.relationships[leader.id]?.affinity ?? 0;
      return affC > affL + 8 || affL <= -15;
    });

    const canAttemptCoup =
      (cohesion < 45 && supporters.length >= 2) ||
      (villageClanCount >= MAX_ACTIVE_CLANS && supporters.length >= 2);

    if (canAttemptCoup) {
      if (!forceRoll && subRng() >= 0.45) continue;
      const oldLeaderName = leader.name;
      clan.leaderId = challenger.id;
      addClanHistoryMilestone(
        clan,
        `${challenger.name} tomou a liderança de ${oldLeaderName} por golpe interno no Ano ${world.time.year}`
      );
      addDiaryEntry(
        challenger,
        world.time,
        `Assumiu a liderança da ${clan.name} após contestar ${oldLeaderName}.`,
        'clan'
      );
      addDiaryEntry(
        leader,
        world.time,
        `Perdeu a liderança da ${clan.name} para ${challenger.name} em disputa interna.`,
        'clan'
      );
      notifyProtagonistEvent(
        world,
        challenger,
        'clan',
        `${challenger.name} tomou a liderança da ${clan.name}!`
      );
      if (clanVillage) {
        clanVillage.lastRebellionDay = world.time.totalDays;
        pushVillageHistory(
          clanVillage,
          `Ano ${world.time.year}: Golpe na ${clan.name} — ${challenger.name} depôs ${oldLeaderName}.`
        );
      }
      world.lastRebellionDay = world.time.totalDays;
      if (emitEvent) {
        emitEvent(
          'clan',
          `${challenger.name} liderou um golpe interno na ${clan.name} e destituiu ${oldLeaderName}.`,
          { agentId: challenger.id, x: challenger.x, y: challenger.y },
          clan.crest
        );
      }
      return 'coup';
    }

    const affWithLeader = challenger.relationships[leader.id]?.affinity ?? 0;
    const isProtagonist =
      challenger.isProtagonist || (world.protagonistIds ?? []).includes(challenger.id);
    if (
      villageClanCount >= MAX_ACTIVE_CLANS &&
      affWithLeader <= -40 &&
      !isProtagonist &&
      supporters.length === 0
    ) {
      if (!forceRoll && subRng() >= 0.35) continue;
      challenger.clanId = null;
      if (
        clanVillage?.council &&
        clanVillage.council.chiefAgentId === challenger.id &&
        clanVillage.council.chiefClanId === clan.id
      ) {
        clanVillage.council.chiefClanId = null;
      }
      addClanHistoryMilestone(
        clan,
        `${challenger.name} foi expulso da casa por ${leader.name} no Ano ${world.time.year}`
      );
      addDiaryEntry(
        challenger,
        world.time,
        `Foi expulso da ${clan.name} após romper com ${leader.name}.`,
        'clan'
      );
      if (clanVillage) clanVillage.lastRebellionDay = world.time.totalDays;
      world.lastRebellionDay = world.time.totalDays;
      if (emitEvent) {
        emitEvent(
          'clan',
          `${challenger.name} foi expulso da ${clan.name} após grave rixa com ${leader.name}.`,
          { agentId: challenger.id, x: challenger.x, y: challenger.y },
          clan.crest
        );
      }
      return 'expulsion';
    }
  }

  return null;
}
