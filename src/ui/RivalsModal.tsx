import { memo, useEffect, useMemo, useState } from 'react';
import { Crosshair, Flame, ShieldAlert, Skull, Swords, X } from 'lucide-react';
import type { WorldState } from '../types/world';
import { getRivalsSnapshot, type RivalListEntry } from '../simulation/nemesis';

export interface RivalsModalProps {
  isOpen: boolean;
  world: WorldState | null;
  onClose: () => void;
  onSelectRival: (agentId: string, x: number, y: number) => void;
}

function getRankBadge(entry: RivalListEntry): { label: string; className: string } {
  const nem = entry.agent.nemesis;
  const rank = nem?.rank ?? 1;
  const notoriety = nem?.notoriety ?? 0;
  const scarred = Boolean(nem?.scarred) && entry.status !== 'presumed_dead';
  if (rank >= 3 || notoriety >= 6 || scarred) {
    return {
      label: 'Rank S',
      className: 'border-[#B96448] bg-[#F6DFD7] text-[#7D2415]',
    };
  }
  if (rank >= 2 || notoriety >= 3) {
    return {
      label: 'Rank A',
      className: 'border-[#C6994B] bg-[#F5E8C8] text-[#6B4A14]',
    };
  }
  return {
    label: 'Rank B',
    className: 'border-[#B5A48A] bg-[#EDE4D2] text-[#4C3E31]',
  };
}

