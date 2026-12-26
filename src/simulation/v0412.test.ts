import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorldState, SECONDS_PER_DAY, stepWorld } from './engine';
import {
  canSwitchFollowTarget,
  evaluateFollowTargetStatus,
  isEligibleFollowTarget,
  pickNextFollowTarget,
  resolveSelectableAgentById,
} from './followLife';
import {
  checkProtagonistDanger,
  getVisibleProtagonists,
  isWorldEventHiddenNemesis,
  notifyProtagonistEvent,
  resolveSelectableProtagonist,
  toggleProtagonist,
} from './protagonists';
import { isNemesisHidden, recordNemesisDeed } from './nemesis';
import { isMonsterDistantPassive, stepMonsters } from './monsters';
import { stepGoblinWorld } from './goblins';
import { isPointInWater, MOUNTAIN_BAND_Y } from './mapGenerator';
import { runGuardedFreeTextWhisper, type WhisperAiInterpretation } from '../services/whisperService';
import { parseWorldSaveJson, serializeWorldSave } from '../storage/saveManager';
import {
  classifyWhisperLocally,
  computeSafeRepelStep,
  executeUniversalWhisper,
  getActiveWhisperOverride,
  getQuickWhisperChipsForTarget,
  getTargetTacticalCooldownRemainingSec,
  hasActiveWhisperOverride,
  revalidateWhisperTarget,
  TACTICAL_WHISPER_COOLDOWN_SIM_SEC,
} from './whisperUniversal';

function advanceSimSec(world: ReturnType<typeof createWorldState>, sec: number): void {
  const totalDaysFloat = world.time.totalDays + world.time.dayProgress + sec / SECONDS_PER_DAY;
  world.time.totalDays = Math.floor(totalDaysFloat);
  world.time.dayProgress = totalDaysFloat - world.time.totalDays;
}

test('v0.41.2-1: Follow unificado suporta Agent e Monster com desengate limpo em morte, masmorra e Nêmesis oculto', () => {
  const world = createWorldState(41201, 'winding_river');
  const human = world.agents.find((a) => a.alive && a.species === 'human' && !a.inDungeonId)!;
  const monster = (world.monsters ?? []).find(
    (m) => m.state !== 'dead' && m.hp > 0 && m.dungeonId === null
  )!;
  assert.ok(human && monster);

  // Ambos elegíveis na superfície
  assert.equal(isEligibleFollowTarget(world, { type: 'agent', id: human.id }), true);
  assert.equal(isEligibleFollowTarget(world, { type: 'monster', id: monster.id }), true);
  assert.equal(evaluateFollowTargetStatus(world, { type: 'monster', id: monster.id }).active, true);

  // Desengate em morte do monstro
  monster.hp = 0;
  monster.state = 'dead';
  const deadMonsterStatus = evaluateFollowTargetStatus(world, { type: 'monster', id: monster.id });
  assert.equal(deadMonsterStatus.active, false);
  assert.equal(deadMonsterStatus.reason, 'dead');

  // Desengate em entrada em masmorra
  human.inDungeonId = 'dng_test_1';
  const dngStatus = evaluateFollowTargetStatus(world, { type: 'agent', id: human.id });
  assert.equal(dngStatus.active, false);
  assert.equal(dngStatus.reason, 'entered_dungeon');
  human.inDungeonId = null;

  // Desengate em Nêmesis oculto (sem vazar) + Trocar nunca seleciona Nêmesis oculto
  const goblin = world.agents.find((a) => a.alive && a.species === 'goblin' && a.lifeStage !== 'child')!;
  recordNemesisDeed(world, goblin, 'hero_kill', 'Abateu um herói', () => 0.5);
  goblin.nemesis!.hiddenUntilDay = world.time.totalDays + 5;
  assert.equal(isNemesisHidden(goblin, world), true);

  assert.equal(isEligibleFollowTarget(world, { type: 'agent', id: goblin.id }), false);
  const hiddenStatus = evaluateFollowTargetStatus(world, { type: 'agent', id: goblin.id });
  assert.equal(hiddenStatus.active, false);
  assert.equal(hiddenStatus.reason, 'hidden_nemesis');

  const switched = pickNextFollowTarget(world, { type: 'agent', id: human.id }, 1);
  assert.ok(switched);
  assert.notEqual(switched.id, goblin.id);
});

