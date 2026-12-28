import type {
  Agent,
  FarmPlot,
  HeldItem,
  MasteryLevel,
  Profession,
  Vec2,
  WorldEventTarget,
  WorldEventType,
  WorldMapData,
  WorldState,
} from '../types/world';
import {
  isBridgeActive,
  isPointInWater,
  MOUNTAIN_BAND_Y,
} from './mapGenerator';
import {
  clearNaturalObstaclesInFootprint,
  evaluateNaturalObstacles,
  overlapsBuiltObjects,
} from './placement';
import { addAcquiredTrait, addDiaryEntry, hasInnateTrait, hasMagicAffinity } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { recordLedgerFlow } from './backstageHistory';
import {
  getHunterWeapon,
  getWeaponProfessionAffinity,
  PROFESSION_WEAPON_AFFINITY,
  pushVisualEffectCue,
} from './combat';
export { getWeaponProfessionAffinity, PROFESSION_WEAPON_AFFINITY };
import {
  FORGE_LV1_MIN_POPULATION,
  getCompletedBlacksmithForge,
  getCompletedMarketStall,
  getCompletedWaterWell,
  isNearCompletedWaterWell,
} from './economy';
import { getCompletedHerbalistHut } from './medicine';
import { getAgentVillage } from './villages';

export const MASTERY_EXPERIENTE_XP = 120;
export const MASTERY_MESTRE_XP = 360;

export function getMasteryLevelForXp(xp: number): MasteryLevel {
  if (xp >= MASTERY_MESTRE_XP) return 'Mestre';
  if (xp >= MASTERY_EXPERIENTE_XP) return 'Experiente';
  return 'Aprendiz';
}

/**
 * Sincroniza e persiste o XP acumulado da profissão atual em `agent.professionMastery` (esparso: só > 0)
 * e alterna para `target` restaurando eventual progresso prévio naquela profissão.
 */
export function switchAgentProfession(agent: Agent, target: Profession): void {
  const prev = agent.profession;
  if (prev !== 'Sobrevivente') {
    const prevXp = Math.max(
      0,
      agent.masteryXp ?? 0,
      agent.professionMastery?.[prev] ?? 0,
      agent.mastery === 'Mestre'
        ? MASTERY_MESTRE_XP
        : agent.mastery === 'Experiente'
          ? MASTERY_EXPERIENTE_XP
          : 0
    );
    if (prevXp > 0) {
      agent.professionMastery = agent.professionMastery ?? {};
      agent.professionMastery[prev] = Math.round(prevXp * 100) / 100;
    }
  }

  agent.profession = target;
  const restoredXp =
    target === 'Sobrevivente' ? 0 : Math.max(0, agent.professionMastery?.[target] ?? 0);
  agent.masteryXp = restoredXp;
  agent.mastery = getMasteryLevelForXp(restoredXp);

  if (!agent.careerHistory.includes(target)) {
    agent.careerHistory.push(target);
  }
}
export const FARM_PLOT_WOOD_COST = 6;
/**
 * Vetores isométricos da grade agrícola (aresta com aresta nos losangos pintados de 116px):
 * base pintada mede ~57×28px de semi-eixos; passo (64, 34) preserva uma trilha sutil de grama (~6px)
 * entre as bordas para leitura limpa e passagem dos fazendeiros.
 */
export const FARM_ISO_STEP_X = 64;
export const FARM_ISO_STEP_Y = 34;

export function getMasteryEfficiency(mastery: MasteryLevel): number {
  if (mastery === 'Mestre') return 1.42;
  if (mastery === 'Experiente') return 1.2;
  return 1.0;
}

export function getWorkSpeedMultiplier(agent: Pick<Agent, 'mastery' | 'innateTraits' | 'lifeStage'>): number {
  let mult = getMasteryEfficiency(agent.mastery);
  if (hasInnateTrait(agent, 'Trabalhador')) mult *= 1.26;
  if (hasInnateTrait(agent, 'Preguiçoso')) mult *= 0.78;
  if (hasInnateTrait(agent, 'Vigoroso')) mult *= 1.1;
  if (agent.lifeStage === 'youth') mult *= 0.82;
  if (agent.lifeStage === 'elder') mult *= 0.88;
  return mult;
}

export function getDefaultProfessionTool(
  profession: Profession,
  agent?: Pick<Agent, 'profession' | 'mastery' | 'stats' | 'lifeStage'> &
    Partial<Pick<Agent, 'equipment' | 'action'>>
): HeldItem {
  switch (profession) {
    case 'Caçador':
      return agent ? getHunterWeapon(agent) : 'spear';
    case 'Pescador':
      return 'fishing_rod';
    case 'Construtor':
      return agent?.action === 'building' || agent?.action === 'defending' ? 'hammer' : 'axe';
    case 'Fazendeiro':
      return 'hoe';
    case 'Curandeiro':
      return 'staff';
    case 'Mercador':
      return agent?.lifeStage === 'child' || agent?.lifeStage === 'youth' ? 'none' : 'dagger';
    case 'Ferreiro':
      return 'hammer';
    default: {
      const eqWeapon = agent?.equipment?.weaponKind;
      if (
        agent &&
        agent.lifeStage !== 'child' &&
        agent.lifeStage !== 'youth' &&
        (eqWeapon === 'sword' ||
          eqWeapon === 'dagger' ||
          eqWeapon === 'mace' ||
          eqWeapon === 'staff' ||
          eqWeapon === 'crossbow' ||
          eqWeapon === 'greataxe')
      ) {
        return eqWeapon;
      }
      return 'none';
    }
  }
}

/**
 * Concede XP de maestria ao concluir uma tarefa real da profissão e promove
 * Aprendiz -> Experiente -> Mestre com registro no Diário Vivo.
 */
