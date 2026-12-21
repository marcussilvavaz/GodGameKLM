import React, { useEffect } from 'react';
import type { CraftedItem, CraftedItemBonuses, EquipRequirements, ItemRarity, SpecialItem } from '../types/world';
import { formatEquipRequirements } from '../simulation/combat';

export interface InspectableItem {
  id?: string;
  name: string;
  rarity?: ItemRarity;
  slot?: string;
  tier?: number | string;
  durability?: number;
  maxDurability?: number;
  baseValue?: number;
  price?: number;
  craftedByName?: string;
  bonuses?: CraftedItemBonuses;
  requirements?: EquipRequirements;
  specialEffect?: string;
  description?: string;
  quantity?: number;
}

export interface ItemPopoverProps {
  item: InspectableItem | CraftedItem | SpecialItem | null;
  onClose: () => void;
}

const RARITY_COLORS: Record<string, { bg: string; text: string; border: string }> = {
  Comum: { bg: 'bg-[#EDE4D0]', text: 'text-[#5C4B3C]', border: 'border-[#D9CBB0]' },
  Raro: { bg: 'bg-[#E1ECF4]', text: 'text-[#235882]', border: 'border-[#A8C8E2]' },
  Lendário: { bg: 'bg-[#FDF3DE]', text: 'text-[#9A6214]', border: 'border-[#E6BF7A]' },
  Único: { bg: 'bg-[#F9E8EB]', text: 'text-[#942B3B]', border: 'border-[#E2A6B0]' },
};

export const SPECIAL_EFFECT_LABELS_PT: Record<string, string> = {
  fire_damage: 'Dano Ígneo (Queimadura)',
  lifesteal: 'Roubo de Vida',
  thorns: 'Espinhos (Contra-ataque)',
  swift: 'Celeridade (+15% velocidade)',
};

export function translateSpecialEffect(effect?: string | null): string {
  if (!effect) return '';
  return SPECIAL_EFFECT_LABELS_PT[effect] ?? effect.replace(/_/g, ' ');
}

