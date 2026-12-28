import type {
  Agent,
  AgentAppearance,
  AgentGender,
  CivilizedRace,
  Animal,
  Monster,
  MonsterSpecies,
  Season,
} from '../types/world';
import { MONSTER_CATALOG } from '../simulation/monsterCatalog';
import { getLoadedSprite, type SpriteKey } from './spriteAssets';
import { getTintedAgentSprite } from './spriteTintCache';
import { drawGroundBirdRig } from './birdRig';
import { drawQuadrupedRig, QUADRUPED_ANIMAL_SPECS } from './quadrupedRig';

export interface RenderCorpse {
  id: string;
  entityId: string;
  x: number;
  y: number;
  kind: 'human' | 'goblin' | 'monster' | 'animal';
  subKind?: string;
  race?: CivilizedRace;
  gender?: AgentGender;
  appearance?: AgentAppearance;
  clanColor?: string;
  facing: 1 | -1;
  rotation: number;
  scale: number;
  bloodColor: string;
  timeAlive: number;
  duration: number;
  alpha: number;
}

const MAX_CORPSES = 16;
const corpses: RenderCorpse[] = [];
let nextCorpseCounter = 1;

/**
 * Retorna as cores de sangue e partículas conforme a espécie da vítima.
 * Mantém distinção visual sem afetar a lógica matemática de combate.
 */
export function getBloodColorForEntity(
  kind: 'human' | 'goblin' | 'monster' | 'animal' | string,
  subKind?: string
): { bloodColor: string; particleColors: string[] } {
  const normSub = (subKind ?? '').toLowerCase();

  if (normSub === 'slime_fire') {
    return {
      bloodColor: '#E85D2A',
      particleColors: ['#E85D2A', '#F99D4A', '#B83214'],
    };
  }
  if (normSub === 'slime_ice') {
    return {
      bloodColor: '#56B8E6',
      particleColors: ['#56B8E6', '#A7E1FA', '#2B7DA8'],
    };
  }
  if (normSub === 'slime_toxic') {
    return {
      bloodColor: '#7DC93A',
      particleColors: ['#7DC93A', '#B8F064', '#4B8220'],
    };
  }
  if (normSub === 'slime' || normSub === 'king_slime') {
    return {
      bloodColor: '#4ADE80',
      particleColors: ['#4ADE80', '#86EFAC', '#22C55E'],
    };
  }
  if (normSub === 'skeleton' || normSub === 'skeleton_knight') {
    return {
      bloodColor: '#E4DAC6',
      particleColors: ['#E4DAC6', '#D1C7B2', '#F5EDE0'],
    };
  }
  if (normSub === 'golem') {
    return {
      bloodColor: '#8B857B',
      particleColors: ['#8B857B', '#B0A99E', '#5E5952'],
    };
  }
  if (normSub === 'zombie' || normSub === 'lich' || normSub === 'ghoul') {
    return {
      bloodColor: '#3D2E42',
      particleColors: ['#3D2E42', '#594561', '#4A5335'],
    };
  }
  if (normSub === 'spider' || normSub === 'spider_matriarch') {
    return {
      bloodColor: '#4E5B3C',
      particleColors: ['#4E5B3C', '#6F8052', '#323B26'],
    };
  }
  if (normSub === 'ancient_troll' || normSub === 'troll') {
    return {
      bloodColor: '#465A38',
      particleColors: ['#465A38', '#60784D', '#2F3D25'],
    };
  }
  if (normSub === 'dragon') {
    return {
      bloodColor: '#A8321F',
      particleColors: ['#A8321F', '#E66A2C', '#5C1B11'],
    };
  }
  if (normSub === 'alpha_wolf') {
    return {
      bloodColor: '#7A1F24',
      particleColors: ['#7A1F24', '#A42B2D', '#521519'],
    };
  }
  if (kind === 'goblin') {
    return {
      bloodColor: '#6B3329',
      particleColors: ['#6B3329', '#52362B', '#8F2424'],
    };
  }

  // Padrão humanóides, fauna e animais (sangue carmim terroso)
  return {
    bloodColor: '#8F2424',
    particleColors: ['#8F2424', '#B2332A', '#671919'],
  };
}