export function grantMasteryXp(
  agent: Agent,
  amount: number,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth' || agent.profession === 'Sobrevivente') {
    return false;
  }

  const bonus =
    (agent.personality === 'Ambicioso' ? 1.28 : 1) *
    (hasInnateTrait(agent, 'Trabalhador') ? 1.15 : 1);

  const baseProfXp = Math.max(
    0,
    agent.masteryXp ?? 0,
    agent.professionMastery?.[agent.profession] ?? 0
  );
  const nextProfXp = Math.round((baseProfXp + amount * bonus) * 100) / 100;
  agent.masteryXp = nextProfXp;
  if (nextProfXp > 0) {
    agent.professionMastery = agent.professionMastery ?? {};
    agent.professionMastery[agent.profession] = nextProfXp;
  }
  agent.tasksCompleted += 1;
  // v0.40.7: Rotinas pacíficas elevam exclusivamente maestria da profissão (zero vazamento de XP de combate).

  // Traço adquirido Veterano após longa experiência prática
  if (agent.tasksCompleted >= 14 && !agent.acquiredTraits.includes('Veterano')) {
    if (addAcquiredTrait(agent, 'Veterano')) {
      addDiaryEntry(
        agent,
        world.time,
        `Anos de ofício dedicado como ${agent.profession} o tornaram um veterano respeitado.`,
        'milestone'
      );
      notifyProtagonistEvent(
        world,
        agent,
        'milestone',
        `${agent.name} tornou-se um Veterano respeitado em ${agent.profession}.`
      );
    }
  }

  let promoted: MasteryLevel | null = null;
  if (agent.mastery === 'Aprendiz' && agent.masteryXp >= MASTERY_EXPERIENTE_XP) {
    agent.mastery = 'Experiente';
    promoted = 'Experiente';
  }
  if (agent.mastery === 'Experiente' && agent.masteryXp >= MASTERY_MESTRE_XP) {
    agent.mastery = 'Mestre';
    promoted = 'Mestre';
  }

  if (promoted) {
    addDiaryEntry(
      agent,
      world.time,
      `Alcançou o grau de ${promoted} no ofício de ${agent.profession}.`,
      'profession'
    );
    notifyProtagonistEvent(
      world,
      agent,
      'profession',
      `${agent.name} alcançou o grau de ${promoted} em ${agent.profession}!`
    );
    if (promoted === 'Mestre') {
      pushVisualEffectCue(world, {
        kind: 'mastery_glow',
        x: agent.x,
        y: agent.y - 28,
      });
      if (emitEvent) {
        const villageName = getAgentVillage(world, agent)?.name ?? world.villages[0]?.name ?? 'a aldeia';
        emitEvent(
          'settlement',
          `${agent.name} tornou-se Mestre ${agent.profession} em ${villageName}.`,
          { agentId: agent.id, x: agent.x, y: agent.y }
        );
      }
    }
    return true;
  }

  return false;
}

/**
 * Profissões desbloqueadas organicamente pelas descobertas atuais + afinidade do agente.
 */
export function getAvailableProfessions(agent: Agent, world: WorldState): Profession[] {
  const list: Profession[] = [];
  if (world.discoveries.tools) {
    list.push('Caçador', 'Pescador');
  }
  if (world.discoveries.shelter) {
    list.push('Construtor');
  }
  if (world.discoveries.agriculture) {
    list.push('Fazendeiro');
  }
  const hasCompletedBotica = Boolean(getCompletedHerbalistHut(world, agent.villageId));
  const otherHealers = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === agent.villageId &&
      a.id !== agent.id &&
      a.profession === 'Curandeiro'
  ).length;
  if (
    (hasMagicAffinity(agent) && (world.discoveries.fire || world.discoveries.tools)) ||
    (hasCompletedBotica && otherHealers === 0)
  ) {
    list.push('Curandeiro');
  }
  const hasMarketStall = Boolean(getCompletedMarketStall(world, agent.villageId));
  if (hasMarketStall) {
    const aliveAdults = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        a.villageId === agent.villageId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth'
    );
    const otherMerchants = aliveAdults.filter(
      (a) => a.id !== agent.id && a.profession === 'Mercador'
    ).length;
    if (aliveAdults.length >= 3 && otherMerchants === 0) {
      list.push('Mercador');
    }
  }
  const hasForge = Boolean(getCompletedBlacksmithForge(world, agent.villageId));
  if (hasForge) {
    const aliveVillageHumans = world.agents.filter(
      (a) => a.alive && a.species === 'human' && a.villageId === agent.villageId
    );
    const otherBlacksmiths = aliveVillageHumans.filter(
      (a) => a.id !== agent.id && a.profession === 'Ferreiro'
    ).length;
    if (
      aliveVillageHumans.length >= FORGE_LV1_MIN_POPULATION &&
      agent.lifeStage === 'adult' &&
      otherBlacksmiths === 0
    ) {
      list.push('Ferreiro');
    }
  }
  return list;
}

/**
 * Pontua a melhor profissão para um habitante combinando Personalidade Base,
 * estágio de vida e necessidade real da aldeia no momento.
 */
