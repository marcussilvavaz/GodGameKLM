import {
  CHUNK_HEIGHT,
  CHUNK_WIDTH,
  getChunkKeyFromPoint,
  getMapGridDims,
} from '../types/world';
import type {
  Agent,
  BackyardKind,
  MapGridSource,
  Structure,
  Village,
  WorldState,
} from '../types/world';
import { getAgentVillage } from './villages';
import { getMarshalMilitiaBonus } from './council';
import { recordCoinDelta, recordLedgerFlow } from './backstageHistory';

export const BACKYARD_KINDS: readonly BackyardKind[] = ['coop', 'garden', 'apiary'];
export const MILITIA_RALLY_MAX_SEC = 3.5;
export const MILITIA_IMMEDIATE_CANCEL_DIST = 220;
export const TERRITORY_CLAIM_THRESHOLDS: readonly number[] = [
  0, 28, 56, 88, 124, 165, 210, 260, 315,
];

/* ============================================================================
 * 1. QUINTAIS PRODUTIVOS (house Lv.2 / Lv.3) — 1x/dia, zero lotes físicos extras
 * ========================================================================== */

/**
 * Atribui um tipo de quintal produtivo (`coop` | `garden` | `apiary`) a uma casa Lv.2/Lv.3
 * se ela ainda não possuir um. Mantém variedade equilibrada e determinística.
 */
export function assignHouseBackyardKind(
  structure: Structure,
  rng?: () => number
): BackyardKind | undefined {
  if (structure.kind !== 'house' || structure.level < 2) {
    return undefined;
  }
  if (
    structure.backyardKind === 'coop' ||
    structure.backyardKind === 'garden' ||
    structure.backyardKind === 'apiary'
  ) {
    return structure.backyardKind;
  }

  let idx = 0;
  if (rng) {
    idx = Math.floor(rng() * BACKYARD_KINDS.length) % BACKYARD_KINDS.length;
  } else {
    const idNum = Number.parseInt(structure.id.replace(/\D+/g, ''), 10);
    const seed = Number.isFinite(idNum) ? idNum : structure.variant ?? 0;
    idx = Math.abs(seed) % BACKYARD_KINDS.length;
  }
  const chosen = BACKYARD_KINDS[idx] ?? 'garden';
  structure.backyardKind = chosen;
  return chosen;
}

/**
 * Executa a produção diária passiva (1×/dia) dos quintais produtivos das casas Lv.2/Lv.3,
 * creditando comida/moedas diretamente à vila dona e aos residentes, sem criar `farmPlots` extras.
 */
