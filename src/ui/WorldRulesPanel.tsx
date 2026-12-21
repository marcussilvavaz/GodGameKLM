import { useState } from 'react';
import { ChevronDown, ChevronUp, Minus, Plus, RotateCcw, Sliders } from 'lucide-react';
import type { WorldRulesConfig, WorldRulesPresetId } from '../types/world';
import {
  DEFAULT_WORLD_RULES,
  WORLD_RULES_PRESETS,
  WORLD_RULES_SECTIONS,
  detectActivePreset,
  type WorldRulesCategoryId,
} from '../simulation/worldRules';

export interface WorldRulesPanelProps {
  rules: WorldRulesConfig;
  onUpdateRule: <K extends keyof WorldRulesConfig>(key: K, value: WorldRulesConfig[K]) => void;
  onApplyPreset: (presetId: WorldRulesPresetId) => void;
  onResetSection: (sectionId: WorldRulesCategoryId) => void;
}

function formatNumberValue(value: number, step: number, unit?: string): string {
  const decimals = step < 1 ? (String(step).split('.')[1]?.length ?? 1) : 0;
  const formatted = decimals > 0 ? value.toFixed(decimals) : String(Math.round(value));
  return unit ? `${formatted}${unit}` : formatted;
}

export function WorldRulesPanel({
  rules,
  onUpdateRule,
  onApplyPreset,
  onResetSection,
}: WorldRulesPanelProps) {
  const [expandedSection, setExpandedSection] = useState<WorldRulesCategoryId | null>(
    'villages_races'
  );
  const activePreset = detectActivePreset(rules);

  return (
    <div className="space-y-2.5" data-testid="world-rules-panel">
      {/* Presets */}
      <div className="rounded-xl border border-[#E2D4B7] bg-[#F3EBD8]/80 p-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5 text-xs font-bold text-[#2D241E]">
            <Sliders className="h-3.5 w-3.5 text-[#8E4E14]" aria-hidden="true" />
            <span>Perfis de Regras</span>
          </div>
          <span className="text-[11px] font-medium text-[#6B5A49]">
            {activePreset === 'custom'
              ? 'Personalizado'
              : WORLD_RULES_PRESETS[activePreset].label}
          </span>
        </div>

        <div className="mt-2 grid grid-cols-1 gap-1.5">
          {(['default', 'relaxed', 'survival'] as WorldRulesPresetId[]).map((presetId) => {
            const preset = WORLD_RULES_PRESETS[presetId];
            const isSelected = activePreset === presetId;
            return (
              <button
                key={presetId}
                type="button"
                onClick={() => onApplyPreset(presetId)}
                className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-lg border px-3 py-2 text-left transition-colors cursor-pointer ${
                  isSelected
                    ? 'border-[#8E4E14] bg-[#EFE2C6] text-[#2D241E]'
                    : 'border-[#D8C9AE] bg-[#FAF5E8] text-[#2D241E] hover:bg-[#F3EBD8]'
                }`}
              >
                <div className="min-w-0">
                  <div className="text-xs font-bold text-[#2D241E]">{preset.label}</div>
                  <div className="text-[10.5px] text-[#6B5A49]">{preset.subtitle}</div>
                </div>
                <span
                  className={`shrink-0 text-[11px] font-bold ${
                    isSelected ? 'text-[#8E4E14]' : 'text-[#8A7763]'
                  }`}
                >
                  {isSelected ? 'Ativo' : 'Aplicar'}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Categorias Colapsáveis */}
      <div className="space-y-2">
        {WORLD_RULES_SECTIONS.map((section) => {
          const isOpen = expandedSection === section.id;
          const modifiedCount = section.fields.filter(
            (f) => rules[f.key] !== DEFAULT_WORLD_RULES[f.key]
          ).length;

          return (
            <div
              key={section.id}
              className="overflow-hidden rounded-xl border border-[#D8C9AE] bg-[#FAF5E8]"
            >
              <button
                type="button"
                aria-expanded={isOpen}
                onClick={() => setExpandedSection(isOpen ? null : section.id)}
                className="flex min-h-[44px] w-full items-center justify-between gap-2 bg-[#F3EBD8]/70 px-3 py-2 text-left transition-colors hover:bg-[#EFE4CC] cursor-pointer"
              >
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-[#2D241E]">{section.title}</span>
                    {modifiedCount > 0 && (
                      <span className="text-[10.5px] font-semibold text-[#8E4E14] tabular-nums">
                        · {modifiedCount} alt.
                      </span>
                    )}
                  </div>
                  <div className="truncate text-[10.5px] text-[#6B5A49]">{section.subtitle}</div>
                </div>
                {isOpen ? (
                  <ChevronUp className="h-4 w-4 shrink-0 text-[#6B5A49]" aria-hidden="true" />
                ) : (
                  <ChevronDown className="h-4 w-4 shrink-0 text-[#6B5A49]" aria-hidden="true" />
                )}
              </button>

              {isOpen && (
                <div className="space-y-2 border-t border-[#E5D8BF] p-2.5">
                  {section.fields.map((field) => {
                    const value = rules[field.key];
                    const isDefault = value === DEFAULT_WORLD_RULES[field.key];

                    if (field.kind === 'boolean') {
                      const checked = Boolean(value);
                      return (
                        <div
                          key={field.key}
                          className="flex items-center justify-between gap-2.5 rounded-lg border border-[#E5D8BF] bg-[#F7F1E2] px-2.5 py-2"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#2D241E]">
                              {field.label}
                              {!isDefault && (
                                <span className="ml-1 text-[10px] font-bold text-[#8E4E14]">
                                  *
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] leading-snug text-[#6B5A49]">
                              {field.description}
                            </div>
                          </div>
                          <button
                            type="button"
                            role="switch"
                            aria-checked={checked}
                            aria-label={field.label}
                            onClick={() =>
                              onUpdateRule(
                                field.key,
                                !checked as WorldRulesConfig[typeof field.key]
                              )
                            }
                            className={`flex min-h-[44px] min-w-[74px] shrink-0 items-center justify-center rounded-lg border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
                              checked
                                ? 'border-[#4A745E] bg-[#EBF3ED] text-[#2B4E3B]'
                                : 'border-[#C9B390] bg-[#FAF5E8] text-[#7A6856]'
                            }`}
                          >
                            {checked ? 'Ligado' : 'Deslig.'}
                          </button>
                        </div>
                      );
                    }

                    const numericValue =
                      typeof value === 'number' ? value : Number(DEFAULT_WORLD_RULES[field.key]);
                    const atMin = numericValue <= field.min + 1e-6;
                    const atMax = numericValue >= field.max - 1e-6;

                    return (
                      <div
                        key={field.key}
                        className="rounded-lg border border-[#E5D8BF] bg-[#F7F1E2] px-2.5 py-2"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-xs font-semibold text-[#2D241E]">
                              {field.label}
                              {!isDefault && (
                                <span className="ml-1 text-[10px] font-bold text-[#8E4E14]">
                                  *
                                </span>
                              )}
                            </div>
                            <div className="text-[10.5px] leading-snug text-[#6B5A49]">
                              {field.description}
                            </div>
                          </div>
                        </div>
                        <div className="mt-2 flex items-center justify-between gap-2">
                          <button
                            type="button"
                            disabled={atMin}
                            aria-label={`Diminuir ${field.label}`}
                            onClick={() => {
                              const next = Number(
                                Math.max(field.min, numericValue - field.step).toFixed(2)
                              );
                              onUpdateRule(
                                field.key,
                                next as WorldRulesConfig[typeof field.key]
                              );
                            }}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#C9B390] bg-[#FAF5E8] text-[#2D241E] transition-colors hover:bg-[#EFE4CC] disabled:opacity-40 cursor-pointer disabled:cursor-default"
                          >
                            <Minus className="h-4 w-4" aria-hidden="true" />
                          </button>

                          <div className="min-w-[84px] text-center font-mono text-sm font-bold text-[#2D241E] tabular-nums">
                            {formatNumberValue(numericValue, field.step, field.unit)}
                          </div>

                          <button
                            type="button"
                            disabled={atMax}
                            aria-label={`Aumentar ${field.label}`}
                            onClick={() => {
                              const next = Number(
                                Math.min(field.max, numericValue + field.step).toFixed(2)
                              );
                              onUpdateRule(
                                field.key,
                                next as WorldRulesConfig[typeof field.key]
                              );
                            }}
                            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg border border-[#C9B390] bg-[#FAF5E8] text-[#2D241E] transition-colors hover:bg-[#EFE4CC] disabled:opacity-40 cursor-pointer disabled:cursor-default"
                          >
                            <Plus className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </div>
                    );
                  })}

                  <button
                    type="button"
                    disabled={modifiedCount === 0}
                    onClick={() => onResetSection(section.id)}
                    className="flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#FAF5E8] px-3 py-2 text-xs font-semibold text-[#5E4A36] transition-colors hover:bg-[#EFE4CC] disabled:opacity-45 cursor-pointer disabled:cursor-default"
                  >
                    <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Restaurar Padrões</span>
                  </button>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