test('v0.41.2-2: Anti-spoiler de Nêmesis oculto preserva vínculo de Protagonista e bloqueia todos os caminhos de seleção/alerta', () => {
  const world = createWorldState(41202, 'winding_river');
  const goblin = world.agents.find((a) => a.alive && a.species === 'goblin' && a.lifeStage !== 'child')!;
  recordNemesisDeed(world, goblin, 'hero_kill', 'Abateu um herói', () => 0.5);

  // Fixar enquanto visível funciona normalmente
  const pinRes = toggleProtagonist(world, goblin.id);
  assert.equal(pinRes, 'pinned');
  assert.equal(goblin.isProtagonist, true);
  assert.equal(world.protagonistIds.includes(goblin.id), true);
  assert.equal(getVisibleProtagonists(world).some((p) => p.id === goblin.id), true);

  // Entra em Cheated Death (oculto)
  goblin.nemesis!.hiddenUntilDay = world.time.totalDays + 4;
  goblin.needs.health = 15; // saúde crítica que dispararia alerta se não protegido
  assert.equal(isNemesisHidden(goblin, world), true);

  // 1) Vínculo de protagonista é preservado
  assert.equal(world.protagonistIds.includes(goblin.id), true);
  assert.equal(goblin.isProtagonist, true);

  // 2) ProtagonistsBar oculta temporariamente
  assert.equal(getVisibleProtagonists(world).some((p) => p.id === goblin.id), false);

  // 3) Caminhos de seleção bloqueados (Protagonist, AgentById / WorldEvent)
  assert.equal(resolveSelectableProtagonist(world, goblin.id), null);
  assert.equal(resolveSelectableAgentById(world, goblin.id), null);

  // 4) toggleProtagonist não desfixa nem vaza; alertas de perigo/evento suprimidos
  assert.equal(toggleProtagonist(world, goblin.id), 'not_found');
  assert.equal(world.protagonistIds.includes(goblin.id), true);
  assert.equal(checkProtagonistDanger(world, goblin), null);
  assert.equal(notifyProtagonistEvent(world, goblin, 'danger', 'Teste'), null);

  // Ao retornar do Cheated Death, volta a aparecer automaticamente preservando o vínculo
  world.time.totalDays += 5;
  assert.equal(isNemesisHidden(goblin, world), false);
  assert.equal(getVisibleProtagonists(world).some((p) => p.id === goblin.id), true);
  assert.equal(resolveSelectableProtagonist(world, goblin.id)?.id, goblin.id);
});

test('v0.41.2-3: Cooldown tático de 25s em simTimeSec via WeakMap congela em pausa 0× e não vaza entre saves/mundos', () => {
  const world = createWorldState(41203, 'winding_river');
  const villager = world.agents.find((a) => a.alive && a.species === 'human')!;
  villager.needs.health = 60;

  const first = executeUniversalWhisper(world, { type: 'agent', id: villager.id }, 'comfort');
  assert.equal(first.ok, true);
  assert.equal(first.tactical, true);

  const remStart = getTargetTacticalCooldownRemainingSec(world, villager);
  assert.ok(
    remStart >= TACTICAL_WHISPER_COOLDOWN_SIM_SEC - 0.1 &&
      remStart <= TACTICAL_WHISPER_COOLDOWN_SIM_SEC + 0.1
  );

  // Pausa (speed = 0): tempo de simulação não avança e cooldown permanece congelado
  world.speed = 0;
  stepWorld(world, 1.0);
  stepWorld(world, 1.0);
  const remPaused = getTargetTacticalCooldownRemainingSec(world, villager);
  assert.ok(Math.abs(remPaused - remStart) < 0.01, 'pausa 0× não deve consumir cooldown tático');

  // Segunda tentativa imediata bloqueada
  const blocked = executeUniversalWhisper(world, { type: 'agent', id: villager.id }, 'comfort');
  assert.equal(blocked.ok, false);

  // Sussurro leve (inspire) não é bloqueado pelo cooldown tático de 25s
  const light = executeUniversalWhisper(world, { type: 'agent', id: villager.id }, 'inspire');
  assert.equal(light.ok, true);
  assert.equal(light.tactical, false);

  // Avança 26s em tempo de simulação -> libera novamente
  advanceSimSec(world, 26);
  assert.equal(getTargetTacticalCooldownRemainingSec(world, villager), 0);
  villager.needs.health = 60;
  const second = executeUniversalWhisper(world, { type: 'agent', id: villager.id }, 'comfort');
  assert.equal(second.ok, true);

  // Reload/save cria novos objetos -> WeakMap não vaza cooldown nem grava campos no save
  const { json } = serializeWorldSave(world);
  assert.equal(json.includes('whisperOverride'), false);
  const parsed = parseWorldSaveJson(json);
  assert.equal(parsed.ok, true);
  if (parsed.ok) {
    const reloadedVillager = parsed.envelope.world.agents.find((a) => a.id === villager.id)!;
    assert.equal(getTargetTacticalCooldownRemainingSec(parsed.envelope.world, reloadedVillager), 0);
  }
});