export function runDailyBackyardProduction(
  world: WorldState,
  rng?: () => number
): { totalFood: number; totalCoins: number; activeHouses: number } {
  let totalFood = 0;
  let totalCoins = 0;
  let activeHouses = 0;

  if (!Array.isArray(world.structures) || !Array.isArray(world.villages) || world.villages.length === 0) {
    return { totalFood, totalCoins, activeHouses };
  }

  const isWinter = world.time.season === 'Inverno';
  const villageById = new Map<string, Village>(world.villages.map((v) => [v.id, v]));
  const aliveByVillage = new Map<string, Agent[]>();
  for (const a of world.agents) {
    if (!a.alive || a.species !== 'human') continue;
    const list = aliveByVillage.get(a.villageId) ?? [];
    list.push(a);
    aliveByVillage.set(a.villageId, list);
  }

  for (const house of world.structures) {
    if (house.kind !== 'house' || !house.complete || house.level < 2) continue;

    const kind = assignHouseBackyardKind(house, rng);
    if (!kind) continue;

    const village = villageById.get(house.villageId) ?? world.villages[0];
    if (!village) continue;

    activeHouses += 1;
    const villageAgents = aliveByVillage.get(village.id) ?? [];
    const foodCap = Math.max(90, villageAgents.length * 18);

    // Bônus doméstico leve quando moradores ou idosos descansam/ficam perto da casa
    const tendedNearby = villageAgents.some(
      (a) =>
        (a.homeId === house.id || a.lifeStage === 'elder') &&
        (a.isInsideHouse ||
          a.action === 'resting' ||
          a.action === 'socializing' ||
          a.action === 'wandering') &&
        Math.hypot(a.x - house.x, a.y - house.y) <= 165
    );
    const tendBonus = tendedNearby ? 1 : 0;

    let foodProduced = 0;
    let coinsProduced = 0;

    if (kind === 'coop') {
      // Galinheiro (ovos e aves): estável o ano todo
      foodProduced = (house.level >= 3 ? 2 : 1) + tendBonus;
    } else if (kind === 'garden') {
      // Horta doméstica: produz vegetais/temperos (reduzida no Inverno)
      const base = house.level >= 3 ? 2 : 1;
      foodProduced = isWinter ? (tendBonus > 0 ? 1 : 0) : base + tendBonus;
    } else if (kind === 'apiary') {
      // Apiário: mel (comida leve fora do Inverno) + cera/mel em moedas para a casa/mercado
      foodProduced = isWinter ? 0 : 1;
      coinsProduced = (house.level >= 3 ? 3 : 2) + tendBonus;
    }

    if (foodProduced > 0 && village.food < foodCap) {
      const credit = Math.min(foodProduced, Math.max(0, foodCap - village.food));
      if (credit > 0) {
        village.food += credit;
        totalFood += credit;
        recordLedgerFlow('food', 'created', 'external', 'village_stock', credit, 'backyard_production', {
          villageId: village.id,
          time: world.time,
        });
      }
    }

    if (coinsProduced > 0) {
      const beneficiary =
        villageAgents.find((a) => a.homeId === house.id && a.lifeStage !== 'child') ??
        villageAgents.find((a) => a.lifeStage === 'elder') ??
        villageAgents.find((a) => a.lifeStage !== 'child');
      if (beneficiary) {
        const prev = beneficiary.coins ?? 0;
        beneficiary.coins = Math.min(9999, prev + coinsProduced);
        recordCoinDelta('lifecycle_spawn', beneficiary.coins - prev);
        totalCoins += coinsProduced;
      } else {
        const stall = world.structures.find(
          (s) => s.kind === 'market_stall' && s.complete && s.villageId === village.id
        );
        if (stall) {
          const prev = stall.stallCoins ?? 0;
          stall.stallCoins = Math.min(9999, prev + coinsProduced);
          recordCoinDelta('lifecycle_spawn', stall.stallCoins - prev);
          totalCoins += coinsProduced;
        }
      }
    }
  }

  return { totalFood, totalCoins, activeHouses };
}

/* ============================================================================
 * 2. REUNIÃO BREVE DE MILÍCIA NO `clan_banner` (máx. 3.5s, cancela < 220px)
 * ========================================================================== */

/**
 * Localiza o `clan_banner` pertencente estritamente ao clã e à vila do agente.
 * Nunca retorna estandarte de outra vila.
 */
export function findAgentVillageClanBanner(
  world: Pick<WorldState, 'structures'>,
  agent: Pick<Agent, 'clanId' | 'villageId'>
): Structure | null {
  if (!agent.clanId || !agent.villageId) return null;
  return (
    world.structures.find(
      (s) =>
        s.kind === 'clan_banner' &&
        s.complete &&
        s.villageId === agent.villageId &&
        (s.clanId ?? s.villageId) === agent.clanId
    ) ?? null
  );
}

/**
 * Limpa os campos transitórios de reunião de milícia do agente.
 */
export function clearAgentMilitiaRally(agent: Agent): void {
  agent.militiaRallyBannerId = undefined;
  agent.militiaRallyUntilSec = undefined;
}

/**
 * Inicia uma reunião breve de milícia (máx. 3.5s) no `clan_banner` da própria vila do defensor.
 * Cancela/ignora imediatamente se a ameaça estiver a `< 220px` do defensor ou do centro da vila.
 */