export const RivalsModal = memo(function RivalsModal({
  isOpen,
  world,
  onClose,
  onSelectRival,
}: RivalsModalProps) {
  const [tab, setTab] = useState<'active' | 'dead'>('active');

  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, onClose]);

  const snapshot = useMemo(() => {
    if (!isOpen || !world) return { active: [], dead: [] };
    return getRivalsSnapshot(world);
  }, [isOpen, world, world?.time.totalDays, world?.agents.length, world?.events.length]);

  if (!isOpen || !world) return null;

  const entries = tab === 'active' ? snapshot.active : snapshot.dead;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-2.5 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-label="Painel de Rivais e Nêmesis"
      data-testid="rivals-modal"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[82dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl border border-[#C9B390] bg-[#FAF4E6] shadow-2xl">
        {/* Cabeçalho */}
        <div className="flex items-center justify-between gap-2 border-b border-[#DECFAF] bg-[#F2E8D4] px-3.5 py-2.5">
          <div className="flex items-center gap-2 min-w-0">
            <Swords className="h-4 w-4 text-[#9C3321] shrink-0" aria-hidden="true" />
            <div className="min-w-0">
              <h2 className="truncate text-sm font-bold text-[#2D241E]">
                Rivais &amp; Nêmesis
              </h2>
              <p className="truncate text-[11px] text-[#6B5A49]">
                Goblins e Bandidos marcados por feitos reais
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar painel de Rivais"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg border border-[#D4C3A3] bg-[#FAF4E6] text-[#5C4B3C] hover:bg-[#EAE0C8] cursor-pointer"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Abas */}
        <div className="border-b border-[#E3D5B7] bg-[#F6EFE0] px-3 py-2">
          <div
            role="tablist"
            aria-label="Filtrar rivais"
            className="grid grid-cols-2 gap-1 rounded-lg border border-[#D8C8A9] bg-[#ECE2CC] p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'active'}
              data-testid="rivals-tab-active"
              onClick={() => setTab('active')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'active'
                  ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                  : 'text-[#6B5A49] hover:text-[#2D241E]'
              }`}
            >
              <Flame className="h-3.5 w-3.5 text-[#B44423]" aria-hidden="true" />
              <span>Ativos ({snapshot.active.length})</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={tab === 'dead'}
              data-testid="rivals-tab-dead"
              onClick={() => setTab('dead')}
              className={`flex min-h-[38px] items-center justify-center gap-1.5 rounded-md px-2 text-xs font-semibold transition-colors cursor-pointer ${
                tab === 'dead'
                  ? 'bg-[#FAF5E8] text-[#2D241E] shadow-xs'
                  : 'text-[#6B5A49] hover:text-[#2D241E]'
              }`}
            >
              <Skull className="h-3.5 w-3.5 text-[#6B5A49]" aria-hidden="true" />
              <span>Mortos ({snapshot.dead.length})</span>
            </button>
          </div>
        </div>

        {/* Lista */}
        <div className="flex-1 min-h-0 overflow-y-auto p-3 space-y-2.5">
          {entries.length === 0 ? (
            <div className="rounded-xl border border-dashed border-[#D6C6A7] bg-[#F4ECDC] px-4 py-7 text-center">
              <p className="text-xs font-semibold text-[#5C4B3C]">
                {tab === 'active'
                  ? 'Nenhum Nêmesis conhecido à solta no vale.'
                  : 'Nenhum rival dado como morto nos registros recentes.'}
              </p>
              <p className="mt-1 text-[11px] text-[#7A6856]">
                {tab === 'active'
                  ? 'Goblins e Bandidos ascendem após abates, saques de relíquias ou sobrevivência contra a Guilda.'
                  : 'Registros de rivais abatidos ficam preservados por 12 dias na crônica recente.'}
              </p>
            </div>
          ) : (
            entries.map((entry) => {
              const { agent, strengthMeta, weaknessMeta } = entry;
              const nem = agent.nemesis;
              const deeds = nem?.deeds ?? [];
              const rank = getRankBadge(entry);
              const isPresumedOrDead =
                entry.status === 'dead' || entry.status === 'presumed_dead';
              return (
                <div
                  key={agent.id}
                  data-testid={`rival-card-${agent.id}`}
                  className="rounded-xl border border-[#D8C8AA] bg-[#FFFBF2] p-3 shadow-xs space-y-2"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-xs font-bold text-[#2D241E]">
                          {entry.displayName}
                        </span>
                        <span
                          className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${rank.className}`}
                        >
                          {rank.label}
                        </span>
                      </div>
                      <div className="mt-0.5 flex flex-wrap items-center gap-1.5 text-[10.5px] text-[#6B5A49]">
                        <span className="font-semibold">{entry.speciesLabel}</span>
                        <span>·</span>
                        <span>{entry.campName}</span>
                        {nem?.scarred && !isPresumedOrDead && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-[#9A2F1B]">Retornado</span>
                          </>
                        )}
                        {entry.status === 'fugitive' && (
                          <>
                            <span>·</span>
                            <span className="font-semibold text-[#8A5A19]">Foragido</span>
                          </>
                        )}
                        {isPresumedOrDead && (
                          <>
                            <span>·</span>
                            <span
                              data-testid={`rival-dead-badge-${agent.id}`}
                              className="font-semibold text-[#5C4E41]"
                            >
                              Dado como morto
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    {entry.canFocusCamera && (
                      <button
                        type="button"
                        data-testid={`rival-focus-${agent.id}`}
                        onClick={() => onSelectRival(agent.id, agent.x, agent.y)}
                        className="flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg border border-[#C6A77A] bg-[#F3E9D4] px-2.5 text-[11px] font-semibold text-[#3C2F26] hover:bg-[#E7D8B8] cursor-pointer"
                      >
                        <Crosshair className="h-3.5 w-3.5 text-[#9C3321]" aria-hidden="true" />
                        <span>Localizar</span>
                      </button>
                    )}
                  </div>

                  {/* Forte & Fraqueza */}
                  <div className="grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                    <div className="rounded-lg border border-[#C8D8BE] bg-[#EEF5E9] px-2.5 py-1.5">
                      <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#2D5A36]">
                        <Flame className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Forte · {strengthMeta.label}</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-[#3A523F]">
                        {strengthMeta.shortDesc}
                      </p>
                    </div>
                    <div className="rounded-lg border border-[#E1C2BA] bg-[#FAECE8] px-2.5 py-1.5">
                      <div className="flex items-center gap-1 text-[10px] font-bold uppercase tracking-wide text-[#8A2B1D]">
                        <ShieldAlert className="h-3 w-3 shrink-0" aria-hidden="true" />
                        <span>Fraqueza · {weaknessMeta.label}</span>
                      </div>
                      <p className="mt-0.5 text-[10.5px] leading-snug text-[#66362E]">
                        {weaknessMeta.shortDesc}
                      </p>
                    </div>
                  </div>

                  {/* Feitos */}
                  {deeds.length > 0 && (
                    <div className="border-t border-[#EAE0CC] pt-1.5 space-y-0.5">
                      <div className="text-[10px] font-bold uppercase tracking-wide text-[#7A6856]">
                        Feitos ({deeds.length})
                      </div>
                      {deeds
                        .slice(-5)
                        .reverse()
                        .map((deed, idx) => (
                          <div
                            key={`${agent.id}_deed_${idx}`}
                            className="text-[11px] leading-snug text-[#4A3D31]"
                          >
                            <span className="font-semibold text-[#7A6856]">Dia {deed.day}:</span>{' '}
                            {deed.text}
                          </div>
                        ))}
                    </div>
                  )}
                </div>
              );
            })
          )}
        </div>
      </div>
    </div>
  );
});