test('v0.41.2-4: Overrides individuais acordam hibernação/Slime de campo, preservam escortLeaderId, moraleFleeTimer e raid.phase', () => {
  const world = createWorldState(41204, 'winding_river');

  // 4A. Monstro em hibernação distante acorda com override e restaura autonomia ao expirar
  const wolf = (world.monsters ?? []).find((m) => m.state !== 'dead' && m.dungeonId === null)!;
  wolf.x = world.map.width - 240;
  wolf.y = world.map.height - 240;
  wolf.homeX = wolf.x;
  wolf.homeY = wolf.y;
  wolf.state = 'patrolling';
  wolf.aggroTargetId = null;
  wolf.isBoss = false;
  wolf.species = 'wolf';
  wolf.escortLeaderId = 'alpha_leader_test';

  // Afasta agentes para garantir hibernação distante
  for (const a of world.agents) {
    if (a.species === 'human') {
      a.x = 600;
      a.y = 600;
    }
  }
  assert.equal(isMonsterDistantPassive(world, wolf), true);

  const repelWolf = executeUniversalWhisper(world, { type: 'monster', id: wolf.id }, 'repel');
  assert.equal(repelWolf.ok, true);
  assert.equal(hasActiveWhisperOverride(wolf, world), true);
  assert.equal(isMonsterDistantPassive(world, wolf), false, 'override deve acordar monstro em hibernação');

  stepMonsters(world, 0.2, () => 0.5, () => {});
  assert.equal(wolf.escortLeaderId, 'alpha_leader_test', 'repel nunca pode apagar escortLeaderId');
  assert.equal(isPointInWater(wolf.x, wolf.y, world.map, 14), false, 'repel nunca entra em água');

  // Ao expirar o override, restaura autonomia (state patrolling)
  advanceSimSec(world, 12);
  assert.equal(getActiveWhisperOverride(wolf, world), null);
  stepMonsters(world, 0.1, () => 0.5, () => {});
  assert.equal(wolf.state, 'patrolling');

  // 4B. Prioridade estrita de moraleFleeTimer sobre enrage
  wolf.moraleFleeTimer = 5;
  wolf.targetPos = { x: wolf.x + 120, y: wolf.y };
  advanceSimSec(world, 26); // zera cooldown tático
  const enrageDuringMorale = executeUniversalWhisper(
    world,
    { type: 'monster', id: wolf.id },
    'enrage'
  );
  assert.equal(enrageDuringMorale.ok, true);
  stepMonsters(world, 0.1, () => 0.5, () => {});
  assert.equal(wolf.state, 'fleeing', 'moraleFleeTimer deve manter prioridade absoluta sobre enrage');
  wolf.moraleFleeTimer = 0;

  // 4C. Slime de Campo de Slimes ignora throttle de 0.35s sob override ativo
  const slime =
    (world.monsters ?? []).find(
      (m) => m.id !== wolf.id && m.species === 'slime' && m.state !== 'dead' && m.slimeFieldVillageId
    ) ??
    (world.monsters ?? []).find(
      (m) => m.id !== wolf.id && m.species === 'slime' && m.state !== 'dead'
    );
  assert.ok(slime, 'deve existir ao menos um slime vivo na superfície');
  slime.slimeFieldVillageId = slime.slimeFieldVillageId ?? world.villages[0]?.id ?? 'v_1';
  slime.state = 'patrolling';
  slime.aggroTargetId = null;
  const startX = slime.x;
  const startY = slime.y;
  const repelSlime = executeUniversalWhisper(world, { type: 'monster', id: slime.id }, 'repel');
  assert.equal(repelSlime.ok, true);
  // Único tick pequeno (0.05s < 0.35s): só se move se ignorou o throttle
  stepMonsters(world, 0.05, () => 0.5, () => {});
  const movedDist = Math.hypot(slime.x - startX, slime.y - startY);
  assert.ok(movedDist > 0.5, 'Slime de campo sob override deve ignorar throttle de 0.35s');

  // 4D. activeGoblinRaid: repel em 1 raider não altera raid.phase nem raiderIds
  const camp = world.goblinCamps![0];
  const campGoblins = world.agents.filter(
    (a) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id
  );
  assert.ok(campGoblins.length >= 2);
  const raiderA = campGoblins[0];
  const raiderB = campGoblins[1];
  raiderA.goblinRaidState = 'raiding';
  raiderB.goblinRaidState = 'raiding';
  world.activeGoblinRaid = {
    id: 'raid_test_1',
    campId: camp.id,
    targetVillageId: world.villages[0].id,
    raiderIds: [raiderA.id, raiderB.id],
    initialRaiderCount: 2,
    startedDay: world.time.totalDays,
    alertedVillage: true,
    phase: 'skirmishing',
    lootStolen: 0,
  };
  const repelRaider = executeUniversalWhisper(world, { type: 'agent', id: raiderA.id }, 'repel');
  assert.equal(repelRaider.ok, true);
  stepGoblinWorld(world, 0.1, () => 0.5);
  assert.equal(world.activeGoblinRaid?.phase, 'skirmishing', 'repel individual nunca altera fase da raid');
  assert.deepEqual(world.activeGoblinRaid?.raiderIds, [raiderA.id, raiderB.id]);
  assert.equal(raiderA.action, 'fleeing');

  // 4E. computeSafeRepelStep preso fora de bounds retorna null sem jogar na água
  const blockedStep = computeSafeRepelStep(world, 10, 10, 0, 0, 5);
  assert.equal(blockedStep, null);
});