export function triggerClanMilitiaRally(
  world: WorldState,
  agent: Agent,
  threatX: number,
  threatY: number
): boolean {
  if (
    !agent.alive ||
    agent.species !== 'human' ||
    !agent.clanId ||
    agent.partyId ||
    agent.inDungeonId ||
    agent.lifeStage === 'child'
  ) {
    clearAgentMilitiaRally(agent);
    return false;
  }

  const village = getAgentVillage(world, agent);
  const distAgentToThreat = Math.hypot(threatX - agent.x, threatY - agent.y);
  const distVillageToThreat = village
    ? Math.hypot(threatX - village.centerX, threatY - village.centerY)
    : Infinity;

  if (
    distAgentToThreat < MILITIA_IMMEDIATE_CANCEL_DIST ||
    distVillageToThreat < MILITIA_IMMEDIATE_CANCEL_DIST
  ) {
    clearAgentMilitiaRally(agent);
    return false;
  }

  const banner = findAgentVillageClanBanner(world, agent);
  if (!banner) {
    clearAgentMilitiaRally(agent);
    return false;
  }

  agent.militiaRallyBannerId = banner.id;
  agent.militiaRallyUntilSec = (world.elapsedRealSeconds ?? 0) + MILITIA_RALLY_MAX_SEC;
  agent.actionLabel = 'Reunindo milícia no estandarte';
  return true;
}

/**
 * Avalia o estado da reunião breve de milícia de um defensor em combate:
 * - Cancela imediatamente para combate direto se a ameaça estiver `< 220px`;
 * - Encerra após no máximo `3.5s` (ou assim que o defensor e 1 aliado de clã se reúnem no estandarte),
 *   concedendo um bônus leve de coesão/moral ao avançar.
 */
export function stepAgentMilitiaRally(
  world: WorldState,
  agent: Agent,
  threatX: number,
  threatY: number
): { mode: 'rallying' | 'engage'; banner?: Structure; cohesionBonus: boolean } {
  if (!agent.militiaRallyBannerId || agent.militiaRallyUntilSec === undefined) {
    return { mode: 'engage', cohesionBonus: false };
  }

  const village = getAgentVillage(world, agent);
  const distAgentToThreat = Math.hypot(threatX - agent.x, threatY - agent.y);
  const distVillageToThreat = village
    ? Math.hypot(threatX - village.centerX, threatY - village.centerY)
    : Infinity;

  // Regra crítica: ameaça próxima (< 220px) cancela reunião e força combate direto imediato
  if (
    distAgentToThreat < MILITIA_IMMEDIATE_CANCEL_DIST ||
    distVillageToThreat < MILITIA_IMMEDIATE_CANCEL_DIST
  ) {
    clearAgentMilitiaRally(agent);
    return { mode: 'engage', cohesionBonus: false };
  }

  const banner = world.structures.find(
    (s) =>
      s.id === agent.militiaRallyBannerId &&
      s.kind === 'clan_banner' &&
      s.complete &&
      s.villageId === agent.villageId
  );
  if (!banner) {
    clearAgentMilitiaRally(agent);
    return { mode: 'engage', cohesionBonus: false };
  }

  const nowSec = world.elapsedRealSeconds ?? 0;
  const distToBanner = Math.hypot(banner.x - agent.x, banner.y - agent.y);
  const ralliedWithClanAlly =
    distToBanner <= 46 &&
    world.agents.some(
      (other) =>
        other.alive &&
        other.id !== agent.id &&
        other.species === 'human' &&
        other.villageId === agent.villageId &&
        other.clanId === agent.clanId &&
        other.action === 'defending' &&
        Math.hypot(other.x - banner.x, other.y - banner.y) <= 68
    );

  if (nowSec >= agent.militiaRallyUntilSec || ralliedWithClanAlly) {
    clearAgentMilitiaRally(agent);
    // Pequeno bônus de moral/coesão ao avançar reunido pelo estandarte do clã (reforçado pelo Marechal da vila)
    const marshalBonus = getMarshalMilitiaBonus(world, agent.villageId);
    agent.needs.energy = Math.min(100, agent.needs.energy + 4 + marshalBonus.energyBonus);
    if (marshalBonus.active && marshalBonus.healthBonus > 0) {
      agent.needs.health = Math.min(100, agent.needs.health + marshalBonus.healthBonus);
    }
    return { mode: 'engage', banner, cohesionBonus: true };
  }

  return { mode: 'rallying', banner, cohesionBonus: false };
}

