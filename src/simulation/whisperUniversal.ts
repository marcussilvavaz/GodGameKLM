import type { Agent, Monster, WorldEvent, WorldState } from '../types/world';
import {
  MOUNTAIN_BAND_Y,
  isPointInAnyVillageChunk,
  isPointInWater,
} from './mapGenerator';
import { isNemesisHidden } from './nemesis';
import {
  castWhisperAwakenGift,
  castWhisperComfort,
  castWhisperInduceMeeting,
  castWhisperInspire,
} from './divinePowers';
import type { FollowTarget } from './followLife';

/** Espelha SECONDS_PER_DAY = 150 em engine.ts sem criar import circular */
const SECONDS_PER_DAY_REF = 150;

export const TACTICAL_WHISPER_COOLDOWN_SIM_SEC = 25;
export const LIGHT_WHISPER_COOLDOWN_REAL_MS = 1500;
export const WHISPER_MAX_TEXT_LENGTH = 140;

export type WhisperTargetCategory = 'villager' | 'goblin' | 'bandit' | 'nemesis' | 'monster';

export type UniversalWhisperAction =
  | 'inspire'
  | 'comfort'
  | 'awaken_gift'
  | 'induce_meeting'
  | 'retreat_safe'
  | 'focus_work'
  | 'repel'
  | 'enrage'
  | 'alert_taunt'
  | 'unsupported';

export type WhisperOverrideKind = 'enrage' | 'repel' | 'alert_taunt';

export interface WhisperTacticalOverride {
  kind: WhisperOverrideKind;
  expiresAtSimSec: number;
  anchorX: number;
  anchorY: number;
}

export interface UniversalWhisperChip {
  action: Exclude<UniversalWhisperAction, 'unsupported'>;
  label: string;
  icon: string;
  tactical: boolean;
}

export interface UniversalWhisperResult {
  ok: boolean;
  action: UniversalWhisperAction;
  message: string;
  tactical: boolean;
  cooldownRemainingSec?: number;
  reactionLine?: string;
  silent?: boolean;
}

export interface LocalWhisperClassification {
  action: UniversalWhisperAction;
  reactionLine?: string;
  reasonIfUnsupported?: string;
}

const BOSS_SPECIES_SET = new Set<Monster['species']>([
  'dragon',
  'lich',
  'king_slime',
  'alpha_wolf',
  'spider_matriarch',
  'skeleton_knight',
  'golem',
]);

export const TACTICAL_WHISPER_ACTIONS = new Set<UniversalWhisperAction>([
  'comfort',
  'awaken_gift',
  'retreat_safe',
  'repel',
  'enrage',
  'alert_taunt',
]);

export const LIGHT_WHISPER_ACTIONS = new Set<UniversalWhisperAction>([
  'inspire',
  'focus_work',
  'induce_meeting',
]);

export const ALLOWED_WHISPER_ACTIONS_BY_CATEGORY: Record<
  WhisperTargetCategory,
  readonly Exclude<UniversalWhisperAction, 'unsupported'>[]
> = {
  villager: ['inspire', 'comfort', 'awaken_gift', 'induce_meeting', 'retreat_safe', 'focus_work'],
  goblin: ['alert_taunt', 'enrage', 'repel', 'awaken_gift', 'inspire', 'comfort', 'induce_meeting'],
  bandit: ['alert_taunt', 'enrage', 'repel', 'inspire', 'comfort'],
  nemesis: ['alert_taunt', 'enrage', 'repel'],
  monster: ['alert_taunt', 'enrage', 'repel'],
};

/** Estado puramente transitório em RAM (WeakMap) — zero bytes no save e zero vazamento entre mundos/reloads */
const tacticalCooldownByTarget = new WeakMap<Agent | Monster, number>();
const overrideByEntity = new WeakMap<Agent | Monster, WhisperTacticalOverride>();

const REPEL_PROBE_ANGLES_RAD = [
  0,
  Math.PI / 6,
  -Math.PI / 6,
  Math.PI / 3,
  -Math.PI / 3,
  Math.PI / 2,
  -Math.PI / 2,
  (Math.PI * 3) / 4,
];

