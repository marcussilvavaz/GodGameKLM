import type {
  Agent,
  DiscoveryState,
  Structure,
  WorldEventTarget,
  WorldEventType,
  WorldState,
} from '../types/world';
import { pushVisualEffectCue } from './combat';
import { clearNaturalObstaclesInFootprint } from './placement';
import { ensureVillageFarmPlots, updateVillageProfessions } from './professions';
import { addDiaryEntry } from './traits';
import { notifyProtagonistEvent } from './protagonists';
import { withBackstageCause } from './backstageHistory';

export function createInitialDiscoveries(): DiscoveryState {
  return {
    fire: false,
    tools: false,
    shelter: false,
    agriculture: false,
    fireProgress: 0,
    toolsProgress: 0,
    shelterProgress: 0,
    agricultureProgress: 0,
  };
}

export function getEraLabel(discoveries: DiscoveryState): string {
  if (discoveries.agriculture) return 'Aldeia Agrícola';
  if (discoveries.shelter) return 'Era dos Abrigos';
  if (discoveries.tools) return 'Era das Ferramentas';
  if (discoveries.fire) return 'Era do Fogo';
  return 'Era Primitiva';
}

function pickDiscoverer(agents: Agent[], preferCurious = true): Agent | null {
  const alive = agents.filter((a) => a.alive);
  if (alive.length === 0) return null;
  if (preferCurious) {
    const curious = alive.find((a) => a.personality === 'Curioso' || a.traits.includes('Curioso'));
    if (curious) return curious;
  }
  const adult = alive.find((a) => a.lifeStage === 'adult');
  return adult ?? alive[0];
}

/**
 * Avalia o progresso orgânico das descobertas da Era Primitiva até a Aldeia Agrícola
 * com base nas atividades reais do bando (personalidade Curioso acelera descobertas).
 */
