import {
  type Agent,
  type AgentProphetState,
  type LostGodAspect,
  type LostGodStatue,
  type Structure,
  type Village,
  type WorldEventTarget,
  type WorldEventType,
  type WorldState,
} from '../types/world';
import {
  MOUNTAIN_BAND_Y,
  arePointsSameSideOfRiver,
  createRng,
  isBridgeActive,
  isPointInWater,
} from './mapGenerator';
import { base64ToUint8Array, isWorldPointExplored } from './fogOfWar';
import { addDiaryEntry, addAcquiredTrait } from './traits';
import { pushVillageHistory } from './villages';
import { addClanHistoryMilestone, getClanById } from './clans';
import { handleCouncilSuccessionForVillage, syncVillageCouncilRoles } from './council';
import {
  emitBackstageEvent,
  recordLedgerFlow,
  withBackstageCause,
} from './backstageHistory';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';

export const LOST_GOD_ASPECTS: readonly LostGodAspect[] = [
  'light',
  'flame',
  'nature',
  'shadow',
];

export interface LostGodAspectMeta {
  aspect: LostGodAspect;
  statueName: string;
  aspectLabel: string;
  robeName: string;
  loreSummary: string;
  blessingSummary: string;
  accentHex: string;
  secondaryStat: 'ast' | 'vig' | 'agi';
  secondaryStatLabel: string;
}

export const LOST_GOD_STATUE_CATALOG: Record<LostGodAspect, LostGodAspectMeta> = {
  light: {
    aspect: 'light',
    statueName: 'Estátua da Aurora Antiga',
    aspectLabel: 'Luz',
    robeName: 'Manto Sacerdotal da Luz',
    loreSummary:
      'Mármore claro esculpido com raios solares ao redor de uma bacia ritual que jamais acumula poeira.',
    blessingSummary: '+1 COR, +1 AST, aura serena (+6 humor) e +3 CA no manto sagrado.',
    accentHex: '#E6B84D',
    secondaryStat: 'ast',
    secondaryStatLabel: 'AST',
  },
  flame: {
    aspect: 'flame',
    statueName: 'Estátua da Chama Eterna',
    aspectLabel: 'Chama',
    robeName: 'Manto Sacerdotal da Chama',
    loreSummary:
      'Basalto escuro e bronze antigo guardando uma brasa silenciosa que aquece mesmo sob nevascas.',
    blessingSummary: '+1 COR, +1 VIG, fervor em combate (+1 ataque/dano) e +3 CA no manto sagrado.',
    accentHex: '#D96B27',
    secondaryStat: 'vig',
    secondaryStatLabel: 'VIG',
  },
  nature: {
    aspect: 'nature',
    statueName: 'Estátua da Raiz Primordial',
    aspectLabel: 'Natureza',
    robeName: 'Manto Sacerdotal da Natureza',
    loreSummary:
      'Pedra ancestral tomada por musgos, trepadeiras vivas e cogumelos brilhantes ao pé do pedestal.',
    blessingSummary: '+1 COR, +1 AGI, vigor persistente (-15% gasto de energia) e +3 CA no manto sagrado.',
    accentHex: '#4E8C54',
    secondaryStat: 'agi',
    secondaryStatLabel: 'AGI',
  },
  shadow: {
    aspect: 'shadow',
    statueName: 'Estátua do Véu Silencioso',
    aspectLabel: 'Sombra',
    robeName: 'Manto Sacerdotal da Sombra',
    loreSummary:
      'Ardósia escura segurando um tomo cerrado sob luas crescentes e velas jamais consumidas.',
    blessingSummary: '+1 COR, +1 AST, passo evasivo (+1 CA de esquiva) e +3 CA no manto sagrado.',
    accentHex: '#636DA6',
    secondaryStat: 'ast',
    secondaryStatLabel: 'AST',
  },
};

export type LostGodEventEmitter = (
  type: WorldEventType,
  message: string,
  target?: WorldEventTarget
) => void;

const STATUE_SUBRNG_SALT = 0x51a70e01;
const STATUE_MIN_INTER_DIST = 340;
const STATUE_FOG_SAFE_DIST = 520;
const STATUE_DISCOVERY_PROXIMITY = 240;
const STATUE_PILGRIMAGE_MAX_DIST = 1350;

function hashStr32(text: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export function isSacredProphet(
  agent: Partial<Pick<Agent, 'species' | 'lifeStage' | 'prophet'>> | null | undefined
): boolean {
  return Boolean(
    agent && (agent.species ?? 'human') === 'human' && agent.lifeStage !== 'child' && agent.prophet
  );
}

export function getSacredRobeInfo(aspect: LostGodAspect): LostGodAspectMeta {
  return LOST_GOD_STATUE_CATALOG[aspect];
}

export function hasVillageDiscoveredLostGod(
  village: Pick<Village, 'id' | 'discoveredStatues'> | null | undefined,
  world?: Pick<WorldState, 'lostGodStatues'> | null
): boolean {
  if (!village) return false;
  if (Array.isArray(village.discoveredStatues) && village.discoveredStatues.length > 0) {
    return true;
  }
  const statues = world?.lostGodStatues ?? [];
  return statues.some((s) => s.discoveredByVillageIds.includes(village.id));
}

export function anchorVillagePrimaryFaith(
  village: Village | null | undefined,
  aspect: LostGodAspect | null | undefined
): void {
  if (!village || !aspect) return;
  if (!village.primaryFaith) {
    village.primaryFaith = aspect;
  }
}

export function getVillageAnchoredFaith(
  world: Pick<WorldState, 'agents' | 'lostGodStatues'>,
  village: Pick<Village, 'id' | 'primaryFaith' | 'discoveredStatues'> | null | undefined
): LostGodAspect | null {
  if (!village) return null;
  if (village.primaryFaith) return village.primaryFaith;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.species === 'human' && a.villageId === village.id && isSacredProphet(a)) {
      return a.prophet!.aspect;
    }
  }
  if (Array.isArray(village.discoveredStatues) && village.discoveredStatues.length > 0) {
    return village.discoveredStatues[0];
  }
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < statues.length; i++) {
    if (statues[i].discoveredByVillageIds.includes(village.id)) {
      return statues[i].aspect;
    }
  }
  return null;
}