/**
 * Tempo contínuo de simulação em segundos (congela em speed 0× e escala em 2×/5×).
 */
export function getWorldSimTimeSec(world: WorldState): number {
  const days = Math.max(0, Number.isFinite(world.time.totalDays) ? world.time.totalDays : 0);
  const progress = Math.max(
    0,
    Math.min(1, Number.isFinite(world.time.dayProgress) ? world.time.dayProgress : 0)
  );
  return (days + progress) * SECONDS_PER_DAY_REF;
}

export function isTacticalWhisperAction(action: UniversalWhisperAction): boolean {
  return TACTICAL_WHISPER_ACTIONS.has(action);
}

export function getWhisperTargetCategory(
  target: { type: 'agent'; agent: Agent } | { type: 'monster'; monster: Monster }
): WhisperTargetCategory {
  if (target.type === 'monster') return 'monster';
  const a = target.agent;
  if (a.nemesis) return 'nemesis';
  if (a.species === 'goblin') return 'goblin';
  if (a.species === 'bandit') return 'bandit';
  return 'villager';
}

export function isActionAllowedForCategory(
  category: WhisperTargetCategory,
  action: UniversalWhisperAction
): action is Exclude<UniversalWhisperAction, 'unsupported'> {
  if (action === 'unsupported') return false;
  return ALLOWED_WHISPER_ACTIONS_BY_CATEGORY[category].includes(action);
}

export function getQuickWhisperChipsForTarget(
  target: { type: 'agent'; agent: Agent } | { type: 'monster'; monster: Monster }
): UniversalWhisperChip[] {
  const category = getWhisperTargetCategory(target);
  if (category === 'villager') {
    return [
      { action: 'inspire', label: 'Inspirar', icon: '💡', tactical: false },
      { action: 'comfort', label: 'Alento', icon: '✨', tactical: true },
      { action: 'awaken_gift', label: 'Dom', icon: '🔮', tactical: true },
      { action: 'induce_meeting', label: 'Encontro', icon: '🤝', tactical: false },
    ];
  }
  if (category === 'goblin' && target.type === 'agent') {
    const chips: UniversalWhisperChip[] = [
      { action: 'alert_taunt', label: 'Provocar', icon: '👁️', tactical: true },
      { action: 'enrage', label: 'Incitar Fúria', icon: '🔥', tactical: true },
      { action: 'repel', label: 'Afugentar', icon: '💨', tactical: true },
    ];
    if (
      target.agent.goblinRole !== 'shaman' &&
      !target.agent.innateTraits.includes('Afinidade Mágica') &&
      target.agent.lifeStage !== 'child'
    ) {
      chips.push({ action: 'awaken_gift', label: 'Despertar Dom', icon: '🔮', tactical: true });
    }
    return chips;
  }
  return [
    { action: 'alert_taunt', label: 'Provocar', icon: '👁️', tactical: true },
    { action: 'enrage', label: 'Incitar Fúria', icon: '🔥', tactical: true },
    { action: 'repel', label: 'Afugentar', icon: '💨', tactical: true },
  ];
}

export function getTargetTacticalCooldownRemainingSec(
  world: WorldState,
  entity: Agent | Monster
): number {
  const expiresAt = tacticalCooldownByTarget.get(entity);
  if (expiresAt === undefined) return 0;
  const nowSim = getWorldSimTimeSec(world);
  const remaining = expiresAt - nowSim;
  if (remaining <= 0) {
    tacticalCooldownByTarget.delete(entity);
    return 0;
  }
  return remaining;
}

export function setTargetTacticalCooldown(
  world: WorldState,
  entity: Agent | Monster,
  durationSec = TACTICAL_WHISPER_COOLDOWN_SIM_SEC
): void {
  tacticalCooldownByTarget.set(entity, getWorldSimTimeSec(world) + Math.max(0, durationSec));
}

export function clearTargetTacticalCooldown(entity: Agent | Monster): void {
  tacticalCooldownByTarget.delete(entity);
}

function isEntityEligibleForOverride(entity: Agent | Monster, world: WorldState): boolean {
  if ('alive' in entity) {
    return (
      entity.alive &&
      !entity.unconscious &&
      !entity.inDungeonId &&
      !entity.captiveInStructureId &&
      !isNemesisHidden(entity, world)
    );
  }
  return entity.state !== 'dead' && entity.hp > 0;
}