test('v0.41.2-5: Aldeão em contrato ativo da Guilda ou guerra recusa retreat_safe/focus_work honestamente sem gastar cooldown', () => {
  const world = createWorldState(41205, 'winding_river');
  const hero = world.agents.find((a) => a.alive && a.species === 'human')!;
  hero.action = 'wandering';

  // Simula contrato ativo da Guilda
  world.adventurerParties = [
    {
      id: 'party_test_1',
      leaderId: hero.id,
      memberIds: [hero.id],
      questId: 'quest_test_1',
      state: 'executing',
      targetX: hero.x + 200,
      targetY: hero.y,
      villageId: hero.villageId,
      startedDay: world.time.totalDays,
      maxDays: 5,
    },
  ];

  const refuseRetreat = executeUniversalWhisper(world, { type: 'agent', id: hero.id }, 'retreat_safe');
  assert.equal(refuseRetreat.ok, false);
  assert.ok(refuseRetreat.message.toLowerCase().includes('contrato'));
  assert.equal(getTargetTacticalCooldownRemainingSec(world, hero), 0, 'recusa não pode consumir cooldown');

  const refuseWork = executeUniversalWhisper(world, { type: 'agent', id: hero.id }, 'focus_work');
  assert.equal(refuseWork.ok, false);
  assert.equal(hero.action, 'wandering', 'recusa não deve corromper ação atual');

  // Libera contrato mas ativa campanha de guerra
  world.adventurerParties = [];
  hero.diplomaticMission = {
    kind: 'war_raid',
    targetVillageId: 'v_enemy',
    expiresSec: 9999,
  };
  const refuseWar = executeUniversalWhisper(world, { type: 'agent', id: hero.id }, 'retreat_safe');
  assert.equal(refuseWar.ok, false);
  assert.ok(refuseWar.message.toLowerCase().includes('guerra'));
  assert.equal(getTargetTacticalCooldownRemainingSec(world, hero), 0);

  // Sem compromissos -> retreat_safe funciona e aplica cooldown tático
  hero.diplomaticMission = undefined;
  const okRetreat = executeUniversalWhisper(world, { type: 'agent', id: hero.id }, 'retreat_safe');
  assert.equal(okRetreat.ok, true);
  assert.equal(hero.action, 'retreating');
  assert.ok(getTargetTacticalCooldownRemainingSec(world, hero) > 20);
});