export function syncVillageDiscoveredStatues(world: WorldState): boolean {
  let changed = false;
  const statues = world.lostGodStatues ?? [];
  for (let i = 0; i < world.villages.length; i++) {
    const v = world.villages[i];
    const aspects: LostGodAspect[] = [];
    for (let j = 0; j < statues.length; j++) {
      const s = statues[j];
      if (s.discoveredByVillageIds.includes(v.id) && !aspects.includes(s.aspect)) {
        aspects.push(s.aspect);
      }
    }
    const nextDiscovered = aspects.length > 0 ? aspects : undefined;
    const prevDiscovered = v.discoveredStatues;
    const discoveredChanged =
      (nextDiscovered === undefined && prevDiscovered !== undefined) ||
      (nextDiscovered !== undefined &&
        (!Array.isArray(prevDiscovered) ||
          prevDiscovered.length !== nextDiscovered.length ||
          nextDiscovered.some((asp, idx) => prevDiscovered[idx] !== asp)));
    if (discoveredChanged) {
      v.discoveredStatues = nextDiscovered;
      changed = true;
    }
    if (!v.primaryFaith) {
      const prophet = world.agents.find(
        (a) => a.alive && a.species === 'human' && a.villageId === v.id && isSacredProphet(a)
      );
      if (prophet?.prophet?.aspect) {
        v.primaryFaith = prophet.prophet.aspect;
        changed = true;
      } else if (aspects.length > 0) {
        v.primaryFaith = aspects[0];
        changed = true;
      }
    }
  }
  return changed;
}

function isValidStatueCoordinate(
  x: number,
  y: number,
  world: WorldState,
  placed: LostGodStatue[],
  minFogDist = STATUE_FOG_SAFE_DIST
): boolean {
  const marginX = 150;
  const minY = MOUNTAIN_BAND_Y + 90;
  const maxY = world.map.height - 140;
  if (x < marginX || x > world.map.width - marginX || y < minY || y > maxY) {
    return false;
  }
  if (isPointInWater(x, y, world.map, 48)) {
    return false;
  }
  for (const v of world.villages) {
    if (Math.hypot(x - v.centerX, y - v.centerY) < minFogDist) {
      return false;
    }
  }
  for (const p of placed) {
    if (Math.hypot(x - p.x, y - p.y) < STATUE_MIN_INTER_DIST) {
      return false;
    }
  }
  for (const s of world.structures) {
    if (Math.hypot(x - s.x, y - s.y) < 130) {
      return false;
    }
  }
  for (const d of world.dungeons ?? []) {
    if (Math.hypot(x - d.x, y - d.y) < 180) {
      return false;
    }
  }
  for (const camp of world.goblinCamps ?? []) {
    if (Math.hypot(x - camp.centerX, y - camp.centerY) < 180) {
      return false;
    }
  }
  return true;
}

function pickAccessibleStatueSpotNearVillage(
  village: Village,
  world: WorldState,
  placed: LostGodStatue[],
  rng: () => number,
  minDist: number,
  maxDist: number,
  minFogDist = STATUE_FOG_SAFE_DIST
): { x: number; y: number } | null {
  const bridgeActive = isBridgeActive(world.map.bridge);
  for (let attempt = 0; attempt < 90; attempt++) {
    const angle = rng() * Math.PI * 2;
    const dist = minDist + rng() * (maxDist - minDist);
    const x = village.centerX + Math.cos(angle) * dist;
    const y = village.centerY + Math.sin(angle) * dist * 0.85;
    if (!isValidStatueCoordinate(x, y, world, placed, minFogDist)) continue;
    if (
      !bridgeActive &&
      !arePointsSameSideOfRiver(x, y, village.centerX, village.centerY, world.map)
    ) {
      continue;
    }
    return { x: Math.round(x), y: Math.round(y) };
  }
  return null;
}