export function getActiveWhisperOverride(
  entity: Agent | Monster,
  world: WorldState
): WhisperTacticalOverride | null {
  const ov = overrideByEntity.get(entity);
  if (!ov) return null;
  if (!isEntityEligibleForOverride(entity, world)) {
    overrideByEntity.delete(entity);
    return null;
  }
  if (getWorldSimTimeSec(world) >= ov.expiresAtSimSec) {
    overrideByEntity.delete(entity);
    return null;
  }
  return ov;
}

export function hasActiveWhisperOverride(
  entity: Agent | Monster,
  world: WorldState
): boolean {
  return getActiveWhisperOverride(entity, world) !== null;
}

export function setWhisperOverride(
  entity: Agent | Monster,
  world: WorldState,
  kind: WhisperOverrideKind,
  anchor?: { x: number; y: number }
): WhisperTacticalOverride {
  const isBossOrNemesis =
    'alive' in entity ? Boolean(entity.nemesis) : BOSS_SPECIES_SET.has(entity.species);
  const durationSec = isBossOrNemesis
    ? kind === 'repel'
      ? 6
      : 7
    : kind === 'enrage'
      ? 10
      : kind === 'repel'
        ? 9
        : 8;

  const anchorPoint = anchor ?? findDefaultThreatAnchor(world, entity);
  const ov: WhisperTacticalOverride = {
    kind,
    expiresAtSimSec: getWorldSimTimeSec(world) + durationSec,
    anchorX: anchorPoint.x,
    anchorY: anchorPoint.y,
  };
  overrideByEntity.set(entity, ov);
  return ov;
}

export function clearWhisperOverride(entity: Agent | Monster): void {
  overrideByEntity.delete(entity);
}

function findDefaultThreatAnchor(
  world: WorldState,
  entity: Agent | Monster
): { x: number; y: number } {
  let bestX = world.villages[0]?.centerX ?? world.map.width / 2;
  let bestY = world.villages[0]?.centerY ?? world.map.height / 2;
  let bestDist = Infinity;
  for (let i = 0; i < world.agents.length; i++) {
    const a = world.agents[i];
    if (!a.alive || a.unconscious || a.inDungeonId || a.species !== 'human') continue;
    const d = Math.hypot(a.x - entity.x, a.y - entity.y);
    if (d < bestDist) {
      bestDist = d;
      bestX = a.x;
      bestY = a.y;
    }
  }
  return { x: bestX, y: bestY };
}

/**
 * Calcula um passo seguro de recuo (repel) testando até 8 ângulos contra água, bordas do mapa
 * e chunks de vila (quando proibido). Se todos os 8 ângulos forem bloqueados, retorna `null`
 * para que a criatura permaneça em solo seco sem entrar na água nem travar.
 */
export function computeSafeRepelStep(
  world: WorldState,
  x: number,
  y: number,
  awayFromX: number,
  awayFromY: number,
  stepDist: number,
  opts?: {
    waterMargin?: number;
    forbidVillageChunk?: boolean;
    villageMargin?: number;
  }
): { x: number; y: number; dx: number; dy: number } | null {
  const waterMargin = opts?.waterMargin ?? 26;
  const forbidVillageChunk = Boolean(opts?.forbidVillageChunk);
  const villageMargin = opts?.villageMargin ?? 30;
  const rawDx = x - awayFromX;
  const rawDy = y - awayFromY;
  const baseAngle =
    Math.hypot(rawDx, rawDy) > 1 ? Math.atan2(rawDy, rawDx) : 0;
  const alreadyInVillage =
    forbidVillageChunk && isPointInAnyVillageChunk(world, x, y, villageMargin);

  for (let i = 0; i < REPEL_PROBE_ANGLES_RAD.length; i++) {
    const angle = baseAngle + REPEL_PROBE_ANGLES_RAD[i];
    const nx = x + Math.cos(angle) * stepDist;
    const ny = y + Math.sin(angle) * stepDist;
    if (
      nx < 64 ||
      nx > world.map.width - 64 ||
      ny < MOUNTAIN_BAND_Y + 32 ||
      ny > world.map.height - 64
    ) {
      continue;
    }
    if (isPointInWater(nx, ny, world.map, waterMargin)) continue;
    if (
      forbidVillageChunk &&
      !alreadyInVillage &&
      isPointInAnyVillageChunk(world, nx, ny, villageMargin)
    ) {
      continue;
    }
    return { x: nx, y: ny, dx: nx - x, dy: ny - y };
  }
  return null;
}