export interface CorpseVisualSpec {
  spriteKey: SpriteKey;
  fallbackKey?: SpriteKey;
  targetHeight: number;
  tintHex?: string;
}

/**
 * Resolve o sprite, tamanho e tint de cadáver de acordo com espécie, raça e clã.
 * Função pura reutilizada pelo renderer e testável diretamente em Node.
 */
export function resolveCorpseVisualSpec(corpse: Pick<RenderCorpse, 'kind' | 'subKind' | 'race' | 'clanColor' | 'appearance' | 'scale'>): CorpseVisualSpec {
  const s = corpse.scale ?? 1;
  if (corpse.kind === 'monster') {
    const sub = (corpse.subKind ?? '').toLowerCase() as MonsterSpecies;
    const cat = MONSTER_CATALOG[sub];
    if (sub === 'lich') {
      return { spriteKey: 'boss_lich_hit', fallbackKey: 'boss_lich', targetHeight: 58 * s };
    }
    if (sub === 'zombie') {
      return { spriteKey: 'monster_zombie_hit', fallbackKey: 'monster_zombie', targetHeight: 40 * s };
    }
    if (sub === 'skeleton') {
      return { spriteKey: 'monster_skeleton_hit', fallbackKey: 'monster_skeleton', targetHeight: 38 * s };
    }
    if (cat) {
      return {
        spriteKey: cat.spriteKey as SpriteKey,
        fallbackKey: 'monster_wolf',
        targetHeight: Math.min(68, Math.max(28, Math.round(cat.targetHeight * 0.68))) * s,
        tintHex: cat.tintHex,
      };
    }
    return { spriteKey: 'monster_slime', fallbackKey: 'monster_wolf', targetHeight: 36 * s };
  }

  if (corpse.kind === 'animal') {
    if (corpse.subKind === 'boar') {
      return { spriteKey: 'boar', targetHeight: 28 * s };
    }
    if (corpse.subKind === 'rabbit') {
      return { spriteKey: 'rabbit' as SpriteKey, fallbackKey: 'deer', targetHeight: 18 * s };
    }
    if (corpse.subKind === 'bear') {
      return { spriteKey: 'deer', targetHeight: 46 * s };
    }
    if (corpse.subKind === 'elk') {
      return { spriteKey: 'deer', targetHeight: 48 * s };
    }
    if (corpse.subKind === 'goat') {
      return { spriteKey: 'deer', targetHeight: 32 * s };
    }
    if (corpse.subKind === 'duck' || corpse.subKind === 'pheasant') {
      return { spriteKey: 'rabbit' as SpriteKey, fallbackKey: 'deer', targetHeight: 22 * s };
    }
    return { spriteKey: 'deer', targetHeight: 36 * s };
  }

  if (corpse.kind === 'goblin') {
    return { spriteKey: 'body_goblin', targetHeight: 32 * s };
  }

  // Human / Raças jogáveis
  const raceKey: SpriteKey =
    corpse.race === 'elf'
      ? 'body_elf'
      : corpse.race === 'orc'
        ? 'body_orc'
        : corpse.race === 'dwarf'
          ? 'body_dwarf'
          : 'body_base';
  return {
    spriteKey: raceKey,
    fallbackKey: 'body_base',
    targetHeight: (corpse.race === 'dwarf' ? 33 : corpse.race === 'orc' ? 41 : 38) * s,
    tintHex: corpse.clanColor ?? corpse.appearance?.tunicColor,
  };
}

/**
 * Registra um corpo temporário no chão com poça associada.
 * Teto de 12–16 corpos simultâneos no mapa; ao ultrapassar, o mais antigo acelera o fade.
 */
