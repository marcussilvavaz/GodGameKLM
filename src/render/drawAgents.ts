import type {
  Agent,
  AgentAction,
  AgentExpression,
  Animal,
  BasePersonality,
  ClanCrest,
  HeldItem,
  Season,
} from '../types/world';
import { getDefaultProfessionTool } from '../simulation/professions';
import { getGoblinHeldItem } from '../simulation/goblins';
import { getValidNemesisMountKind } from '../simulation/nemesis';
import { isAgentInDanger } from '../simulation/protagonists';
import { getLoadedSprite, type SpriteKey } from './spriteAssets';
import {
  computeAgentMotion,
  getSmoothedAgentFacing,
  GOBLIN_ADULT_HEIGHT,
  type AgentBodyLanguageContext,
} from './paperDoll';
import {
  computeIndividualBodyScale,
  drawVillagerRig,
  isHumanoidRigReadyForAgent,
  resolveHumanoidRigProfile,
  RIG_TEMPLATE_HUMANOID,
} from './villagerRig';
import {
  drawAnimalQuadrupedRig,
  drawMountedQuadrupedRig,
  getMountRiderHeightLiftPx,
  isMountRigReady,
  type QuadrupedAnimState,
} from './quadrupedRig';
import { drawGroundBirdRig, type GroundBirdAnimState } from './birdRig';
import { getNemesisRankVisualTheme, getNemesisVisualScale } from './nemesisVisuals';

const INK = '#3b2f24';

function drawFivePointStarPath(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  outerR: number,
  innerR: number
): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const angle = -Math.PI * 0.5 + (i * Math.PI) / 5;
    const r = i % 2 === 0 ? outerR : innerR;
    const px = cx + Math.cos(angle) * r;
    const py = cy + Math.sin(angle) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
}

function drawProtagonistGroundRing(
  ctx: CanvasRenderingContext2D,
  animTime: number,
  inDanger: boolean
): void {
  if (inDanger) {
    const dangerPulse = 0.48 + 0.34 * (0.5 + 0.5 * Math.sin(animTime * 6.2));
    ctx.strokeStyle = `rgba(200, 75, 59, ${dangerPulse.toFixed(2)})`;
    ctx.lineWidth = 2.0;
  } else {
    ctx.strokeStyle = 'rgba(232, 165, 44, 0.44)';
    ctx.lineWidth = 1.5;
  }
  ctx.beginPath();
  ctx.ellipse(0, 2, 19, 9.8, 0, 0, Math.PI * 2);
  ctx.stroke();
}

function drawProtagonistStar(
  ctx: CanvasRenderingContext2D,
  cx: number,
  cy: number,
  animTime: number,
  inDanger: boolean,
  scale = 1
): void {
  const pulse = inDanger ? 1 + 0.14 * Math.sin(animTime * 6.5) : 1;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(scale * pulse, scale * pulse);
  drawFivePointStarPath(ctx, 0, 0, 5.2, 2.35);
  ctx.fillStyle = inDanger ? '#E55B47' : '#F2C249';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.15;
  ctx.fill();
  ctx.stroke();
  ctx.restore();
}

function drawSelectedNameplate(
  ctx: CanvasRenderingContext2D,
  name: string,
  isProtagonist: boolean,
  inDanger: boolean,
  animTime: number
): void {
  ctx.font = '600 11px "Plus Jakarta Sans", sans-serif';
  const textW = ctx.measureText(name).width;
  const starOffset = isProtagonist ? 13 : 0;
  const boxW = textW + 14 + starOffset;
  const boxLeft = -boxW * 0.5;

  ctx.fillStyle = 'rgba(250, 245, 232, 0.95)';
  ctx.strokeStyle = 'rgba(59, 47, 36, 0.6)';
  ctx.lineWidth = 1.1;
  ctx.beginPath();
  ctx.roundRect(boxLeft, 9, boxW, 18, 5);
  ctx.fill();
  ctx.stroke();

  if (isProtagonist) {
    drawProtagonistStar(ctx, boxLeft + 10.5, 18, animTime, inDanger, 0.8);
  }

  ctx.fillStyle = '#2D241E';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(name, starOffset * 0.5, 18);
}

const PERSONALITY_SPEECH_ACCENT: Record<BasePersonality, string> = {
  Corajoso: '#C45335',
  Cauteloso: '#536E86',
  Curioso: '#D69A2D',
  Sociável: '#D16C52',
  Ambicioso: '#8B4D6A',
  Pacífico: '#558052',
};

function getAgentExpression(agent: Agent, isMoving: boolean): AgentExpression {
  if (agent.unconscious || agent.action === 'unconscious') return 'sleeping';
  if (agent.action === 'resting' && !isMoving) return 'sleeping';
  if (agent.needs.hunger >= 75) return 'hungry';
  if (agent.needs.energy < 30) return 'tired';
  if (
    agent.action === 'chopping' ||
    agent.action === 'hunting' ||
    agent.action === 'raiding' ||
    agent.action === 'defending' ||
    agent.action === 'building' ||
    agent.action === 'foraging' ||
    agent.action === 'fishing' ||
    agent.action === 'farming' ||
    agent.action === 'healing' ||
    agent.action === 'trading'
  ) {
    return 'focused';
  }
  return 'happy';
}

const WINTER_TUNIC_MAP: Record<string, string> = {
  '#BA5A3D': '#8B3D2C',
  '#4A745E': '#345344',
  '#4A6992': '#354E6E',
  '#B07D35': '#845D27',
  '#844B5D': '#623544',
  '#68794A': '#4C5A36',
  '#9E5E47': '#744434',
  '#546F84': '#3D5263',
};

const AUTUMN_TUNIC_MAP: Record<string, string> = {
  '#BA5A3D': '#A64D32',
  '#4A745E': '#4B6349',
  '#4A6992': '#455D7A',
  '#B07D35': '#9E6E2B',
  '#844B5D': '#784051',
  '#68794A': '#6A6C3D',
  '#9E5E47': '#8D4F3B',
  '#546F84': '#4D606F',
};

function getSeasonalTunicColor(baseColor: string, season: Season): string {
  if (season === 'Inverno') {
    // Casacos mais fechados e aconchegantes de inverno harmonizados com a paleta da aldeia
    return WINTER_TUNIC_MAP[baseColor] ?? '#5D463A';
  }
  if (season === 'Outono') {
    return AUTUMN_TUNIC_MAP[baseColor] ?? baseColor;
  }
  return baseColor;
}

/**
 * Desenha habitantes expressivos em estilo livro ilustrado 3/4 com as 4 camadas visíveis:
 * 1. Traje das 4 estações (leve na Primavera/Verão, fechado no Outono, casaco de pele + cachecol no Inverno)
 * 2. Cabeça (chapéu de palha do Fazendeiro, gorro de inverno, capuz místico)
 * 3. Costas (aljava do Caçador, mochila/cesto de profissão, manto de inverno)
 * 4. Mão principal (ferramenta sempre visível: lança, vara animada com linha, enxada, machado, cajado ou tocha)
 */