export function updateOrganicDiscoveries(
  world: WorldState,
  simDt: number,
  emitEvent: (type: WorldEventType, message: string, target?: WorldEventTarget) => void,
  rng?: () => number
): void {
  const disc = world.discoveries;
  const village = world.villages[0];
  if (!village) return;

  const alive = world.agents.filter((a) => a.alive && a.species === 'human');
  if (alive.length === 0) return;

  const curiousCount = alive.filter(
    (a) => a.personality === 'Curioso' || a.traits.includes('Curioso')
  ).length;
  const curiousBonus = 1 + curiousCount * 0.48;
  const isEveningOrNight =
    world.time.dayProgress >= 0.68 || world.time.dayProgress < 0.2;

  // 1. Descoberta do Fogo
  if (!disc.fire) {
    const gatheringWood = alive.filter(
      (a) => a.action === 'chopping' || a.action === 'delivering' || a.carryingWood > 0
    ).length;
    const rate =
      (2.4 + gatheringWood * 1.15 + (isEveningOrNight ? 2.6 : 0)) * curiousBonus;
    disc.fireProgress = Math.min(100, disc.fireProgress + rate * simDt);

    if (disc.fireProgress >= 100) {
      disc.fire = true;
      world.eraLabel = getEraLabel(disc);

      const hasCampfire = world.structures.some(
        (s) => s.kind === 'campfire' && s.villageId === village.id
      );
      if (!hasCampfire) {
        const campfire: Structure = {
          id: `str_${world.nextId++}`,
          kind: 'campfire',
          name: 'Fogueira Central',
          villageId: village.id,
          x: village.centerX,
          y: village.centerY,
          buildProgress: 100,
          complete: true,
          level: 1,
          targetLevel: 1,
          upgrading: false,
          capacity: 0,
          roofColor: '#C4603C',
          woodTone: '#8B5A3C',
          variant: 0,
        };
        world.structures.push(campfire);
        clearNaturalObstaclesInFootprint(world, campfire.x, campfire.y, 'campfire', village);
      }

      const discoverer = pickDiscoverer(alive, true);
      const who = discoverer ? discoverer.name : 'O bando';
      if (discoverer) {
        discoverer.action = 'discovering';
        discoverer.actionLabel = 'Celebrando o Fogo';
        discoverer.heldItem = 'torch';
        discoverer.actionTimer = 2.4;
        discoverer.speech = {
          text: 'Faíscas! Conseguimos domar o fogo!',
          timer: 4.5,
          priority: 10,
        };
      }
      const fireSpotX = discoverer ? discoverer.x : village.centerX;
      const fireSpotY = discoverer ? discoverer.y : village.centerY;
      withBackstageCause(
        'engine',
        'discovery_fire',
        {
          actorId: discoverer?.id,
          villageId: village.id,
          time: world.time,
          summary: `Descoberta do Fogo por ${who}`,
          data: { discovery: 'fire' },
        },
        () => {
          if (discoverer) {
            addDiaryEntry(
              discoverer,
              world.time,
              'Produziu as primeiras faíscas e acendeu a fogueira central da aldeia.',
              'discovery'
            );
            notifyProtagonistEvent(
              world,
              discoverer,
              'milestone',
              `${discoverer.name} liderou a Descoberta do Fogo!`
            );
          }
          pushVisualEffectCue(world, {
            kind: 'mastery_glow',
            x: fireSpotX,
            y: fireSpotY - 28,
          });
          updateVillageProfessions(world, emitEvent);
          world.pendingSounds.push('discovery');
          emitEvent(
            'discovery',
            `Descoberta do Fogo! ${who} produziu faíscas e acendeu a primeira fogueira central do bando.`,
            { agentId: discoverer?.id, x: fireSpotX, y: fireSpotY }
          );
        }
      );
    }
    return;
  }

  // 2. Descoberta de Ferramentas / Lanças (habilita Caçador e Pescador)
  if (!disc.tools) {
    const activeWorkers = alive.filter(
      (a) => a.action === 'chopping' || a.action === 'foraging' || a.action === 'wandering'
    ).length;
    const maxVillageWood = world.villages.reduce((max, v) => Math.max(max, v.wood), 0);
    const rate = (1.6 + activeWorkers * 0.65 + (maxVillageWood >= 8 ? 1.0 : 0)) * curiousBonus;
    disc.toolsProgress = Math.min(100, disc.toolsProgress + rate * simDt);

    if (disc.toolsProgress >= 100) {
      disc.tools = true;
      world.eraLabel = getEraLabel(disc);

      const discoverer = pickDiscoverer(alive, true);
      const who = discoverer ? discoverer.name : 'O bando';
      if (discoverer) {
        discoverer.action = 'discovering';
        discoverer.actionLabel = 'Forjando primeiras lanças';
        discoverer.heldItem = 'spear';
        discoverer.actionTimer = 2.4;
        discoverer.speech = {
          text: 'Com estas lanças e varas, nunca faltará sustento!',
          timer: 4.5,
          priority: 10,
        };
      }
      const toolsSpotX = discoverer ? discoverer.x : village.centerX;
      const toolsSpotY = discoverer ? discoverer.y : village.centerY;
      withBackstageCause(
        'engine',
        'discovery_tools',
        {
          actorId: discoverer?.id,
          villageId: village.id,
          time: world.time,
          summary: `Descoberta das Ferramentas por ${who}`,
          data: { discovery: 'tools' },
        },
        () => {
          if (discoverer) {
            addDiaryEntry(
              discoverer,
              world.time,
              'Talhou as primeiras ferramentas e lanças de madeira da aldeia.',
              'discovery'
            );
            notifyProtagonistEvent(
              world,
              discoverer,
              'milestone',
              `${discoverer.name} liderou a Descoberta das Ferramentas!`
            );
          }
          pushVisualEffectCue(world, {
            kind: 'mastery_glow',
            x: toolsSpotX,
            y: toolsSpotY - 28,
          });
          updateVillageProfessions(world, emitEvent);
          world.pendingSounds.push('discovery');
          emitEvent(
            'discovery',
            `Descoberta das Ferramentas! ${who} talhou lanças e varas, abrindo os ofícios de Caçador e Pescador.`,
            { agentId: discoverer?.id, x: toolsSpotX, y: toolsSpotY }
          );
        }
      );
    }
    return;
  }

  // 3. Descoberta dos Primeiros Abrigos / Casas (habilita Construtor)
  if (!disc.shelter) {
    const maxVillageWood = world.villages.reduce((max, v) => Math.max(max, v.wood), 0);
    const woodReadiness = maxVillageWood >= 10 ? 1.8 : 0.6;
    const rate = (1.4 + woodReadiness + (isEveningOrNight ? 1.6 : 0)) * curiousBonus;
    disc.shelterProgress = Math.min(100, disc.shelterProgress + rate * simDt);

    if (disc.shelterProgress >= 100) {
      disc.shelter = true;
      world.eraLabel = getEraLabel(disc);

      const discoverer = pickDiscoverer(alive, true);
      const who = discoverer ? discoverer.name : 'O bando';
      if (discoverer) {
        discoverer.action = 'discovering';
        discoverer.actionLabel = 'Planejando primeiros abrigos';
        discoverer.heldItem = 'hammer';
        discoverer.actionTimer = 2.2;
        discoverer.speech = {
          text: 'Podemos erguer abrigos firmes para todas as famílias!',
          timer: 4.5,
          priority: 10,
        };
      }
      const shelterSpotX = discoverer ? discoverer.x : village.centerX;
      const shelterSpotY = discoverer ? discoverer.y : village.centerY;
      withBackstageCause(
        'engine',
        'discovery_shelter',
        {
          actorId: discoverer?.id,
          villageId: village.id,
          time: world.time,
          summary: `Descoberta dos Abrigos por ${who}`,
          data: { discovery: 'shelter' },
        },
        () => {
          if (discoverer) {
            addDiaryEntry(
              discoverer,
              world.time,
              'Idealizou os primeiros abrigos de madeira para proteger a comunidade.',
              'discovery'
            );
            notifyProtagonistEvent(
              world,
              discoverer,
              'milestone',
              `${discoverer.name} liderou a Descoberta dos Abrigos!`
            );
          }
          pushVisualEffectCue(world, {
            kind: 'mastery_glow',
            x: shelterSpotX,
            y: shelterSpotY - 28,
          });
          updateVillageProfessions(world, emitEvent);
          world.pendingSounds.push('discovery');
          emitEvent(
            'discovery',
            `Descoberta dos Abrigos! ${who} idealizou cabanas de madeira — o bando já pode erguer casas e formar Construtores.`,
            { agentId: discoverer?.id, x: shelterSpotX, y: shelterSpotY }
          );
        }
      );
    }
    return;
  }

  // 4. Descoberta da Agricultura (desbloqueia hortas funcionais e profissão Fazendeiro)
  if (!disc.agriculture) {
    const hasCompletedShelter = world.structures.some(
      (s) => s.kind === 'house' && s.complete
    );
    const foragers = alive.filter(
      (a) => a.action === 'foraging' || a.action === 'fishing'
    ).length;
    const rate =
      (1.05 + foragers * 0.55 + (hasCompletedShelter ? 1.25 : 0.35)) * curiousBonus;
    disc.agricultureProgress = Math.min(100, disc.agricultureProgress + rate * simDt);

    if (disc.agricultureProgress >= 100) {
      disc.agriculture = true;
      world.eraLabel = getEraLabel(disc);

      const fallbackRng =
        rng ??
        (() => {
          const s = Math.sin(world.seed + world.nextId * 12.9898) * 43758.5453;
          return s - Math.floor(s);
        });
      ensureVillageFarmPlots(world, fallbackRng);

      const discoverer = pickDiscoverer(alive, true);
      const who = discoverer ? discoverer.name : 'O bando';
      if (discoverer) {
        discoverer.action = 'discovering';
        discoverer.actionLabel = 'Descobrindo a Agricultura';
        discoverer.heldItem = 'hoe';
        discoverer.actionTimer = 2.4;
        discoverer.speech = {
          text: 'Se semearmos a terra fértil, teremos colheitas certas!',
          timer: 4.8,
          priority: 10,
        };
      }
      const agriSpotX = discoverer ? discoverer.x : village.centerX;
      const agriSpotY = discoverer ? discoverer.y : village.centerY;
      withBackstageCause(
        'engine',
        'discovery_agriculture',
        {
          actorId: discoverer?.id,
          villageId: village.id,
          time: world.time,
          summary: `Descoberta da Agricultura por ${who}`,
          data: { discovery: 'agriculture' },
        },
        () => {
          if (discoverer) {
            addDiaryEntry(
              discoverer,
              world.time,
              'Descobriu como semear a terra e preparou as primeiras hortas da aldeia.',
              'discovery'
            );
            notifyProtagonistEvent(
              world,
              discoverer,
              'milestone',
              `${discoverer.name} liderou a Descoberta da Agricultura!`
            );
          }
          pushVisualEffectCue(world, {
            kind: 'mastery_glow',
            x: agriSpotX,
            y: agriSpotY - 28,
          });
          updateVillageProfessions(world, emitEvent);
          world.pendingSounds.push('discovery');
          emitEvent(
            'discovery',
            `Descoberta da Agricultura! ${who} aprendeu a cultivar sementes — hortas surgiram na aldeia e Fazendeiros já podem plantar.`,
            { agentId: discoverer?.id, x: agriSpotX, y: agriSpotY }
          );
        }
      );
    }
  }
}