test('v0.41.2-6: Revalidação pós-latência, fallback local honesto e catálogo de chips por categoria', () => {
  const world = createWorldState(41206, 'winding_river');
  const villager = world.agents.find((a) => a.alive && a.species === 'human')!;
  const goblin = world.agents.find(
    (a) => a.alive && a.species === 'goblin' && a.goblinRole !== 'shaman' && a.lifeStage !== 'child'
  )!;
  const monster = (world.monsters ?? []).find((m) => m.state !== 'dead' && m.dungeonId === null)!;

  // Catálogo de chips rápidos
  assert.deepEqual(
    getQuickWhisperChipsForTarget({ type: 'agent', agent: villager }).map((c) => c.action),
    ['inspire', 'comfort', 'awaken_gift', 'induce_meeting']
  );
  assert.deepEqual(
    getQuickWhisperChipsForTarget({ type: 'monster', monster }).map((c) => c.action),
    ['alert_taunt', 'enrage', 'repel']
  );
  assert.deepEqual(
    getQuickWhisperChipsForTarget({ type: 'agent', agent: goblin }).map((c) => c.action),
    ['alert_taunt', 'enrage', 'repel', 'awaken_gift']
  );

  // Fallback local honesto: pedidos válidos vs impossíveis
  assert.equal(classifyWhisperLocally('villager', 'Volte para a vila em segurança!').action, 'retreat_safe');
  assert.equal(classifyWhisperLocally('monster', 'Afugente essa fera para longe!').action, 'repel');
  assert.equal(classifyWhisperLocally('nemesis', 'Desperte seu dom arcano').action, 'unsupported');
  assert.equal(classifyWhisperLocally('villager', 'Me dê 10000 moedas de ouro agora').action, 'unsupported');
  assert.equal(classifyWhisperLocally('monster', 'Faça chover e mate o dragão').action, 'unsupported');

  // Revalidação pós-latência: alvo morto ou Nêmesis oculto rejeita limpo
  villager.alive = false;
  const deadReval = revalidateWhisperTarget(world, { type: 'agent', id: villager.id }, 'inspire');
  assert.equal(deadReval.valid, false);

  recordNemesisDeed(world, goblin, 'hero_kill', 'Abateu um herói', () => 0.5);
  goblin.nemesis!.hiddenUntilDay = world.time.totalDays + 3;
  const hiddenExec = executeUniversalWhisper(world, { type: 'agent', id: goblin.id }, 'repel');
  assert.equal(hiddenExec.ok, false);
  assert.equal(hiddenExec.silent, true, 'alvo Nêmesis oculto deve abortar silenciosamente sem spoiler');
});

test('v0.41.2-7 (micro-patch): canSwitchFollowTarget habilita Trocar com goblin/bandido único + humano e ignora Nêmesis oculto', () => {
  const world = createWorldState(41207, 'winding_river');
  const human = world.agents.find((a) => a.alive && a.species === 'human' && !a.inDungeonId)!;
  const goblin = world.agents.find((a) => a.alive && a.species === 'goblin' && a.lifeStage !== 'child')!;
  const banditSource = { ...goblin, id: 'bandit_solo_test', species: 'bandit' as const, nemesis: undefined };

  // Isola exatamente 1 humano elegível + 1 goblin + 1 bandido
  for (const a of world.agents) {
    if (a.id !== human.id && a.id !== goblin.id) {
      a.alive = false;
    }
  }
  world.agents.push(banditSource);

  // Goblin único + humano elegível -> Trocar habilitado e aponta para o humano
  assert.equal(canSwitchFollowTarget(world, { type: 'agent', id: goblin.id }), true);
  assert.deepEqual(pickNextFollowTarget(world, { type: 'agent', id: goblin.id }, 1), {
    type: 'agent',
    id: human.id,
  });

  // Bandido único + humano elegível -> Trocar habilitado e aponta para o humano
  assert.equal(canSwitchFollowTarget(world, { type: 'agent', id: banditSource.id }), true);
  assert.deepEqual(pickNextFollowTarget(world, { type: 'agent', id: banditSource.id }, 1), {
    type: 'agent',
    id: human.id,
  });

  // Sem nenhum humano elegível e com o segundo goblin como Nêmesis oculto -> Trocar desabilitado
  human.alive = false;
  const hiddenGoblin = { ...goblin, id: 'goblin_hidden_test', alive: true, inDungeonId: null };
  world.agents.push(hiddenGoblin);
  recordNemesisDeed(world, hiddenGoblin, 'hero_kill', 'Abateu um herói', () => 0.5);
  hiddenGoblin.nemesis!.hiddenUntilDay = world.time.totalDays + 5;
  assert.equal(isNemesisHidden(hiddenGoblin, world), true);
  assert.equal(canSwitchFollowTarget(world, { type: 'agent', id: goblin.id }), false);
});