function pickQuadrantStatueSpot(
  quadrantIndex: number,
  world: WorldState,
  placed: LostGodStatue[],
  rng: () => number
): { x: number; y: number } {
  const minY = MOUNTAIN_BAND_Y + 110;
  const maxY = Math.max(minY + 120, world.map.height - 150);
  const midX = world.map.width * 0.5;
  const midY = (minY + maxY) * 0.5;
  const qCol = quadrantIndex % 2;
  const qRow = Math.floor(quadrantIndex / 2) % 2;
  const qMinX = qCol === 0 ? 160 : midX + 60;
  const qMaxX = qCol === 0 ? Math.max(240, midX - 60) : world.map.width - 160;
  const qMinY = qRow === 0 ? minY : midY + 40;
  const qMaxY = qRow === 0 ? Math.max(minY + 80, midY - 40) : maxY;

  for (let attempt = 0; attempt < 110; attempt++) {
    const x = qMinX + rng() * Math.max(40, qMaxX - qMinX);
    const y = qMinY + rng() * Math.max(40, qMaxY - qMinY);
    if (isValidStatueCoordinate(x, y, world, placed, STATUE_FOG_SAFE_DIST)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  }
  // Fallback mais amplo fora da água caso quadrante seja dominado por lago/ilha
  for (let attempt = 0; attempt < 120; attempt++) {
    const x = 160 + rng() * Math.max(100, world.map.width - 320);
    const y = minY + rng() * Math.max(100, maxY - minY);
    if (isValidStatueCoordinate(x, y, world, placed, 380)) {
      return { x: Math.round(x), y: Math.round(y) };
    }
  }
  const primary = world.villages[0];
  return {
    x: Math.round(Math.min(world.map.width - 180, Math.max(180, (primary?.centerX ?? midX) + 640))),
    y: Math.round(Math.min(maxY, Math.max(minY, (primary?.centerY ?? midY) + (quadrantIndex - 1.5) * 220))),
  };
}

/**
 * Garante exatamente as 4 Estátuas do Deus Perdido (`light`, `flame`, `nature`, `shadow`) no mundo
 * usando apenas um sub-RNG determinístico isolado (zero consumo do `rng` global da simulação).
 * Também atua como migração defensiva em saves antigos.
 */
export function ensureLostGodStatuesInWorld(world: WorldState): boolean {
  const existing = Array.isArray(world.lostGodStatues) ? world.lostGodStatues : [];
  const presentAspects = new Set(existing.map((s) => s.aspect));
  if (
    existing.length === LOST_GOD_ASPECTS.length &&
    LOST_GOD_ASPECTS.every((a) => presentAspects.has(a))
  ) {
    return syncVillageDiscoveredStatues(world);
  }

  const subRng = createRng(((world.seed || 1) ^ STATUE_SUBRNG_SALT) >>> 0);
  const nextList: LostGodStatue[] = [...existing];
  const villageCount = world.villages.length;
  const isFourKingdoms = villageCount >= 2;

  for (let i = 0; i < LOST_GOD_ASPECTS.length; i++) {
    const aspect = LOST_GOD_ASPECTS[i];
    if (presentAspects.has(aspect)) {
      // Consome passo equivalente do subRng para determinismo
      subRng();
      continue;
    }

    const meta = LOST_GOD_STATUE_CATALOG[aspect];
    let pos: { x: number; y: number } | null = null;

    if (i === 0 && world.villages[0]) {
      // 1ª estátua acessível (600–1100 px) da capital principal na mesma margem
      pos = pickAccessibleStatueSpotNearVillage(
        world.villages[0],
        world,
        nextList,
        subRng,
        600,
        1100,
        STATUE_FOG_SAFE_DIST
      );
    } else if (isFourKingdoms && world.villages[i]) {
      // Em Quatro Reinos, distribui 1 estátua na zona acessível (600–1250 px) de cada capital
      pos = pickAccessibleStatueSpotNearVillage(
        world.villages[i],
        world,
        nextList,
        subRng,
        600,
        1250,
        STATUE_FOG_SAFE_DIST
      );
    }

    if (!pos) {
      pos = pickQuadrantStatueSpot(i, world, nextList, subRng);
    }

    nextList.push({
      id: `statue_lost_god_${aspect}`,
      aspect,
      name: meta.statueName,
      x: pos.x,
      y: pos.y,
      discoveredByVillageIds: [],
    });
    presentAspects.add(aspect);
  }

  world.lostGodStatues = nextList;
  syncVillageDiscoveredStatues(world);
  return true;
}

function getAgentVillageSafe(world: WorldState, agent: Agent): Village | null {
  return (
    world.villages.find((v) => v.id === agent.villageId) ??
    world.villages[0] ??
    null
  );
}

export function getVillageLivingProphet(
  world: WorldState,
  villageId: string
): Agent | null {
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (a.alive && a.villageId === villageId && isSacredProphet(a)) {
      return a;
    }
  }
  return null;
}

function isEligibleProphetCandidate(agent: Agent): boolean {
  return (
    agent.alive &&
    agent.species === 'human' &&
    agent.lifeStage !== 'child' &&
    !agent.unconscious &&
    !agent.inDungeonId &&
    !agent.captiveInStructureId &&
    !agent.partyId &&
    !agent.diplomaticMission &&
    !agent.vendettaMission
  );
}

/**
 * Consagra um morador como o Primeiro Iluminado (Profeta) vinculado a uma estátua.
 * Aplica bônus permanentes 1 única vez (teto 10), concede traço `'Iluminado'` protegido
 * e mantém o ofício produtivo intacto.
 */
export function consecrateProphet(
  agent: Agent,
  statue: LostGodStatue,
  world: WorldState,
  emitEvent?: LostGodEventEmitter
): boolean {
  if (!isEligibleProphetCandidate(agent)) {
    return false;
  }
  if (isSacredProphet(agent)) {
    return false;
  }

  const village = getAgentVillageSafe(world, agent);
  if (village) {
    const existingProphet = getVillageLivingProphet(world, village.id);
    if (existingProphet && existingProphet.id !== agent.id) {
      return false;
    }
  }

  const meta = LOST_GOD_STATUE_CATALOG[statue.aspect];
  const alreadyGrantedStats = Boolean(agent.prophetStatsGranted || agent.prophet?.statsGranted);
  const prophetState: AgentProphetState = {
    aspect: statue.aspect,
    statueId: statue.id,
    ordainedDay: world.time.totalDays,
    statsGranted: true,
  };
  agent.prophet = prophetState;
  agent.prophetStatsGranted = true;

  if (!alreadyGrantedStats) {
    agent.stats.cor = Math.min(10, Math.max(1, agent.stats.cor + 1));
    if (meta.secondaryStat === 'ast') {
      agent.stats.ast = Math.min(10, Math.max(1, agent.stats.ast + 1));
    } else if (meta.secondaryStat === 'vig') {
      agent.stats.vig = Math.min(10, Math.max(1, agent.stats.vig + 1));
    } else {
      agent.stats.agi = Math.min(10, Math.max(1, agent.stats.agi + 1));
    }
  }

  addAcquiredTrait(agent, 'Iluminado');

  // v0.38.0 / v0.40.1: Ancora a fé primária da vila e garante separação de poderes (vaga assento do Conselho e dispara sucessão)
  anchorVillagePrimaryFaith(village, statue.aspect);
  let vacatedCouncilSeat = false;
  if (village?.council) {
    if (village.council.chiefAgentId === agent.id) {
      village.council.chiefAgentId = null;
      vacatedCouncilSeat = true;
    }
    if (village.council.marshalAgentId === agent.id) {
      village.council.marshalAgentId = null;
      vacatedCouncilSeat = true;
    }
    if (village.council.treasurerAgentId === agent.id) {
      village.council.treasurerAgentId = null;
      vacatedCouncilSeat = true;
    }
  }
  if (agent.councilRole) {
    agent.councilRole = null;
    vacatedCouncilSeat = true;
  }
  if (vacatedCouncilSeat && village) {
    handleCouncilSuccessionForVillage(world, village, agent.id);
    syncVillageCouncilRoles(world, village);
  }

  if (village && statue.silentUntilDayByVillage?.[village.id] !== undefined) {
    delete statue.silentUntilDayByVillage[village.id];
    if (Object.keys(statue.silentUntilDayByVillage).length === 0) {
      statue.silentUntilDayByVillage = undefined;
    }
  }

  const ordainText = `${agent.name} tornou-se o Primeiro Iluminado de ${meta.aspectLabel} diante da ${statue.name}, trajando o ${meta.robeName}.`;
  withBackstageCause(
    'faith',
    'prophet_consecrated',
    {
      actorId: agent.id,
      targetId: statue.id,
      villageId: village?.id,
      time: world.time,
      summary: ordainText,
      data: { aspect: statue.aspect, statueId: statue.id },
    },
    () => {
      addDiaryEntry(
        agent,
        world.time,
        `Recebeu a consagração sagrada diante da ${statue.name} e agora guarda o ${meta.robeName}.`,
        'milestone',
        `prophet_ord_${statue.aspect}_${world.time.totalDays}`
      );
      agent.thought = `A luz de ${meta.aspectLabel} agora guia minhas mãos e minhas preces.`;
      agent.speech = {
        text: `O Deus Perdido falou através da ${meta.statueName}!`,
        timer: 5.5,
        priority: 8,
      };

      pushVillageHistory(
        village,
        `Ano ${world.time.year}: ${agent.name} consagrado Profeta de ${meta.aspectLabel}.`
      );
      if (agent.clanId) {
        const prophetClan = getClanById(world, agent.clanId);
        if (prophetClan) {
          addClanHistoryMilestone(
            prophetClan,
            `${agent.name} consagrado Profeta de ${meta.aspectLabel} no Ano ${world.time.year}`
          );
        }
      }

      if (emitEvent) {
        emitEvent('discovery', ordainText, {
          agentId: agent.id,
          x: agent.x,
          y: agent.y,
        });
      }
    }
  );
  return true;
}