export function drawAgent(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  animTime: number,
  isSelected: boolean,
  season: Season = 'Primavera',
  showTextSpeech = false,
  clanCrest: ClanCrest | null = null,
  isClanLeader = false,
  allowSocialBubble = true,
  allowActionBubbles = true,
  bodyLanguage?: AgentBodyLanguageContext,
  visualRecoil?: { offsetX: number; offsetY: number; squash: number }
): void {
  if (!agent.alive || agent.isInsideHouse) return;

  const { x, y, walkPhase, lifeStage, appearance, action, actionProgress } = agent;
  const isWinter = season === 'Inverno';
  const isAutumn = season === 'Outono';
  const wearsHealerHood = agent.profession === 'Curandeiro' || action === 'healing';

  const speedPx = Math.hypot(agent.vx, agent.vy);
  const isMoving = speedPx > 4;
  // Durante caminhada, `flipX` responde diretamente ao deslocamento horizontal `dx` (`agent.vx`)
  const facing: 1 | -1 =
    isMoving && Math.abs(agent.vx) > 2
      ? agent.vx >= 0
        ? 1
        : -1
      : !isMoving && bodyLanguage?.alertFacing
        ? bodyLanguage.alertFacing
        : agent.facing;
  const bob = isMoving
    ? Math.abs(Math.sin(walkPhase)) * 2.6
    : Math.sin(animTime * 2.2 + x) * 0.45;
  const stride = isMoving ? Math.sin(walkPhase) * 4.8 : 0;
  const expression = getAgentExpression(agent, isMoving);

  const isGoblin = agent.species === 'goblin';
  const isBandit = agent.species === 'bandit';
  const isNemesisUnit = Boolean(agent.nemesis && (isGoblin || isBandit));
  const nemesisScale = getNemesisVisualScale(agent);
  const nemesisTheme = isNemesisUnit ? getNemesisRankVisualTheme(agent.nemesis!.rank) : null;
  const baseScale = isGoblin ? 1.16 : 1.48;
  const ageScale =
    lifeStage === 'child'
      ? 0.78
      : lifeStage === 'youth'
        ? 0.89
        : lifeStage === 'elder'
          ? 0.93
          : 1.0;
  const scale = baseScale * ageScale * nemesisScale;

  const headRadius = lifeStage === 'child' ? 8.6 : lifeStage === 'youth' ? 8.1 : 7.6;
  const elderStoop = lifeStage === 'elder' ? 2.6 * facing : 0;
  const torsoHeight =
    lifeStage === 'child'
      ? 12.8
      : lifeStage === 'youth'
        ? 15.0
        : lifeStage === 'elder'
          ? 15.5
          : 17.2;
  const tunicColor = nemesisTheme
    ? nemesisTheme.clothTintHex
    : isGoblin
      ? '#6E5035'
      : getSeasonalTunicColor(appearance.tunicColor, season);

  const raceHeightFactor =
    agent.species === 'human'
      ? agent.race === 'dwarf'
        ? 0.90
        : agent.race === 'elf'
          ? 1.03
          : agent.race === 'orc'
            ? 1.06
            : 1.0
      : 1.0;
  const raceStretchXFactor =
    agent.species === 'human'
      ? agent.race === 'dwarf'
        ? 1.08
        : agent.race === 'elf'
          ? 0.94
          : agent.race === 'orc'
            ? 1.10
            : 1.0
      : 1.0;

  const paperDollHeight =
    (isGoblin
      ? agent.goblinRole === 'hobgoblin'
        ? 50.0
        : lifeStage === 'child'
          ? 33.0
          : GOBLIN_ADULT_HEIGHT
      : lifeStage === 'child'
        ? 42.5
        : lifeStage === 'youth'
          ? 49.0
          : lifeStage === 'elder'
            ? 52.0
            : 56.0) * raceHeightFactor;
  const canUseArticulatedRig =
    agent.species === 'human' || agent.species === 'goblin' || agent.species === 'bandit';
  const hasArticulatedRig = canUseArticulatedRig && isHumanoidRigReadyForAgent(agent);

  // Ferramenta sempre visível na mão (armas saqueadas em Goblins/Bandidos têm prioridade visual)
  const lootedNpcWeapon: HeldItem | null =
    (isGoblin || isBandit) &&
    action !== 'resting' &&
    lifeStage !== 'child' &&
    agent.equipment?.weaponKind &&
    (Boolean(agent.equippedValuableItems?.weapon) || (isBandit && agent.heldItem === 'none'))
      ? agent.equipment.weaponKind
      : null;
  const effectiveItem: HeldItem =
    lootedNpcWeapon !== null
      ? lootedNpcWeapon
      : agent.heldItem !== 'none'
        ? agent.heldItem
        : action === 'resting' || (!isGoblin && (lifeStage === 'child' || lifeStage === 'youth'))
          ? 'none'
          : isGoblin
            ? lifeStage === 'child'
              ? 'dagger'
              : getGoblinHeldItem(agent)
            : getDefaultProfessionTool(agent.profession, agent);

  ctx.save();
  ctx.translate(x, y);

  const isProtagonist = Boolean(agent.isProtagonist);
  const inDanger = isProtagonist && isAgentInDanger(agent);

  // Anel de seleção suave ou anel discreto de Protagonista sob o habitante
  if (isSelected) {
    const pulse = 0.68 + 0.26 * Math.sin(animTime * 5);
    ctx.strokeStyle = inDanger
      ? `rgba(214, 82, 62, ${pulse.toFixed(2)})`
      : `rgba(244, 193, 78, ${pulse.toFixed(2)})`;
    ctx.lineWidth = 2.8;
    ctx.beginPath();
    ctx.ellipse(0, 2, 22 * nemesisScale, 11.5 * nemesisScale, 0, 0, Math.PI * 2);
    ctx.stroke();

    ctx.fillStyle = inDanger ? 'rgba(214, 82, 62, 0.16)' : 'rgba(244, 193, 78, 0.16)';
    ctx.fill();
  } else if (isProtagonist) {
    drawProtagonistGroundRing(ctx, animTime, inDanger);
  }

  if (hasArticulatedRig) {
    const motion = computeAgentMotion(agent, animTime, bodyLanguage);
    const smoothFacing = getSmoothedAgentFacing(agent.id, facing, animTime);
    const recoilX = visualRecoil?.offsetX ?? 0;
    const recoilY = visualRecoil?.offsetY ?? 0;
    const recoilSquash = visualRecoil?.squash ?? 0;

    const validMountKind =
      !agent.unconscious && action !== 'unconscious' && action !== 'resting'
        ? getValidNemesisMountKind(agent)
        : undefined;
    const isMountedVisual = Boolean(validMountKind && isMountRigReady(validMountKind));
    const mountHeightLift = isMountedVisual ? getMountRiderHeightLiftPx(validMountKind) : 0;

    // Sombra elíptica sincronizada com a escala real do personagem (alargada ~1.45× quando montado)
    const speciesShadowFactor = isGoblin ? 0.72 : 1.0;
    const mountShadowRxMult = isMountedVisual ? 1.45 : 1.0;
    const mountShadowRyMult = isMountedVisual ? 1.18 : 1.0;
    const shadowRx =
      11.8 *
      ageScale *
      (isMountedVisual ? 1.0 : speciesShadowFactor) *
      1.18 *
      motion.shadowScale *
      nemesisScale *
      mountShadowRxMult;
    const shadowRy =
      5.3 *
      ageScale *
      (isMountedVisual ? 1.0 : speciesShadowFactor) *
      1.15 *
      motion.shadowScale *
      nemesisScale *
      mountShadowRyMult;
    ctx.fillStyle = 'rgba(38, 30, 20, 0.27)';
    ctx.beginPath();
    ctx.ellipse((motion.swayX + recoilX) * 0.35, 2.4, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();

    let renderedCharacter = false;
    if (hasArticulatedRig) {
      const speedRatio = Math.min(1, speedPx / 48);
      const rigFacing: 1 | -1 =
        isMoving && Math.abs(agent.vx) > 2
          ? agent.vx >= 0
            ? 1
            : -1
          : smoothFacing < 0
            ? -1
            : 1;
      const rigTx = recoilX;
      const rigTy = recoilY;
      // Escala Nêmesis ancorada nos pés (0, 0): corpo, arma e escudo crescem juntos
      const rigSx = (1 + recoilSquash) * nemesisScale;
      const rigSy = Math.max(0.76, 1 - recoilSquash * 0.7) * nemesisScale;
      const recoilMag = Math.hypot(recoilX, recoilY);
      const hitFlashAlpha =
        recoilMag > 0.35 ? Math.min(0.68, (recoilMag / 5.5) * 0.65) : 0;

      if (isMountedVisual && validMountKind) {
        const mountState: QuadrupedAnimState =
          recoilMag > 0.45
            ? 'hit'
            : action === 'defending' || action === 'hunting'
              ? isMoving
                ? 'run'
                : 'attack'
              : speedRatio > 0.55
                ? 'run'
                : isMoving
                  ? 'walk'
                  : 'idle';
        const mountScaleMult = 1 + (nemesisScale - 1) * 0.5;
        const riderProfile = resolveHumanoidRigProfile(
          agent.lifeStage,
          agent.gender,
          agent.race ?? 'human',
          agent.species,
          agent.goblinRole
        );
        const riderIndScale = computeIndividualBodyScale(agent.id);
        const riderSeatedHipWorld =
          (56.0 / RIG_TEMPLATE_HUMANOID.assembledHeightPx) *
          RIG_TEMPLATE_HUMANOID.hipHeightPx *
          0.78 *
          riderProfile.bodyScaleY *
          riderIndScale.heightScale *
          nemesisScale;
        ctx.save();
        ctx.translate(rigTx, rigTy);
        renderedCharacter = drawMountedQuadrupedRig(
          ctx,
          {
            entityId: `qmnt_${agent.id}`,
            mountKind: validMountKind,
            facing: rigFacing,
            state: mountState,
            stridePhase: walkPhase,
            animTime,
            scaleMult: mountScaleMult,
          },
          () => {
            ctx.save();
            // Posiciona o quadril sentado do cavaleiro diretamente sobre o RIDER_SOCKET da sela
            ctx.translate(0, riderSeatedHipWorld);
            if (rigSx !== 1 || rigSy !== 1) ctx.scale(rigSx, rigSy);
            const ok = drawVillagerRig(ctx, {
              bodyH: 56.0,
              stridePhase: 0,
              speedRatio: 0,
              animTime,
              tunicColor,
              trouserColor: isAutumn ? '#4F4236' : '#5B4C3E',
              facing: 1,
              agent,
              season,
              effectiveItem,
              motion,
              expression,
              clanCrest,
              isClanLeader,
              tribalColor: isGoblin ? (agent.appearance?.tunicAccent || '#8C2F23') : undefined,
              bodyLanguage,
              hitFlashAlpha,
              isMounted: true,
            });
            ctx.restore();
            return ok;
          }
        );
        ctx.restore();
      } else {
        ctx.save();
        ctx.translate(rigTx, rigTy);
        if (rigSx !== 1 || rigSy !== 1) ctx.scale(rigSx, rigSy);
        renderedCharacter = drawVillagerRig(ctx, {
          bodyH: 56.0,
          stridePhase: walkPhase,
          speedRatio,
          animTime,
          tunicColor,
          trouserColor: isAutumn ? '#4F4236' : '#5B4C3E',
          facing: rigFacing,
          smoothFacing,
          agent,
          season,
          effectiveItem,
          motion,
          expression,
          clanCrest,
          isClanLeader,
          tribalColor: isGoblin ? (agent.appearance?.tunicAccent || '#8C2F23') : undefined,
          bodyLanguage,
          hitFlashAlpha,
        });
        ctx.restore();
      }
    }

    if (renderedCharacter) {
      // Zzz suave acima de quem dorme/descansa ao ar livre junto à fogueira
      if (action === 'resting' && !isMoving) {
        ctx.save();
        ctx.font = '700 8.5px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        for (let i = 0; i < 2; i++) {
          const p = (animTime * 0.55 + i * 0.5 + x * 0.01) % 1;
          const zx = 6 + p * 8 + Math.sin(p * Math.PI * 2) * 2.2;
          const zy = -(paperDollHeight * 0.78) - p * 16;
          const alpha = Math.sin(p * Math.PI) * 0.82;
          ctx.fillStyle = `rgba(255, 249, 232, ${alpha.toFixed(2)})`;
          ctx.strokeStyle = `rgba(59, 47, 36, ${(alpha * 0.7).toFixed(2)})`;
          ctx.lineWidth = 1.6;
          const label = i === 0 ? 'z' : 'Z';
          ctx.strokeText(label, zx, zy);
          ctx.fillText(label, zx, zy);
        }
        ctx.restore();
      }

      // Gota de suor discreta e rara quando exausto no sol quente/verão
      if (bodyLanguage?.showSweatDrop && !agent.unconscious) {
        const sweatPhase = (animTime * 0.42 + x * 0.037) % 1;
        if (sweatPhase < 0.35) {
          const t = sweatPhase / 0.35;
          const sx = facing * 6.8 + motion.swayX;
          const sy = -(paperDollHeight * 0.78) + t * 5.2 - Math.max(0, motion.hopY);
          const alpha = Math.sin(t * Math.PI) * 0.85;
          ctx.fillStyle = `rgba(128, 206, 245, ${alpha.toFixed(2)})`;
          ctx.beginPath();
          ctx.moveTo(sx, sy - 2.2);
          ctx.quadraticCurveTo(sx + 1.8, sy + 0.6, sx, sy + 1.8);
          ctx.quadraticCurveTo(sx - 1.8, sy + 0.6, sx, sy - 2.2);
          ctx.fill();
        }
      }

      const effectiveCharHeight = (hasArticulatedRig
        ? 56.0 *
          resolveHumanoidRigProfile(
            agent.lifeStage,
            agent.gender,
            agent.race ?? 'human',
            agent.species,
            agent.goblinRole
          ).bodyScaleY *
          computeIndividualBodyScale(agent.id).heightScale
        : paperDollHeight) * nemesisScale;
      const hatHeadroom =
        (isGoblin && agent.goblinRole === 'shaman') ||
        isClanLeader ||
        agent.equipment?.armorTier === 'iron' ||
        agent.innateTraits.includes('Afinidade Mágica') ||
        agent.profession === 'Fazendeiro' ||
        isWinter ||
        wearsHealerHood
          ? 16
          : 10;
      const bubbleY = -(effectiveCharHeight + hatHeadroom + mountHeightLift) - Math.max(0, motion.hopY);
      const isUnconscious = Boolean(agent.unconscious || action === 'unconscious');
      const hasActionBubble =
        allowActionBubbles &&
        !isUnconscious &&
        !showTextSpeech &&
        action !== 'wandering' &&
        action !== 'captive' &&
        BUBBLE_SUPPORTED_ACTIONS.has(action) &&
        !(action === 'resting' && !isMoving) &&
        !(action === 'socializing' && !allowSocialBubble);
      if (isUnconscious) {
        drawUnconsciousDeathSavesBadge(ctx, agent, -24);
      } else if (hasActionBubble) {
        drawActionBubble(ctx, 0, bubbleY, action, animTime);
      }

      if (isProtagonist && !isSelected) {
        const starY = hasActionBubble ? bubbleY - 14 : bubbleY + 3;
        drawProtagonistStar(ctx, 0, starY, animTime, inDanger);
      }

      // Nêmesis usam placa única unificada na camada superior (canvasRenderer.ts) — nunca duplicar
      if (isSelected && !isNemesisUnit) {
        drawSelectedNameplate(ctx, agent.name, isProtagonist, inDanger, animTime);
      }

      ctx.restore();
      return;
    }
  }

  // Fallback vetorial em Canvas 2D caso o Pack 2 ainda esteja carregando
  const isUnconsciousFallback = Boolean(agent.unconscious || action === 'unconscious');
  // Sombra elíptica suave na base
  ctx.fillStyle = 'rgba(38, 30, 20, 0.28)';
  ctx.beginPath();
  ctx.ellipse(
    0,
    2.6,
    (isUnconsciousFallback ? 15.5 : 11.4) * scale,
    (isUnconsciousFallback ? 4.4 : 5.4) * scale,
    0,
    0,
    Math.PI * 2
  );
  ctx.fill();

  ctx.save();
  ctx.scale(scale, scale);
  if (isUnconsciousFallback) {
    // Postura caída no chão (equivalente ao rig articulado em estado inconsciente)
    ctx.translate(0, -3.5);
    ctx.rotate(facing * Math.PI * 0.48);
    ctx.translate(0, 10);
  }

  const effectiveBob = isUnconsciousFallback ? 0 : bob;
  const restOffset = !isUnconsciousFallback && action === 'resting' && !isMoving ? 4.2 : 0;
  const bodyBottomY = -4 - effectiveBob + restOffset;
  const bodyTopY = bodyBottomY - torsoHeight;

  const swing = isUnconsciousFallback
    ? 0
    : action === 'chopping' || action === 'building' || action === 'farming'
      ? Math.sin(actionProgress) * 0.85
      : action === 'foraging' || action === 'healing'
        ? Math.sin(actionProgress) * 0.42
        : action === 'fishing'
          ? Math.sin(animTime * 2.2 + x) * 0.12
          : isMoving
            ? Math.sin(walkPhase) * 0.36
            : 0;

  // CAMADA 3 — COSTAS (manto de inverno, aljava do caçador, mochila de coleta/cesto)
  drawBackGear(ctx, agent, facing, bodyTopY, bodyBottomY, elderStoop, isWinter);

  // Braço traseiro com contorno firme
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4.6;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(elderStoop * 0.3 - facing * 4.2, bodyTopY + 4);
  ctx.lineTo(elderStoop * 0.3 - facing * 7.2, bodyTopY + 9 - Math.sin(swing) * 1.8);
  ctx.stroke();

  ctx.strokeStyle = tunicColor;
  ctx.lineWidth = 2.7;
  ctx.beginPath();
  ctx.moveTo(elderStoop * 0.3 - facing * 4.2, bodyTopY + 4);
  ctx.lineTo(elderStoop * 0.3 - facing * 7.2, bodyTopY + 9 - Math.sin(swing) * 1.8);
  ctx.stroke();

  // Pernas e botinhas ilustradas
  const leftFootX = -3.4 - stride * 0.55;
  const rightFootX = 3.4 + stride * 0.55;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 4.2;
  ctx.beginPath();
  ctx.moveTo(-3.2, bodyBottomY - 1);
  ctx.lineTo(leftFootX, 0.6);
  ctx.moveTo(3.2, bodyBottomY - 1);
  ctx.lineTo(rightFootX, 0.6);
  ctx.stroke();

  ctx.strokeStyle = isWinter ? '#4A382B' : '#5D4838';
  ctx.lineWidth = 2.6;
  ctx.beginPath();
  ctx.moveTo(-3.2, bodyBottomY - 1);
  ctx.lineTo(leftFootX, 0.6);
  ctx.moveTo(3.2, bodyBottomY - 1);
  ctx.lineTo(rightFootX, 0.6);
  ctx.stroke();

  ctx.fillStyle = '#4B3325';
  ctx.strokeStyle = INK;
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.ellipse(leftFootX + facing * 1, 1, 2.7, 1.55, 0, 0, Math.PI * 2);
  ctx.ellipse(rightFootX + facing * 1, 1, 2.7, 1.55, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  // CAMADA 1 — TRAJE DAS 4 ESTAÇÕES (túnica leve / outono fechado / casaco de pele + cachecol no inverno)
  const coatW = isWinter ? 8.8 : 7.8;
  ctx.fillStyle = tunicColor;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.moveTo(-coatW, bodyBottomY + (isWinter ? 1 : 0));
  ctx.quadraticCurveTo(
    -coatW - 0.3 + elderStoop * 0.4,
    bodyTopY + 5,
    -(isWinter ? 6.4 : 5.6) + elderStoop * 0.6,
    bodyTopY
  );
  ctx.quadraticCurveTo(
    elderStoop * 0.6,
    bodyTopY - 1.5,
    (isWinter ? 6.4 : 5.6) + elderStoop * 0.6,
    bodyTopY
  );
  ctx.quadraticCurveTo(
    coatW + 0.3 + elderStoop * 0.4,
    bodyTopY + 5,
    coatW,
    bodyBottomY + (isWinter ? 1 : 0)
  );
  ctx.quadraticCurveTo(0, bodyBottomY + (isWinter ? 2.4 : 1.4), -coatW, bodyBottomY + (isWinter ? 1 : 0));
  ctx.closePath();
  ctx.fill();

  // Sombreamento pictórico sutil na roupa
  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 245, 218, 0.16)';
  ctx.fillRect(-9.5, bodyTopY - 2, 8, torsoHeight + 5);
  ctx.fillStyle = 'rgba(42, 28, 18, 0.18)';
  ctx.fillRect(2.2, bodyTopY - 2, 8, torsoHeight + 5);
  ctx.fillStyle = 'rgba(42, 28, 18, 0.12)';
  ctx.fillRect(-9.5, bodyBottomY - 3.6, 19, 6);
  ctx.restore();

  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.45;
  ctx.stroke();

  if (isWinter) {
    // Barra de pele fofa no casaco de inverno + cachecol colorido no pescoço
    ctx.fillStyle = '#EFE6D5';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.roundRect(-coatW + 0.5, bodyBottomY - 1.4, coatW * 2 - 1, 3.2, 1.6);
    ctx.fill();
    ctx.stroke();

    // Cachecol quente com ponta solta
    const scarfColor = appearance.tunicAccent;
    ctx.fillStyle = scarfColor;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.roundRect(-6.2 + elderStoop * 0.55, bodyTopY - 1.4, 12.4, 4.1, 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.roundRect(facing * 1.4 + elderStoop * 0.5, bodyTopY + 1.8, 3.4, 6.2, 1.3);
    ctx.fill();
    ctx.stroke();
  } else {
    drawOutfitDetail(
      ctx,
      appearance.outfitDetail,
      appearance.tunicAccent,
      bodyTopY,
      bodyBottomY,
      elderStoop,
      isAutumn
    );
  }

  // Cabeça com sombreamento suave
  const headX = elderStoop;
  const headY = bodyTopY - headRadius + 1.6;

  if (isGoblin) {
    // Orelhas pontudas características de goblin no fallback 2D (enquanto body_goblin.webp carrega)
    ctx.fillStyle = appearance.skinTone || '#729A52';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(headX - headRadius + 1, headY - 1);
    ctx.lineTo(headX - headRadius - 6.5, headY - 4.2);
    ctx.lineTo(headX - headRadius + 1.5, headY + 2.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(headX + headRadius - 1, headY - 1);
    ctx.lineTo(headX + headRadius + 6.5, headY - 4.2);
    ctx.lineTo(headX + headRadius - 1.5, headY + 2.8);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  } else {
    // Cabelo traseiro + dobra traseira do capuz místico (atrás da cabeça, nunca cobrindo o rosto)
    drawHairBack(ctx, headX, headY, headRadius, appearance.hairColor, appearance.hairStyle, facing, wearsHealerHood, isWinter);
  }

  ctx.fillStyle = isGoblin ? appearance.skinTone || '#729A52' : appearance.skinTone;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.arc(headX, headY, headRadius, 0, Math.PI * 2);
  ctx.fill();

  ctx.save();
  ctx.clip();
  ctx.fillStyle = 'rgba(255, 246, 224, 0.16)';
  ctx.beginPath();
  ctx.arc(headX - 2.4, headY - 2.2, headRadius * 0.65, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = 'rgba(59, 41, 28, 0.14)';
  ctx.beginPath();
  ctx.arc(headX + 3.4, headY + 2.8, headRadius * 0.72, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();

  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.45;
  ctx.beginPath();
  ctx.arc(headX, headY, headRadius, 0, Math.PI * 2);
  ctx.stroke();

  if (!isGoblin) {
    // Franja e topo do cabelo estilizado por idade
    drawHairFront(ctx, headX, headY, headRadius, appearance.hairColor, appearance.hairStyle);
  }

  // Rosto expressivo
  drawFaceExpression(ctx, headX, headY, facing, expression, lifeStage, agent.gender);

  if (isGoblin && agent.goblinRole === 'shaman') {
    // Cocar de crânio e penas do Xamã no fallback 2D
    ctx.fillStyle = '#EFE5CC';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(headX, headY - headRadius + 1, headRadius * 0.85, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#4ADE80';
    ctx.beginPath();
    ctx.ellipse(headX - 4, headY - headRadius - 4, 2.2, 5.2, -0.3, 0, Math.PI * 2);
    ctx.ellipse(headX + 4, headY - headRadius - 4, 2.2, 5.2, 0.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (!isGoblin) {
    // CAMADA 2 — CABEÇA (Chapéu de palha / Gorro de inverno / Arco superior do capuz místico)
    drawHeadgear(ctx, agent, headX, headY, headRadius, facing, isWinter, wearsHealerHood);
  }

  // Braço frontal + Mão + CAMADA 4 (Ferramenta sempre visível)
  const handX = elderStoop * 0.5 + facing * 7.6;
  const handY = bodyTopY + 8.2 + Math.sin(swing) * 2.4;

  ctx.strokeStyle = INK;
  ctx.lineWidth = 4.9;
  ctx.beginPath();
  ctx.moveTo(elderStoop * 0.4 + facing * 4.5, bodyTopY + 4);
  ctx.lineTo(handX, handY);
  ctx.stroke();

  ctx.strokeStyle = tunicColor;
  ctx.lineWidth = 2.7;
  ctx.beginPath();
  ctx.moveTo(elderStoop * 0.4 + facing * 4.5, bodyTopY + 4);
  ctx.lineTo(handX, handY);
  ctx.stroke();

  ctx.fillStyle = appearance.skinTone;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.05;
  ctx.beginPath();
  ctx.arc(handX, handY, 2.3, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (effectiveItem !== 'none') {
    drawHeldItem(
      ctx,
      handX,
      handY,
      effectiveItem,
      facing,
      swing,
      animTime,
      action === 'fishing',
      agent.equipment?.weaponTier ?? 'wood'
    );
  } else if (lifeStage === 'elder' && action !== 'resting') {
    ctx.strokeStyle = '#6E472A';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(handX + facing * 1, handY - 7);
    ctx.lineTo(handX + facing * 2.4, 2);
    ctx.stroke();
  }

  // Escudo secundário no fallback 2D (nunca com arco de duas mãos ou repouso)
  if (
    agent.equipment?.hasShield &&
    effectiveItem !== 'bow' &&
    lifeStage !== 'child' &&
    action !== 'resting'
  ) {
    const shieldX = elderStoop * 0.3 - facing * 6.4;
    const shieldY = bodyTopY + 8.5 - Math.sin(swing) * 1.2;
    ctx.fillStyle = clanCrest?.primaryColor ?? '#8D663E';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.moveTo(shieldX - 3.6, shieldY - 4.2);
    ctx.lineTo(shieldX + 3.6, shieldY - 4.2);
    ctx.lineTo(shieldX + 3.1, shieldY + 1.4);
    ctx.lineTo(shieldX, shieldY + 4.8);
    ctx.lineTo(shieldX - 3.1, shieldY + 1.4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.restore();

  // Balão de ícone acima da cabeça (ou pips de Death Saves / cruz de estável quando inconsciente)
  const bubbleY = -(torsoHeight + headRadius * 2 + 18) * scale - effectiveBob;
  const hasActionBubble =
    allowActionBubbles &&
    !isUnconsciousFallback &&
    !showTextSpeech &&
    action !== 'wandering' &&
    action !== 'captive' &&
    action !== 'unconscious' &&
    BUBBLE_SUPPORTED_ACTIONS.has(action) &&
    !(action === 'resting' && !isMoving) &&
    !(action === 'socializing' && !allowSocialBubble);
  if (isUnconsciousFallback) {
    drawUnconsciousDeathSavesBadge(ctx, agent, -24);
  } else if (hasActionBubble) {
    drawActionBubble(ctx, 0, bubbleY, action, animTime);
  }

  if (isProtagonist && !isSelected) {
    const starY = hasActionBubble ? bubbleY - 14 : isUnconsciousFallback ? -36 : bubbleY + 3;
    drawProtagonistStar(ctx, 0, starY, animTime, inDanger);
  }

  // Nome discreto abaixo do personagem quando selecionado (suprimido para Nêmesis: placa unificada na camada superior)
  if (isSelected && !isNemesisUnit) {
    drawSelectedNameplate(ctx, agent.name, isProtagonist, inDanger, animTime);
  }

  ctx.restore();
}

function drawUnconsciousDeathSavesBadge(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  offsetY: number
): void {
  const ds = agent.deathSaves ?? { successes: 0, failures: 0, stable: false, nextRollTimer: 4 };
  ctx.save();
  ctx.translate(0, offsetY);
  ctx.fillStyle = 'rgba(42, 30, 22, 0.78)';
  ctx.beginPath();
  ctx.roundRect(-14, -7, 28, 12, 4);
  ctx.fill();
  if (ds.stable) {
    ctx.fillStyle = '#F2C249';
    ctx.fillRect(-1.5, -4, 3, 6);
    ctx.fillRect(-3, -2.5, 6, 3);
  } else {
    for (let p = 0; p < 3; p++) {
      ctx.fillStyle =
        p < ds.failures ? '#D64538' : p < ds.failures + ds.successes ? '#58B368' : '#7D7265';
      ctx.beginPath();
      ctx.arc(-7 + p * 7, -1, 2.1, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();
}

function drawBackGear(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  facing: 1 | -1,
  bodyTopY: number,
  bodyBottomY: number,
  stoop: number,
  isWinter: boolean
): void {
  const backSide = -facing;
  const bx = stoop * 0.35 + backSide * 6.5;
  ctx.save();

  // Manto quente de inverno nas costas
  if (isWinter) {
    ctx.fillStyle = '#6A5344';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.moveTo(stoop * 0.4 + backSide * 4, bodyTopY + 1);
    ctx.quadraticCurveTo(bx + backSide * 4.2, bodyBottomY - 3, bx + backSide * 2.5, bodyBottomY + 2.5);
    ctx.lineTo(stoop * 0.2, bodyBottomY + 1);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  if (agent.lifeStage === 'child' || agent.lifeStage === 'youth') {
    ctx.restore();
    return;
  }

  if (agent.profession === 'Caçador') {
    // Aljava diagonal com 2 flechas emplumadas
    ctx.save();
    ctx.translate(bx, bodyTopY + 5);
    ctx.rotate(backSide * 0.28);
    ctx.fillStyle = '#7F5132';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(-2.4, -3.5, 4.8, 11.5, 1.5);
    ctx.fill();
    ctx.stroke();

    // Penas claras das flechas
    ctx.strokeStyle = '#EFE6D2';
    ctx.lineWidth = 1.35;
    ctx.beginPath();
    ctx.moveTo(-1.2, -3.5);
    ctx.lineTo(-2.1, -7.2);
    ctx.moveTo(1.2, -3.5);
    ctx.lineTo(2.1, -6.8);
    ctx.stroke();
    ctx.restore();
  } else if (agent.profession === 'Construtor' || agent.profession === 'Sobrevivente') {
    // Mochila rústica de coleta nas costas
    ctx.fillStyle = '#996D43';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.15;
    ctx.beginPath();
    ctx.roundRect(bx - 3.2, bodyTopY + 2.5, 6.4, 9.8, 2.2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#C89B62';
    ctx.fillRect(bx - 2.6, bodyTopY + 3.2, 5.2, 2.5);
  } else if (agent.profession === 'Pescador') {
    // Cesto de vime de pesca
    ctx.fillStyle = '#C49A58';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(bx - 3, bodyTopY + 4, 6, 8.2, 2);
    ctx.fill();
    ctx.stroke();
  } else if (agent.profession === 'Fazendeiro' || agent.profession === 'Curandeiro') {
    // Bolsa lateral de sementes ou ervas
    ctx.fillStyle = agent.profession === 'Curandeiro' ? '#497366' : '#A97C4B';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(bx, bodyBottomY - 4, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  } else if (agent.profession === 'Mercador') {
    // Alforge de mercador com fivela dourada
    ctx.fillStyle = '#9C6834';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.1;
    ctx.beginPath();
    ctx.roundRect(bx - 3.2, bodyTopY + 3.5, 6.4, 8.8, 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#E5B53B';
    ctx.fillRect(bx - 1.3, bodyTopY + 6.4, 2.6, 2);
  }

  ctx.restore();
}

function drawHeadgear(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  hx: number,
  hy: number,
  r: number,
  facing: 1 | -1,
  isWinter: boolean,
  isMagic: boolean
): void {
  ctx.save();

  // Capuz místico (arco superior com debrum dourado — a caída traseira já foi desenhada atrás da cabeça)
  if (isMagic) {
    ctx.fillStyle = isWinter ? '#394D63' : '#43646C';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(hx, hy - 0.8, r + 1.5, Math.PI * 0.96, Math.PI * 2.04);
    ctx.quadraticCurveTo(hx, hy - r * 0.42, hx - (r + 1.5), hy - 0.6);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Debrum dourado sutil na borda superior do capuz
    ctx.strokeStyle = '#E5BE66';
    ctx.lineWidth = 1.05;
    ctx.beginPath();
    ctx.arc(hx, hy - 0.9, r + 0.65, Math.PI * 1.06, Math.PI * 1.94);
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Gorro quente de inverno (com pompom fofo)
  if (isWinter) {
    ctx.fillStyle = agent.appearance.tunicAccent;
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.arc(hx, hy - 2.2, r + 0.6, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Borda dobrada de lã clara
    ctx.fillStyle = '#F2E9D8';
    ctx.beginPath();
    ctx.roundRect(hx - r - 0.8, hy - 3.8, (r + 0.8) * 2, 3.1, 1.5);
    ctx.fill();
    ctx.stroke();

    // Pompom no topo
    ctx.beginPath();
    ctx.arc(hx - facing * 1.2, hy - r - 2.5, 2.3, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  // Chapéu de palha do Fazendeiro (icônico e super legível!)
  if (agent.profession === 'Fazendeiro') {
    // Aba larga de palha dourada
    ctx.fillStyle = '#E4C06C';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(hx, hy - r + 2.2, r + 5.2, 3.1, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // Copa do chapéu
    ctx.beginPath();
    ctx.arc(hx, hy - r + 1.6, r * 0.78, Math.PI, Math.PI * 2);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    // Fita terracota
    ctx.strokeStyle = '#B84E36';
    ctx.lineWidth = 1.7;
    ctx.beginPath();
    ctx.moveTo(hx - r * 0.72, hy - r + 1.2);
    ctx.lineTo(hx + r * 0.72, hy - r + 1.2);
    ctx.stroke();
  }

  ctx.restore();
}

function drawOutfitDetail(
  ctx: CanvasRenderingContext2D,
  detail: Agent['appearance']['outfitDetail'],
  accent: string,
  topY: number,
  bottomY: number,
  stoop: number,
  isAutumn: boolean
): void {
  const s = stoop * 0.35;
  ctx.save();
  if (detail === 'vest') {
    ctx.fillStyle = 'rgba(59, 43, 30, 0.44)';
    ctx.beginPath();
    ctx.roundRect(-6.2 + s, topY + 1, 4.5, bottomY - topY - 4, 1.5);
    ctx.roundRect(1.7 + s, topY + 1, 4.5, bottomY - topY - 4, 1.5);
    ctx.fill();
  } else if (detail === 'apron') {
    ctx.fillStyle = '#EFE3C8';
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.roundRect(-4.4 + s, topY + 5, 8.8, bottomY - topY - 5.2, 1.5);
    ctx.fill();
    ctx.stroke();
  } else if (detail === 'shawl' || isAutumn) {
    ctx.fillStyle = accent;
    ctx.strokeStyle = 'rgba(59, 47, 36, 0.55)';
    ctx.lineWidth = 0.9;
    ctx.beginPath();
    ctx.moveTo(-6.2 + stoop * 0.5, topY + 0.5);
    ctx.quadraticCurveTo(stoop * 0.5, topY + 7.2, 6.2 + stoop * 0.5, topY + 0.5);
    ctx.lineTo(5.4 + stoop * 0.5, topY - 0.5);
    ctx.lineTo(-5.4 + stoop * 0.5, topY - 0.5);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  ctx.fillStyle = '#5D3C27';
  ctx.fillRect(-6.5 + s, bottomY - 5.6, 13, 2.3);
  ctx.fillStyle = '#E8BE63';
  ctx.fillRect(-1.4 + s, bottomY - 5.9, 2.8, 2.9);
  ctx.restore();
}

function drawFaceExpression(
  ctx: CanvasRenderingContext2D,
  headX: number,
  headY: number,
  facing: 1 | -1,
  expression: AgentExpression,
  lifeStage: Agent['lifeStage'],
  gender: Agent['gender']
): void {
  const ex = headX + facing * 2.1;
  const ey = headY + 0.6;

  ctx.fillStyle = 'rgba(222, 118, 96, 0.32)';
  ctx.beginPath();
  ctx.arc(ex - 3.3, ey + 2.1, 1.5, 0, Math.PI * 2);
  ctx.arc(ex + 3.6, ey + 2.1, 1.5, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = '#2B2019';
  ctx.fillStyle = '#2B2019';
  ctx.lineWidth = 1.05;
  ctx.lineCap = 'round';

  if (expression === 'sleeping') {
    ctx.beginPath();
    ctx.moveTo(ex - 2.6, ey + 0.3);
    ctx.quadraticCurveTo(ex - 1.6, ey + 1.2, ex - 0.6, ey + 0.3);
    ctx.moveTo(ex + 1.1, ey + 0.3);
    ctx.quadraticCurveTo(ex + 2.1, ey + 1.2, ex + 3.1, ey + 0.3);
    ctx.stroke();
  } else {
    const eyeH = expression === 'tired' ? 0.75 : 1.25;
    ctx.beginPath();
    ctx.ellipse(ex - 1.6, ey, 1.1, eyeH, 0, 0, Math.PI * 2);
    ctx.ellipse(ex + 2.0, ey, 1.1, eyeH, 0, 0, Math.PI * 2);
    ctx.fill();

    if (expression !== 'tired') {
      ctx.fillStyle = '#FFFFFF';
      ctx.beginPath();
      ctx.arc(ex - 1.9, ey - 0.45, 0.38, 0, Math.PI * 2);
      ctx.arc(ex + 1.7, ey - 0.45, 0.38, 0, Math.PI * 2);
      ctx.fill();
    }

    if (expression === 'focused') {
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(ex - 2.7, ey - 2.25);
      ctx.lineTo(ex - 0.6, ey - 2.1);
      ctx.moveTo(ex + 1.0, ey - 2.1);
      ctx.lineTo(ex + 3.1, ey - 2.25);
      ctx.stroke();
      ctx.lineWidth = 1.05;
    }
  }

  ctx.beginPath();
  if (expression === 'happy') {
    ctx.moveTo(ex - 1.3, ey + 2.7);
    ctx.quadraticCurveTo(ex + 0.3, ey + 4.1, ex + 1.9, ey + 2.7);
  } else if (expression === 'hungry') {
    ctx.moveTo(ex - 1.3, ey + 3.7);
    ctx.quadraticCurveTo(ex + 0.3, ey + 2.4, ex + 1.9, ey + 3.7);
  } else if (expression === 'tired') {
    ctx.moveTo(ex - 1.0, ey + 3.2);
    ctx.lineTo(ex + 1.5, ey + 3.2);
  } else if (expression === 'focused') {
    ctx.moveTo(ex - 1.1, ey + 3.0);
    ctx.quadraticCurveTo(ex + 0.3, ey + 3.5, ex + 1.6, ey + 2.9);
  }
  ctx.stroke();

  if (gender === 'male' && lifeStage === 'elder' && expression !== 'sleeping') {
    ctx.strokeStyle = 'rgba(210, 206, 198, 0.72)';
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.moveTo(ex - 1.8, ey + 4.4);
    ctx.quadraticCurveTo(ex + 0.3, ey + 5.6, ex + 2.4, ey + 4.4);
    ctx.stroke();
  }
}

function drawHairBack(
  ctx: CanvasRenderingContext2D,
  hx: number,
  hy: number,
  r: number,
  color: string,
  style: Agent['appearance']['hairStyle'],
  facing: 1 | -1,
  isMagic: boolean,
  isWinter: boolean
): void {
  ctx.save();
  if (isMagic) {
    // Caída traseira do capuz místico envolvendo a nuca sem cobrir o rosto
    ctx.fillStyle = isWinter ? '#394D63' : '#43646C';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(hx - facing * 2.1, hy + 0.8, r + 2.2, r + 2.0, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.restore();
    return;
  }

  ctx.fillStyle = color;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.2;

  if (style === 'bun' || style === 'female_ponytail') {
    ctx.beginPath();
    ctx.arc(hx - facing * (r * 0.72), hy - r * 0.68, 3.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }

  if (
    style === 'long' ||
    style === 'braids' ||
    style === 'female_sidebraid' ||
    style === 'female_bob' ||
    style === 'female_ponytail'
  ) {
    ctx.beginPath();
    ctx.ellipse(hx - facing * 1.8, hy + 2.4, r * 0.96, r * 0.92, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
  }
  ctx.restore();
}

function drawHairFront(
  ctx: CanvasRenderingContext2D,
  hx: number,
  hy: number,
  r: number,
  color: string,
  style: Agent['appearance']['hairStyle']
): void {
  ctx.fillStyle = color;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.25;

  ctx.beginPath();
  ctx.arc(hx, hy - 0.9, r + 0.45, Math.PI * 0.9, Math.PI * 2.1);
  ctx.quadraticCurveTo(hx + r * 0.35, hy - 1.8, hx - r * 0.9, hy - 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.stroke();

  if (style === 'curly' || style === 'male_spiky' || style === 'male_swept') {
    ctx.beginPath();
    ctx.arc(hx - 4.7, hy - 5.4, 2.8, 0, Math.PI * 2);
    ctx.arc(hx + 0.5, hy - 7.3, 3.1, 0, Math.PI * 2);
    ctx.arc(hx + 4.9, hy - 5.3, 2.7, 0, Math.PI * 2);
    ctx.fill();
  }
}

function drawHeldItem(
  ctx: CanvasRenderingContext2D,
  hx: number,
  hy: number,
  item: Agent['heldItem'],
  facing: 1 | -1,
  swing: number,
  animTime: number,
  isActivelyFishing: boolean,
  weaponTier: 'wood' | 'stone' | 'iron' = 'wood'
): void {
  const bladeColor =
    weaponTier === 'iron' ? '#CBD4DB' : weaponTier === 'stone' ? '#8A9298' : '#9E6D41';
  ctx.save();
  ctx.translate(hx, hy);
  ctx.rotate(swing * facing);

  switch (item) {
    case 'torch': {
      ctx.strokeStyle = '#6E4528';
      ctx.lineWidth = 2.4;
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.lineTo(facing * 3.5, -8.5);
      ctx.stroke();

      const flk = 1 + Math.sin(animTime * 11) * 0.14;
      ctx.fillStyle = '#EE762D';
      ctx.beginPath();
      ctx.ellipse(facing * 4, -11.5, 3 * flk, 4.4 * flk, 0, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#FFF0A8';
      ctx.beginPath();
      ctx.ellipse(facing * 4, -10.8, 1.6 * flk, 2.5 * flk, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'spear': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(-facing * 8, 6);
      ctx.lineTo(facing * 15, -10);
      ctx.stroke();

      ctx.fillStyle = '#B8C0C6';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(facing * 19.5, -13);
      ctx.lineTo(facing * 11.5, -10);
      ctx.lineTo(facing * 14.5, -6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'fishing_rod': {
      // Vara de pesca curva de bambu/madeira
      const tipX = facing * 17;
      const tipY = -12 + Math.sin(animTime * 3.2) * 1.1;
      ctx.strokeStyle = '#7A5430';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(-facing * 3, 3.5);
      ctx.quadraticCurveTo(facing * 7, -6, tipX, tipY);
      ctx.stroke();

      // Linha fina e boia quando pescando na margem
      if (isActivelyFishing) {
        const bobberY = 11 + Math.sin(animTime * 5.2) * 1.3;
        const bobberX = tipX + facing * 4;
        ctx.strokeStyle = 'rgba(244, 240, 226, 0.85)';
        ctx.lineWidth = 0.85;
        ctx.beginPath();
        ctx.moveTo(tipX, tipY);
        ctx.quadraticCurveTo(tipX + facing * 1.5, 0, bobberX, bobberY);
        ctx.stroke();

        ctx.fillStyle = '#D64538';
        ctx.strokeStyle = INK;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.arc(bobberX, bobberY, 1.8, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
      break;
    }

    case 'hoe': {
      // Enxada de madeira do Fazendeiro
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(-facing * 3, 5.5);
      ctx.lineTo(facing * 7.5, -9.5);
      ctx.stroke();

      ctx.fillStyle = '#9BA4AC';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(facing * 6.5, -10.5);
      ctx.lineTo(facing * 12.2, -7.2);
      ctx.lineTo(facing * 10.6, -4.4);
      ctx.lineTo(facing * 5.8, -7.6);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'staff': {
      // Cajado místico simples com cristal/luz âmbar suave no topo
      ctx.strokeStyle = '#6A462B';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(facing * 1, 7.5);
      ctx.lineTo(facing * 3.5, -11.5);
      ctx.stroke();

      const glow = 0.85 + Math.sin(animTime * 5) * 0.15;
      ctx.fillStyle = `rgba(246, 214, 118, ${(0.36 * glow).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(facing * 3.8, -13, 5.4, 0, Math.PI * 2);
      ctx.fill();

      ctx.fillStyle = '#F7DB82';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(facing * 3.8, -13, 2.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'axe': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 2.2;
      ctx.beginPath();
      ctx.moveTo(0, 4.5);
      ctx.lineTo(facing * 6.5, -10);
      ctx.stroke();

      ctx.fillStyle = '#A9B4BC';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(facing * 5.2, -11);
      ctx.quadraticCurveTo(facing * 13, -9.5, facing * 10.5, -3);
      ctx.lineTo(facing * 4.2, -5.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'hammer': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(0, 3.5);
      ctx.lineTo(facing * 5.2, -8.5);
      ctx.stroke();

      ctx.fillStyle = '#7E868C';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(facing * 2 - 2.5, -11.8, 8.8, 4.8, 1.5);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'basket': {
      ctx.fillStyle = '#CB9752';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.1;
      ctx.beginPath();
      ctx.arc(facing * 2.2, 2.2, 5.5, 0, Math.PI);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      ctx.beginPath();
      ctx.arc(facing * 2.2, 1.6, 4.4, Math.PI, 0);
      ctx.stroke();

      ctx.fillStyle = '#C93836';
      ctx.beginPath();
      ctx.arc(facing * 2.2 - 1.6, 1.6, 1.6, 0, Math.PI * 2);
      ctx.arc(facing * 2.2 + 1.8, 1.7, 1.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'wood': {
      ctx.fillStyle = '#8C5B38';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.roundRect(-4.5, -3, 12, 4.4, 1.5);
      ctx.roundRect(-3.2, -6.8, 12, 4.4, 1.5);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'food': {
      ctx.fillStyle = '#D4423A';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(facing * 1.5, -1, 3.2, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#568A3E';
      ctx.beginPath();
      ctx.ellipse(facing * 2.5, -4.3, 2.1, 1.1, -0.4, 0, Math.PI * 2);
      ctx.fill();
      break;
    }

    case 'bow': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(facing * 1.2, -1, 7.2, facing === 1 ? -Math.PI * 0.42 : Math.PI * 0.58, facing === 1 ? Math.PI * 0.42 : Math.PI * 1.42);
      ctx.stroke();
      ctx.strokeStyle = '#E6D8BE';
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.moveTo(facing * 3, -7.8);
      ctx.lineTo(facing * 3, 5.8);
      ctx.stroke();
      break;
    }

    case 'meat': {
      ctx.fillStyle = '#EFE3CC';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.roundRect(-facing * 3.5, -1.2, facing * 4.2, 2.4, 1);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#AE3E34';
      ctx.beginPath();
      ctx.ellipse(facing * 2, -0.5, 4.2, 3.1, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'sword': {
      ctx.strokeStyle = '#6E4528';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(-facing * 1.5, 3);
      ctx.lineTo(facing * 2.5, -1.5);
      ctx.stroke();

      ctx.strokeStyle = '#C9A255';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(facing * 0.2, -3.2);
      ctx.lineTo(facing * 4.2, 0.8);
      ctx.stroke();

      ctx.fillStyle = bladeColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.95;
      ctx.beginPath();
      ctx.moveTo(facing * 2, -2);
      ctx.lineTo(facing * 13.5, -12.5);
      ctx.lineTo(facing * 11, -7.8);
      ctx.lineTo(facing * 3.5, -0.5);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'dagger': {
      ctx.strokeStyle = '#6E4528';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(-facing * 1, 2);
      ctx.lineTo(facing * 2, -1);
      ctx.stroke();

      ctx.fillStyle = bladeColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.moveTo(facing * 1.8, -1.5);
      ctx.lineTo(facing * 8.6, -7.4);
      ctx.lineTo(facing * 6.5, -3.4);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }

    case 'mace': {
      ctx.strokeStyle = '#6E4528';
      ctx.lineWidth = 2.1;
      ctx.beginPath();
      ctx.moveTo(0, 4);
      ctx.lineTo(facing * 6, -8);
      ctx.stroke();

      ctx.fillStyle = bladeColor;
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(facing * 7.2, -9.8, 3.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      break;
    }

    default:
      break;
  }

  ctx.restore();
}

export interface SpeechBubbleInput {
  id: string;
  anchorX: number;
  baseY: number;
  boxW: number;
  boxH: number;
}

export interface SpeechBubbleLayout {
  id: string;
  cx: number;
  bottomY: number;
  tailOffsetX: number;
  boxW: number;
  boxH: number;
}

export interface SpeechViewportBounds {
  minX: number;
  maxX: number;
  minY?: number;
}

/**
 * Calcula o layout sem sobreposição e com clamp horizontal na área visível para até 2 balões de fala.
 * Mantém a pontinha apontada para o `anchorX` real do habitante mesmo quando o balão encosta na borda da tela.
 */
export function layoutSpeechBubbles(
  inputs: SpeechBubbleInput[],
  bounds?: SpeechViewportBounds
): SpeechBubbleLayout[] {
  const placed: SpeechBubbleLayout[] = inputs.map((item) => {
    let cx = item.anchorX;
    if (bounds && bounds.maxX - bounds.minX > item.boxW + 6) {
      cx = Math.max(
        bounds.minX + item.boxW * 0.5,
        Math.min(bounds.maxX - item.boxW * 0.5, cx)
      );
    }
    const maxTail = Math.max(2, item.boxW * 0.5 - 8);
    const tailOffsetX = Math.max(-maxTail, Math.min(maxTail, item.anchorX - cx));
    return {
      id: item.id,
      cx,
      bottomY: item.baseY,
      tailOffsetX,
      boxW: item.boxW,
      boxH: item.boxH,
    };
  });

  // Resolve colisão vertical entre balões próximos (mantém o de baixo perto do falante e sobe o superior)
  for (let pass = 0; pass < 2; pass++) {
    for (let i = 0; i < placed.length; i++) {
      for (let j = i + 1; j < placed.length; j++) {
        const a = placed[i];
        const b = placed[j];
        const overlapX = Math.abs(a.cx - b.cx) < (a.boxW + b.boxW) * 0.5 + 6;
        if (!overlapX) continue;

        const topA = a.bottomY - a.boxH;
        const topB = b.bottomY - b.boxH;
        const verticalPad = 6;
        const overlapY = topA < b.bottomY + verticalPad && topB < a.bottomY + verticalPad;
        if (!overlapY) continue;

        const upper = a.bottomY <= b.bottomY ? a : b;
        const lower = upper === a ? b : a;
        upper.bottomY = lower.bottomY - lower.boxH - verticalPad;
      }
    }
  }

  if (bounds?.minY !== undefined) {
    for (const item of placed) {
      if (item.bottomY - item.boxH < bounds.minY) {
        item.bottomY = bounds.minY + item.boxH;
      }
    }
  }

  return placed;
}

function measureSpeechBubble(
  ctx: CanvasRenderingContext2D,
  text: string
): { lines: string[]; boxW: number; boxH: number; padY: number; lineH: number } {
  ctx.font = '600 7.6px "Plus Jakarta Sans", sans-serif';
  const maxLineW = 108;
  const words = text.trim().split(/\s+/);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const test = cur ? `${cur} ${w}` : w;
    if (ctx.measureText(test).width > maxLineW && cur) {
      lines.push(cur);
      cur = w;
    } else {
      cur = test;
    }
  }
  if (cur) lines.push(cur);

  const longest = lines.reduce((m, l) => Math.max(m, ctx.measureText(l).width), 28);
  const padX = 7.5;
  const padY = 4.2;
  const lineH = 9.6;
  const boxW = Math.min(126, longest + padX * 2 + 4);
  const boxH = lines.length * lineH + padY * 2;
  return { lines, boxW, boxH, padY, lineH };
}

/**
 * Renderiza todos os balões de fala em texto ativos (máx. 2) sem sobreposição e sem corte
 * nas bordas da tela (especialmente no celular).
 */
export function drawAgentSpeechOverlays(
  ctx: CanvasRenderingContext2D,
  agents: Agent[],
  animTime: number,
  bounds?: SpeechViewportBounds
): void {
  const candidates: Array<{
    agent: Agent;
    measured: ReturnType<typeof measureSpeechBubble>;
    input: SpeechBubbleInput;
  }> = [];

  ctx.save();
  for (let i = 0; i < agents.length; i++) {
    const agent = agents[i];
    if (
      !agent.alive ||
      agent.isInsideHouse ||
      !agent.speech ||
      agent.speech.timer <= 0 ||
      !agent.speech.text ||
      agent.speech.text.trim() === ''
    ) {
      continue;
    }
    const isMoving = Math.hypot(agent.vx, agent.vy) > 4;
    const bob = isMoving
      ? Math.abs(Math.sin(agent.walkPhase)) * 4.2
      : Math.sin(animTime * 2.2 + agent.x) * 0.45;
    const nemScale = getNemesisVisualScale(agent);
    const paperDollHeight =
      (agent.species === 'goblin'
        ? agent.goblinRole === 'hobgoblin'
          ? 50.0
          : agent.lifeStage === 'child'
            ? 33.0
            : GOBLIN_ADULT_HEIGHT
        : agent.lifeStage === 'child'
          ? 42.5
          : agent.lifeStage === 'youth'
            ? 49.0
            : agent.lifeStage === 'elder'
              ? 52.0
              : 56.0) * nemScale;
    const isCombatBubble =
      agent.action === 'defending' ||
      agent.action === 'raiding' ||
      agent.action === 'fleeing' ||
      agent.action === 'retreating';
    const rawBubbleY =
      agent.y - (paperDollHeight + (isCombatBubble ? 30 : 24)) - bob;
    const bubbleY =
      agent.action === 'captive' ? Math.min(rawBubbleY, agent.y - 84) : rawBubbleY;
    const measured = measureSpeechBubble(ctx, agent.speech.text);

    candidates.push({
      agent,
      measured,
      input: {
        id: agent.id,
        anchorX: agent.x,
        baseY: bubbleY,
        boxW: measured.boxW,
        boxH: measured.boxH,
      },
    });
  }
  ctx.restore();

  if (candidates.length === 0) return;

  const speechInputs = new Array<SpeechBubbleInput>(candidates.length);
  for (let i = 0; i < candidates.length; i++) {
    speechInputs[i] = candidates[i].input;
  }
  const layouts = layoutSpeechBubbles(speechInputs, bounds);

  for (let i = 0; i < candidates.length; i++) {
    const item = candidates[i];
    let layout: SpeechBubbleLayout | undefined;
    for (let j = 0; j < layouts.length; j++) {
      if (layouts[j].id === item.agent.id) {
        layout = layouts[j];
        break;
      }
    }
    if (!layout) continue;
    drawSpeechBubbleBox(
      ctx,
      layout.cx,
      layout.bottomY,
      layout.tailOffsetX,
      item.measured,
      item.agent.personality,
      animTime
    );
  }
}

/**
 * Compatibilidade direta para renderização de um único balão de fala.
 */
export function drawAgentSpeechOverlay(
  ctx: CanvasRenderingContext2D,
  agent: Agent,
  animTime: number,
  bounds?: SpeechViewportBounds
): void {
  drawAgentSpeechOverlays(ctx, [agent], animTime, bounds);
}

/**
 * Balão de fala curto em zoom próximo (pergaminho compacto com filete colorido pela Personalidade Base).
 */
function drawSpeechBubbleBox(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  tailOffsetX: number,
  measured: { lines: string[]; boxW: number; boxH: number; padY: number; lineH: number },
  personality: BasePersonality,
  animTime: number
): void {
  const floatY = by + Math.sin(animTime * 2.6) * 0.9;
  const { lines, boxW, boxH, padY, lineH } = measured;
  const left = -boxW * 0.5;
  const top = -boxH;

  ctx.save();
  ctx.translate(bx, floatY);
  ctx.font = '600 7.6px "Plus Jakarta Sans", sans-serif';

  // Sombra sutil do pergaminho
  ctx.fillStyle = 'rgba(43, 33, 24, 0.16)';
  ctx.beginPath();
  ctx.roundRect(left + 1, top + 1.3, boxW, boxH, 5.5);
  ctx.fill();

  // Corpo do balão
  ctx.fillStyle = 'rgba(253, 249, 239, 0.97)';
  ctx.strokeStyle = 'rgba(59, 47, 36, 0.78)';
  ctx.lineWidth = 0.95;
  ctx.beginPath();
  ctx.roundRect(left, top, boxW, boxH, 5.5);
  ctx.fill();
  ctx.stroke();

  // Filete lateral discreto colorido pela Personalidade Base
  ctx.fillStyle = PERSONALITY_SPEECH_ACCENT[personality];
  ctx.beginPath();
  ctx.roundRect(left + 2.2, top + 3, 2.1, boxH - 6, 1.1);
  ctx.fill();

  // Pontinha do balão acompanhando a posição real do habitante
  ctx.fillStyle = 'rgba(253, 249, 239, 0.97)';
  ctx.beginPath();
  ctx.moveTo(tailOffsetX - 2.8, -0.4);
  ctx.lineTo(tailOffsetX, 3.6);
  ctx.lineTo(tailOffsetX + 2.8, -0.4);
  ctx.closePath();
  ctx.fill();

  ctx.fillStyle = '#2B221B';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (let i = 0; i < lines.length; i++) {
    ctx.fillText(lines[i], 1.4, top + padY + lineH * (i + 0.5), boxW - 11);
  }

  ctx.restore();
}

const BUBBLE_SUPPORTED_ACTIONS: ReadonlySet<AgentAction> = new Set<AgentAction>([
  'discovering',
  'foraging',
  'fishing',
  'farming',
  'healing',
  'trading',
  'socializing',
  'chopping',
  'delivering',
  'hunting',
  'eating',
  'resting',
  'building',
  'raiding',
  'defending',
  'rescuing',
  'fleeing',
  'retreating',
  'exploring',
  'mining',
  'forging',
  'looting',
  'herbalism',
  'visiting_memorial',
  'celebrating',
  'ritual',
  'praying',
  'mental_break',
  'watching',
]);

function drawActionBubble(
  ctx: CanvasRenderingContext2D,
  bx: number,
  by: number,
  action: AgentAction,
  animTime: number
): void {
  if (!BUBBLE_SUPPORTED_ACTIONS.has(action)) return;
  const floatY = by + Math.sin(animTime * 3.1) * 1.4;

  ctx.save();
  ctx.translate(bx, floatY);

  ctx.fillStyle = 'rgba(252, 248, 238, 0.95)';
  ctx.strokeStyle = 'rgba(59, 47, 36, 0.72)';
  ctx.lineWidth = 1.25;

  ctx.beginPath();
  ctx.roundRect(-10, -10, 20, 18, 6);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = 'rgba(252, 248, 238, 0.95)';
  ctx.beginPath();
  ctx.moveTo(-2.6, 7.5);
  ctx.lineTo(0, 11);
  ctx.lineTo(2.6, 7.5);
  ctx.closePath();
  ctx.fill();

  switch (action) {
    case 'discovering': {
      ctx.fillStyle = '#E8A52C';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      for (let i = 0; i < 8; i++) {
        const rad = i % 2 === 0 ? 5.6 : 2.3;
        const a = (i / 8) * Math.PI * 2 - Math.PI * 0.5;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad - 0.8;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'foraging': {
      ctx.fillStyle = '#C93836';
      ctx.beginPath();
      ctx.arc(-2.6, 0, 2.6, 0, Math.PI * 2);
      ctx.arc(2.6, 0.5, 2.6, 0, Math.PI * 2);
      ctx.arc(0, -3.1, 2.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#52823A';
      ctx.fillRect(-1, -6.8, 2, 2.6);
      break;
    }
    case 'fishing': {
      // Peixinho azul suave
      ctx.fillStyle = '#4B82A6';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.ellipse(-0.8, -1, 4.4, 2.6, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(3.4, -1);
      ctx.lineTo(6.2, -3.4);
      ctx.lineTo(6.2, 1.4);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'farming': {
      // Broto dourado/verde da horta
      ctx.strokeStyle = '#548236';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.moveTo(0, 4.5);
      ctx.lineTo(0, -3.5);
      ctx.stroke();
      ctx.fillStyle = '#6FA242';
      ctx.beginPath();
      ctx.ellipse(-3, -2.5, 3, 1.7, -0.5, 0, Math.PI * 2);
      ctx.ellipse(3, -3.5, 3, 1.7, 0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'healing': {
      // Cruz/brilho quente de cura
      ctx.fillStyle = '#4E9A74';
      ctx.fillRect(-1.7, -5.2, 3.4, 9.2);
      ctx.fillRect(-4.6, -2.3, 9.2, 3.4);
      break;
    }
    case 'trading': {
      // Moeda dourada de comércio na barraquinha
      ctx.fillStyle = '#E5B53B';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(0, -1, 4.6, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.strokeStyle = '#8F641B';
      ctx.lineWidth = 1.15;
      ctx.beginPath();
      ctx.moveTo(0, -3.2);
      ctx.lineTo(0, 1.2);
      ctx.stroke();
      break;
    }
    case 'socializing': {
      // Dois pontinhos acolhedores de conversa
      ctx.fillStyle = '#D46A52';
      ctx.beginPath();
      ctx.arc(-2.8, -1, 2.2, 0, Math.PI * 2);
      ctx.arc(2.8, -1, 2.2, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'chopping':
    case 'delivering': {
      ctx.fillStyle = '#8F5B36';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.roundRect(-5.4, -3.2, 10.8, 5.8, 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#DFC092';
      ctx.beginPath();
      ctx.ellipse(4.2, -0.3, 1.9, 2.5, 0, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'hunting': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(-4.8, 3.6);
      ctx.lineTo(2.6, -3.6);
      ctx.stroke();
      ctx.fillStyle = '#C24136';
      ctx.beginPath();
      ctx.moveTo(5.8, -6.2);
      ctx.lineTo(0.6, -4.1);
      ctx.lineTo(3.6, -1.1);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'eating': {
      ctx.fillStyle = '#D4423A';
      ctx.beginPath();
      ctx.arc(0, 0, 4.4, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#568A3E';
      ctx.beginPath();
      ctx.ellipse(2, -4.8, 2.2, 1.1, -0.5, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    case 'resting': {
      ctx.fillStyle = '#4B6B94';
      ctx.font = '700 9.5px "Plus Jakarta Sans", sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('zZ', 0, -0.6);
      break;
    }
    case 'building': {
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 1.9;
      ctx.beginPath();
      ctx.moveTo(-3.6, 4.2);
      ctx.lineTo(2.1, -2.1);
      ctx.stroke();
      ctx.fillStyle = '#6A7178';
      ctx.fillRect(-1.6, -5.8, 7.2, 3.6);
      break;
    }
    case 'raiding': {
      // Espadas cruzadas carmesim de saque goblin
      ctx.strokeStyle = '#B8392E';
      ctx.lineWidth = 1.75;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(-4.5, 3.5);
      ctx.lineTo(4.5, -5.2);
      ctx.moveTo(4.5, 3.5);
      ctx.lineTo(-4.5, -5.2);
      ctx.stroke();
      break;
    }
    case 'defending': {
      // Escudo dourado/aço de defesa da aldeia
      ctx.fillStyle = '#D99E3A';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.moveTo(-4.2, -5);
      ctx.lineTo(4.2, -5);
      ctx.lineTo(3.6, 0.8);
      ctx.lineTo(0, 4.5);
      ctx.lineTo(-3.6, 0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'rescuing': {
      ctx.fillStyle = '#3B6E8C';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.05;
      ctx.beginPath();
      ctx.arc(0, -1, 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F5E7B8';
      ctx.fillRect(-1, -3.5, 2, 5);
      ctx.fillRect(-2.5, -2, 5, 2);
      break;
    }
    case 'fleeing':
    case 'retreating': {
      // Setas rápidas de retirada
      ctx.strokeStyle = '#647686';
      ctx.lineWidth = 1.5;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(4.2, -1);
      ctx.lineTo(-4.2, -1);
      ctx.moveTo(-1.2, -4);
      ctx.lineTo(-4.5, -1);
      ctx.lineTo(-1.2, 2);
      ctx.stroke();
      break;
    }
    case 'exploring': {
      // Agulha de bússola
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.9;
      ctx.beginPath();
      ctx.arc(0, -1, 4.6, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#C94238';
      ctx.beginPath();
      ctx.moveTo(0, -4.8);
      ctx.lineTo(2, -1);
      ctx.lineTo(0, -0.4);
      ctx.lineTo(-2, -1);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#4B6B94';
      ctx.beginPath();
      ctx.moveTo(0, 2.8);
      ctx.lineTo(1.7, -1);
      ctx.lineTo(-1.7, -1);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'mining': {
      // Picareta
      ctx.strokeStyle = '#7A4E2D';
      ctx.lineWidth = 1.7;
      ctx.beginPath();
      ctx.moveTo(-3.8, 3.8);
      ctx.lineTo(2.4, -2.4);
      ctx.stroke();
      ctx.strokeStyle = '#5D6670';
      ctx.lineWidth = 2.0;
      ctx.beginPath();
      ctx.arc(1.2, -1.2, 4.4, -Math.PI * 0.92, -Math.PI * 0.12);
      ctx.stroke();
      break;
    }
    case 'forging': {
      // Bigorna com faísca alaranjada
      ctx.fillStyle = '#4F565E';
      ctx.fillRect(-4.6, 0.2, 9.2, 2.8);
      ctx.fillRect(-2.6, 2.8, 5.2, 1.8);
      ctx.fillStyle = '#EC8A2C';
      ctx.beginPath();
      ctx.moveTo(0, -5.6);
      ctx.lineTo(2.4, -2.2);
      ctx.lineTo(0, -0.6);
      ctx.lineTo(-2.4, -2.2);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'looting': {
      // Pequena bolsa de tesouro dourada
      ctx.fillStyle = '#C9963B';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.85;
      ctx.beginPath();
      ctx.ellipse(0, 0.5, 4.4, 3.5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F2C249';
      ctx.fillRect(-2, -4.4, 4, 2.2);
      break;
    }
    case 'herbalism': {
      // Folha medicinal verde
      ctx.fillStyle = '#4B9654';
      ctx.strokeStyle = '#2F5C36';
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, -5);
      ctx.quadraticCurveTo(5, -1, 0, 4.2);
      ctx.quadraticCurveTo(-5, -1, 0, -5);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(0, -3.5);
      ctx.lineTo(0, 3.2);
      ctx.stroke();
      break;
    }
    case 'visiting_memorial': {
      // Flor branca delicada
      ctx.fillStyle = '#E8B84B';
      ctx.beginPath();
      ctx.arc(0, -2, 1.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = '#7A8C96';
      ctx.lineWidth = 1.1;
      for (let i = 0; i < 4; i++) {
        const a = (i / 4) * Math.PI * 2;
        ctx.beginPath();
        ctx.arc(Math.cos(a) * 2.5, -2 + Math.sin(a) * 2.5, 1.25, 0, Math.PI * 2);
        ctx.stroke();
      }
      ctx.strokeStyle = '#52823A';
      ctx.lineWidth = 1.3;
      ctx.beginPath();
      ctx.moveTo(0, 0.2);
      ctx.lineTo(0, 4.5);
      ctx.stroke();
      break;
    }
    case 'celebrating': {
      // Estrela festiva dourada
      ctx.fillStyle = '#E8A52C';
      ctx.beginPath();
      for (let i = 0; i < 6; i++) {
        const a = (i / 6) * Math.PI * 2 - Math.PI * 0.5;
        const rad = i % 2 === 0 ? 4.8 : 2.1;
        const px = Math.cos(a) * rad;
        const py = Math.sin(a) * rad - 0.8;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'ritual': {
      // Losango rúnico suave
      ctx.fillStyle = '#7C57A8';
      ctx.strokeStyle = INK;
      ctx.lineWidth = 0.8;
      ctx.beginPath();
      ctx.moveTo(0, -5.2);
      ctx.lineTo(4.0, -0.8);
      ctx.lineTo(0, 3.6);
      ctx.lineTo(-4.0, -0.8);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
      break;
    }
    case 'praying': {
      // Halo solar dourado sereno
      ctx.strokeStyle = '#C98A1C';
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.arc(0, -1.2, 4.1, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#F6CE65';
      ctx.beginPath();
      ctx.moveTo(0, -4.4);
      ctx.lineTo(1.2, -2.2);
      ctx.lineTo(3.4, -1.2);
      ctx.lineTo(1.2, -0.2);
      ctx.lineTo(0, 2.0);
      ctx.lineTo(-1.2, -0.2);
      ctx.lineTo(-3.4, -1.2);
      ctx.lineTo(-1.2, -2.2);
      ctx.closePath();
      ctx.fill();
      break;
    }
    case 'mental_break': {
      // Linha ondulada abafada
      ctx.strokeStyle = '#8F584A';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(-4.6, -0.8);
      ctx.quadraticCurveTo(-2.3, -4.2, 0, -0.8);
      ctx.quadraticCurveTo(2.3, 2.6, 4.6, -0.8);
      ctx.stroke();
      break;
    }
    case 'watching': {
      // Olho de vigília
      ctx.strokeStyle = '#3B4F66';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      ctx.ellipse(0, -1, 4.8, 2.8, 0, 0, Math.PI * 2);
      ctx.stroke();
      ctx.fillStyle = '#3B6E8C';
      ctx.beginPath();
      ctx.arc(0, -1, 1.7, 0, Math.PI * 2);
      ctx.fill();
      break;
    }
    default:
      break;
  }

  ctx.restore();
}

/**
 * Regra de escala proporcional de criaturas por altura (`targetH`) tomando o humano adulto (`56px`) como referência:
 * - Cervo (`42px`, inclui galhada): abaixo do ombro humano
 * - Javali (`34px`): mais baixo e compacto, altura do joelho/quadril
 * - Coelho (`17px`, inclui orelhas): pequeno e legível no mobile
 */
export const HUMAN_ADULT_REF_HEIGHT = 56;
export const ANIMAL_TARGET_HEIGHT: Record<Animal['species'], number> = {
  deer: 42,
  boar: 34,
  rabbit: 17,
  bear: 52,
  goat: 36,
  elk: 54,
  duck: 24,
  pheasant: 27,
};

export interface AnimalMotionProfile {
  hopY: number;
  tilt: number;
  stretchX: number;
  stretchY: number;
}

export function computeAnimalMotionProfile(
  animal: Pick<Animal, 'species' | 'state' | 'walkPhase' | 'x' | 'y' | 'chargeTimer'>,
  animTime: number
): AnimalMotionProfile {
  const { species, state, walkPhase, x, y, chargeTimer } = animal;
  const isMoving = state === 'wandering' || state === 'fleeing' || state === 'fighting';
  const isFleeing = state === 'fleeing' || state === 'fighting';

  let hopY = 0;
  let tilt = 0;
  let stretchX = 1;
  let stretchY = 1;

  if (state === 'dead') {
    return { hopY, tilt, stretchX, stretchY };
  }

  if (isMoving) {
    if (species === 'rabbit') {
      // Parábola de salto elástica com leve impulso vertical no ar
      const arc = Math.pow(Math.abs(Math.sin(walkPhase * 2.0)), 0.72);
      hopY = arc * (isFleeing ? 6.0 : 3.6);
      tilt = Math.cos(walkPhase * 2.0) * (isFleeing ? 0.16 : 0.095);
      stretchY = 1 + hopY * 0.022;
      stretchX = 1 / Math.sqrt(stretchY);
    } else if (species === 'boar') {
      // Galope compacto e investida baixa inclinada para frente
      const charging = state === 'fighting' || (chargeTimer ?? 0) > 0;
      const cadence = walkPhase * 1.85;
      hopY = Math.abs(Math.sin(cadence)) * (charging || isFleeing ? 2.7 : 1.5);
      tilt =
        (charging ? 0.095 : 0.03) +
        Math.sin(cadence) * (charging || isFleeing ? 0.075 : 0.045);
      stretchX = 1 + hopY * 0.012;
      stretchY = 1 - hopY * 0.008;
    } else {
      // Cervo: trote elástico e fluido
      const cadence = walkPhase * 1.48;
      hopY = Math.abs(Math.sin(cadence)) * (isFleeing ? 4.4 : 2.1);
      tilt = Math.cos(cadence) * (isFleeing ? 0.11 : 0.05);
      stretchY = 1 + hopY * 0.01;
    }
  } else if (state === 'grazing') {
    const nod = Math.sin(animTime * 2.4 + x * 0.06);
    tilt = (species === 'deer' ? 0.085 : 0.048) + nod * 0.036;
    stretchY = 1 + Math.sin(animTime * 2.4 + y * 0.05) * 0.016;
    stretchX = 1 - (stretchY - 1) * 0.5;
  } else {
    // Idle: respiração orgânica + pastada periódica suave para cervos
    const breath = Math.sin(animTime * (species === 'rabbit' ? 3.1 : 2.1) + y * 0.05);
    stretchY = 1 + breath * 0.014;
    stretchX = 1 - breath * 0.009;
    if (species === 'deer') {
      const grazeWindow = Math.max(0, Math.sin(animTime * 0.85 + x * 0.025));
      if (grazeWindow > 0.62) {
        tilt = (grazeWindow - 0.62) * 0.22;
      }
    }
  }

  return { hopY, tilt, stretchX, stretchY };
}

export function drawAnimal(
  ctx: CanvasRenderingContext2D,
  animal: Animal,
  animTime: number
): void {
  const { species, x, y, facing, walkPhase, state, hasAntlers, scale, coatColor, fadeTimer } =
    animal;

  ctx.save();
  ctx.translate(x, y);

  if (state === 'dead') {
    ctx.globalAlpha = Math.max(0, Math.min(1, fadeTimer / 2.6));
  }

  const isMoving = state === 'wandering' || state === 'fleeing' || state === 'fighting';
  const isFleeing = state === 'fleeing' || state === 'fighting';

  // v0.41.3 (Corte 1B): Aves caçáveis híbridas chão/voo (7 peças: duck e pheasant)
  if (species === 'duck' || species === 'pheasant') {
    const altitude = Math.max(0, animal.altitude ?? 0);
    let birdState: GroundBirdAnimState = 'idle';
    if (state === 'dead') birdState = 'dead';
    else if ((animal.hitAnimTimer ?? 0) > 0) birdState = 'hit';
    else if (altitude > 2 || (animal.flightTimer ?? 0) > 0) birdState = 'fly';
    else if (state === 'wandering' || state === 'fleeing') birdState = 'walk';
    else if (state === 'grazing') birdState = 'graze';

    if (
      drawGroundBirdRig(ctx, {
        entityId: `gbird_${animal.id}`,
        species,
        facing,
        state: birdState,
        stridePhase: walkPhase,
        animTime,
        altitudePx: altitude,
        scaleMult: scale,
        drawShadow: true,
      })
    ) {
      ctx.restore();
      return;
    }

    // Fallback vetorial seguro enquanto o rigsheet decodifica (nunca tenta SpriteKey estático inexistente)
    const heightAtten = altitude > 2 ? Math.max(0.45, 1 - altitude * 0.009) : 1;
    ctx.fillStyle = `rgba(34, 40, 22, ${(0.24 * heightAtten).toFixed(2)})`;
    ctx.beginPath();
    ctx.ellipse(0, 2, 7.6 * scale * heightAtten, 3.2 * scale * heightAtten, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(0, -altitude);
    ctx.scale(scale * facing, scale);
    if (state === 'dead') {
      ctx.rotate(Math.PI * 0.45);
    }
    ctx.fillStyle = coatColor || (species === 'duck' ? '#6D7F5E' : '#9E5835');
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.ellipse(0, -7, 7.5, 4.6, -0.08, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(6.5, -11, 3.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    if (altitude > 2 && state !== 'dead') {
      const flap = Math.sin(animTime * 16 + walkPhase) * 6.5;
      ctx.beginPath();
      ctx.moveTo(-2, -8);
      ctx.lineTo(-7, -14 - flap);
      ctx.lineTo(2, -10);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();
    }
    ctx.restore();
    return;
  }

  // v0.33.8 + v0.41.3: Quadrúpedes articulados (`RIG_TEMPLATE_QUADRUPED` de 7 peças)
  if (
    species === 'deer' ||
    species === 'boar' ||
    species === 'bear' ||
    species === 'goat' ||
    species === 'elk'
  ) {
    const shadowRx =
      (species === 'bear'
        ? 17.5
        : species === 'elk'
          ? 16.5
          : species === 'goat'
            ? 12.2
            : species === 'boar'
              ? 14.0
              : 14.5) * scale;
    const shadowRy =
      (species === 'bear'
        ? 6.8
        : species === 'elk'
          ? 6.4
          : species === 'goat'
            ? 4.8
            : species === 'boar'
              ? 5.6
              : 5.8) * scale;
    ctx.fillStyle = 'rgba(34, 40, 22, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 2.2, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();
    if (drawAnimalQuadrupedRig(ctx, animal, animTime)) {
      ctx.restore();
      return;
    }

    // Bear, goat e elk existem apenas via rigsheet; fallback vetorial se ainda estiver decodificando
    if (species === 'bear' || species === 'goat' || species === 'elk') {
      ctx.scale(scale * facing, scale);
      if (state === 'dead') {
        ctx.rotate(Math.PI * 0.45);
      }
      ctx.fillStyle =
        coatColor || (species === 'bear' ? '#5A3B28' : species === 'goat' ? '#D6CFC4' : '#6A4D36');
      ctx.strokeStyle = INK;
      ctx.lineWidth = 1.4;
      const bodyRx = species === 'bear' ? 14.5 : species === 'elk' ? 14 : 10.5;
      const bodyRy = species === 'bear' ? 9.5 : species === 'elk' ? 8.2 : 6.5;
      ctx.beginPath();
      ctx.ellipse(0, -12, bodyRx, bodyRy, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(bodyRx * 0.85, species === 'elk' ? -20 : -15, species === 'bear' ? 6.2 : 4.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
      return;
    }
  }

  let spriteKey: SpriteKey = species;
  if (species === 'boar' && (animal.hitAnimTimer ?? 0) > 0) {
    spriteKey = 'boar_hit';
  } else if (species === 'boar' && (state === 'fighting' || (animal.chargeTimer ?? 0) > 0)) {
    spriteKey = 'boar_attack';
  } else if (species === 'deer' && state === 'fleeing') {
    spriteKey = 'deer_run';
  } else if (species === 'rabbit' && state === 'fleeing') {
    spriteKey = 'rabbit_hop';
  }
  const sprite = getLoadedSprite(spriteKey) ?? getLoadedSprite(species);
  if (sprite) {
    // Animação procedural viva por família sobre o sprite pintado (todos olham para a direita por padrão)
    const { hopY, tilt, stretchX, stretchY } = computeAnimalMotionProfile(animal, animTime);

    const shadowRx =
      (species === 'rabbit' ? 7.2 : species === 'boar' ? 13.5 : 13.8) *
      scale *
      Math.max(0.72, 1 - hopY * 0.032);
    const shadowRy = (species === 'rabbit' ? 3.0 : species === 'boar' ? 5.4 : 5.6) * scale;

    ctx.fillStyle = 'rgba(34, 40, 22, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 2.2, shadowRx, shadowRy, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.translate(0, -hopY);
    ctx.scale(facing, 1);

    if (state === 'dead') {
      ctx.rotate(Math.PI * 0.45);
      ctx.translate(0, -3);
    } else {
      ctx.rotate(tilt);
      ctx.scale(stretchX, stretchY);
    }

    const drawH = ANIMAL_TARGET_HEIGHT[species] * scale;
    const widthRatio = sprite.width / Math.max(1, sprite.height);
    const drawW = drawH * widthRatio;
    const left = -drawW * 0.5;
    const top = 3 * scale - drawH * sprite.contentBottomRatio;

    ctx.drawImage(sprite.source, left, top, drawW, drawH);
    ctx.restore();
    return;
  }

  // Fallback vetorial em Canvas 2D caso o sprite ainda esteja carregando
  if (species === 'rabbit') {
    const s = scale * 0.9;
    const hop = isMoving ? Math.abs(Math.sin(walkPhase * 1.9)) * (isFleeing ? 5.5 : 3.4) : 0;
    ctx.fillStyle = 'rgba(36, 42, 24, 0.24)';
    ctx.beginPath();
    ctx.ellipse(0, 2, 8.5 * s, 3.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.scale(s * facing, s);
    if (state === 'dead') {
      ctx.rotate(Math.PI * 0.45);
    }
    ctx.fillStyle = coatColor || '#C29A70';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.25;
    ctx.beginPath();
    ctx.ellipse(0, -6 - hop, 7.2, 5.2, -0.1, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.arc(6.5, -10.5 - hop, 3.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(4.8, -16.5 - hop, 1.8, 4.6, -0.22, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#F6F0E4';
    ctx.beginPath();
    ctx.arc(-7.5, -5.5 - hop, 2.4, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    return;
  }

  if (species === 'boar') {
    const s = scale * 1.05;
    const bob = isMoving ? Math.abs(Math.sin(walkPhase * 1.7)) * (isFleeing ? 2.6 : 1.4) : 0;
    ctx.fillStyle = 'rgba(36, 42, 24, 0.25)';
    ctx.beginPath();
    ctx.ellipse(0, 2.4, 14 * s, 5.8 * s, 0, 0, Math.PI * 2);
    ctx.fill();

    ctx.scale(s * facing, s);
    if (state === 'dead') {
      ctx.rotate(Math.PI * 0.45);
    }
    ctx.fillStyle = coatColor || '#5D4432';
    ctx.strokeStyle = INK;
    ctx.lineWidth = 1.4;
    ctx.beginPath();
    ctx.ellipse(0, -10 - bob, 12.6, 7.4, -0.05, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.beginPath();
    ctx.ellipse(11, -10.5 - bob, 5.8, 4.6, 0.18, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = '#E8D8B8';
    ctx.beginPath();
    ctx.moveTo(13.5, -8 - bob);
    ctx.lineTo(17, -11.5 - bob);
    ctx.lineTo(15.2, -7.2 - bob);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();

    ctx.restore();
    return;
  }

  // Fallback vetorial do cervo
  const s = scale * 1.24;
  ctx.fillStyle = 'rgba(36, 42, 24, 0.25)';
  ctx.beginPath();
  ctx.ellipse(0, 2.4, 13.4 * s, 5.6 * s, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.scale(s * facing, s);

  if (state === 'dead') {
    ctx.rotate(Math.PI * 0.45);
    ctx.translate(0, -4);
  }

  const stride = isMoving ? Math.sin(walkPhase * 1.4) * (isFleeing ? 6 : 3.5) : 0;
  const bounce = isMoving
    ? Math.abs(Math.cos(walkPhase * 1.4)) * (isFleeing ? 3.2 : 1.2)
    : 0;

  ctx.strokeStyle = INK;
  ctx.lineWidth = 3.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(-7, -7 - bounce);
  ctx.lineTo(-8 - stride * 0.7, 1);
  ctx.moveTo(-4, -7 - bounce);
  ctx.lineTo(-4 + stride * 0.5, 1);
  ctx.moveTo(5, -7 - bounce);
  ctx.lineTo(5 - stride * 0.5, 1);
  ctx.moveTo(8, -7 - bounce);
  ctx.lineTo(8 + stride * 0.7, 1);
  ctx.stroke();

  ctx.strokeStyle = '#6A4529';
  ctx.lineWidth = 1.9;
  ctx.stroke();

  ctx.fillStyle = coatColor;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.4;
  ctx.beginPath();
  ctx.ellipse(0, -10 - bounce, 11.6, 5.8, 0, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = '#EBD9BE';
  ctx.beginPath();
  ctx.ellipse(0, -7.8 - bounce, 7.6, 2.3, 0, 0, Math.PI * 2);
  ctx.fill();

  const grazingDip =
    state === 'grazing'
      ? 5.5 + Math.sin(animTime * 2.5 + x) * 1.2
      : isFleeing
        ? -2.5
        : 0;
  const headX = 12.5 + (state === 'grazing' ? 2.5 : 0);
  const headY = -17 - bounce + grazingDip;

  ctx.strokeStyle = coatColor;
  ctx.lineWidth = 4.6;
  ctx.beginPath();
  ctx.moveTo(8, -11.5 - bounce);
  ctx.lineTo(headX - 1.5, headY + 1.5);
  ctx.stroke();

  ctx.fillStyle = coatColor;
  ctx.strokeStyle = INK;
  ctx.lineWidth = 1.3;
  ctx.beginPath();
  ctx.ellipse(headX, headY, 4.7, 3.4, state === 'grazing' ? 0.35 : -0.1, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();

  if (hasAntlers) {
    ctx.strokeStyle = '#5D402B';
    ctx.lineWidth = 1.45;
    ctx.beginPath();
    ctx.moveTo(headX - 1.2, headY - 3);
    ctx.lineTo(headX - 3, headY - 9.8);
    ctx.lineTo(headX - 5.6, headY - 12.5);
    ctx.moveTo(headX - 2.3, headY - 7.6);
    ctx.lineTo(headX + 0.6, headY - 10.8);
    ctx.stroke();
  }

  ctx.restore();
}

export const drawDeer = drawAnimal;