export function registerCorpse(
  data: Omit<RenderCorpse, 'id' | 'timeAlive' | 'alpha'> & { id?: string }
): RenderCorpse {
  while (corpses.length >= MAX_CORPSES) {
    corpses.shift();
  }

  const corpse: RenderCorpse = {
    id: data.id ?? `corpse_${data.entityId}_${nextCorpseCounter++}`,
    entityId: data.entityId,
    x: data.x,
    y: data.y,
    kind: data.kind,
    subKind: data.subKind,
    race: data.race,
    gender: data.gender,
    appearance: data.appearance,
    clanColor: data.clanColor,
    facing: data.facing,
    rotation: data.rotation ?? (data.facing < 0 ? -Math.PI * 0.48 : Math.PI * 0.48),
    scale: Math.max(0.85, Math.min(1.2, data.scale ?? 1.0)),
    bloodColor: data.bloodColor,
    timeAlive: 0,
    duration: data.duration ?? 20,
    alpha: 1.0,
  };

  corpses.push(corpse);
  return corpse;
}

/**
 * Gancho para o Passo 6A (fauna carnívora devorando carcaças) remover corpos consumidos.
 */
export function removeCorpse(id: string): boolean {
  const idx = corpses.findIndex((c) => c.id === id || c.entityId === id);
  if (idx >= 0) {
    corpses.splice(idx, 1);
    return true;
  }
  return false;
}

export function getCorpses(): readonly RenderCorpse[] {
  return corpses;
}

export function clearCorpses(): void {
  corpses.length = 0;
}

/**
 * Atualiza o ciclo de vida dos corpos no chão (15–25s com fade-out nos últimos 3–5s).
 */
export function updateCorpses(dt: number): void {
  for (let i = corpses.length - 1; i >= 0; i--) {
    const c = corpses[i];
    c.timeAlive += dt;

    if (c.timeAlive >= c.duration) {
      corpses.splice(i, 1);
      continue;
    }

    const fadeStart = Math.max(0, c.duration - 4);
    if (c.timeAlive >= fadeStart) {
      c.alpha = Math.max(0, (c.duration - c.timeAlive) / 4);
    } else {
      c.alpha = 1.0;
    }
  }
}

/**
 * Renderiza as poças de sangue e os corpos temporários deitados no chão,
 * com zero `shadowBlur` e zero `ctx.filter` para manter 60 FPS no mobile.
 */