function findEligibleSuccessionCandidate(
  world: WorldState,
  villageId: string,
  deceasedProphet?: Agent | null,
  requireBond = false
): Agent | null {
  let bestAgent: Agent | null = null;
  let bestScore = -Infinity;

  for (let i = 0; i < world.agents.length; i++) {
    const cand = world.agents[i];
    if (
      !isEligibleProphetCandidate(cand) ||
      cand.villageId !== villageId ||
      isSacredProphet(cand)
    ) {
      continue;
    }
    if (deceasedProphet && cand.id === deceasedProphet.id) continue;

    let affinity = 0;
    if (deceasedProphet) {
      const relFromDead = deceasedProphet.relationships[cand.id]?.affinity ?? 0;
      const relToDead = cand.relationships[deceasedProphet.id]?.affinity ?? 0;
      affinity = Math.max(relFromDead, relToDead);
      if (requireBond && affinity < 35) continue;
    }

    let score = affinity;
    if (cand.acquiredTraits.includes('Devoto')) score += 35;
    if (cand.personality === 'Curioso') score += 16;
    if (cand.acquiredTraits.includes('Cético')) score -= 24;
    if (deceasedProphet?.clanId && cand.clanId === deceasedProphet.clanId) score += 14;
    if (cand.lifeStage === 'adult') score += 10;
    else if (cand.lifeStage === 'youth') score += 6;
    if (cand.profession === 'Curandeiro') score += 8;

    // Desempate determinístico por id
    const tie = (hashStr32(cand.id) % 100) * 0.001;
    if (score + tie > bestScore) {
      bestScore = score + tie;
      bestAgent = cand;
    }
  }

  return bestAgent;
}

/**
 * Gerencia a sucessão quando o Profeta Iluminado morre:
 * se houver discípulo com vínculo (afinidade >= 35), consagra imediatamente;
 * caso contrário, coloca a estátua da vila em luto silencioso por 2–3 dias antes da próxima ordenação.
 */
export function handleProphetLoss(
  deadAgent: Agent,
  world: WorldState,
  emitEvent?: LostGodEventEmitter
): void {
  if (!deadAgent.prophet || deadAgent.species !== 'human') return;
  const statues = world.lostGodStatues ?? [];
  const statue =
    statues.find((s) => s.id === deadAgent.prophet?.statueId) ??
    statues.find((s) => s.aspect === deadAgent.prophet?.aspect) ??
    null;
  if (!statue) return;

  const village = getAgentVillageSafe(world, deadAgent);
  if (!village) return;

  if (!statue.discoveredByVillageIds.includes(village.id)) {
    statue.discoveredByVillageIds.push(village.id);
    syncVillageDiscoveredStatues(world);
  }

  // Se outro profeta vivo já existir nesta vila por algum motivo, não duplica
  const otherLivingProphet = world.agents.find(
    (a) =>
      a.alive &&
      a.id !== deadAgent.id &&
      a.villageId === village.id &&
      isSacredProphet(a)
  );
  if (otherLivingProphet) return;

  const disciple = findEligibleSuccessionCandidate(world, village.id, deadAgent, true);
  if (disciple) {
    consecrateProphet(disciple, statue, world, emitEvent);
    return;
  }

  const subRng = createRng(
    ((world.seed || 1) ^ hashStr32(deadAgent.id) ^ (world.time.totalDays + 17)) >>> 0
  );
  const silentDays = 2 + Math.floor(subRng() * 2); // 2 ou 3 dias
  if (!statue.silentUntilDayByVillage) {
    statue.silentUntilDayByVillage = {};
  }
  statue.silentUntilDayByVillage[village.id] = world.time.totalDays + silentDays;

  const meta = LOST_GOD_STATUE_CATALOG[statue.aspect];
  const silenceMsg = `Com a partida de ${deadAgent.name}, a ${meta.statueName} recolheu-se em silêncio por ${silentDays} dias em ${village.name}.`;
  withBackstageCause(
    'faith',
    'statue_silent_mourning',
    {
      actorId: deadAgent.id,
      targetId: statue.id,
      villageId: village.id,
      time: world.time,
      summary: silenceMsg,
      data: { aspect: statue.aspect, silentDays },
    },
    () => {
      if (emitEvent) {
        emitEvent('discovery', silenceMsg, { x: statue.x, y: statue.y });
      }
    }
  );
}