/* ============================================================================
 * 3. INFLUÊNCIA TERRITORIAL 3×3 (`Village.influence` & `claimedChunks`)
 * ========================================================================== */

export function parseChunkKey(
  key: string,
  map?: MapGridSource | null
): { col: number; row: number } | null {
  const parts = key.split(',');
  if (parts.length !== 2) return null;
  const col = Number.parseInt(parts[0], 10);
  const row = Number.parseInt(parts[1], 10);
  if (!Number.isFinite(col) || !Number.isFinite(row)) return null;
  const { cols, rows } = getMapGridDims(map);
  if (col < 0 || col >= cols || row < 0 || row >= rows) return null;
  return { col, row };
}

export function getAdjacentChunkKeys(key: string, map?: MapGridSource | null): string[] {
  const parsed = parseChunkKey(key, map);
  if (!parsed) return [];
  const { cols, rows } = getMapGridDims(map);
  const deltas: Array<[number, number]> = [
    [0, -1],
    [1, 0],
    [0, 1],
    [-1, 0],
  ];
  const out: string[] = [];
  for (const [dc, dr] of deltas) {
    const nc = parsed.col + dc;
    const nr = parsed.row + dr;
    if (nc >= 0 && nc < cols && nr >= 0 && nr < rows) {
      out.push(`${nc},${nr}`);
    }
  }
  return out;
}

/**
 * Calcula a Influência Territorial da vila (executado 1×/dia) com base em população,
 * casas Lv.2/Lv.3, Guilda, monumentos/estandartes e clãs ativos.
 */
export function computeVillageInfluence(world: WorldState, village: Village): number {
  const aliveResidents = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  ).length;

  let structurePoints = 0;
  for (const s of world.structures) {
    if (!s.complete || s.villageId !== village.id) continue;
    if (s.kind === 'house') {
      if (s.level >= 3) structurePoints += 11;
      else if (s.level === 2) structurePoints += 6;
      else structurePoints += 2;
    } else if (s.kind === 'adventurer_guild') {
      structurePoints += s.level >= 2 ? 25 : 15;
    } else if (
      s.kind === 'clan_banner' ||
      s.kind === 'memorial_family_tomb' ||
      s.kind === 'water_well' ||
      s.kind === 'market_stall' ||
      s.kind === 'blacksmith_forge' ||
      s.kind === 'watchtower_wood' ||
      s.kind === 'herbalist_hut'
    ) {
      structurePoints += 5;
    }
  }

  const activeClans = (world.clans ?? []).filter(
    (c) => !c.extinct && (c.villageId ?? world.villages[0]?.id) === village.id
  ).length;

  return Math.max(0, Math.round(aliveResidents * 3 + structurePoints + activeClans * 6));
}

/**
 * Atualiza `Village.influence` e expande `Village.claimedChunks` (1×/dia) na grade 3×3
 * sem jamais invadir ou sobrescrever chunks já reivindicados por outra vila.
 */
