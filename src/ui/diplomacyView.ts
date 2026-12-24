import type { DiplomaticRelation, WorldState } from '../types/world';
import { getDiplomaticKey } from '../simulation/diplomacy';

/**
 * Leitura pura de diplomacia para UI (nunca cria nem muta entradas em `world.diplomacy`).
 */
export function getReadOnlyDiplomaticRelation(
  world: Pick<WorldState, 'diplomacy'>,
  villageAId: string,
  villageBId: string
): DiplomaticRelation | null {
  if (!world.diplomacy || villageAId === villageBId) return null;
  const key = getDiplomaticKey(villageAId, villageBId);
  return world.diplomacy[key] ?? null;
}
