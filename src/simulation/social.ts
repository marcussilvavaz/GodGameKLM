import type {
  Agent,
  BasePersonality,
  RelationshipEntry,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { pushVisualEffectCue } from './combat';
import {
  applyIntraClanAmbitionFriction,
  handleClanSuccession,
  inheritChildClan,
  resolveCoupleClanMerge,
  type ClanEventEmitter,
} from './clans';
import { handleCouncilMemberDeath } from './council';
import { addAcquiredTrait, addDiaryEntry, hasInnateTrait } from './traits';
import { addMoodMemory } from './mood';
import { notifyProtagonistEvent } from './protagonists';
import { createNewbornAgent, getAgentVillage, getHouseDoorPosition } from './villages';
import { resolveEquipmentInheritance } from './guild';
import { recordDeceasedInMemorial } from './settlement6A';
import { areVillagesAllied, areVillagesAtWar, getOrCreateDiplomaticRelation } from './diplomacy';
import { getAgentRace } from './races';
import { addWorldRumor } from './dialogue';
import { recordBondMemory, triggerVillageRite } from './lifeMilestones';

export const FRIEND_AFFINITY_THRESHOLD = 28;
export const PARTNER_AFFINITY_THRESHOLD = 44;
export const RIVAL_AFFINITY_THRESHOLD = -24;

// Referência em segundos simulados por dia (espelha SECONDS_PER_DAY = 150 em engine.ts)
const SECONDS_PER_DAY_SOCIAL = 150;
export const FERTILITY_COOLDOWN_DAYS_MIN = 12;
export const FERTILITY_COOLDOWN_DAYS_MAX = 16;

const PERSONALITY_SYNERGY: Record<BasePersonality, BasePersonality[]> = {
  Corajoso: ['Ambicioso', 'Sociável', 'Corajoso'],
  Cauteloso: ['Pacífico', 'Curioso', 'Cauteloso'],
  Curioso: ['Sociável', 'Cauteloso', 'Ambicioso'],
  Sociável: ['Pacífico', 'Curioso', 'Corajoso', 'Sociável'],
  Ambicioso: ['Corajoso', 'Curioso'],
  Pacífico: ['Sociável', 'Cauteloso', 'Pacífico'],
};

export function areCloseKin(a: Agent, b: Agent): boolean {
  if (a.id === b.id) return true;
  if (a.parents && (a.parents[0] === b.id || a.parents[1] === b.id)) return true;
  if (b.parents && (b.parents[0] === a.id || b.parents[1] === a.id)) return true;
  if (a.childrenIds.includes(b.id) || b.childrenIds.includes(a.id)) return true;
  if (
    a.parents &&
    b.parents &&
    (a.parents[0] === b.parents[0] ||
      a.parents[0] === b.parents[1] ||
      a.parents[1] === b.parents[0] ||
      a.parents[1] === b.parents[1])
  ) {
    return true;
  }
  return false;
}

export function computeCompatibilityFactor(a: Agent, b: Agent, world?: WorldState): number {
  let factor = 1.0;

  if (PERSONALITY_SYNERGY[a.personality].includes(b.personality)) {
    factor += 0.35;
  }

  if (a.personality === 'Sociável' || b.personality === 'Sociável') {
    factor += 0.25;
  }

  // Conflito clássico de valores: Generoso vs Ganancioso gera atrito real
  const generousVsGreedy =
    (hasInnateTrait(a, 'Generoso') && hasInnateTrait(b, 'Ganancioso')) ||
    (hasInnateTrait(a, 'Ganancioso') && hasInnateTrait(b, 'Generoso'));

  if (generousVsGreedy) {
    return -0.75;
  }

  // Trabalhador vs Preguiçoso gera leve atrito quando trabalham juntos
  const workClash =
    (hasInnateTrait(a, 'Trabalhador') && hasInnateTrait(b, 'Preguiçoso')) ||
    (hasInnateTrait(a, 'Preguiçoso') && hasInnateTrait(b, 'Trabalhador'));

  if (workClash) {
    factor -= 0.45;
  }

  // Convivência inter-racial orgânica: pode gerar tanto grandes amizades quanto rivalidades culturais leves
  if (getAgentRace(a) !== getAgentRace(b)) {
    const sameParty = Boolean(a.partyId && b.partyId && a.partyId === b.partyId);
    const vA = a.villageId || world?.villages[0]?.id;
    const vB = b.villageId || world?.villages[0]?.id;
    const allied = Boolean(world && vA && vB && (vA === vB || areVillagesAllied(world, vA, vB)));
    const trust =
      world && vA && vB && vA !== vB ? getOrCreateDiplomaticRelation(world, vA, vB).trust : 0;

    if (
      (a.personality === 'Cauteloso' && b.personality === 'Ambicioso') ||
      (a.personality === 'Ambicioso' && b.personality === 'Cauteloso') ||
      trust < -12
    ) {
      factor = Math.min(factor, -0.5);
    } else if (sameParty || allied || trust >= 20) {
      factor += 0.2;
    } else {
      factor -= 0.15;
    }
  }

  return factor;
}

function getOrCreateRelation(agent: Agent, targetId: string): RelationshipEntry {
  let entry = agent.relationships[targetId];
  if (!entry) {
    entry = { targetId, affinity: 0, relation: 'stranger' };
    agent.relationships[targetId] = entry;
  }
  return entry;
}

/**
 * Ajusta afinidade mútua entre dois habitantes e promove Amizade ou Rivalidade
 * organicamente, com registro no Diário Vivo.
 */
export function adjustAffinity(
  a: Agent,
  b: Agent,
  baseDelta: number,
  world: WorldState,
  context: 'campfire' | 'work' | 'childhood' | 'heal' | 'divine' = 'work'
): number {
  if (a.id === b.id || !a.alive || !b.alive) return 0;
  if (a.species !== b.species) return 0;

  const compat = computeCompatibilityFactor(a, b, world);
  // Cura e Sussurro Divino sempre geram aproximação positiva mesmo entre opostos
  const effectiveDelta =
    context === 'heal'
      ? Math.abs(baseDelta) * 1.4
      : context === 'divine'
        ? Math.abs(baseDelta) * (compat < 0 ? 0.55 : Math.max(0.55, compat))
        : baseDelta * (compat < 0 && context !== 'childhood' ? compat : Math.max(0.35, compat));

  const relA = getOrCreateRelation(a, b.id);
  const relB = getOrCreateRelation(b, a.id);

  const prevA = relA.relation;
  const prevB = relB.relation;

  relA.affinity = Math.max(-100, Math.min(100, relA.affinity + effectiveDelta));
  relB.affinity = Math.max(-100, Math.min(100, relB.affinity + effectiveDelta));

  const updateLabel = (entry: RelationshipEntry, owner: Agent, other: Agent, prev: RelationshipEntry['relation']) => {
    if (owner.partnerId === other.id) {
      entry.relation = 'partner';
      return;
    }
    if (entry.affinity >= FRIEND_AFFINITY_THRESHOLD) {
      entry.relation = 'friend';
      if (prev !== 'friend' && !areCloseKin(owner, other)) {
        addDiaryEntry(
          owner,
          world.time,
          `Tornou-se grande amigo de ${other.name} após muitas conversas e jornadas juntos.`,
          'social'
        );
        recordBondMemory(owner, other.id, 'long_talk', world.time.totalDays);
      }
    } else if (entry.affinity <= RIVAL_AFFINITY_THRESHOLD) {
      entry.relation = 'rival';
      if (prev !== 'rival' && !areCloseKin(owner, other)) {
        addDiaryEntry(
          owner,
          world.time,
          `Teve desentendimentos sérios com ${other.name}, nascendo uma rivalidade.`,
          'social'
        );
        recordBondMemory(owner, other.id, 'rivalry', world.time.totalDays);
      }
    } else if (entry.relation !== 'partner') {
      // Histerese leve para evitar oscilação friend/rival ↔ stranger perto da fronteira
      if (prev === 'friend' && entry.affinity >= 14) {
        entry.relation = 'friend';
      } else if (prev === 'rival' && entry.affinity <= -10) {
        entry.relation = 'rival';
      } else {
        entry.relation = 'stranger';
      }
    }
  };

  updateLabel(relA, a, b, prevA);
  updateLabel(relB, b, a, prevB);

  return effectiveDelta;
}

/**
 * Une dois adultos solteiros compatíveis em casal e os acomoda sob o mesmo teto.
 */
export function formCouple(
  a: Agent,
  b: Agent,
  world: WorldState,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): boolean {
  if (!a.alive || !b.alive) return false;
  if (a.species !== 'human' || b.species !== 'human') return false;
  const vA = a.villageId || world.villages[0]?.id;
  const vB = b.villageId || world.villages[0]?.id;
  if (vA && vB && vA !== vB && areVillagesAtWar(world, vA, vB)) return false;
  if (a.diplomaticMission || b.diplomaticMission) return false;
  if (
    a.lifeStage === 'child' ||
    a.lifeStage === 'youth' ||
    b.lifeStage === 'child' ||
    b.lifeStage === 'youth'
  ) {
    return false;
  }
  if (a.gender === b.gender) return false;
  if (a.partnerId || b.partnerId) return false;
  if (areCloseKin(a, b)) return false;

  a.partnerId = b.id;
  b.partnerId = a.id;

  // Casamentos entre clãs: cônjuge que não é líder adota o clã e a cor do parceiro
  resolveCoupleClanMerge(a, b, world);

  const relA = getOrCreateRelation(a, b.id);
  const relB = getOrCreateRelation(b, a.id);
  relA.relation = 'partner';
  relB.relation = 'partner';
  relA.affinity = Math.max(relA.affinity, 72);
  relB.affinity = Math.max(relB.affinity, 72);

  // Compartilham a mesma casa assim que existir abrigo disponível, protegendo líderes/conselheiros em casamentos inter-vilas
  const isVillageProtectedLead = (ag: Agent): boolean => {
    const isCouncil = (world.villages ?? []).some(
      (v) =>
        v.council &&
        (v.council.chiefAgentId === ag.id ||
          v.council.marshalAgentId === ag.id ||
          v.council.treasurerAgentId === ag.id)
    );
    const isClanLead = Boolean(
      ag.clanId &&
        (world.clans ?? []).some((c) => !c.extinct && c.id === ag.clanId && c.leaderId === ag.id)
    );
    return isCouncil || isClanLead;
  };
  const crossVillage = Boolean(vA && vB && vA !== vB);
  const aProtected = crossVillage && isVillageProtectedLead(a);
  const bProtected = crossVillage && isVillageProtectedLead(b);
  const bothProtectedDifferent = aProtected && bProtected;

  let sharedHome: string | null = null;
  if (!bothProtectedDifferent) {
    const preferredAnchor = bProtected && !aProtected ? b : a;
    const secondaryAnchor = preferredAnchor === a ? b : a;
    const candidateHomeIds = [preferredAnchor.homeId, secondaryAnchor.homeId].filter(
      (id): id is string => Boolean(id)
    );
    for (const hId of candidateHomeIds) {
      const house = world.structures.find((s) => s.id === hId && s.kind === 'house' && s.complete);
      if (!house) continue;
      if (bProtected && !aProtected && house.villageId !== vB) continue;
      if (aProtected && !bProtected && house.villageId !== vA) continue;
      const occupants = world.agents.filter((ag) => ag.alive && ag.homeId === house.id);
      const alreadyBoth = occupants.some((o) => o.id === a.id) && occupants.some((o) => o.id === b.id);
      if (alreadyBoth || occupants.length < house.capacity) {
        sharedHome = house.id;
        break;
      }
      // Se a casa estiver cheia com um solteiro e houver outra casa com vaga, realoca o solteiro
      const movableSingle = occupants.find(
        (o) => o.id !== a.id && o.id !== b.id && !o.partnerId
      );
      const altHouse = world.structures.find(
        (s) =>
          s.kind === 'house' &&
          s.complete &&
          s.id !== house.id &&
          s.villageId === preferredAnchor.villageId &&
          world.agents.filter((ag) => ag.alive && ag.homeId === s.id).length < s.capacity
      );
      if (movableSingle && altHouse) {
        movableSingle.homeId = altHouse.id;
        sharedHome = house.id;
        break;
      }
    }

    if (!sharedHome) {
      sharedHome =
        world.structures.find(
          (s) =>
            s.kind === 'house' &&
            s.complete &&
            s.villageId === preferredAnchor.villageId &&
            world.agents.filter((ag) => ag.alive && ag.homeId === s.id).length + 2 <= s.capacity
        )?.id ?? null;
    }

    if (sharedHome) {
      const homeVillage = world.structures.find((s) => s.id === sharedHome)?.villageId;
      a.homeId = sharedHome;
      b.homeId = sharedHome;
      if (homeVillage) {
        if (!aProtected) a.villageId = homeVillage;
        if (!bProtected) b.villageId = homeVillage;
      }
    }
  }

  // Cooldown curto inicial para o 1º filho chegar com ritmo fluido logo após formarem lar
  a.fertilityCooldown = 10;
  b.fertilityCooldown = 10;

  a.speech = {
    text: `${b.name}, quero construir nossa vida juntos.`,
    timer: 4.5,
    priority: 9,
  };
  b.speech = {
    text: `Juntos seremos mais fortes, ${a.name}!`,
    timer: 4.5,
    priority: 9,
  };

  addDiaryEntry(
    a,
    world.time,
    `Formou um casal com ${b.name} e decidiram compartilhar a vida na aldeia.`,
    'family'
  );
  addDiaryEntry(
    b,
    world.time,
    `Formou um casal com ${a.name} e decidiram compartilhar a vida na aldeia.`,
    'family'
  );
  notifyProtagonistEvent(world, a, 'family', `${a.name} e ${b.name} formaram um casal!`);
  notifyProtagonistEvent(world, b, 'family', `${b.name} e ${a.name} formaram um casal!`);

  pushVisualEffectCue(world, {
    kind: 'love_heart',
    x: (a.x + b.x) * 0.5,
    y: (a.y + b.y) * 0.5 - 28,
  });

  if (emitEvent) {
    const coupleVillageName = getAgentVillage(world, a)?.name ?? world.villages[0]?.name ?? 'a aldeia';
    emitEvent(
      'social',
      `${a.name} e ${b.name} formaram um casal em ${coupleVillageName}.`,
      { agentId: a.id, x: a.x, y: a.y }
    );
  }
  recordBondMemory(a, b.id, 'married', world.time.totalDays);
  recordBondMemory(b, a.id, 'married', world.time.totalDays);
  triggerVillageRite(
    world,
    getAgentVillage(world, a),
    'wedding',
    `Celebração de ${a.name} e ${b.name}`
  );
  addWorldRumor(world, 'marriage', `${a.name} e ${b.name} formaram um casal!`, {
    ttlDays: 2,
    witnessIds: [a.id, b.id],
  });

  return true;
}

/**
 * Rebalanceia casas superlotadas (ex.: saves legados 5/4) realocando excedentes
 * para casas com vaga disponível na mesma aldeia, sem desfazer lares <= capacity.
 */
export function rebalanceVillageHousing(world: WorldState): boolean {
  let changed = false;
  const aliveHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  const houses = world.structures.filter((s) => s.kind === 'house');

  const countResidents = (houseId: string): number =>
    aliveHumans.filter((a) => a.homeId === houseId).length;

  for (const house of houses) {
    const occupants = aliveHumans.filter((a) => a.homeId === house.id);
    if (occupants.length <= house.capacity) continue;

    // Prioriza manter casais com filhos juntos; move primeiro solteiros/sem dependentes
    const ranked = [...occupants].sort((a, b) => {
      const score = (ag: Agent): number => {
        let s = 0;
        if (!ag.partnerId) s += 40;
        if (ag.lifeStage !== 'child' && ag.lifeStage !== 'youth') s += 20;
        const hasChildHere = occupants.some(
          (o) =>
            (o.lifeStage === 'child' || o.lifeStage === 'youth') &&
            (ag.childrenIds.includes(o.id) || (o.parents && (o.parents[0] === ag.id || o.parents[1] === ag.id)))
        );
        if (!hasChildHere) s += 15;
        return s;
      };
      return score(b) - score(a);
    });

    let excess = occupants.length - house.capacity;
    for (const candidate of ranked) {
      if (excess <= 0) break;
      const altHouse = houses.find(
        (s) =>
          s.id !== house.id &&
          s.complete &&
          !s.upgrading &&
          s.villageId === house.villageId &&
          countResidents(s.id) < s.capacity
      );
      candidate.homeId = altHouse ? altHouse.id : null;
      if (candidate.isInsideHouse && (candidate.targetId === house.id || !candidate.targetId)) {
        const door = getHouseDoorPosition(house);
        candidate.isInsideHouse = false;
        candidate.x = door.x;
        candidate.y = door.y + 8;
        candidate.targetId = null;
      }
      excess--;
      changed = true;
    }
  }

  // Garante também limite físico de ocupantes dormindo simultaneamente dentro de cada casa
  for (const house of houses) {
    const inside = aliveHumans.filter(
      (a) => a.isInsideHouse && (a.targetId === house.id || (!a.targetId && a.homeId === house.id))
    );
    if (inside.length > house.capacity) {
      const door = getHouseDoorPosition(house);
      for (let i = house.capacity; i < inside.length; i++) {
        inside[i].isInsideHouse = false;
        inside[i].x = door.x;
        inside[i].y = door.y + 8;
        if (inside[i].targetId === house.id) inside[i].targetId = null;
        changed = true;
      }
    }
  }

  return changed;
}

/**
 * Gera um filho orgânico para um casal com herança genética 40/40/20 + aparência dos pais,
 * respeitando estritamente a capacidade máxima da casa.
 */
export function spawnChildForCouple(
  parentA: Agent,
  parentB: Agent,
  world: WorldState,
  rng: () => number,
  emitEvent?: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): Agent | null {
  if (parentA.gender === parentB.gender) return null;
  const village = world.villages.find((v) => v.id === parentA.villageId) ?? world.villages[0];
  if (!village) return null;

  const getOccupants = (houseId: string) =>
    world.agents.filter((a) => a.alive && a.species === 'human' && a.homeId === houseId);

  const completedHouses = world.structures.filter(
    (s) => s.kind === 'house' && s.complete && !s.upgrading && s.villageId === village.id
  );
  if (completedHouses.length === 0) return null;

  const parentHouse = completedHouses.find((s) => s.id === (parentA.homeId ?? parentB.homeId));
  let homeStructure =
    parentHouse && getOccupants(parentHouse.id).length < parentHouse.capacity
      ? parentHouse
      : undefined;

  // Se a casa dos pais está na capacidade máxima, tenta realocar 1 solteiro adulto sem dependentes para outra casa livre
  if (!homeStructure && parentHouse) {
    const parentHouseOccupants = getOccupants(parentHouse.id);
    const movableSingle = parentHouseOccupants.find(
      (o) =>
        o.id !== parentA.id &&
        o.id !== parentB.id &&
        !o.partnerId &&
        o.lifeStage !== 'child' &&
        o.lifeStage !== 'youth'
    );
    const altHouse = completedHouses.find(
      (s) => s.id !== parentHouse.id && getOccupants(s.id).length < s.capacity
    );
    if (movableSingle && altHouse) {
      movableSingle.homeId = altHouse.id;
      if (movableSingle.isInsideHouse) {
        const door = getHouseDoorPosition(parentHouse);
        movableSingle.isInsideHouse = false;
        movableSingle.x = door.x;
        movableSingle.y = door.y + 8;
        movableSingle.targetId = null;
      }
      if (getOccupants(parentHouse.id).length < parentHouse.capacity) {
        homeStructure = parentHouse;
      }
    }
  }

  // Fallback seguro: escolhe outra casa da vila com vaga livre sem nunca estourar capacity
  if (!homeStructure) {
    homeStructure = completedHouses.find((s) => getOccupants(s.id).length < s.capacity);
  }

  if (!homeStructure) return null;

  // Só alinha o homeId dos pais à mesma casa se houver espaço para eles + o recém-nascido
  const currentOcc = getOccupants(homeStructure.id).length;
  const needA = parentA.homeId !== homeStructure.id ? 1 : 0;
  const needB = parentB.homeId !== homeStructure.id ? 1 : 0;
  if (currentOcc + needA + needB + 1 <= homeStructure.capacity) {
    parentA.homeId = homeStructure.id;
    parentB.homeId = homeStructure.id;
  }

  const father = parentA.gender === 'male' ? parentA : parentB;
  const mother = parentA.gender === 'female' ? parentA : parentB;

  const door = getHouseDoorPosition(homeStructure);
  const existingNames = new Set(world.agents.map((a) => a.name));

  const raceA = parentA.race ?? village.race ?? 'human';
  const raceB = parentB.race ?? village.race ?? 'human';
  const childRace = raceA === raceB ? raceA : rng() < 0.5 ? raceA : raceB;

  const child = createNewbornAgent(
    `agt_${world.nextId++}`,
    village.id,
    homeStructure.id,
    door.x + (rng() - 0.5) * 20,
    door.y + 10 + rng() * 10,
    existingNames,
    rng,
    { father, mother, time: world.time, race: childRace }
  );

  // Herança de clã e cor da túnica da Casa Familiar
  inheritChildClan(child, parentA, parentB, world);

  // Vincula laços familiares recíprocos
  parentA.childrenIds.push(child.id);
  parentB.childrenIds.push(child.id);
  parentA.relationships[child.id] = { targetId: child.id, affinity: 85, relation: 'friend' };
  parentB.relationships[child.id] = { targetId: child.id, affinity: 85, relation: 'friend' };
  child.relationships[parentA.id] = { targetId: parentA.id, affinity: 85, relation: 'friend' };
  child.relationships[parentB.id] = { targetId: parentB.id, affinity: 85, relation: 'friend' };

  // Irmãos nascem com afinidade fraterna inicial
  for (const siblingId of parentA.childrenIds) {
    if (siblingId === child.id) continue;
    const sibling = world.agents.find((a) => a.id === siblingId && a.alive);
    if (sibling) {
      sibling.relationships[child.id] = { targetId: child.id, affinity: 55, relation: 'friend' };
      child.relationships[sibling.id] = { targetId: sibling.id, affinity: 55, relation: 'friend' };
    }
  }

  const cooldownDays =
    FERTILITY_COOLDOWN_DAYS_MIN +
    Math.floor(rng() * (FERTILITY_COOLDOWN_DAYS_MAX - FERTILITY_COOLDOWN_DAYS_MIN + 1));
  const cooldownSeconds = cooldownDays * SECONDS_PER_DAY_SOCIAL;
  parentA.fertilityCooldown = cooldownSeconds;
  parentB.fertilityCooldown = cooldownSeconds;

  addDiaryEntry(
    parentA,
    world.time,
    `Nasceu ${child.name}, seu filho com ${parentB.name}.`,
    'family'
  );
  addDiaryEntry(
    parentB,
    world.time,
    `Nasceu ${child.name}, seu filho com ${parentA.name}.`,
    'family'
  );
  notifyProtagonistEvent(
    world,
    parentA,
    'family',
    `Nasceu ${child.name}, filho de ${parentA.name} e ${parentB.name}!`
  );
  notifyProtagonistEvent(
    world,
    parentB,
    'family',
    `Nasceu ${child.name}, filho de ${parentB.name} e ${parentA.name}!`
  );

  world.agents.push(child);
  village.food = Math.max(4, village.food - 4);

  pushVisualEffectCue(world, {
    kind: 'love_heart',
    x: child.x,
    y: child.y - 24,
  });

  recordBondMemory(parentA, child.id, 'parent_child', world.time.totalDays);
  recordBondMemory(parentB, child.id, 'parent_child', world.time.totalDays);
  recordBondMemory(child, parentA.id, 'parent_child', world.time.totalDays);
  recordBondMemory(child, parentB.id, 'parent_child', world.time.totalDays);
  triggerVillageRite(
    world,
    village,
    'birth',
    `Chegada de ${child.name}`
  );

  if (emitEvent) {
    emitEvent(
      'birth',
      `Nasceu ${child.name}, filho de ${parentA.name} e ${parentB.name} em ${village.name}!`,
      { agentId: child.id, x: child.x, y: child.y }
    );
  }

  return child;
}

/**
 * Ritmo fluido de interações sociais: proximidade em trabalho/fogueira constrói afinidade,
 * forma primeiros casais organicamente nos dias 2 a 4 e gera filhos quando há lar e comida.
 */
export function updateSocialLife(
  world: WorldState,
  simDt: number,
  rng: () => number,
  emitEvent: (type: WorldEventType, message: string, target?: WorldEventTarget) => void
): void {
  const alive = world.agents.filter(
    (a) => a.alive && a.species === 'human' && !a.unconscious && !a.captiveInStructureId && !a.inDungeonId
  );
  if (alive.length < 2) return;

  // Atualiza cooldown de fertilidade e pré-indexa contagem viva por clã / fogueira por vila (evita O(n^3))
  const livingClanCount = new Map<string, number>();
  for (const a of alive) {
    if (a.fertilityCooldown > 0) {
      a.fertilityCooldown = Math.max(0, a.fertilityCooldown - simDt);
    }
    if (a.clanId) {
      livingClanCount.set(a.clanId, (livingClanCount.get(a.clanId) ?? 0) + 1);
    }
  }
  const campfireByVillage = new Map<string, (typeof world.structures)[number]>();
  let fallbackCampfire: (typeof world.structures)[number] | undefined;
  for (let sIdx = 0; sIdx < world.structures.length; sIdx++) {
    const s = world.structures[sIdx];
    if (s.kind !== 'campfire') continue;
    if (!fallbackCampfire) fallbackCampfire = s;
    if (s.villageId && !campfireByVillage.has(s.villageId)) {
      campfireByVillage.set(s.villageId, s);
    }
  }

  // 1. Interação por proximidade (fogueira, trabalho lado a lado, crescer juntos)
  for (let i = 0; i < alive.length; i++) {
    const a = alive[i];
    if (a.isInsideHouse || a.diplomaticMission) continue;
    const aVillageId = a.villageId || world.villages[0]?.id;
    const campfire = (aVillageId ? campfireByVillage.get(aVillageId) : undefined) ?? fallbackCampfire;

    for (let j = i + 1; j < alive.length; j++) {
      const b = alive[j];
      if (b.isInsideHouse || b.diplomaticMission) continue;
      const bVillageId = b.villageId || world.villages[0]?.id;
      const sameVillage = aVillageId === bVillageId;
      const sameParty = Boolean(a.partyId && b.partyId && a.partyId === b.partyId);
      const alliedVillages =
        Boolean(aVillageId && bVillageId && !sameVillage && areVillagesAllied(world, aVillageId, bVillageId));
      if (!sameVillage && !sameParty && !alliedVillages) continue;
      if (aVillageId && bVillageId && !sameVillage && areVillagesAtWar(world, aVillageId, bVillageId)) continue;

      const dist = Math.hypot(a.x - b.x, a.y - b.y);
      if (dist > 136) continue;

      const nearFire =
        campfire &&
        Math.hypot(a.x - campfire.x, a.y - campfire.y) < 145 &&
        Math.hypot(b.x - campfire.x, b.y - campfire.y) < 145;

      const bothSocializing = a.action === 'socializing' || b.action === 'socializing';
      const bothChildren =
        (a.lifeStage === 'child' || a.lifeStage === 'youth') &&
        (b.lifeStage === 'child' || b.lifeStage === 'youth');

      let rate = sameParty ? 1.85 : 1.35; // trabalho / jornada em grupo / convívio próximo
      let context: 'campfire' | 'work' | 'childhood' = 'work';

      if (nearFire || bothSocializing) {
        rate = bothSocializing ? 4.2 : 2.6;
        context = 'campfire';
      } else if (bothChildren) {
        rate = 1.8;
        context = 'childhood';
      }

      adjustAffinity(a, b, rate * simDt, world, context);
      if (sameVillage && a.clanId && a.clanId === b.clanId) {
        applyIntraClanAmbitionFriction(a, b, world, simDt, livingClanCount.get(a.clanId));
      }

      // 2. Formação orgânica de casais (permitida inclusive entre vilas em pacto/aliança; bloqueada apenas em guerra)
      if (
        !a.partnerId &&
        !b.partnerId &&
        a.lifeStage !== 'child' &&
        a.lifeStage !== 'youth' &&
        b.lifeStage !== 'child' &&
        b.lifeStage !== 'youth' &&
        (a.lifeStage === 'adult') === (b.lifeStage === 'adult') &&
        a.gender !== b.gender &&
        !areCloseKin(a, b)
      ) {
        const aff = a.relationships[b.id]?.affinity ?? 0;
        const ageDiff = Math.abs(a.age - b.age);
        if (aff >= PARTNER_AFFINITY_THRESHOLD && ageDiff <= 30) {
          formCouple(a, b, world, emitEvent);
        }
      }
    }
  }

  // 3. Mantém parceiros morando juntos assim que a aldeia constrói abrigos ou abre vagas
  for (const a of alive) {
    if (!a.partnerId) continue;
    const partner = alive.find((p) => p.id === a.partnerId);
    if (!partner) continue;

    if (a.homeId && partner.homeId !== a.homeId) {
      const home = world.structures.find((s) => s.id === a.homeId && s.complete);
      if (home) {
        const occupants = alive.filter((ag) => ag.homeId === home.id).length;
        if (occupants < home.capacity) {
          partner.homeId = home.id;
        }
      }
    } else if (!a.homeId && !partner.homeId) {
      const freeHouse = world.structures.find(
        (s) =>
          s.kind === 'house' &&
          s.complete &&
          s.villageId === a.villageId &&
          alive.filter((ag) => ag.homeId === s.id).length + 2 <= s.capacity
      );
      if (freeHouse) {
        a.homeId = freeHouse.id;
        partner.homeId = freeHouse.id;
      }
    }
  }

  // 4. Chegada orgânica de filhos por vila (censo inclui cativos/inconscientes para não furar teto)
  const GLOBAL_CIVILIZED_POP_CAP = 58;
  const VILLAGE_POP_SOFT_CAP = 18;
  const VILLAGE_POP_HARD_CAP = 22;
  const allLivingHumans = world.agents.filter((a) => a.alive && a.species === 'human');
  if (allLivingHumans.length >= GLOBAL_CIVILIZED_POP_CAP) return;

  for (const village of world.villages) {
    const villageCensus = allLivingHumans.filter((ag) => ag.villageId === village.id);
    if (villageCensus.length === 0) continue;
    const villageAlive = alive.filter((ag) => ag.villageId === village.id);
    if (villageAlive.length === 0) continue;

    const totalCapacity = world.structures
      .filter((s) => s.kind === 'house' && (s.complete || s.upgrading) && s.villageId === village.id)
      .reduce((sum, s) => sum + s.capacity, 0);

    // Freio habitacional rígido por vila: 0% se sem abrigos, déficit >= +2, teto da vila ou comida baixa
    if (
      totalCapacity <= 0 ||
      villageCensus.length >= totalCapacity + 2 ||
      villageCensus.length >= VILLAGE_POP_HARD_CAP ||
      village.food < 8
    ) {
      continue;
    }

    // Freio demográfico e habitacional suave por vila (<= 10% de taxa se >= soft cap, déficit ou excesso de dependentes)
    const dependentCount = villageCensus.filter(
      (x) => x.lifeStage === 'child' || x.lifeStage === 'youth'
    ).length;
    const childrenRatio = dependentCount / Math.max(1, villageCensus.length);
    const softDemographicBrake =
      villageCensus.length >= VILLAGE_POP_SOFT_CAP ||
      villageCensus.length >= totalCapacity + 1 ||
      childrenRatio > 0.45;
    const baseBirthRatePerSec = 0.09;
    const effectiveBirthRate = softDemographicBrake ? baseBirthRatePerSec * 0.08 : baseBirthRatePerSec;

    const checked = new Set<string>();
    for (const a of villageAlive) {
      if (!a.partnerId || checked.has(a.id)) continue;
      const b = villageAlive.find((p) => p.id === a.partnerId);
      if (!b || !b.alive) continue;
      checked.add(a.id);
      checked.add(b.id);

      if (a.lifeStage !== 'adult' || b.lifeStage !== 'adult') continue;
      if (Math.max(a.age / Math.max(60, a.maxAge), b.age / Math.max(60, b.maxAge)) >= 0.78) {
        continue;
      }
      if (a.fertilityCooldown > 0 || b.fertilityCooldown > 0) continue;
      if (a.childrenIds.length >= 4 || b.childrenIds.length >= 4) continue;
      if (a.needs.hunger > 70 || b.needs.hunger > 70) continue;

      // Chance orgânica unificada controlada pelo freio habitacional e cooldown em dias reais
      if (rng() < simDt * effectiveBirthRate) {
        spawnChildForCouple(a, b, world, rng, emitEvent);
        break;
      }
    }
  }
}

/**
 * Reação emocional real à perda de um ente querido (parceiro, pai/mãe, filho ou grande amigo):
 * concede o traço adquirido `Luto` e registra no Diário Vivo.
 */
export function handleAgentLoss(
  deceased: Agent,
  world: WorldState,
  emitEvent?: ClanEventEmitter
): void {
  if (deceased.deathYear === undefined) {
    deceased.deathYear = world.time.year;
  }
  const wasClanLeader = Boolean(
    deceased.clanId &&
      (world.clans ?? []).some((c) => c.id === deceased.clanId && c.leaderId === deceased.id)
  );
  const wasProtagonist = Boolean(
    deceased.isProtagonist || (world.protagonistIds ?? []).includes(deceased.id)
  );
  handleClanSuccession(deceased, world, emitEvent);
  handleCouncilMemberDeath(deceased, world, emitEvent);
  if (deceased.species === 'human') {
    resolveEquipmentInheritance(deceased, world, emitEvent);
    recordDeceasedInMemorial(world, deceased, undefined, undefined, {
      protected: wasClanLeader || wasProtagonist,
    });
  }

  for (const other of world.agents) {
    if (!other.alive || other.id === deceased.id || other.species !== deceased.species) continue;

    const isPartner = other.partnerId === deceased.id;
    const isParentOf = other.childrenIds.includes(deceased.id);
    const isChildOf =
      other.parents !== null &&
      (other.parents[0] === deceased.id || other.parents[1] === deceased.id);
    const rel = other.relationships[deceased.id];
    const isCloseFriend = rel && rel.affinity >= 45;

    if (isPartner) {
      other.partnerId = null;
    }

    if (isPartner || isParentOf || isChildOf || isCloseFriend) {
      addAcquiredTrait(other, 'Luto');
      addMoodMemory(other, 'lost_loved_one', world.time.totalDays);

      const roleText = isPartner
        ? `seu companheiro ${deceased.name}`
        : isParentOf
          ? `seu filho ${deceased.name}`
          : isChildOf
            ? `seu ente querido ${deceased.name}`
            : `seu grande amigo ${deceased.name}`;

      addDiaryEntry(
        other,
        world.time,
        `Sofreu a perda de ${roleText} e carrega o luto na memória.`,
        'loss'
      );
      notifyProtagonistEvent(
        world,
        other,
        'family',
        `${other.name} entrou em luto pela perda de ${roleText}.`
      );

      other.thought = `Sentindo muita falta de ${deceased.name}...`;
      other.speech = {
        text: `Nunca vou me esquecer de você, ${deceased.name}.`,
        timer: 4.5,
        priority: 8,
      };
    }
  }
}