export function updateTerritorialInfluenceDaily(
  world: WorldState,
  options?: { maxClaimsPerVillage?: number }
): void {
  if (!Array.isArray(world.villages) || world.villages.length === 0) return;

  const { totalChunks } = getMapGridDims(world.map);
  const maxNewClaims = Math.max(1, options?.maxClaimsPerVillage ?? 1);
  const globalClaimed = new Map<string, string>(); // chunkKey -> villageId

  // 1. Garante que cada vila tenha seu próprio chunk-sede registrado sem conflito
  for (const village of world.villages) {
    const homeChunk = getChunkKeyFromPoint(world.map, village.centerX, village.centerY);
    const cleaned: string[] = [];
    const raw = Array.isArray(village.claimedChunks) ? village.claimedChunks : [];
    for (const key of raw) {
      if (!parseChunkKey(key, world.map)) continue;
      if (cleaned.includes(key)) continue;
      const owner = globalClaimed.get(key);
      if (owner && owner !== village.id) continue;
      cleaned.push(key);
      globalClaimed.set(key, village.id);
    }
    if (cleaned.length === 0 && !globalClaimed.has(homeChunk)) {
      cleaned.push(homeChunk);
      globalClaimed.set(homeChunk, village.id);
    }
    village.claimedChunks = cleaned.slice(0, totalChunks);
  }

  // 2. Recalcula influência e reivindica chunks adjacentes livres por limiares
  for (const village of world.villages) {
    const influence = computeVillageInfluence(world, village);
    village.influence = influence;

    const claimed = village.claimedChunks ?? [];
    let desiredCount = 1;
    for (let i = 1; i < TERRITORY_CLAIM_THRESHOLDS.length; i++) {
      if (influence >= TERRITORY_CLAIM_THRESHOLDS[i]) {
        desiredCount = i + 1;
      }
    }
    if (totalChunks > TERRITORY_CLAIM_THRESHOLDS.length) {
      const lastBase = TERRITORY_CLAIM_THRESHOLDS[TERRITORY_CLAIM_THRESHOLDS.length - 1];
      if (influence > lastBase) {
        desiredCount += Math.floor((influence - lastBase) / 45);
      }
    }
    desiredCount = Math.min(totalChunks, desiredCount);

    let claimedToday = 0;
    while (claimed.length < desiredCount && claimedToday < maxNewClaims) {
      const candidateSet = new Set<string>();
      for (const ownedKey of claimed) {
        for (const adj of getAdjacentChunkKeys(ownedKey, world.map)) {
          if (!globalClaimed.has(adj)) {
            candidateSet.add(adj);
          }
        }
      }
      if (candidateSet.size === 0) break;

      // Escolhe o chunk adjacente livre mais próximo do centro da vila (desempate determinístico por chave)
      let bestKey: string | null = null;
      let bestDist = Infinity;
      for (const candKey of candidateSet) {
        const parsed = parseChunkKey(candKey, world.map);
        if (!parsed) continue;
        const cx = parsed.col * CHUNK_WIDTH + CHUNK_WIDTH * 0.5;
        const cy = parsed.row * CHUNK_HEIGHT + CHUNK_HEIGHT * 0.5;
        const d = Math.hypot(cx - village.centerX, cy - village.centerY);
        if (d < bestDist || (Math.abs(d - bestDist) < 1 && bestKey !== null && candKey < bestKey)) {
          bestDist = d;
          bestKey = candKey;
        }
      }
      if (!bestKey) break;

      claimed.push(bestKey);
      globalClaimed.set(bestKey, village.id);
      claimedToday += 1;
    }

    village.claimedChunks = claimed;
  }
}

/**
 * Retorna true se a posição `(x, y)` estiver dentro dos chunks reivindicados pela própria vila do agente
 * (usado para conceder bônus leve de coleta/segurança em território consolidado).
 */
export function isPositionInOwnClaimedTerritory(
  world: Pick<WorldState, 'villages'> & Partial<Pick<WorldState, 'map'>>,
  agent: Pick<Agent, 'villageId' | 'x' | 'y'>,
  x = agent.x,
  y = agent.y
): boolean {
  const village = getAgentVillage(world, agent);
  if (!village || !Array.isArray(village.claimedChunks) || village.claimedChunks.length === 0) {
    return false;
  }
  const key = getChunkKeyFromPoint(world.map, x, y);
  return village.claimedChunks.includes(key);
}