export function evaluateBestProfession(agent: Agent, world: WorldState): Profession {
  const available = getAvailableProfessions(agent, world);
  if (available.length === 0) return 'Sobrevivente';

  const village = world.villages.find((v) => v.id === agent.villageId) ?? world.villages[0];
  const aliveAdults = world.agents.filter(
    (a) =>
      a.alive &&
      a.species === 'human' &&
      a.villageId === agent.villageId &&
      a.lifeStage !== 'child' &&
      a.lifeStage !== 'youth'
  );

  const countOf = (p: Profession) =>
    aliveAdults.filter((a) => a.id !== agent.id && a.profession === p).length;

  const foodLow = (village?.food ?? 0) < Math.max(10, aliveAdults.length * 3);
  const villageHouses = world.structures.filter(
    (s) => s.villageId === agent.villageId && s.kind === 'house'
  );
  const completedShelterCap = villageHouses
    .filter((s) => s.complete || s.upgrading)
    .reduce((sum, s) => sum + s.capacity, 0);
  const aliveTotal = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === agent.villageId
  ).length;
  const housingShortage = aliveTotal > completedShelterCap || villageHouses.length < 2;
  const hasLevel1ToUpgrade = villageHouses.some((s) => s.complete && s.level === 1);
  const woodLow = (village?.wood ?? 0) < (housingShortage || hasLevel1ToUpgrade ? 22 : 16);
  const hasPendingConstruction = world.structures.some(
    (s) => s.villageId === agent.villageId && (!s.complete || s.upgrading)
  );
  const hasInjuredOrTired = world.agents.some(
    (a) => a.alive && a.species === 'human' && a.villageId === agent.villageId && (a.needs.health < 78 || a.needs.energy < 35)
  );

  let best: Profession = available[0];
  let bestScore = -Infinity;

  for (const prof of available) {
    let score = 20;

    // 1. Afinidade com Personalidade Base e Traços
    switch (prof) {
      case 'Caçador':
        if (agent.personality === 'Corajoso') score += 28;
        if (agent.personality === 'Ambicioso') score += 10;
        if (agent.personality === 'Pacífico') score -= 24;
        if (agent.personality === 'Cauteloso') score -= 12;
        if (hasInnateTrait(agent, 'Vigoroso')) score += 12;
        if (agent.lifeStage === 'elder') score -= 32; // Idosos preferem se aposentar da caça pesada
        break;
      case 'Pescador':
        if (agent.personality === 'Pacífico') score += 24;
        if (agent.personality === 'Cauteloso') score += 20;
        if (agent.personality === 'Sociável') score += 6;
        if (agent.lifeStage === 'elder') score += 18;
        break;
      case 'Construtor':
        if (agent.personality === 'Ambicioso') score += 24;
        if (agent.personality === 'Corajoso') score += 8;
        if (hasInnateTrait(agent, 'Trabalhador')) score += 18;
        if (hasInnateTrait(agent, 'Vigoroso')) score += 10;
        if (hasInnateTrait(agent, 'Preguiçoso')) score -= 12;
        break;
      case 'Fazendeiro':
        if (agent.personality === 'Pacífico') score += 26;
        if (agent.personality === 'Cauteloso') score += 22;
        if (agent.personality === 'Sociável') score += 12;
        if (hasInnateTrait(agent, 'Generoso')) score += 10;
        if (agent.lifeStage === 'elder') score += 14;
        break;
      case 'Curandeiro':
        score += hasMagicAffinity(agent) ? 38 : -100;
        if (agent.personality === 'Curioso') score += 16;
        if (agent.personality === 'Sociável' || agent.personality === 'Pacífico') score += 12;
        if (hasInnateTrait(agent, 'Generoso')) score += 12;
        break;
      case 'Mercador':
        if (aliveAdults.length < 3 || countOf('Mercador') >= 1) {
          score -= 200;
        } else {
          if (agent.personality === 'Sociável') score += 24;
          if (agent.personality === 'Ambicioso') score += 18;
          if (agent.personality === 'Curioso') score += 8;
          if (hasInnateTrait(agent, 'Ganancioso')) score += 14;
          if (foodLow) score -= 18;
          if (agent.lifeStage === 'elder') score += 8;
        }
        break;
      case 'Ferreiro':
        if (aliveTotal < FORGE_LV1_MIN_POPULATION || countOf('Ferreiro') >= 1 || agent.lifeStage === 'elder') {
          score -= 200;
        } else {
          score += (agent.stats?.vig ?? 4) * 2 + (agent.stats?.ast ?? 4) * 2;
          if (hasInnateTrait(agent, 'Trabalhador')) score += 18;
          if (agent.personality === 'Ambicioso') score += 14;
          if (agent.personality === 'Corajoso') score += 8;
          if (hasInnateTrait(agent, 'Preguiçoso')) score -= 16;
        }
        break;
    }

    // 2. Necessidade atual da vila (equilíbrio orgânico de funções)
    const currentHolders = countOf(prof);
    if (currentHolders === 0) score += prof === 'Mercador' || prof === 'Ferreiro' ? 18 : 22;
    else if (currentHolders === 1) score += prof === 'Mercador' || prof === 'Ferreiro' ? -150 : 6;
    else score -= currentHolders * 11;

    if ((prof === 'Caçador' || prof === 'Pescador' || prof === 'Fazendeiro') && foodLow) {
      score += 14;
    }
    if (prof === 'Construtor' && (woodLow || hasPendingConstruction || housingShortage)) {
      score += housingShortage || hasPendingConstruction ? 26 : 16;
    }
    if (prof === 'Fazendeiro' && world.farmPlots.length > 0 && world.time.season !== 'Inverno') {
      score += 14;
    }
    if (prof === 'Curandeiro' && hasInjuredOrTired) {
      score += 12;
    }

    // Estabilidade para evitar trocas frenéticas de ofício
    if (agent.profession === prof) {
      score += 14;
      if (agent.mastery === 'Experiente') score += 8;
      if (agent.mastery === 'Mestre') score += 14;
    }

    if (score > bestScore) {
      bestScore = score;
      best = prof;
    }
  }

  return best;
}

/**
 * Atribui ou troca a profissão do habitante de forma orgânica, registrando no Diário Vivo.
 */
export function assignOrSwitchProfession(
  agent: Agent,
  world: WorldState,
  reason: 'unlock' | 'coming_of_age' | 'retirement' | 'village_need' = 'unlock',
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (!agent.alive || agent.lifeStage === 'child' || agent.lifeStage === 'youth') return false;

  const target = evaluateBestProfession(agent, world);
  if (target === agent.profession) return false;

  const previous = agent.profession;
  switchAgentProfession(agent, target);

  const agentVillageName = getAgentVillage(world, agent)?.name ?? world.villages[0]?.name ?? 'a aldeia';
  let diaryText = `Escolheu o ofício de ${target} para ajudar ${agentVillageName}.`;
  if (reason === 'coming_of_age') {
    diaryText = `Chegou à idade adulta e iniciou seu caminho como ${target}.`;
  } else if (reason === 'retirement') {
    diaryText = `Com a chegada da velhice, deixou a rotina de ${previous} e passou a atuar como ${target}.`;
  } else if (previous !== 'Sobrevivente') {
    diaryText = `Mudou de ofício: deixou de ser ${previous} para atuar como ${target}.`;
  }

  addDiaryEntry(agent, world.time, diaryText, 'profession');
  notifyProtagonistEvent(
    world,
    agent,
    'profession',
    `${agent.name} assumiu o ofício de ${target}.`
  );

  if (reason === 'retirement' && emitEvent) {
    emitEvent(
      'social',
      `${agent.name} aposentou-se como ${previous} e assumiu o ofício mais calmo de ${target}.`,
      { agentId: agent.id, x: agent.x, y: agent.y }
    );
  }

  return true;
}

/**
 * Reavalia profissões da vila: promove Sobreviventes assim que descobertas abrem,
 * aposenta idosos caçadores e preenche lacunas críticas (ex.: 1º Fazendeiro após Agricultura).
 */