export function ItemPopover({ item, onClose }: ItemPopoverProps) {
  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [item, onClose]);

  if (!item) return null;

  const rarity = (item as InspectableItem).rarity ?? 'Comum';
  const rarityStyle = RARITY_COLORS[rarity] ?? RARITY_COLORS['Comum'];
  const craftedItem = item as CraftedItem;
  const bonuses = (item as InspectableItem).bonuses ?? craftedItem.bonuses;
  const requirements = (item as InspectableItem).requirements ?? craftedItem.requirements;
  const reqLabel = formatEquipRequirements(requirements);
  const price = (item as InspectableItem).price ?? (item as InspectableItem).baseValue ?? craftedItem.price ?? 0;
  const durability = (item as InspectableItem).durability ?? craftedItem.durability;
  const maxDurability = (item as InspectableItem).maxDurability ?? craftedItem.maxDurability;
  const craftedByName = (item as InspectableItem).craftedByName ?? craftedItem.craftedByName;
  const specialEffect = (item as InspectableItem).specialEffect ?? (item as SpecialItem).effect ?? craftedItem.specialEffect;
  const description = (item as InspectableItem).description?.trim();

  const hasDurability = typeof durability === 'number' && typeof maxDurability === 'number' && maxDurability > 0;
  const durPercent = hasDurability ? Math.max(0, Math.min(100, Math.round((durability! / maxDurability!) * 100))) : 100;
  const durColor = durPercent > 50 ? 'bg-[#548E58]' : durPercent > 25 ? 'bg-[#C78C2E]' : 'bg-[#BA3D3D]';
  const showFooter = price > 0 || Boolean(craftedByName);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 p-2 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Detalhes do item ${item.name}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-sm max-h-[88dvh] overflow-y-auto rounded-xl border border-[#D9CBB0] bg-[#FAF5EC] p-4 text-[#3C2F26] shadow-xl space-y-3"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Topo: Nome, Raridade e Fechar */}
        <div className="flex items-start justify-between gap-2 border-b border-[#E8DEC8] pb-2.5">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h3 className="font-bold text-sm text-[#2D2218]">{item.name}</h3>
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold border ${rarityStyle.bg} ${rarityStyle.text} ${rarityStyle.border}`}
              >
                {rarity}
              </span>
            </div>
            {(item as InspectableItem).slot && (
              <span className="text-[11px] text-[#786655] capitalize">
                Espaço: {(item as InspectableItem).slot}
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar detalhes do item"
            className="flex h-11 w-11 -m-2 sm:m-0 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-md text-[#8C7A6B] hover:bg-[#EBE2D0] hover:text-[#2D2218] transition-colors cursor-pointer"
            title="Fechar"
          >
            ✕
          </button>
        </div>

        {/* Descrição */}
        {description && (
          <p className="text-[11.5px] leading-snug text-[#5A4738]">{description}</p>
        )}

        {/* Atributos e Bônus */}
        {bonuses && Object.keys(bonuses).length > 0 && (
          <div className="rounded-lg border border-[#E4D7BE] bg-[#F4EBD9] p-2.5 space-y-1 text-xs">
            <div className="font-semibold text-[#5A4738] text-[10.5px] uppercase tracking-wide">
              Propriedades & Bônus
            </div>
            <div className="grid grid-cols-2 gap-x-2 gap-y-1 text-[11px]">
              {bonuses.attackBonus !== undefined && bonuses.attackBonus > 0 && (
                <div className="text-[#3A5A8C]">⚔️ Ataque: +{bonuses.attackBonus}</div>
              )}
              {bonuses.damageBonus !== undefined && bonuses.damageBonus > 0 && (
                <div className="text-[#8C3A2D]">💥 Dano: +{bonuses.damageBonus}</div>
              )}
              {bonuses.armorClassBonus !== undefined && bonuses.armorClassBonus > 0 && (
                <div className="text-[#4A745E]">🛡️ Armadura (CA): +{bonuses.armorClassBonus}</div>
              )}
              {bonuses.damageReduction !== undefined && bonuses.damageReduction > 0 && (
                <div className="text-[#4A745E]">🛡️ Redução Dano: +{bonuses.damageReduction}</div>
              )}
              {bonuses.maxHpBonus !== undefined && bonuses.maxHpBonus > 0 && (
                <div className="text-[#A24233]">❤️ Vida: +{bonuses.maxHpBonus}</div>
              )}
              {bonuses.coldResist !== undefined && bonuses.coldResist > 0 && (
                <div className="text-[#2F6D8C]">❄️ Resist. Frio: +{bonuses.coldResist}%</div>
              )}
              {bonuses.workSpeedBonus !== undefined && bonuses.workSpeedBonus > 0 && (
                <div className="text-[#7D602E]">🔨 Vel. Ofício: +{bonuses.workSpeedBonus}%</div>
              )}
            </div>
          </div>
        )}

        {/* Efeito Especial / Encantamento */}
        {specialEffect && (
          <div className="rounded-lg border border-[#DFCEE8] bg-[#F6EEFA] p-2 text-xs text-[#5E2B7A] flex items-center gap-2">
            <span>✨</span>
            <div>
              <span className="font-semibold text-[11px]">Efeito Encantado: </span>
              <span className="text-[11px]">{translateSpecialEffect(specialEffect)}</span>
            </div>
          </div>
        )}

        {/* Requisitos (formatados com suporte a orStats) */}
        {reqLabel && (
          <div className="text-[11px] leading-snug text-[#4F3E30]">
            {reqLabel}
          </div>
        )}

        {/* Durabilidade */}
        {hasDurability && (
          <div className="space-y-1">
            <div className="flex justify-between text-[10.5px] text-[#786655] font-medium">
              <span>Durabilidade</span>
              <span>
                {Math.round(durability!)} / {maxDurability} ({durPercent}%)
              </span>
            </div>
            <div className="h-1.5 w-full rounded-full bg-[#E5DBC7] overflow-hidden">
              <div className={`h-full rounded-full ${durColor}`} style={{ width: `${durPercent}%` }} />
            </div>
          </div>
        )}

        {/* Rodapé: Valor (apenas > 0) e Assinatura */}
        {showFooter && (
          <div className="flex items-center justify-between border-t border-[#E8DEC8] pt-2 text-xs text-[#786655]">
            {price > 0 ? (
              <div className="flex items-center gap-1 font-semibold text-[#8C642D]">
                <span>💰</span>
                <span>{Math.round(price)} moedas</span>
              </div>
            ) : (
              <span />
            )}
            {craftedByName && (
              <div className="text-[10px] text-[#8C7A6B] italic">
                Assinatura: <span className="text-[#4A3B2F] font-medium">{craftedByName}</span>
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
