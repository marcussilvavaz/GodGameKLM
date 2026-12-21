import {
  FOG_CELL_SIZE,
  FOG_GRID_COLS,
  FOG_GRID_ROWS,
  getFogGridDims,
  type FogOfWarState,
  type MapGridSource,
  type WorldState,
} from '../types/world';

export function uint8ArrayToBase64(bytes: Uint8Array): string {
  if (typeof Buffer !== 'undefined') {
    return Buffer.from(bytes).toString('base64');
  }
  let binary = '';
  const len = bytes.byteLength;
  for (let i = 0; i < len; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary);
}

export function base64ToUint8Array(base64: string): Uint8Array {
  if (typeof Buffer !== 'undefined') {
    return new Uint8Array(Buffer.from(base64, 'base64'));
  }
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Cria a grade inicial de Névoa de Guerra, revelando previamente a área central da aldeia.
 */
export function createInitialFog(
  clearingCenterX = 3600,
  clearingCenterY = 2400,
  clearingRadius = 480,
  map?: MapGridSource | null
): FogOfWarState {
  const { cols, rows, cellSize } = getFogGridDims(map);
  const totalCells = cols * rows;
  const byteCount = Math.ceil(totalCells / 8);
  const bytes = new Uint8Array(byteCount);

  // Revela o anel central em torno da fogueira/aldeia
  const minCol = Math.max(0, Math.floor((clearingCenterX - clearingRadius) / cellSize));
  const maxCol = Math.min(cols - 1, Math.floor((clearingCenterX + clearingRadius) / cellSize));
  const minRow = Math.max(0, Math.floor((clearingCenterY - clearingRadius) / cellSize));
  const maxRow = Math.min(rows - 1, Math.floor((clearingCenterY + clearingRadius) / cellSize));

  const radSq = clearingRadius * clearingRadius;
  for (let r = minRow; r <= maxRow; r++) {
    const cy = r * cellSize + cellSize * 0.5;
    for (let c = minCol; c <= maxCol; c++) {
      const cx = c * cellSize + cellSize * 0.5;
      const dx = cx - clearingCenterX;
      const dy = cy - clearingCenterY;
      if (dx * dx + dy * dy <= radSq) {
        const idx = r * cols + c;
        bytes[idx >> 3] |= 1 << (idx & 7);
      }
    }
  }

  return {
    cols,
    rows,
    cellSize,
    exploredData: uint8ArrayToBase64(bytes),
  };
}

/**
 * Verifica se uma célula específica da grade está explorada.
 */
export function isCellExplored(
  fog: FogOfWarState,
  col: number,
  row: number,
  bytesCache?: Uint8Array
): boolean {
  if (col < 0 || col >= fog.cols || row < 0 || row >= fog.rows) return false;
  const idx = row * fog.cols + col;
  const bytes = bytesCache ?? base64ToUint8Array(fog.exploredData);
  return (bytes[idx >> 3] & (1 << (idx & 7))) !== 0;
}

/**
 * Verifica se um ponto em coordenadas globais do mundo está revelado.
 */
export function isWorldPointExplored(
  fog: FogOfWarState,
  worldX: number,
  worldY: number,
  bytesCache?: Uint8Array
): boolean {
  const col = Math.floor(worldX / fog.cellSize);
  const row = Math.floor(worldY / fog.cellSize);
  return isCellExplored(fog, col, row, bytesCache);
}

/**
 * Revela células em um raio contínuo ao redor de uma coordenada no mundo.
 * Retorna true se pelo menos uma célula nova foi revelada.
 */
export function revealFogAroundPosition(
  bytes: Uint8Array,
  worldX: number,
  worldY: number,
  radius: number,
  cols = FOG_GRID_COLS,
  rows = FOG_GRID_ROWS,
  cellSize = FOG_CELL_SIZE
): boolean {
  let changed = false;
  const minCol = Math.max(0, Math.floor((worldX - radius) / cellSize));
  const maxCol = Math.min(cols - 1, Math.floor((worldX + radius) / cellSize));
  const minRow = Math.max(0, Math.floor((worldY - radius) / cellSize));
  const maxRow = Math.min(rows - 1, Math.floor((worldY + radius) / cellSize));

  const radSq = radius * radius;
  for (let r = minRow; r <= maxRow; r++) {
    const cy = r * cellSize + cellSize * 0.5;
    for (let c = minCol; c <= maxCol; c++) {
      const cx = c * cellSize + cellSize * 0.5;
      const dx = cx - worldX;
      const dy = cy - worldY;
      if (dx * dx + dy * dy <= radSq) {
        const idx = r * cols + c;
        const byteIdx = idx >> 3;
        const bitMask = 1 << (idx & 7);
        if ((bytes[byteIdx] & bitMask) === 0) {
          bytes[byteIdx] |= bitMask;
          changed = true;
        }
      }
    }
  }

  return changed;
}

const fogBytesCache = new WeakMap<FogOfWarState, { key: string; bytes: Uint8Array }>();

export function getCachedFogBytes(fog: FogOfWarState): Uint8Array {
  const expectedBytes = Math.ceil((fog.cols * fog.rows) / 8);
  const cached = fogBytesCache.get(fog);
  if (cached && cached.key === fog.exploredData && cached.bytes.length === expectedBytes) {
    return cached.bytes;
  }
  const decoded = base64ToUint8Array(fog.exploredData);
  const bytes =
    decoded.length === expectedBytes
      ? decoded
      : (() => {
          const sized = new Uint8Array(expectedBytes);
          sized.set(decoded.subarray(0, expectedBytes));
          return sized;
        })();
  fogBytesCache.set(fog, { key: fog.exploredData, bytes });
  return bytes;
}

/**
 * Atualiza a revelação da névoa de guerra com base na posição de todos os habitantes vivos.
 */
export function updateFogOfWarAgents(world: WorldState): boolean {
  if (!world.fogOfWar) {
    world.fogOfWar = createInitialFog(
      world.villages[0]?.centerX ?? world.map.width * 0.5,
      world.villages[0]?.centerY ?? world.map.height * 0.5,
      480,
      world.map
    );
  }

  const bytes = getCachedFogBytes(world.fogOfWar);
  let changed = false;

  for (let i = 0; i < world.agents.length; i++) {
    const agent = world.agents[i];
    if (!agent.alive || agent.species !== 'human' || agent.inDungeonId) continue;
    // Caçadores têm visão aguçada (260px); civis têm 180px
    const visionRadius = agent.profession === 'Caçador' ? 260 : 180;
    const revealed = revealFogAroundPosition(
      bytes,
      agent.x,
      agent.y,
      visionRadius,
      world.fogOfWar.cols,
      world.fogOfWar.rows,
      world.fogOfWar.cellSize
    );
    if (revealed) changed = true;
  }

  if (changed) {
    const encoded = uint8ArrayToBase64(bytes);
    world.fogOfWar.exploredData = encoded;
    fogBytesCache.set(world.fogOfWar, { key: encoded, bytes });
  }

  return changed;
}

/**
 * Revela um setor periférico ainda não explorado na Névoa de Guerra (usado por Mapas Rasgados).
 */
export function revealRandomFogSector(
  world: WorldState,
  rng: () => number,
  minYOffset = 180,
  radius = 460
): boolean {
  if (!world.fogOfWar) return false;
  const fog = world.fogOfWar;
  const bytes = getCachedFogBytes(fog);
  const defaultFogDims = getFogGridDims(world.map);
  for (let i = 0; i < 16; i++) {
    const tx = 260 + rng() * Math.max(100, world.map.width - 520);
    const ty = minYOffset + rng() * Math.max(100, world.map.height - minYOffset - 360);
    const changed = revealFogAroundPosition(
      bytes,
      tx,
      ty,
      radius,
      fog.cols || defaultFogDims.cols,
      fog.rows || defaultFogDims.rows,
      fog.cellSize || FOG_CELL_SIZE
    );
    if (changed) {
      const encoded = uint8ArrayToBase64(bytes);
      fog.exploredData = encoded;
      fogBytesCache.set(fog, { key: encoded, bytes });
      return true;
    }
  }
  return false;
}