export function renderCorpses(
  ctx: CanvasRenderingContext2D,
  bounds: { left: number; right: number; top: number; bottom: number },
  isPointRevealed: (x: number, y: number) => boolean,
  season: Season
): void {
  if (corpses.length === 0) return;

  const puddleBase =
    getLoadedSprite('blood_puddle') ?? null;

  for (let i = 0; i < corpses.length; i++) {
    const c = corpses[i];
    if (
      c.x < bounds.left - 60 ||
      c.x > bounds.right + 60 ||
      c.y < bounds.top - 60 ||
      c.y > bounds.bottom + 60
    ) {
      continue;
    }
    if (!isPointRevealed(c.x, c.y)) continue;

    ctx.save();
    ctx.globalAlpha = c.alpha;

    // 1. POÇA DE SANGUE (`blood_puddle.webp` tintada com a cor do sangue da vítima)
    const puddleSprite =
      getTintedAgentSprite('blood_puddle', 'puddle_tint', c.bloodColor) ?? puddleBase;

    const pw = 42 * c.scale;
    const ph = 26 * c.scale;

    if (puddleSprite) {
      ctx.drawImage(puddleSprite.source, c.x - pw * 0.5, c.y - ph * 0.42, pw, ph);
    } else {
      // Fallback vetorial leve enquanto decodifica
      ctx.fillStyle = c.bloodColor;
      ctx.beginPath();
      ctx.ellipse(c.x, c.y, pw * 0.45, ph * 0.38, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    // 2. CORPO DA VÍTIMA DEITADO NO CHÃO
    // v0.41.3 (Corte 1B): Espécies exclusivamente rigsheet (`duck`, `pheasant`, `bear`, `goat`, `elk`)
    // são renderizadas via rig articulado em pose `'dead'` (nunca desenhando o atlas explodido).
    if (
      c.kind === 'animal' &&
      (c.subKind === 'duck' || c.subKind === 'pheasant')
    ) {
      ctx.translate(c.x, c.y);
      ctx.globalAlpha = c.alpha * 0.9;
      const drawn = drawGroundBirdRig(ctx, {
        entityId: `corpse_${c.entityId}`,
        species: c.subKind,
        facing: c.facing,
        state: 'dead',
        stridePhase: 0,
        animTime: 0,
        altitudePx: 0,
        scaleMult: c.scale,
        drawShadow: false,
      });
      if (!drawn) {
        ctx.fillStyle = c.subKind === 'duck' ? '#6D7F5E' : '#9E5835';
        ctx.beginPath();
        ctx.ellipse(0, -2, 8 * c.scale, 4.5 * c.scale, 0, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    if (
      c.kind === 'animal' &&
      (c.subKind === 'bear' || c.subKind === 'goat' || c.subKind === 'elk')
    ) {
      const quadSpec = QUADRUPED_ANIMAL_SPECS[c.subKind];
      ctx.translate(c.x, c.y);
      ctx.globalAlpha = c.alpha * 0.9;
      const drawn = quadSpec
        ? drawQuadrupedRig(ctx, {
            entityId: `corpse_${c.entityId}`,
            spec: quadSpec,
            facing: c.facing,
            state: 'dead',
            stridePhase: 0,
            animTime: 0,
            scaleMult: c.scale,
          })
        : false;
      if (!drawn) {
        ctx.fillStyle =
          c.subKind === 'bear' ? '#5A3B28' : c.subKind === 'goat' ? '#D6CFC4' : '#6A4D36';
        ctx.beginPath();
        ctx.ellipse(
          0,
          -3,
          (c.subKind === 'goat' ? 11 : 15) * c.scale,
          (c.subKind === 'goat' ? 6 : 8.5) * c.scale,
          0,
          0,
          Math.PI * 2
        );
        ctx.fill();
      }
      ctx.restore();
      continue;
    }

    ctx.translate(c.x, c.y - 2);
    ctx.rotate(c.rotation);

    const spec = resolveCorpseVisualSpec(c);
    const targetH = spec.targetHeight;
    let victimSprite: { source: CanvasImageSource; width: number; height: number } | null = null;
    if (spec.tintHex && (c.kind === 'monster' || c.kind === 'human')) {
      const tintBucket = c.kind === 'monster' ? 'monster_tint' : 'outfit_clan';
      victimSprite =
        getTintedAgentSprite(spec.spriteKey, tintBucket, spec.tintHex) ??
        getLoadedSprite(spec.spriteKey) ??
        (spec.fallbackKey ? getLoadedSprite(spec.fallbackKey) : null);
    } else {
      victimSprite =
        getLoadedSprite(spec.spriteKey) ??
        (spec.fallbackKey ? getLoadedSprite(spec.fallbackKey) : null);
    }

    if (victimSprite) {
      const asp = victimSprite.width / Math.max(1, victimSprite.height);
      const drawW = targetH * asp;
      ctx.globalAlpha = c.alpha * 0.88;
      ctx.drawImage(victimSprite.source, -drawW * 0.5, -targetH * 0.5, drawW, targetH);
    } else if (c.kind === 'animal' && c.subKind === 'rabbit') {
      // Fallback vetorial compacto para coelho caso sprite não exista
      ctx.globalAlpha = c.alpha * 0.85;
      ctx.fillStyle = '#B8AD9E';
      ctx.beginPath();
      ctx.ellipse(0, 0, 7 * c.scale, 4.5 * c.scale, 0, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.restore();
  }
}