/**
 * Chamado diariamente em handleNewDayEcosystem para encerrar períodos de silêncio expirados
 * e ordenar o próximo discípulo apto da vila.
 */
export function processLostGodSuccessionDaily(
  world: WorldState,
  emitEvent?: LostGodEventEmitter
): void {
  const statues = world.lostGodStatues ?? [];
  if (statues.length === 0) return;

  for (let i = 0; i < world.villages.length; i++) {
    const village = world.villages[i];
    if (!hasVillageDiscoveredLostGod(village, world)) continue;
    if (getVillageLivingProphet(world, village.id)) continue;

    // Prioriza exclusivamente a estátua da fé ancorada da vila (`primaryFaith`) quando já definida
    let chosenStatue: LostGodStatue | null = null;
    if (village.primaryFaith) {
      const anchored = statues.find(
        (s) =>
          s.aspect === village.primaryFaith &&
          s.discoveredByVillageIds.includes(village.id) &&
          world.time.totalDays >= (s.silentUntilDayByVillage?.[village.id] ?? 0)
      );
      if (anchored) chosenStatue = anchored;
    } else {
      for (let j = 0; j < statues.length; j++) {
        const s = statues[j];
        if (!s.discoveredByVillageIds.includes(village.id)) continue;
        const silentUntil = s.silentUntilDayByVillage?.[village.id] ?? 0;
        if (world.time.totalDays >= silentUntil) {
          chosenStatue = s;
          break;
        }
      }
    }
    if (!chosenStatue) continue;

    const candidate = findEligibleSuccessionCandidate(world, village.id, null, false);
    if (candidate) {
      consecrateProphet(candidate, chosenStatue, world, emitEvent);
    }
  }
}

export function tryCompleteSilentSuccessionAtStatue(
  agent: Agent,
  statue: LostGodStatue,
  world: WorldState,
  emitEvent?: LostGodEventEmitter
): boolean {
  if (!isEligibleProphetCandidate(agent)) return false;
  const village = getAgentVillageSafe(world, agent);
  if (!village) return false;
  if (!statue.discoveredByVillageIds.includes(village.id)) return false;
  if (village.primaryFaith && statue.aspect !== village.primaryFaith) return false;
  if (getVillageLivingProphet(world, village.id)) return false;
  const silentUntil = statue.silentUntilDayByVillage?.[village.id] ?? 0;
  if (world.time.totalDays < silentUntil) return false;
  return consecrateProphet(agent, statue, world, emitEvent);
}

/**
 * Atualiza descobertas de estátuas quando aldeões se aproximam (<= 240 px) ou revelam a célula na névoa.
 */