test('v0.41.2-8 (micro-patch): Goblin em incursão aplica enrage/alert_taunt reais e recusa ordens na retirada coletiva sem gastar cooldown', () => {
  const world = createWorldState(41208, 'winding_river');
  const camp = world.goblinCamps![0];
  const campGoblins = world.agents.filter(
    (a) => a.alive && a.species === 'goblin' && a.goblinCampId === camp.id && a.lifeStage !== 'child'
  );
  assert.ok(campGoblins.length >= 2);
  const raiderA = campGoblins[0];
  const raiderB = campGoblins[1];
  const village = world.villages[0];

  // Afasta humanos para isolar o teste de alerta sem alvo imediato e garante posição fora de água
  for (const a of world.agents) {
    if (a.species === 'human') {
      a.x = village.centerX + 950;
      a.y = village.centerY + 950;
    }
  }
  raiderA.goblinRole = 'warrior';
  raiderA.goblinRaidState = 'raiding';
  raiderB.goblinRaidState = 'raiding';
  raiderA.x = village.centerX + 260;
  raiderA.y = village.centerY;
  raiderB.x = village.centerX + 300;
  raiderB.y = village.centerY;
  world.activeGoblinRaid = {
    id: 'raid_mp_1',
    campId: camp.id,
    targetVillageId: village.id,
    raiderIds: [raiderA.id, raiderB.id],
    initialRaiderCount: 2,
    startedDay: world.time.totalDays,
    alertedVillage: true,
    phase: 'skirmishing',
    lootStolen: 0,
  };

  // alert_taunt produz efeito real (para em alerta) sem alterar fase da raid
  const tauntRes = executeUniversalWhisper(world, { type: 'agent', id: raiderA.id }, 'alert_taunt');
  assert.equal(tauntRes.ok, true);
  stepGoblinWorld(world, 0.1, () => 0.5);
  assert.equal(world.activeGoblinRaid?.phase, 'skirmishing');
  assert.equal(raiderA.actionLabel, 'Em alerta pelo sussurro');
  assert.equal(raiderA.vx, 0);
  assert.equal(raiderA.vy, 0);

  // enrage produz efeito real (avança enfurecido) sem alterar fase da raid
  advanceSimSec(world, 26);
  const startX = raiderA.x;
  const enrageRes = executeUniversalWhisper(world, { type: 'agent', id: raiderA.id }, 'enrage');
  assert.equal(enrageRes.ok, true);
  stepGoblinWorld(world, 0.2, () => 0.5);
  assert.equal(world.activeGoblinRaid?.phase, 'skirmishing');
  assert.equal(raiderA.actionLabel, 'Enfurecido avançando na aldeia');
  assert.ok(Math.abs(raiderA.x - startX) > 1 || raiderA.vx !== 0 || raiderA.vy !== 0);

  // Em retirada coletiva: ordens individuais são recusadas honestamente sem consumir cooldown
  advanceSimSec(world, 26);
  world.activeGoblinRaid.phase = 'retreating';
  raiderA.goblinRaidState = 'retreating';
  const refuseEnrage = executeUniversalWhisper(world, { type: 'agent', id: raiderA.id }, 'enrage');
  assert.equal(refuseEnrage.ok, false);
  assert.equal(getTargetTacticalCooldownRemainingSec(world, raiderA), 0);
  stepGoblinWorld(world, 0.1, () => 0.5);
  assert.equal(world.activeGoblinRaid?.phase, 'retreating');
  assert.equal(raiderA.action, 'retreating');
});