/**
 * Verifica compromissos prioritários de um aldeão (contrato da Guilda, escolta de caravana,
 * guerra/duelo, fome/saúde crítica ou perigo imediato).
 */
export function getVillagerBusyCommitmentReason(
  world: WorldState,
  agent: Agent,
  action: 'retreat_safe' | 'focus_work'
): string | null {
  // 1. Contrato ativo da Guilda / Party expedicionária
  const activeAdvParty = (world.adventurerParties ?? []).find(
    (p) => p.memberIds.includes(agent.id) && p.questId !== null
  );
  if (activeAdvParty) {
    return `${agent.name} está comprometido com um contrato ativo da Guilda e não pode abandonar o grupo.`;
  }

  const activeGuildParty = (world.guildParties ?? []).find(
    (gp) =>
      gp.activeQuestId !== null &&
      gp.status !== 'idle' &&
      (gp.leaderId === agent.id ||
        gp.viceLeaderId === agent.id ||
        gp.contractorIds.includes(agent.id) ||
        (agent.partyId !== null && agent.partyId !== undefined && agent.partyId === gp.id))
  );
  if (activeGuildParty) {
    const activeQuest = (world.guildQuests ?? []).find(
      (q) => q.id === activeGuildParty.activeQuestId && q.status === 'active'
    );
    if (activeQuest?.kind === 'escort') {
      return `${agent.name} está escoltando uma caravana e não pode abandonar a escolta.`;
    }
    return `${agent.name} está comprometido com um contrato ativo da Guilda e não pode abandonar o grupo.`;
  }

  // 2. Escolta de caravana ativa
  const caravanEscortPartyId = world.merchantCaravan?.escortPartyId ?? null;
  if (caravanEscortPartyId) {
    const isInCaravanEscort =
      agent.partyId === caravanEscortPartyId ||
      (world.guildParties ?? []).some(
        (gp) =>
          gp.id === caravanEscortPartyId &&
          (gp.leaderId === agent.id ||
            gp.viceLeaderId === agent.id ||
            gp.contractorIds.includes(agent.id))
      );
    if (isInCaravanEscort) {
      return `${agent.name} está escoltando a caravana mercante e não pode se afastar agora.`;
    }
  }

  // 3. Missão de guerra / reforço aliado / duelo de vingança
  if (agent.diplomaticMission && !agent.diplomaticMission.resolved) {
    return `${agent.name} está mobilizado em campanha de guerra e não pode desviar da marcha.`;
  }
  if (agent.vendettaMission) {
    return `${agent.name} está comprometido em um duelo de vingança e ignora o desvio.`;
  }

  if (action === 'focus_work') {
    if (agent.needs.hunger >= 85 || agent.needs.health < 35) {
      return `${agent.name} precisa cuidar da própria sobrevivência (fome ou saúde crítica) antes de focar em tarefas.`;
    }
    if (
      agent.action === 'defending' ||
      agent.action === 'fleeing' ||
      agent.action === 'raiding'
    ) {
      return `${agent.name} está em perigo imediato e não pode retomar tarefas agora.`;
    }
    const nearbyHostileMonster = (world.monsters ?? []).some(
      (m) =>
        m.state !== 'dead' &&
        m.hp > 0 &&
        m.dungeonId === null &&
        Math.hypot(m.x - agent.x, m.y - agent.y) <= 150
    );
    const nearbyHostileNpc = world.agents.some(
      (other) =>
        other.alive &&
        !other.unconscious &&
        !other.inDungeonId &&
        !isNemesisHidden(other, world) &&
        (other.species === 'goblin' || other.species === 'bandit') &&
        Math.hypot(other.x - agent.x, other.y - agent.y) <= 150
    );
    if (nearbyHostileMonster || nearbyHostileNpc) {
      return `${agent.name} está sob ameaça imediata e não pode focar em tarefas agora.`;
    }
  }

  return null;
}