export function updateLostGodDiscovery(
  world: WorldState,
  emitEvent?: LostGodEventEmitter
): void {
  const statues = world.lostGodStatues ?? [];
  if (statues.length === 0 || world.villages.length === 0) return;

  const fog = world.fogOfWar;
  const fogBytes = fog ? base64ToUint8Array(fog.exploredData) : undefined;
  let dirtyVillages = false;

  for (let sIdx = 0; sIdx < statues.length; sIdx++) {
    const statue = statues[sIdx];
    const meta = LOST_GOD_STATUE_CATALOG[statue.aspect];

    // 1. Proximidade direta de qualquer morador vivo na superfície
    for (let aIdx = 0; aIdx < world.agents.length; aIdx++) {
      const ag = world.agents[aIdx];
      if (
        !ag.alive ||
        ag.species !== 'human' ||
        ag.inDungeonId ||
        ag.captiveInStructureId ||
        ag.unconscious
      ) {
        continue;
      }
      const d = Math.hypot(ag.x - statue.x, ag.y - statue.y);
      if (d > STATUE_DISCOVERY_PROXIMITY) continue;

      const village = getAgentVillageSafe(world, ag);
      if (!village) continue;

      const isNewForVillage = !statue.discoveredByVillageIds.includes(village.id);
      if (isNewForVillage) {
        statue.discoveredByVillageIds.push(village.id);
        anchorVillagePrimaryFaith(village, statue.aspect);
        dirtyVillages = true;
        if (!statue.firstDiscovererName) {
          statue.firstDiscovererName = ag.name;
        }
        withBackstageCause(
          'faith',
          'statue_discovered',
          {
            actorId: ag.id,
            targetId: statue.id,
            villageId: village.id,
            time: world.time,
            summary: `${ag.name} (${village.name}) revelou a ${statue.name} (${meta.aspectLabel})`,
            data: { aspect: statue.aspect, method: 'proximity' },
          },
          () => {
            addDiaryEntry(
              ag,
              world.time,
              `Descobriu a antiga ${statue.name} (${meta.aspectLabel}) além das clareiras.`,
              'milestone',
              `statue_disc_${statue.aspect}`
            );
            pushVillageHistory(
              village,
              `Ano ${world.time.year}: ${ag.name} revelou a ${statue.name} (${meta.aspectLabel}).`
            );
            if (emitEvent) {
              emitEvent(
                'discovery',
                `${ag.name} (${village.name}) revelou a ${statue.name}, santuário antigo de ${meta.aspectLabel}!`,
                { agentId: ag.id, x: statue.x, y: statue.y }
              );
            }
          }
        );
      }

      if (
        !getVillageLivingProphet(world, village.id) &&
        (!village.primaryFaith || statue.aspect === village.primaryFaith)
      ) {
        const silentUntil = statue.silentUntilDayByVillage?.[village.id] ?? 0;
        if (world.time.totalDays >= silentUntil) {
          const ordained = consecrateProphet(ag, statue, world, emitEvent);
          if (!ordained) {
            const fallback = findEligibleSuccessionCandidate(world, village.id, null, false);
            if (fallback) {
              consecrateProphet(fallback, statue, world, emitEvent);
            }
          }
        }
      }
    }

    // 2. Descoberta pela Névoa de Guerra quando um explorador revelou a célula
    if (fog && fogBytes && isWorldPointExplored(fog, statue.x, statue.y, fogBytes)) {
      let explorer: Agent | null = null;
      let explorerDist = 440;
      for (let aIdx = 0; aIdx < world.agents.length; aIdx++) {
        const ag = world.agents[aIdx];
        if (!ag.alive || ag.species !== 'human' || ag.inDungeonId || ag.captiveInStructureId) {
          continue;
        }
        const d = Math.hypot(ag.x - statue.x, ag.y - statue.y);
        if (d < explorerDist) {
          explorerDist = d;
          explorer = ag;
        }
      }
      const fallbackVillage = explorer
        ? getAgentVillageSafe(world, explorer)
        : world.villages.length === 1
          ? world.villages[0]
          : null;
      if (
        fallbackVillage &&
        !statue.discoveredByVillageIds.includes(fallbackVillage.id)
      ) {
        statue.discoveredByVillageIds.push(fallbackVillage.id);
        anchorVillagePrimaryFaith(fallbackVillage, statue.aspect);
        dirtyVillages = true;
        if (!statue.firstDiscovererName && explorer) {
          statue.firstDiscovererName = explorer.name;
        }
        withBackstageCause(
          'faith',
          'statue_discovered',
          {
            actorId: explorer?.id,
            targetId: statue.id,
            villageId: fallbackVillage.id,
            time: world.time,
            summary: `${explorer ? explorer.name : fallbackVillage.name} avistou a ${statue.name} (${meta.aspectLabel})`,
            data: { aspect: statue.aspect, method: 'fog' },
          },
          () => {
            pushVillageHistory(
              fallbackVillage,
              `Ano ${world.time.year}: ${explorer ? explorer.name : fallbackVillage.name} avistou a ${statue.name} (${meta.aspectLabel}).`
            );
            if (emitEvent) {
              emitEvent(
                'discovery',
                `${explorer ? explorer.name : fallbackVillage.name} avistou a ${statue.name} através da névoa!`,
                { ...(explorer ? { agentId: explorer.id } : {}), x: statue.x, y: statue.y }
              );
            }
          }
        );
        const silentUntil = statue.silentUntilDayByVillage?.[fallbackVillage.id] ?? 0;
        if (
          !getVillageLivingProphet(world, fallbackVillage.id) &&
          (!fallbackVillage.primaryFaith || statue.aspect === fallbackVillage.primaryFaith) &&
          world.time.totalDays >= silentUntil
        ) {
          const targetAgent =
            explorer && isEligibleProphetCandidate(explorer)
              ? explorer
              : findEligibleSuccessionCandidate(world, fallbackVillage.id, null, false);
          if (targetAgent) {
            consecrateProphet(targetAgent, statue, world, emitEvent);
          }
        }
      }
    }
  }

  if (dirtyVillages) {
    syncVillageDiscoveredStatues(world);
  }
}

function computeSimpleColdResist(agent: Agent): number {
  if (isSacredProphet(agent)) return 0.72;
  let resist = 0;
  const eq = agent.equipment;
  if (eq) {
    if (eq.armorTier === 'iron' || eq.armorCategory === 'heavy') resist += 0.52;
    else if (eq.armorTier === 'stone' || eq.armorCategory === 'medium') resist += 0.36;
    else if (eq.armorTier === 'wood' || eq.armorCategory === 'light') resist += 0.22;
  }
  if (agent.race === 'dwarf' || agent.race === 'orc') resist += 0.2;
  if (agent.innateTraits.includes('Vigoroso')) resist += 0.15;
  return Math.min(0.95, resist);
}

/**
 * Guardrails de segurança para peregrinação física até uma estátua descoberta.
 */
export function canSafelyPilgrimageToStatue(
  agent: Agent,
  statue: LostGodStatue,
  world: WorldState,
  village: Village
): boolean {
  if (!agent.alive || agent.species !== 'human' || agent.lifeStage === 'child') return false;
  if (agent.unconscious || agent.inDungeonId || agent.captiveInStructureId) return false;
  if (!statue.discoveredByVillageIds.includes(village.id)) return false;

  if (world.activeGoblinRaid && world.activeGoblinRaid.targetVillageId === village.id) {
    return false;
  }

  if (
    agent.needs.hunger >= 65 ||
    agent.needs.energy <= 35 ||
    agent.needs.health < 60
  ) {
    return false;
  }

  if (
    world.time.season === 'Inverno' &&
    !isSacredProphet(agent) &&
    computeSimpleColdResist(agent) < 0.35
  ) {
    return false;
  }

  const dist = Math.hypot(statue.x - agent.x, statue.y - agent.y);
  if (dist > STATUE_PILGRIMAGE_MAX_DIST) return false;

  if (
    !isBridgeActive(world.map.bridge) &&
    !arePointsSameSideOfRiver(agent.x, agent.y, statue.x, statue.y, world.map)
  ) {
    return false;
  }

  const monsters = world.monsters ?? [];
  for (let i = 0; i < monsters.length; i++) {
    const m = monsters[i];
    if (m.state === 'dead' || m.hp <= 0) continue;
    if (
      Math.hypot(m.x - agent.x, m.y - agent.y) <= 380 ||
      Math.hypot(m.x - statue.x, m.y - statue.y) <= 380
    ) {
      return false;
    }
  }

  return true;
}