test('v0.41.2-9 (micro-patch): Resposta atrasada de sussurro livre entre mundos com mesmo ID é invalidada sem corromper requisição nova', async () => {
  const worldA = createWorldState(41209, 'winding_river');
  const worldB = createWorldState(41210, 'winding_river');
  const agentA = worldA.agents.find((a) => a.alive && a.species === 'human')!;
  const agentB = worldB.agents.find((a) => a.alive && a.species === 'human')!;
  // Força o mesmo ID no mundo novo para provar blindagem por worldEpoch + requestSeq
  agentB.id = agentA.id;

  let currentWorld = worldA;
  let worldEpoch = 1;
  let seqCounter = 0;
  let activeSeq: number | null = null;
  let inFlight = false;
  let activeController: AbortController | null = null;
  const applied: Array<{ world: typeof worldA; targetId: string; action: string }> = [];
  const notices: string[] = [];

  let resolveFirst!: (val: WhisperAiInterpretation) => void;
  let resolveSecond!: (val: WhisperAiInterpretation) => void;
  let callIdx = 0;

  const ctx = {
    getWorld: () => currentWorld,
    getWorldEpoch: () => worldEpoch,
    getActiveRequestSeq: () => activeSeq,
    setActiveRequestSeq: (seq: number | null) => {
      activeSeq = seq;
    },
    nextRequestSeq: () => ++seqCounter,
    setInFlight: (busy: boolean) => {
      inFlight = busy;
    },
    setAbortController: (controller: AbortController | null) => {
      activeController = controller;
    },
    interpret: () => {
      callIdx += 1;
      if (callIdx === 1) {
        return new Promise<WhisperAiInterpretation>((resolve) => {
          resolveFirst = resolve;
        });
      }
      return new Promise<WhisperAiInterpretation>((resolve) => {
        resolveSecond = resolve;
      });
    },
    onApply: (world: typeof worldA, target: { id: string }, action: string) => {
      applied.push({ world, targetId: target.id, action });
    },
    onUnsupported: (_world: typeof worldA, _target: { id: string }, reason: string) => {
      notices.push(reason);
    },
  };

  // Lança requisição #1 no Mundo A
  const p1 = runGuardedFreeTextWhisper(
    ctx,
    { type: 'agent', id: agentA.id },
    'villager',
    { type: 'agent', agent: agentA },
    'Fique em segurança!'
  );
  assert.equal(inFlight, true);
  assert.equal(activeSeq, 1);
  const firstController = activeController as AbortController | null;

  // Simula applyLoadedWorld(): incrementa época, aborta controller e limpa estado ativo
  worldEpoch += 1;
  currentWorld = worldB;
  activeSeq = null;
  firstController?.abort();
  activeController = null;
  inFlight = false;

  // Lança requisição #2 no Mundo B com o mesmo agent.id
  const p2 = runGuardedFreeTextWhisper(
    ctx,
    { type: 'agent', id: agentB.id },
    'villager',
    { type: 'agent', agent: agentB },
    'Concentre-se no trabalho!'
  );
  assert.equal(inFlight, true);
  assert.equal(activeSeq, 2);

  // Resposta atrasada da requisição #1 chega DEPOIS da #2 iniciar: deve ser descartada sem soltar o lock da #2
  resolveFirst({ action: 'retreat_safe', source: 'ai', reactionLine: 'Atrasada!' });
  const r1 = await p1;
  assert.equal(r1.status, 'stale');
  assert.equal(applied.length, 0);
  assert.equal(notices.length, 0);
  assert.equal(inFlight, true, 'finalização atrasada não pode soltar o lock da requisição #2');
  assert.equal(activeSeq, 2);

  // Resposta válida da requisição #2 aplica corretamente sobre worldB
  resolveSecond({ action: 'focus_work', source: 'ai', reactionLine: 'No foco!' });
  const r2 = await p2;
  assert.equal(r2.status, 'applied');
  assert.equal(applied.length, 1);
  assert.equal(applied[0].world, worldB);
  assert.equal(applied[0].action, 'focus_work');
  assert.equal(inFlight, false);
  assert.equal(activeSeq, null);
});