export interface RevalidatedWhisperTarget {
  valid: boolean;
  hidden?: boolean;
  reason?: string;
  entity?: Agent | Monster;
  category?: WhisperTargetCategory;
}

/**
 * Revalidação obrigatória de alvo (tanto no envio imediato quanto no retorno assíncrono da IA).
 */
export function revalidateWhisperTarget(
  world: WorldState,
  target: FollowTarget,
  action: UniversalWhisperAction
): RevalidatedWhisperTarget {
  if (target.type === 'agent') {
    const agent = world.agents.find((a) => a.id === target.id);
    if (!agent) {
      return { valid: false, reason: 'Alvo não está mais presente no mundo.' };
    }
    if (isNemesisHidden(agent, world)) {
      return { valid: false, hidden: true, reason: 'Alvo fora de alcance.' };
    }
    if (!agent.alive) {
      return { valid: false, reason: `${agent.name} já partiu deste mundo.` };
    }
    if (agent.inDungeonId) {
      return { valid: false, reason: `${agent.name} está dentro de uma masmorra.` };
    }
    if (agent.captiveInStructureId || agent.action === 'captive') {
      return { valid: false, reason: `${agent.name} está cativo e não pode atender.` };
    }
    if (agent.unconscious && action !== 'comfort') {
      return {
        valid: false,
        reason: `${agent.name} está inconsciente (use Alento Divino para reanimar).`,
      };
    }
    const category = getWhisperTargetCategory({ type: 'agent', agent });
    return { valid: true, entity: agent, category };
  }

  const monster = (world.monsters ?? []).find((m) => m.id === target.id);
  if (!monster) {
    return { valid: false, reason: 'Criatura não está mais presente no mundo.' };
  }
  if (monster.state === 'dead' || monster.hp <= 0) {
    return { valid: false, reason: `${monster.name} já foi abatido.` };
  }
  return { valid: true, entity: monster, category: 'monster' };
}

function normalizeForWhisper(raw: string): string {
  return raw
    .trim()
    .slice(0, WHISPER_MAX_TEXT_LENGTH)
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '');
}

const IMPOSSIBLE_WHISPER_RE =
  /\b(ouro|moedas?|dinheiro|riqueza|teleport\w*|teletransport\w*|mate instant\w*|morra agora|destrua o mundo|chuva|chover|tempestade|terremoto|vulcao|tsunami|doma\w*|domestic\w*|vire aliado|seja meu escravo|crie um|invoca\w*|spawna\w*|imortal|vida infinita|xp infinito)\b/;

/**
 * Classificador determinístico local/offline (também usado em fallback silencioso quando a IA falha ou retorna 429).
 * Nunca finge sucesso para pedidos fora do catálogo suportado.
 */