export function findNearestSafeStatueForAgent(
  agent: Agent,
  world: WorldState,
  village: Village
): LostGodStatue | null {
  const statues = world.lostGodStatues ?? [];
  let best: LostGodStatue | null = null;
  let bestDist = Infinity;

  for (let i = 0; i < statues.length; i++) {
    const s = statues[i];
    if (!canSafelyPilgrimageToStatue(agent, s, world, village)) continue;
    const d = Math.hypot(s.x - agent.x, s.y - agent.y);
    // Profeta prioriza purificar estátua profanada da própria vila; senão prefere a da própria vertente
    const needsPurification =
      Boolean(agent.prophet) &&
      Boolean(s.desecratedByVillageId) &&
      s.desecratedByVillageId !== village.id &&
      s.discoveredByVillageIds.includes(village.id);
    const weightedDist = needsPurification
      ? d * 0.25
      : agent.prophet?.statueId === s.id
        ? d * 0.72
        : d;
    if (weightedDist < bestDist) {
      bestDist = weightedDist;
      best = s;
    }
  }
  return best;
}

export const FAITH_SHRINE_WOOD_COST = 14;
export const FAITH_SHRINE_MIN_POPULATION = 7;
export const FAITH_SHRINE_MIN_HOUSES = 2;

export function getVillageFaithShrine(
  world: WorldState,
  villageId: string,
  requireComplete = false
): Structure | undefined {
  return world.structures.find(
    (s) =>
      s.villageId === villageId &&
      s.kind === 'faith_shrine' &&
      (!requireComplete || s.complete)
  );
}

/**
 * v0.39.0: Indica se a vila tem fé mobilizada para fins geopolíticos/militares
 * (Profeta vivo OU Santuário concluído — booleano único para nunca empilhar em dobro).
 */
export function isVillageFaithMobilized(world: WorldState, villageId: string): boolean {
  if (getVillageLivingProphet(world, villageId)) return true;
  return Boolean(getVillageFaithShrine(world, villageId, true));
}

/**
 * Encontra um lote seco e livre próximo ao centro da vila para o Santuário da Fé (`faith_shrine`).
 */
export function findFaithShrineSite(
  world: WorldState,
  village: Village,
  rng: () => number
): { x: number; y: number; needsClear: boolean } | null {
  const rings = [175, 222, 270, 320];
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
      if (overlapsBuiltObjects(x, y, 'faith_shrine', world.structures, world.farmPlots)) {
        continue;
      }
      const obs = evaluateNaturalObstacles(
        x,
        y,
        'faith_shrine',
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

export function startFaithShrineConstruction(
  world: WorldState,
  village: Village,
  rng: () => number,
  options?: {
    force?: boolean;
    completeImmediately?: boolean;
    aspectOverride?: LostGodAspect;
  }
): Structure | null {
  const existing = getVillageFaithShrine(world, village.id, false);
  if (existing) {
    if (options?.completeImmediately && !existing.complete) {
      existing.buildProgress = 100;
      existing.complete = true;
      if (options.aspectOverride) {
        const overrideMeta = LOST_GOD_STATUE_CATALOG[options.aspectOverride];
        existing.shrineAspect = options.aspectOverride;
        existing.name = `Santuário da ${overrideMeta.aspectLabel}`;
        existing.roofColor = overrideMeta.accentHex;
      }
      return existing;
    }
    return null;
  }
  if (!options?.force && village.wood < FAITH_SHRINE_WOOD_COST) return null;
  const site = findFaithShrineSite(world, village, rng);
  if (!site) return null;

  const prevWood = village.wood;
  if (!options?.force) {
    village.wood -= FAITH_SHRINE_WOOD_COST;
  } else if (village.wood >= FAITH_SHRINE_WOOD_COST) {
    village.wood -= FAITH_SHRINE_WOOD_COST;
  }
  const woodSpent = prevWood - village.wood;
  if (woodSpent > 0) {
    recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', woodSpent, 'build_faith_shrine', {
      villageId: village.id,
    });
  }
  clearNaturalObstaclesInFootprint(world, site.x, site.y, 'faith_shrine', village);
  const shrineAspect =
    options?.aspectOverride ?? getVillageAnchoredFaith(world, village) ?? undefined;
  const shrineMeta = shrineAspect ? LOST_GOD_STATUE_CATALOG[shrineAspect] : null;
  const completeNow = Boolean(options?.completeImmediately);
  const shrine: Structure = {
    id: `str_${world.nextId++}`,
    kind: 'faith_shrine',
    name: shrineMeta ? `Santuário da ${shrineMeta.aspectLabel}` : 'Santuário da Fé',
    villageId: village.id,
    x: site.x,
    y: site.y,
    buildProgress: completeNow ? 100 : 0,
    complete: completeNow,
    level: 1,
    targetLevel: 1,
    upgrading: false,
    capacity: 0,
    roofColor: shrineMeta?.accentHex ?? '#8E7B64',
    woodTone: '#8C6A4A',
    variant: 0,
    ...(shrineAspect ? { shrineAspect } : {}),
  };
  world.structures.push(shrine);
  emitBackstageEvent('faith', 'faith_shrine_started', {
    targetId: shrine.id,
    villageId: village.id,
    time: world.time,
    summary: `Santuário iniciado em ${village.name}`,
    data: { aspect: shrineAspect, completeNow },
  });
  return shrine;
}

/**
 * v0.40.0: Altera a fé primária de uma vila sincronizando estátua descoberta,
 * Santuário (`shrineAspect`/`name`/`roofColor`) e Profeta vivo (`prophet.aspect`/`statueId`)
 * sem conceder bônus de atributo duplicado.
 */