export function updateVillageProfessions(
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  const hasAnyUnlock =
    world.discoveries.tools ||
    world.discoveries.shelter ||
    world.discoveries.agriculture ||
    world.discoveries.fire;
  if (!hasAnyUnlock) return;

  const villagesToProcess =
    world.villages.length > 0
      ? world.villages
      : [{ id: world.agents.find((a) => a.alive && a.species === 'human')?.villageId ?? '', name: 'a aldeia' }];

  for (const village of villagesToProcess) {
    const villageId = village.id;
    const aliveAdults = world.agents.filter(
      (a) =>
        a.alive &&
        a.species === 'human' &&
        (!villageId || a.villageId === villageId) &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth'
    );
    if (aliveAdults.length === 0) continue;

  // 1. Adultos ainda Sobreviventes escolhem profissão assim que houver ofício aberto
  for (const agent of aliveAdults) {
    if (agent.profession === 'Sobrevivente') {
      assignOrSwitchProfession(agent, world, 'unlock', emitEvent);
    } else if (
      agent.lifeStage === 'elder' &&
      (agent.profession === 'Caçador' || agent.profession === 'Ferreiro')
    ) {
      assignOrSwitchProfession(agent, world, 'retirement', emitEvent);
    }
  }

  // 2. Após descobrir Abrigos, garante pelo menos 1 Construtor/Lenhador ativo na aldeia
  // (especialmente quando a população supera as vagas de abrigo ou há obras/reformas pendentes)
  if (
    world.discoveries.shelter &&
    !aliveAdults.some((a) => a.profession === 'Construtor')
  ) {
    const farmCount = aliveAdults.filter((a) => a.profession === 'Fazendeiro').length;
    const preferredBuilders = aliveAdults.filter(
      (a) =>
        a.profession !== 'Curandeiro' &&
        a.profession !== 'Mercador' &&
        !(a.profession === 'Fazendeiro' && farmCount <= 1 && aliveAdults.length >= 3)
    );
    const builderPool =
      preferredBuilders.length > 0
        ? preferredBuilders
        : aliveAdults.filter(
            (a) =>
              a.profession !== 'Curandeiro' &&
              !(a.profession === 'Fazendeiro' && farmCount <= 1 && aliveAdults.length >= 3)
          );
    const candidate = [...builderPool]
      .sort((a, b) => {
        const scoreA =
          (a.personality === 'Ambicioso' ? 24 : 0) +
          (hasInnateTrait(a, 'Trabalhador') ? 18 : 0) +
          (a.personality === 'Corajoso' ? 8 : 0) +
          (a.mastery === 'Aprendiz' ? 12 : 0) -
          (a.lifeStage === 'elder' ? 10 : 0);
        const scoreB =
          (b.personality === 'Ambicioso' ? 24 : 0) +
          (hasInnateTrait(b, 'Trabalhador') ? 18 : 0) +
          (b.personality === 'Corajoso' ? 8 : 0) +
          (b.mastery === 'Aprendiz' ? 12 : 0) -
          (b.lifeStage === 'elder' ? 10 : 0);
        return scoreB - scoreA;
      })[0];

    if (candidate) {
      const prev = candidate.profession;
      switchAgentProfession(candidate, 'Construtor');
      addDiaryEntry(
        candidate,
        world.time,
        prev === 'Sobrevivente'
          ? 'Assumiu o ofício de Construtor para erguer novos abrigos para o bando.'
          : `Deixou de ser ${prev} para atuar como Construtor e ampliar as moradias da aldeia.`,
        'profession'
      );
      notifyProtagonistEvent(
        world,
        candidate,
        'profession',
        `${candidate.name} assumiu o ofício de Construtor.`
      );
    }
  }

  // 3. Quando Agricultura desbloqueia e ainda não há nenhum Fazendeiro, alguém compatível migra
  if (
    world.discoveries.agriculture &&
    !aliveAdults.some((a) => a.profession === 'Fazendeiro')
  ) {
    const builderCount = aliveAdults.filter((a) => a.profession === 'Construtor').length;
    const preferredFarmers = aliveAdults.filter(
      (a) =>
        a.profession !== 'Curandeiro' &&
        a.profession !== 'Mercador' &&
        !(a.profession === 'Construtor' && builderCount <= 1 && aliveAdults.length >= 3)
    );
    const farmerPool =
      preferredFarmers.length > 0
        ? preferredFarmers
        : aliveAdults.filter(
            (a) =>
              a.profession !== 'Curandeiro' &&
              !(a.profession === 'Construtor' && builderCount <= 1 && aliveAdults.length >= 3)
          );
    const candidate = [...farmerPool]
      .sort((a, b) => {
        const scoreA =
          (a.personality === 'Pacífico' || a.personality === 'Cauteloso' ? 20 : 0) +
          (a.mastery === 'Aprendiz' ? 10 : 0);
        const scoreB =
          (b.personality === 'Pacífico' || b.personality === 'Cauteloso' ? 20 : 0) +
          (b.mastery === 'Aprendiz' ? 10 : 0);
        return scoreB - scoreA;
      })[0];

    if (candidate) {
      const prev = candidate.profession;
      switchAgentProfession(candidate, 'Fazendeiro');
      addDiaryEntry(
        candidate,
        world.time,
        prev === 'Sobrevivente'
          ? 'Iniciou o primeiro cultivo da aldeia como Fazendeiro.'
          : `Deixou de ser ${prev} para cultivar a primeira horta da aldeia como Fazendeiro.`,
        'profession'
      );
      notifyProtagonistEvent(
        world,
        candidate,
        'profession',
        `${candidate.name} assumiu o ofício de Fazendeiro.`
      );
    }
  }

  // 4. Com Barraquinha concluída e >= 3 adultos ativos (preservando >= 2 adultos fora do comércio),
  //    escolhe no máximo 1 Mercador compatível (Sociável / Ambicioso / Ganancioso)
  const hasMarketStall = Boolean(getCompletedMarketStall(world, villageId));
  const merchants = aliveAdults.filter((a) => a.profession === 'Mercador');
  if (hasMarketStall && aliveAdults.length >= 3 && merchants.length === 0) {
    const builderCount = aliveAdults.filter((a) => a.profession === 'Construtor').length;
    const foodWorkerCount = aliveAdults.filter(
      (a) =>
        a.profession === 'Caçador' ||
        a.profession === 'Pescador' ||
        a.profession === 'Fazendeiro'
    ).length;

    const strictCandidates = aliveAdults.filter((a) => {
      if (a.profession === 'Curandeiro') return false;
      if (a.profession === 'Construtor' && builderCount <= 1) return false;
      if (
        (a.profession === 'Caçador' ||
          a.profession === 'Pescador' ||
          a.profession === 'Fazendeiro') &&
        foodWorkerCount <= 1
      ) {
        return false;
      }
      return true;
    });
    // Fallback suave para impedir balcão abandonado após morte/realocação quando há >= 3 adultos
    const fallbackCandidates =
      strictCandidates.length > 0
        ? strictCandidates
        : aliveAdults.filter((a) => a.profession !== 'Curandeiro');

    const roleCounts = new Map<Profession, number>();
    for (const a of aliveAdults) {
      roleCounts.set(a.profession, (roleCounts.get(a.profession) ?? 0) + 1);
    }

    const candidate = [...fallbackCandidates]
      .sort((a, b) => {
        const surplusA = (roleCounts.get(a.profession) ?? 1) > 1 ? 16 : 0;
        const surplusB = (roleCounts.get(b.profession) ?? 1) > 1 ? 16 : 0;
        const scoreA =
          surplusA +
          (a.personality === 'Sociável' ? 24 : 0) +
          (a.personality === 'Ambicioso' ? 18 : 0) +
          (hasInnateTrait(a, 'Ganancioso') ? 14 : 0) +
          (a.mastery === 'Aprendiz' ? 10 : 0) -
          (a.mastery === 'Mestre' ? 8 : 0);
        const scoreB =
          surplusB +
          (b.personality === 'Sociável' ? 24 : 0) +
          (b.personality === 'Ambicioso' ? 18 : 0) +
          (hasInnateTrait(b, 'Ganancioso') ? 14 : 0) +
          (b.mastery === 'Aprendiz' ? 10 : 0) -
          (b.mastery === 'Mestre' ? 8 : 0);
        return scoreB - scoreA;
      })[0];

    if (candidate) {
      const prev = candidate.profession;
      switchAgentProfession(candidate, 'Mercador');
      if (candidate.equipment && candidate.equipment.weaponKind === 'spear') {
        candidate.equipment.weaponKind = 'dagger';
      }
      addDiaryEntry(
        candidate,
        world.time,
        prev === 'Sobrevivente'
          ? 'Abriu o balcão da aldeia como primeiro Mercador.'
          : `Deixou de ser ${prev} para gerir a barraquinha como Mercador.`,
        'profession'
      );
      notifyProtagonistEvent(
        world,
        candidate,
        'profession',
        `${candidate.name} assumiu o ofício de Mercador.`
      );
    }
  } else if ((!hasMarketStall || aliveAdults.length < 3) && merchants.length > 0) {
    for (const m of merchants) {
      assignOrSwitchProfession(m, world, 'village_need', emitEvent);
    }
  }

  // 5. Profissão única Ferreiro: desbloqueada com Forja Lv.1 concluída + população >= 8
  //    com sucessão automática quando o titular falece ou envelhece (elder)
  const aliveTotalPop = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === villageId
  ).length;
  const hasForge = Boolean(getCompletedBlacksmithForge(world, villageId));
  const activeBlacksmiths = aliveAdults.filter(
    (a) => a.profession === 'Ferreiro' && a.lifeStage === 'adult'
  );
  if (hasForge && aliveTotalPop >= FORGE_LV1_MIN_POPULATION && activeBlacksmiths.length === 0) {
    const builderCount = aliveAdults.filter((a) => a.profession === 'Construtor').length;
    const foodWorkerCount = aliveAdults.filter(
      (a) =>
        a.profession === 'Caçador' ||
        a.profession === 'Pescador' ||
        a.profession === 'Fazendeiro'
    ).length;

    const strictPool = aliveAdults.filter((a) => {
      if (a.lifeStage !== 'adult') return false;
      if (a.profession === 'Curandeiro' || a.profession === 'Mercador') return false;
      if (a.profession === 'Construtor' && builderCount <= 1) return false;
      if (
        (a.profession === 'Caçador' ||
          a.profession === 'Pescador' ||
          a.profession === 'Fazendeiro') &&
        foodWorkerCount <= 1
      ) {
        return false;
      }
      return true;
    });
    const candidatePool =
      strictPool.length > 0
        ? strictPool
        : aliveAdults.filter(
            (a) => a.lifeStage === 'adult' && a.profession !== 'Curandeiro' && a.profession !== 'Mercador'
          );

    const candidate = [...candidatePool].sort((a, b) => {
      const sa =
        (a.stats?.vig ?? 4) * 3 +
        (a.stats?.ast ?? 4) * 3 +
        (a.profession === 'Construtor' ? 12 : 0) +
        (hasInnateTrait(a, 'Trabalhador') ? 16 : 0) +
        (a.personality === 'Ambicioso' ? 10 : 0);
      const sb =
        (b.stats?.vig ?? 4) * 3 +
        (b.stats?.ast ?? 4) * 3 +
        (b.profession === 'Construtor' ? 12 : 0) +
        (hasInnateTrait(b, 'Trabalhador') ? 16 : 0) +
        (b.personality === 'Ambicioso' ? 10 : 0);
      return sb - sa;
    })[0];

    if (candidate) {
      const prev = candidate.profession;
      switchAgentProfession(candidate, 'Ferreiro');
      if (candidate.equipment && candidate.equipment.weaponKind === 'spear') {
        candidate.equipment.weaponKind = 'mace';
      }
      addDiaryEntry(
        candidate,
        world.time,
        prev === 'Sobrevivente'
          ? 'Acendeu a bigorna da aldeia e assumiu o ofício de Ferreiro.'
          : `Assumiu a forja como novo Ferreiro (anteriormente ${prev}).`,
        'profession'
      );
      notifyProtagonistEvent(
        world,
        candidate,
        'profession',
        `${candidate.name} assumiu o ofício de Ferreiro!`
      );
      emitEvent?.(
        'settlement',
        `${candidate.name} assumiu a bigorna como Ferreiro de ${village.name || 'a aldeia'}.`,
        { agentId: candidate.id, x: candidate.x, y: candidate.y }
      );
    }
  } else if (!hasForge) {
    for (const bs of aliveAdults.filter((a) => a.profession === 'Ferreiro')) {
      assignOrSwitchProfession(bs, world, 'village_need', emitEvent);
    }
  }
  }
}