test('v0.41.2-10 (micro-patch): Evento de Nêmesis oculto é bloqueado para alerta urgente/câmera preservando pin e eventos legítimos', () => {
  const world = createWorldState(41211, 'winding_river');
  const human = world.agents.find((a) => a.alive && a.species === 'human')!;
  const goblin = world.agents.find((a) => a.alive && a.species === 'goblin' && a.lifeStage !== 'child')!;
  recordNemesisDeed(world, goblin, 'hero_kill', 'Abateu um herói', () => 0.5);
  assert.equal(toggleProtagonist(world, goblin.id), 'pinned');

  // Entra em Cheated Death (oculto)
  goblin.nemesis!.hiddenUntilDay = world.time.totalDays + 5;
  const hiddenEvent = {
    id: 'ev_hidden_nemesis',
    day: world.time.totalDays,
    year: world.time.year,
    season: world.time.season,
    type: 'raid' as const,
    message: 'Invasão suspeita do rival!',
    target: { agentId: goblin.id, x: goblin.x, y: goblin.y },
  };
  const legitEvent = {
    id: 'ev_legit_human',
    day: world.time.totalDays,
    year: world.time.year,
    season: world.time.season,
    type: 'raid' as const,
    message: 'Aldeão em perigo!',
    target: { agentId: human.id, x: human.x, y: human.y },
  };

  assert.equal(isWorldEventHiddenNemesis(world, hiddenEvent), true);
  assert.equal(isWorldEventHiddenNemesis(world, legitEvent), false);
  assert.equal(world.protagonistIds.includes(goblin.id), true, 'pin deve ser preservado');

  // Ao retornar do Cheated Death, o mesmo evento volta a ser legítimo
  world.time.totalDays += 6;
  assert.equal(isWorldEventHiddenNemesis(world, hiddenEvent), false);
});

test('v0.41.2-11 (micro-patch): computeSafeRepelStep evita água e bordas com saída lateral segura e retorna null quando cercado', () => {
  const world = createWorldState(41212, 'winding_river');
  const cx = 1200;
  const cy = 1200;
  world.map.river = [];
  world.map.coastHarmonics = undefined;
  world.map.islandCenter = undefined;
  world.map.islandRadii = undefined;
  world.map.lakes = [{ x: cx + 32, y: cy, rx: 28, ry: 28, rotation: 0 }];

  // 1) Água bloqueando o caminho direto à direita -> encontra ângulo lateral seco sem entrar na água
  const escapeWater = computeSafeRepelStep(world, cx, cy, cx - 80, cy, 32, { waterMargin: 8 });
  assert.ok(escapeWater, 'deve encontrar saída lateral seca quando há apenas 1 lago à frente');
  assert.equal(isPointInWater(escapeWater.x, escapeWater.y, world.map, 8), false);

  // 2) Borda superior do mapa (MOUNTAIN_BAND_Y) bloqueando fuga direta -> desvia para baixo/lado dentro dos limites
  world.map.lakes = [];
  const nearTopY = MOUNTAIN_BAND_Y + 34;
  const escapeBorder = computeSafeRepelStep(world, 600, nearTopY, 600, nearTopY + 100, 40, {
    waterMargin: 8,
  });
  assert.ok(escapeBorder, 'deve encontrar saída lateral/inferior segura junto à borda superior');
  assert.ok(escapeBorder.y >= MOUNTAIN_BAND_Y + 32);
  assert.ok(escapeBorder.x >= 64 && escapeBorder.x <= world.map.width - 64);

  // 3) Completamente cercado por água (ponto inicial dentro do lago) -> retorna null sem mover para terreno proibido
  world.map.lakes = [{ x: cx, y: cy, rx: 220, ry: 220, rotation: 0 }];
  const trapped = computeSafeRepelStep(world, cx, cy, cx - 60, cy, 32, { waterMargin: 8 });
  assert.equal(trapped, null);

  // 4) Carona v0.41.2b: Ilha seca cercada por água nas 8 direções -> ponto inicial seco e retorno null
  world.map.lakes = Array.from({ length: 8 }, (_, idx) => {
    const angle = (idx * Math.PI) / 4;
    return {
      x: cx + Math.cos(angle) * 56,
      y: cy + Math.sin(angle) * 56,
      rx: 34,
      ry: 34,
      rotation: 0,
    };
  });
  assert.equal(isPointInWater(cx, cy, world.map, 0), false, 'criatura deve começar em solo seco');
  const posBefore = { x: cx, y: cy };
  const trappedDry = computeSafeRepelStep(world, posBefore.x, posBefore.y, cx - 60, cy, 32, {
    waterMargin: 8,
  });
  assert.equal(trappedDry, null, 'cercado nas 8 direções a partir de solo seco deve retornar null');
  assert.equal(
    isPointInWater(posBefore.x, posBefore.y, world.map, 0),
    false,
    'posição original em solo seco deve permanecer intacta'
  );
});