export function overrideVillagePrimaryFaith(
  world: WorldState,
  village: Village,
  newAspect: LostGodAspect
): {
  ok: boolean;
  previousFaith?: LostGodAspect;
  updatedShrine: boolean;
  updatedProphet: boolean;
  message: string;
} {
  ensureLostGodStatuesInWorld(world);
  const statue = (world.lostGodStatues ?? []).find((s) => s.aspect === newAspect);
  if (!statue) {
    return {
      ok: false,
      updatedShrine: false,
      updatedProphet: false,
      message: 'Estátua correspondente ao aspecto não encontrada no mundo.',
    };
  }

  const previousFaith = village.primaryFaith;
  village.primaryFaith = newAspect;
  if (!statue.discoveredByVillageIds.includes(village.id)) {
    statue.discoveredByVillageIds.push(village.id);
    syncVillageDiscoveredStatues(world);
  }

  const meta = LOST_GOD_STATUE_CATALOG[newAspect];
  let updatedShrine = false;
  const shrine = getVillageFaithShrine(world, village.id, false);
  if (shrine) {
    shrine.shrineAspect = newAspect;
    shrine.name = `Santuário da ${meta.aspectLabel}`;
    shrine.roofColor = meta.accentHex;
    updatedShrine = true;
  }

  let updatedProphet = false;
  const prophet = getVillageLivingProphet(world, village.id);
  if (prophet?.prophet) {
    prophet.prophet.aspect = newAspect;
    prophet.prophet.statueId = statue.id;
    updatedProphet = true;
  }

  pushVillageHistory(
    village,
    `Ano ${world.time.year}: Fé ancorada alterada para ${meta.aspectLabel} por decreto.`
  );
  return {
    ok: true,
    previousFaith,
    updatedShrine,
    updatedProphet,
    message: `Fé de ${village.name} redefinida para ${meta.aspectLabel}${updatedShrine ? ' (Santuário sincronizado)' : ''}${updatedProphet ? ' (Profeta sincronizado)' : ''}.`,
  };
}

/**
 * v0.40.0: Consagra ou substitui o Profeta da vila garantindo teto rígido de 1 Profeta vivo
 * por vila, vagando assento do Conselho e impedindo bônus/traços duplicados.
 */
export function replaceOrConsecrateProphet(
  world: WorldState,
  village: Village,
  aspect?: LostGodAspect,
  preferredAgentId?: string
): { ok: boolean; prophet?: Agent; replaced?: boolean; message: string } {
  ensureLostGodStatuesInWorld(world);
  const targetAspect = aspect ?? village.primaryFaith ?? getVillageAnchoredFaith(world, village) ?? 'light';
  const statue = (world.lostGodStatues ?? []).find((s) => s.aspect === targetAspect);
  if (!statue) {
    return { ok: false, message: 'Não há estátua correspondente para consagração.' };
  }
  const currentProphet = getVillageLivingProphet(world, village.id);
  let candidate: Agent | null = null;
  if (preferredAgentId) {
    const found = world.agents.find(
      (a) =>
        a.id === preferredAgentId &&
        a.villageId === village.id &&
        isEligibleProphetCandidate(a)
    );
    if (!found) {
      return { ok: false, message: 'Morador indicado não está elegível para se tornar Profeta.' };
    }
    candidate = found;
  } else {
    candidate = findEligibleSuccessionCandidate(world, village.id, currentProphet, false);
  }

  if (!candidate) {
    return {
      ok: false,
      message: `${village.name} não possui morador adulto elegível para ser consagrado Profeta.`,
    };
  }

  // Só revela estátua e ancora fé APÓS confirmar candidato elegível
  if (!statue.discoveredByVillageIds.includes(village.id)) {
    statue.discoveredByVillageIds.push(village.id);
    syncVillageDiscoveredStatues(world);
  }

  // Se o escolhido já é o Profeta atual, apenas sincroniza aspecto sem duplicar bônus nem traço
  if (currentProphet && candidate.id === currentProphet.id) {
    if (aspect && village.primaryFaith !== aspect) {
      overrideVillagePrimaryFaith(world, village, aspect);
    }
    return {
      ok: true,
      prophet: currentProphet,
      replaced: false,
      message: `${currentProphet.name} permanece Profeta de ${village.name} (${LOST_GOD_STATUE_CATALOG[targetAspect].aspectLabel}).`,
    };
  }

  let replaced = false;
  if (currentProphet) {
    if (currentProphet.prophet?.statsGranted) {
      currentProphet.prophetStatsGranted = true;
    }
    delete currentProphet.prophet;
    currentProphet.acquiredTraits = currentProphet.acquiredTraits.filter((t) => t !== 'Iluminado');
    replaced = true;
  }

  // consecrateProphet preserva prophetStatsGranted para não duplicar atributos ao alternar ex-Profetas
  const ok = consecrateProphet(candidate, statue, world);
  if (!ok) {
    return { ok: false, message: `Não foi possível consagrar ${candidate.name} como Profeta.` };
  }

  if (aspect && village.primaryFaith !== aspect) {
    overrideVillagePrimaryFaith(world, village, aspect);
  }

  const meta = LOST_GOD_STATUE_CATALOG[targetAspect];
  return {
    ok: true,
    prophet: candidate,
    replaced,
    message: replaced
      ? `${candidate.name} substituiu ${currentProphet!.name} como Profeta de ${meta.aspectLabel} em ${village.name}.`
      : `${candidate.name} consagrado Profeta de ${meta.aspectLabel} em ${village.name}.`,
  };
}

/**
 * v0.40.0: Danifica ou destrói o Santuário da Fé (`faith_shrine`) de uma vila.
 */
export function damageOrDestroyFaithShrine(
  world: WorldState,
  village: Village,
  mode: 'damage' | 'destroy'
): { ok: boolean; shrineName?: string; message: string } {
  const shrine = getVillageFaithShrine(world, village.id, false);
  if (!shrine) {
    return {
      ok: false,
      message: `${village.name} não possui um Santuário da Fé erguido.`,
    };
  }
  const shrineName = shrine.name;
  if (mode === 'destroy') {
    world.structures = world.structures.filter((s) => s.id !== shrine.id);
    pushVillageHistory(village, `Ano ${world.time.year}: ${shrineName} foi destruído.`);
    return {
      ok: true,
      shrineName,
      message: `${shrineName} em ${village.name} foi destruído.`,
    };
  }
  const currentProgress = shrine.buildProgress ?? 100;
  const damagedProgress = Math.min(currentProgress, Math.max(0, Math.round(currentProgress * 0.45)));
  shrine.complete = false;
  shrine.buildProgress = damagedProgress;
  pushVillageHistory(village, `Ano ${world.time.year}: ${shrineName} foi danificado.`);
  return {
    ok: true,
    shrineName,
    message: `${shrineName} em ${village.name} foi danificado (${shrine.buildProgress}%).`,
  };
}