/**
 * Demarca e expande a Zona Agrícola organizada da aldeia (grade isométrica losangular aresta com aresta):
 * - O 1º canteiro inaugural da Descoberta da Agricultura é gratuito para nunca travar a Era Agrícola.
 * - Canteiros adicionais custam `FARM_PLOT_WOOD_COST` (6 madeiras) cada e encaixam em bloco diagonal fechado.
 * - A cultura de cada canteiro é escolhida organicamente entre trigo, hortaliças e raízes.
 * - Suporte Multi-Vila: respeita o teto de até 9 canteiros por `villageId`.
 */
export function ensureVillageFarmPlots(
  world: WorldState,
  rng: () => number,
  targetVillageId?: string
): number {
  if (!world.discoveries.agriculture || world.villages.length === 0) return 0;

  const targetVillages = targetVillageId
    ? world.villages.filter((v) => v.id === targetVillageId)
    : world.villages;
  let totalCreated = 0;

  for (const village of targetVillages) {
    totalCreated += ensureFarmPlotsForSingleVillage(world, village, rng);
  }
  return totalCreated;
}

function ensureFarmPlotsForSingleVillage(
  world: WorldState,
  village: WorldState['villages'][number],
  rng: () => number
): number {
  const aliveCount = world.agents.filter(
    (a) => a.alive && a.species === 'human' && a.villageId === village.id
  ).length;
  // Passo 6A.1: Distrito Agrícola Afastado — preserva 3 lotes iniciais com <= 7 vivos (Testes 14/33),
  // escala para 6 lotes (8–11 vivos) e 8–9 lotes (>= 12 vivos) por vila
  const targetCount =
    aliveCount <= 7
      ? 3
      : aliveCount <= 11
        ? 6
        : aliveCount >= 14
          ? 9
          : 8;
  let created = 0;
  const cropKinds: FarmPlot['cropKind'][] = ['wheat', 'greens', 'roots'];

  const isValidFarmSpot = (x: number, y: number): boolean => {
    if (x < 130 || x > world.map.width - 130) return false;
    if (y < MOUNTAIN_BAND_Y + 95 || y > world.map.height - 130) return false;
    if (isPointInWater(x, y, world.map, 56)) return false;
    if (
      isBridgeActive(world.map.bridge) &&
      Math.hypot(x - world.map.bridge.x, y - world.map.bridge.y) < 110
    ) {
      return false;
    }
    if (overlapsBuiltObjects(x, y, 'farm_plot', world.structures, world.farmPlots)) {
      return false;
    }
    return true;
  };

  // Escolhe a âncora do Distrito Agrícola Afastado (280–415px da fogueira, fallback 220/180 se água bloquear)
  const findFarmZoneAnchor = (): { x: number; y: number; dirX: 1 | -1; dirY: 1 | -1 } | null => {
    const existing = world.farmPlots.find((p) => p.villageId === village.id);
    if (existing) {
      const dirX: 1 | -1 = existing.x >= village.centerX ? 1 : -1;
      const dirY: 1 | -1 = existing.y >= village.centerY ? 1 : -1;
      return { x: existing.x, y: existing.y, dirX, dirY };
    }

    const well = getCompletedWaterWell(world, village.id);
    const refX = village.centerX;
    const refY = village.centerY;

    const sectorAngles = [0.25, 0.9, 2.25, 2.85, -0.35, -1.0, -2.15, -2.8];
    const radii = [280, 325, 370, 415, 220, 180];
    let bestAnchor: {
      x: number;
      y: number;
      dirX: 1 | -1;
      dirY: 1 | -1;
      score: number;
    } | null = null;

    for (const radius of radii) {
      const isPreferredDistrictBand = radius >= 280 && radius <= 415;
      for (const angle of sectorAngles) {
        const ax = refX + Math.cos(angle) * radius;
        const ay = refY + Math.sin(angle) * radius * 0.82;
        // Orienta o bloco levemente para longe da fogueira (ou contido dentro do anel)
        const dirX: 1 | -1 = Math.cos(angle) >= 0 ? -1 : 1;
        const dirY: 1 | -1 = Math.sin(angle) >= 0 ? -1 : 1;
        if (!isValidFarmSpot(ax, ay)) continue;

        let validSlots = 0;
        let totalObsCost = 0;
        const previewOffsets: Array<[number, number]> = [
          [0, 0],
          [dirX * FARM_ISO_STEP_X, dirY * FARM_ISO_STEP_Y],
          [-dirX * FARM_ISO_STEP_X, dirY * FARM_ISO_STEP_Y],
          [0, dirY * FARM_ISO_STEP_Y * 2],
        ];
        for (const [ox, oy] of previewOffsets) {
          const px = ax + ox;
          const py = ay + oy;
          if (!isValidFarmSpot(px, py)) continue;
          validSlots++;
          const obs = evaluateNaturalObstacles(px, py, 'farm_plot', world.resources, world.map.decor);
          totalObsCost += obs.costScore;
        }
        const distVillage = Math.hypot(ax - village.centerX, ay - village.centerY);
        const districtBonus = isPreferredDistrictBand && distVillage >= 260 && distVillage <= 430 ? 28 : 0;
        const wellBonus = well && Math.hypot(ax - well.x, ay - well.y) <= 280 ? 12 : 0;
        const score = validSlots * 35 + districtBonus + wellBonus - totalObsCost * 6;
        if (!bestAnchor || score > bestAnchor.score) {
          bestAnchor = { x: ax, y: ay, dirX, dirY, score };
        }
      }
      if (isPreferredDistrictBand && bestAnchor && bestAnchor.score >= 120) break;
    }

    return bestAnchor
      ? { x: bestAnchor.x, y: bestAnchor.y, dirX: bestAnchor.dirX, dirY: bestAnchor.dirY }
      : null;
  };

  while (world.farmPlots.filter((p) => p.villageId === village.id).length < targetCount) {
    // 1º canteiro inaugural da vila é gratuito; expansões consomem madeira real da vila
    const villagePlotCount = world.farmPlots.filter((p) => p.villageId === village.id).length;
    const needsWoodCost = villagePlotCount >= 1;
    if (needsWoodCost && village.wood < FARM_PLOT_WOOD_COST) {
      break;
    }

    let chosen: { x: number; y: number; needsClear: boolean } | null = null;
    const anchor = findFarmZoneAnchor();

    // Passo 1 (Distrito Agrícola Isométrico 3×3): encaixa canteiros aresta com aresta em bloco losangular fechado
    if (anchor) {
      const ux = anchor.dirX * FARM_ISO_STEP_X;
      const uy = anchor.dirY * FARM_ISO_STEP_Y;
      const vx = -anchor.dirX * FARM_ISO_STEP_X;
      const vy = anchor.dirY * FARM_ISO_STEP_Y;

      // Coordenadas (u, v) na malha diagonal: 3×3 coeso (até 9 lotes) + vizinhos de reserva
      const latticeCoords: Array<[number, number]> = [
        [0, 0],
        [1, 0],
        [0, 1],
        [1, 1],
        [2, 0],
        [0, 2],
        [2, 1],
        [1, 2],
        [2, 2],
        [-1, 0],
        [0, -1],
        [-1, 1],
        [1, -1],
        [-1, 2],
        [2, -1],
      ];
      const gridOffsets: Array<[number, number]> = latticeCoords.map(([u, v]) => [
        u * ux + v * vx,
        u * uy + v * vy,
      ]);

      const villagePlots = world.farmPlots.filter((p) => p.villageId === village.id);
      const isDirectlyAdjacent = (gx: number, gy: number): boolean => {
        if (villagePlots.length === 0) return true;
        return villagePlots.some((p) => {
          const dx = Math.abs(p.x - gx);
          const dy = Math.abs(p.y - gy);
          return Math.abs(dx - FARM_ISO_STEP_X) < 4 && Math.abs(dy - FARM_ISO_STEP_Y) < 4;
        });
      };

      let bestAdjFree: { x: number; y: number } | null = null;
      let bestAdjClear: { x: number; y: number; costScore: number } | null = null;
      let bestAnyFree: { x: number; y: number } | null = null;
      let bestAnyClear: { x: number; y: number; costScore: number } | null = null;

      for (let i = 0; i < gridOffsets.length; i++) {
        const [ox, oy] = gridOffsets[i];
        const gx = anchor.x + ox;
        const gy = anchor.y + oy;
        if (!isValidFarmSpot(gx, gy)) continue;
        const obs = evaluateNaturalObstacles(gx, gy, 'farm_plot', world.resources, world.map.decor);
        const adjacent = isDirectlyAdjacent(gx, gy);

        if (adjacent) {
          if (obs.count === 0) {
            if (!bestAdjFree) bestAdjFree = { x: gx, y: gy };
          } else if (!bestAdjClear || obs.costScore < bestAdjClear.costScore) {
            bestAdjClear = { x: gx, y: gy, costScore: obs.costScore };
          }
        } else {
          if (obs.count === 0) {
            if (!bestAnyFree) bestAnyFree = { x: gx, y: gy };
          } else if (!bestAnyClear || obs.costScore < bestAnyClear.costScore) {
            bestAnyClear = { x: gx, y: gy, costScore: obs.costScore };
          }
        }
      }

      if (bestAdjFree) {
        chosen = { x: bestAdjFree.x, y: bestAdjFree.y, needsClear: false };
      } else if (bestAdjClear) {
        chosen = { x: bestAdjClear.x, y: bestAdjClear.y, needsClear: true };
      } else if (bestAnyFree) {
        chosen = { x: bestAnyFree.x, y: bestAnyFree.y, needsClear: false };
      } else if (bestAnyClear) {
        chosen = { x: bestAnyClear.x, y: bestAnyClear.y, needsClear: true };
      }
    }

    // Passo 2 (fallback em anéis): caso água/estruturas bloqueiem toda a grade local
    if (!chosen) {
      const rings = [132, 178, 224, 272, 324];
      const slotsPerRing = 16;
      const angleSeed = rng() * Math.PI * 2;
      let best: { x: number; y: number; costScore: number; dist: number } | null = null;
      for (const radius of rings) {
        for (let i = 0; i < slotsPerRing; i++) {
          const angle = angleSeed + (i / slotsPerRing) * Math.PI * 2;
          const x = village.centerX + Math.cos(angle) * radius;
          const y = village.centerY + Math.sin(angle) * radius * 0.78;
          if (!isValidFarmSpot(x, y)) continue;
          const obs = evaluateNaturalObstacles(x, y, 'farm_plot', world.resources, world.map.decor);
          const dist = Math.hypot(x - village.centerX, y - village.centerY);
          if (
            !best ||
            obs.costScore < best.costScore ||
            (obs.costScore === best.costScore && dist < best.dist)
          ) {
            best = { x, y, costScore: obs.costScore, dist };
          }
        }
      }
      if (best) {
        chosen = { x: best.x, y: best.y, needsClear: best.costScore > 0 };
      }
    }

    if (!chosen) break;

    if (needsWoodCost) {
      const prevWood = village.wood;
      village.wood = Math.max(0, village.wood - FARM_PLOT_WOOD_COST);
      const spent = prevWood - village.wood;
      if (spent > 0) {
        recordLedgerFlow('wood', 'consumed', 'village_stock', 'external', spent, 'build_farm_plot', {
          villageId: village.id,
        });
      }
    }

    if (chosen.needsClear) {
      clearNaturalObstaclesInFootprint(world, chosen.x, chosen.y, 'farm_plot', village);
    }

    const pickedCrop = cropKinds[Math.floor(rng() * cropKinds.length) % cropKinds.length];
    world.farmPlots.push({
      id: `farm_${world.nextId++}`,
      villageId: village.id,
      x: chosen.x,
      y: chosen.y,
      width: 96,
      height: 54,
      stage: 'planted',
      growth: 12 + rng() * 14,
      tended: 60,
      cropKind: pickedCrop,
    });
    created++;
  }

  return created;
}