export function classifyWhisperLocally(
  category: WhisperTargetCategory,
  rawText: string
): LocalWhisperClassification {
  const norm = normalizeForWhisper(rawText);
  if (norm.length < 2) {
    return {
      action: 'unsupported',
      reasonIfUnsupported: 'Sussurro muito curto para ser compreendido.',
    };
  }

  if (IMPOSSIBLE_WHISPER_RE.test(norm)) {
    return {
      action: 'unsupported',
      reasonIfUnsupported: 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.',
    };
  }

  let candidate: UniversalWhisperAction = 'unsupported';
  if (
    /\b(foge|fuja|fugir|fuga|recua|recue|recuar|afasta|afaste|afastar|corre|corra|correr|saia|sai daqui|abrigo|para casa|volte para a vila|volta pra vila|afugenta|afugente|afugentar|espanta|espante|espantar)\b/.test(
      norm
    )
  ) {
    candidate = category === 'villager' ? 'retreat_safe' : 'repel';
  } else if (
    /\b(ataca|ataque|atacar|furia|enfurece|enfureca|raiva|luta|lute|lutar|batalha|investe|avanca|avance|esmaga|esmague|caca|cace)\b/.test(
      norm
    )
  ) {
    candidate = 'enrage';
  } else if (
    /\b(provoca|provoque|provocar|olha|olhe|atencao|alerta|cuidado|desafia|desafie|vem ca|aqui|acorda|acorde)\b/.test(
      norm
    )
  ) {
    candidate = 'alert_taunt';
  } else if (
    /\b(cura|cure|curar|alento|calma|acalma|acalme|descansa|descanse|recupera|recupere|reanima|reanime|forca vital|bencao)\b/.test(
      norm
    )
  ) {
    candidate = 'comfort';
  } else if (
    /\b(dom|magia|arcano|xama|mana|feitico|desperta o dom|desperte o dom|desperte seu dom|despertar dom)\b/.test(
      norm
    )
  ) {
    candidate = 'awaken_gift';
  } else if (
    /\b(encontro|amigo|amor|conversa|converse|socializa|socialize|conheca|parceiro|casal)\b/.test(
      norm
    )
  ) {
    candidate = 'induce_meeting';
  } else if (
    /\b(trabalha|trabalhe|trabalhar|forja|forje|colhe|colha|constroi|construa|construir|tarefa|foca|foque|produz|produza|ajuda a vila|ajude a vila)\b/.test(
      norm
    )
  ) {
    candidate = category === 'villager' ? 'focus_work' : 'inspire';
  } else if (
    /\b(inspira|inspire|inspirar|ideia|coragem|motivacao|brilho|sabedoria|estuda|estude|aprende|aprenda)\b/.test(
      norm
    )
  ) {
    candidate = 'inspire';
  }

  if (candidate === 'unsupported' || !isActionAllowedForCategory(category, candidate)) {
    return {
      action: 'unsupported',
      reasonIfUnsupported: 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.',
    };
  }

  return { action: candidate };
}

function defaultReactionLine(
  category: WhisperTargetCategory,
  action: Exclude<UniversalWhisperAction, 'unsupported'>,
  entityName: string
): string {
  switch (action) {
    case 'repel':
      if (category === 'nemesis') return 'Tsc... uma voz maldita! Recuo por ora!';
      if (category === 'monster') return `${entityName} recua sob um arrepio súbito!`;
      return 'Algo sinistro ecoou! Recuar!';
    case 'enrage':
      if (category === 'nemesis') return 'Quer sangue? Pois terá a minha fúria!';
      if (category === 'monster') return `${entityName} ruge em fúria cega!`;
      return 'O sangue ferve! Ao ataque!';
    case 'alert_taunt':
      if (category === 'nemesis') return 'Quem ousa zombar de mim?! Apareça!';
      if (category === 'monster') return `${entityName} ergue a guarda em alerta!`;
      return 'Quem está aí?! Mantenham guarda!';
    case 'retreat_safe':
      return 'Um pressentimento... melhor voltar para a vila!';
    case 'focus_work':
      return 'A mente clareou — hora de voltar ao ofício!';
    case 'inspire':
      return 'Uma centelha de clareza!';
    case 'comfort':
      return 'Um calor sereno renova minhas forças...';
    case 'awaken_gift':
      return 'Sinto o fluxo arcano despertar!';
    case 'induce_meeting':
      return 'Sinto vontade de reencontrar alguém...';
  }
}

export interface ExecuteUniversalWhisperOptions {
  customReactionLine?: string;
  nowRealMs?: number;
  lastLightWhisperRealMs?: number;
  emitEvent?: (
    kind: WorldEvent['type'],
    message: string,
    coords?: { x: number; y: number; agentId?: string }
  ) => void;
  rng?: () => number;
}

/**
 * Executa uma ação fechada do Sussurro Universal no alvo (Agent ou Monster), aplicando:
 * - revalidação de alvo (morte, masmorra, cativeiro, Nêmesis oculto)
 * - whitelist por categoria
 * - cooldown tático em simTimeSec via WeakMap (25s) ou leve global (1.5s)
 * - prioridade de compromissos em aldeões (contrato Guilda, caravana, guerra, perigo)
 * - overrides individuais temporários em monstros/goblins/bandidos/Nêmesis
 * Nunca consome cooldown quando a ação é rejeitada ou `unsupported`.
 */
export function executeUniversalWhisper(
  world: WorldState,
  target: FollowTarget,
  action: UniversalWhisperAction,
  options?: ExecuteUniversalWhisperOptions
): UniversalWhisperResult {
  const tactical = isTacticalWhisperAction(action);

  if (action === 'unsupported') {
    return {
      ok: false,
      action: 'unsupported',
      tactical: false,
      message: 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.',
    };
  }

  const reval = revalidateWhisperTarget(world, target, action);
  if (!reval.valid || !reval.entity || !reval.category) {
    return {
      ok: false,
      action,
      tactical,
      silent: Boolean(reval.hidden),
      message: reval.reason ?? 'Alvo indisponível para sussurro.',
    };
  }

  const { entity, category } = reval;
  if (!isActionAllowedForCategory(category, action)) {
    return {
      ok: false,
      action: 'unsupported',
      tactical: false,
      message: 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.',
    };
  }

  // Checagem de cooldown antes de aplicar
  if (tactical) {
    const remaining = getTargetTacticalCooldownRemainingSec(world, entity);
    if (remaining > 0.05) {
      return {
        ok: false,
        action,
        tactical: true,
        cooldownRemainingSec: remaining,
        message: `Aguarde ${Math.ceil(remaining)}s (tempo de simulação) para outro sussurro tático neste alvo.`,
      };
    }
  } else if (
    options?.nowRealMs !== undefined &&
    options?.lastLightWhisperRealMs !== undefined &&
    options.nowRealMs - options.lastLightWhisperRealMs < LIGHT_WHISPER_COOLDOWN_REAL_MS
  ) {
    return {
      ok: false,
      action,
      tactical: false,
      message: 'Aguarde um instante antes do próximo sussurro.',
    };
  }

  const reactionLine =
    options?.customReactionLine?.trim().slice(0, 72) ||
    defaultReactionLine(category, action, entity.name);

  // 1. Ações legadas em Agent (mantém 100% compatibilidade com divinePowers.ts)
  if (target.type === 'agent' && 'alive' in entity) {
    if (action === 'inspire') {
      const res = castWhisperInspire(world, entity.id, options?.emitEvent);
      if (res.ok && options?.customReactionLine) {
        entity.thought = reactionLine;
        entity.speech = { text: reactionLine, timer: 3.4, priority: 7 };
      }
      return { ok: res.ok, action, tactical: false, message: res.message, reactionLine };
    }
    if (action === 'comfort') {
      const res = castWhisperComfort(world, entity.id, options?.rng, options?.emitEvent);
      if (res.ok) {
        setTargetTacticalCooldown(world, entity);
        if (options?.customReactionLine) {
          entity.thought = reactionLine;
          entity.speech = { text: reactionLine, timer: 3.6, priority: 7 };
        }
      }
      return { ok: res.ok, action, tactical: true, message: res.message, reactionLine };
    }
    if (action === 'awaken_gift') {
      const res = castWhisperAwakenGift(world, entity.id, options?.emitEvent);
      if (res.ok) {
        setTargetTacticalCooldown(world, entity);
        if (options?.customReactionLine) {
          entity.thought = reactionLine;
          entity.speech = { text: reactionLine, timer: 3.6, priority: 7 };
        }
      }
      return { ok: res.ok, action, tactical: true, message: res.message, reactionLine };
    }
    if (action === 'induce_meeting') {
      const res = castWhisperInduceMeeting(world, entity.id, options?.emitEvent);
      if (res.ok && options?.customReactionLine) {
        entity.thought = reactionLine;
      }
      return { ok: res.ok, action, tactical: false, message: res.message, reactionLine };
    }

    // 2. Novas ações suaves em aldeões (`retreat_safe`, `focus_work`) com respeito estrito a contratos/guerra/escolta
    if (action === 'retreat_safe' || action === 'focus_work') {
      const busyReason = getVillagerBusyCommitmentReason(world, entity, action);
      if (busyReason) {
        return {
          ok: false,
          action,
          tactical,
          message: busyReason,
        };
      }

      if (action === 'retreat_safe') {
        const village =
          world.villages.find((v) => v.id === entity.villageId) ?? world.villages[0];
        const home = entity.homeId
          ? world.structures.find((s) => s.id === entity.homeId && s.complete)
          : null;
        const safeX = home ? home.x : village?.centerX ?? entity.x;
        const safeY = home ? home.y + 24 : village?.centerY ?? entity.y;
        entity.action = 'retreating';
        entity.actionLabel = 'Recuando para segurança';
        entity.targetId = null;
        entity.targetPos = { x: safeX, y: safeY };
        entity.thought = reactionLine;
        entity.speech = { text: reactionLine, timer: 3.6, priority: 7 };
        world.pendingEffects.push({
          kind: 'divine_blessing',
          x: entity.x,
          y: entity.y - 10,
          color: '#7FD1FF',
        });
        setTargetTacticalCooldown(world, entity);
        return {
          ok: true,
          action,
          tactical: true,
          message: `Sussurro ouvido: ${entity.name} está recuando em segurança para a vila.`,
          reactionLine,
        };
      }

      // focus_work (sussurro leve de rotina)
      entity.action = 'wandering';
      entity.actionTimer = 0;
      entity.targetPos = null;
      entity.thought = reactionLine;
      entity.speech = { text: reactionLine, timer: 3.2, priority: 6 };
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: entity.x,
        y: entity.y - 10,
        color: '#FFE08A',
      });
      return {
        ok: true,
        action,
        tactical: false,
        message: `Sussurro ouvido: ${entity.name} retomou o foco nas tarefas da vila.`,
        reactionLine,
      };
    }

    // 3. Overrides táticos em Goblin / Bandido / Nêmesis (`repel`, `enrage`, `alert_taunt`)
    if (action === 'repel' || action === 'enrage' || action === 'alert_taunt') {
      if (
        entity.species === 'goblin' &&
        (entity.goblinRaidState === 'retreating' ||
          (world.activeGoblinRaid?.phase === 'retreating' &&
            world.activeGoblinRaid.raiderIds.includes(entity.id)))
      ) {
        return {
          ok: false,
          action,
          tactical: true,
          message: `${entity.name} já está em retirada coletiva com o bando e ignora ordens individuais.`,
        };
      }
      setWhisperOverride(entity, world, action);
      setTargetTacticalCooldown(world, entity);
      entity.thought = reactionLine;
      entity.speech = { text: reactionLine, timer: 3.6, priority: 8 };
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: entity.x,
        y: entity.y - 12,
        color: action === 'enrage' ? '#FF7A66' : action === 'repel' ? '#7FD1FF' : '#FFD36B',
      });
      const label =
        action === 'enrage'
          ? 'ficou enfurecido temporariamente'
          : action === 'repel'
            ? 'recuou abalado pelo sussurro'
            : 'ficou em alerta com a provocação';
      return {
        ok: true,
        action,
        tactical: true,
        message: `${entity.name} ${label}.`,
        reactionLine,
      };
    }
  }

  // 4. Overrides táticos em Monstros (incluindo Slimes de campo e Chefes — individuais e temporários)
  if (target.type === 'monster' && !('alive' in entity)) {
    if (action === 'repel' || action === 'enrage' || action === 'alert_taunt') {
      setWhisperOverride(entity, world, action);
      setTargetTacticalCooldown(world, entity);
      world.pendingEffects.push({
        kind: 'divine_blessing',
        x: entity.x,
        y: entity.y - 14,
        color: action === 'enrage' ? '#FF7A66' : action === 'repel' ? '#7FD1FF' : '#FFD36B',
      });
      const label =
        action === 'enrage'
          ? 'ficou enfurecido temporariamente'
          : action === 'repel'
            ? 'recuou assustado pelo sussurro'
            : 'ficou em alerta com a provocação';
      return {
        ok: true,
        action,
        tactical: true,
        message: `${entity.name} ${label}.`,
        reactionLine,
      };
    }
  }

  return {
    ok: false,
    action: 'unsupported',
    tactical: false,
    message: 'Sussurro sem efeito: esta criatura não pode cumprir esse pedido.',
  };
}