/**
 * Atualiza crescimento natural dos canteiros de horta ao longo das estações.
 * No Inverno os canteiros entram em repouso (geada) sem morrer.
 */
export function updateFarmPlots(world: WorldState, simDt: number): void {
  if (world.farmPlots.length === 0) return;

  const isFertileRain = world.divineWeather?.kind === 'fertile_rain';
  const baseSeasonRate =
    world.time.season === 'Primavera'
      ? 1.3
      : world.time.season === 'Verão'
        ? 1.15
        : world.time.season === 'Outono'
          ? 0.8
          : 0.08; // Inverno quase dormente
  const seasonRate = isFertileRain
    ? Math.max(0.45, baseSeasonRate) * 1.85
    : baseSeasonRate;

  for (const plot of world.farmPlots) {
    if (plot.stage === 'empty') continue;

    const nearWell = isNearCompletedWaterWell(world, plot.villageId, plot.x, plot.y);
    const isDrought = world.naturalWeather?.kind === 'heatwave_drought';
    const isHurricane = world.naturalWeather?.kind === 'passing_hurricane';

    if (isFertileRain) {
      plot.tended = Math.min(100, plot.tended + simDt * 6);
    } else if (nearWell) {
      plot.tended = Math.min(100, plot.tended + simDt * 1.4);
    } else {
      const dryingRate = isDrought ? 2.2 : 0.9;
      plot.tended = Math.max(0, plot.tended - simDt * dryingRate);
    }
    const careBonus = plot.tended > 20 ? 1.45 : 0.72;
    const wellGrowthBoost = nearWell ? 1.2 : 1.0;
    const droughtGrowthPenalty = isDrought && !nearWell && !isFertileRain ? 0.6 : 1.0;
    const eventGrowthMult =
      world.activeWorldEvent?.kind === 'bountiful_season'
        ? 1.45
        : world.activeWorldEvent?.kind === 'crop_blight'
          ? 0.45
          : 1.0;
    plot.growth = Math.min(
      100,
      plot.growth +
        simDt * 0.72 * seasonRate * careBonus * wellGrowthBoost * droughtGrowthPenalty * eventGrowthMult
    );
    if (isHurricane && plot.growth > 30 && plot.tended < 30) {
      plot.growth = Math.max(30, plot.growth - simDt * 0.35);
    }

    if (plot.growth >= 100) {
      plot.stage = 'ripe';
    } else if (plot.growth >= 45) {
      plot.stage = 'growing';
    } else {
      plot.stage = 'planted';
    }
  }
}

/**
 * Encontra um ponto seguro de margem seca próximo ao rio ou lago mais perto
 * para o Pescador lançar a vara sem entrar dentro da água.
 */
export function findNearestFishingSpot(
  fromX: number,
  fromY: number,
  map: WorldMapData
): { standPos: Vec2; waterPos: Vec2 } | null {
  let best: { standPos: Vec2; waterPos: Vec2; dist: number } | null = null;

  const tryRiverSpot = (
    waterX: number,
    waterY: number,
    dirX: number,
    dirY: number,
    bankOffset: number
  ) => {
    const sx = waterX + dirX * bankOffset;
    const sy = waterY + dirY * bankOffset;
    if (sx < 90 || sx > map.width - 90) return;
    if (sy < MOUNTAIN_BAND_Y + 70 || sy > map.height - 90) return;
    if (isPointInWater(sx, sy, map, 12)) return;
    if (isBridgeActive(map.bridge) && Math.hypot(sx - map.bridge.x, sy - map.bridge.y) < 62) {
      return;
    }
    const wx = sx - dirX * 26;
    const wy = sy - dirY * 26;
    const dist = Math.hypot(sx - fromX, sy - fromY);
    if (!best || dist < best.dist) {
      best = { standPos: { x: sx, y: sy }, waterPos: { x: wx, y: wy }, dist };
    }
  };

  for (let i = 1; i < map.river.length - 1; i += 2) {
    const prev = map.river[i - 1];
    const pt = map.river[i];
    const next = map.river[i + 1];
    const tx = next.x - prev.x;
    const ty = next.y - prev.y;
    const len = Math.hypot(tx, ty) || 1;
    const nx = ty / len;
    const ny = -tx / len;
    const bankOffset = pt.width * 0.5 + 24;
    tryRiverSpot(pt.x, pt.y, nx, ny, bankOffset);
    tryRiverSpot(pt.x, pt.y, -nx, -ny, bankOffset);
  }

  for (const lake of map.lakes) {
    const cosR = Math.cos(lake.rotation);
    const sinR = Math.sin(lake.rotation);
    const samples = 12;
    for (let k = 0; k < samples; k++) {
      const a = (k / samples) * Math.PI * 2;
      const wobble = 1 + Math.sin(a * 3 + 0.5) * 0.08 + Math.cos(a * 5) * 0.04;
      const wLocalX = Math.cos(a) * lake.rx * 0.85 * wobble;
      const wLocalY = Math.sin(a) * lake.ry * 0.85 * wobble;
      const sLocalX = Math.cos(a) * (lake.rx + 26) * wobble;
      const sLocalY = Math.sin(a) * (lake.ry + 26) * wobble;
      const wx = lake.x + wLocalX * cosR - wLocalY * sinR;
      const wy = lake.y + wLocalX * sinR + wLocalY * cosR;
      const sx = lake.x + sLocalX * cosR - sLocalY * sinR;
      const sy = lake.y + sLocalX * sinR + sLocalY * cosR;
      if (sx < 90 || sx > map.width - 90) continue;
      if (sy < MOUNTAIN_BAND_Y + 70 || sy > map.height - 90) continue;
      if (isPointInWater(sx, sy, map, 12)) continue;
      const dist = Math.hypot(sx - fromX, sy - fromY);
      if (!best || dist < best.dist) {
        best = { standPos: { x: sx, y: sy }, waterPos: { x: wx, y: wy }, dist };
      }
    }
  }

  // No arquétipo de ilha, a costa também permite pesca litorânea
  if (!best && map.archetype === 'green_island' && map.islandCenter && map.islandRadii) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const sx = map.islandCenter.x + Math.cos(a) * (map.islandRadii.rx * 0.82);
      const sy = map.islandCenter.y + Math.sin(a) * (map.islandRadii.ry * 0.82);
      if (isPointInWater(sx, sy, map, 12)) continue;
      const wx = map.islandCenter.x + Math.cos(a) * (map.islandRadii.rx * 0.98);
      const wy = map.islandCenter.y + Math.sin(a) * (map.islandRadii.ry * 0.98);
      const dist = Math.hypot(sx - fromX, sy - fromY);
      if (!best || dist < best.dist) {
        best = { standPos: { x: sx, y: sy }, waterPos: { x: wx, y: wy }, dist };
      }
    }
  }

  return best ? { standPos: best.standPos, waterPos: best.waterPos } : null;
}
