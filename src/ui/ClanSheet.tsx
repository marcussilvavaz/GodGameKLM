import React, { useEffect } from 'react';
import type { Clan, WorldState } from '../types/world';
import { ClanCrestSvg } from './ClanCrestSvg';

export interface ClanSheetProps {
  clan: Clan;
  world: WorldState;
  onClose: () => void;
  onSelectAgent?: (id: string) => void;
  onSelectStructure?: (id: string) => void;
  onCenterPos?: (x: number, y: number) => void;
  onOpenGeopolitics?: () => void;
}

export function ClanSheet({
  clan,
  world,
  onClose,
  onSelectAgent,
  onSelectStructure,
  onCenterPos,
  onOpenGeopolitics,
}: ClanSheetProps) {
  const livingMembers = world.agents.filter((a) => a.alive && a.clanId === clan.id);
  const leader = world.agents.find((a) => a.id === clan.leaderId);
  const familyTomb = world.structures.find(
    (s) => s.kind === 'memorial_family_tomb' && s.memorialClanId === clan.id
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const handleGoToTomb = () => {
    if (!familyTomb) return;
    onSelectStructure?.(familyTomb.id);
    onCenterPos?.(familyTomb.x, familyTomb.y);
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 p-2 sm:p-4 backdrop-blur-[1px]"
      role="dialog"
      aria-modal="true"
      aria-label={`Ficha do clã ${clan.name}`}
      onClick={onClose}
    >
      <div
        className="w-full max-w-md max-h-[85dvh] overflow-y-auto rounded-xl border border-[#D9CBB0] bg-[#FAF5EC] p-4 text-[#3C2F26] shadow-2xl space-y-3.5"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Topo do Clã: Brasão, Nome, Sobrenome e Fechar */}
        <div className="flex items-start justify-between gap-3 border-b border-[#E8DEC8] pb-3">
          <div className="flex items-center gap-3">
            <div className="shrink-0 rounded-lg p-1 border border-[#D9CBB0] bg-[#F3EAD8] shadow-sm">
              <ClanCrestSvg crest={clan.crest} size={36} />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h3 className="font-bold text-base text-[#2D2218]">{clan.name}</h3>
                {clan.extinct && (
                  <span className="rounded-full bg-[#E5D7D7] border border-[#C5A8A8] px-1.5 py-0.2 text-[9.5px] font-semibold text-[#8B3A3A]">
                    Extinto
                  </span>
                )}
              </div>
              <div className="text-xs text-[#786655]">
                Sobrenome: <span className="font-medium text-[#4A3B2F]">{clan.surname}</span> • Fundado no Ano{' '}
                {clan.foundedYear}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar ficha do clã"
            className="flex h-11 w-11 -m-2 sm:m-0 sm:h-8 sm:w-8 shrink-0 items-center justify-center rounded-md text-[#8C7A6B] hover:bg-[#EBE2D0] hover:text-[#2D2218] transition-colors cursor-pointer"
            title="Fechar"
          >
            ✕
          </button>
        </div>

        {/* Líder Atual */}
        <div className="rounded-lg border border-[#DFD2B8] bg-[#F4EBD9] p-2.5">
          <div className="text-[10.5px] font-semibold uppercase text-[#786655] tracking-wide mb-1">
            Liderança da Casa
          </div>
          {leader && leader.alive ? (
            <button
              type="button"
              onClick={() => {
                onSelectAgent?.(leader.id);
                onClose();
              }}
              className="w-full flex items-center justify-between gap-2 text-left hover:bg-[#EAE0CB] p-1.5 rounded-md transition-colors"
            >
              <div className="flex items-center gap-2">
                <span className="text-sm">👑</span>
                <div>
                  <div className="text-xs font-bold text-[#2D2218]">{leader.name} {clan.surname}</div>
                  <div className="text-[10.5px] text-[#786655]">
                    {leader.profession || 'Aldeão'} • {Math.floor(leader.age)} anos • Nível {leader.level}
                  </div>
                </div>
              </div>
              <span className="text-[11px] text-[#4A745E] font-medium">Ver ficha →</span>
            </button>
          ) : (
            <div className="text-xs text-[#8C7A6B] italic py-1">Liderança vaga ou sem líder vivo</div>
          )}
        </div>

        {/* Membros Vivos */}
        <div className="space-y-1.5">
          <div className="flex items-center justify-between text-xs font-semibold text-[#5A4738]">
            <span>Membros Vivos ({livingMembers.length})</span>
          </div>
          <div className="max-h-36 overflow-y-auto rounded-lg border border-[#E8DEC8] bg-[#FDFBF7] p-1.5 divide-y divide-[#EFE7D7]">
            {livingMembers.length === 0 ? (
              <div className="text-xs text-[#8C7A6B] italic p-2 text-center">Nenhum membro vivo</div>
            ) : (
              livingMembers.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => {
                    onSelectAgent?.(m.id);
                    onClose();
                  }}
                  className="w-full flex items-center justify-between p-1.5 text-left text-xs hover:bg-[#F3EAD8] rounded transition-colors"
                >
                  <div className="flex items-center gap-1.5 truncate">
                    {m.id === clan.leaderId && <span className="text-xs">👑</span>}
                    <span className="font-medium text-[#2D2218] truncate">{m.name}</span>
                    <span className="text-[10px] text-[#8C7A6B]">({Math.floor(m.age)} anos)</span>
                  </div>
                  <span className="text-[10px] text-[#786655] shrink-0">{m.profession || 'Aldeão'}</span>
                </button>
              ))
            )}
          </div>
        </div>

        {/* Histórico do Clã */}
        <div className="space-y-1">
          <div className="text-[10.5px] font-semibold uppercase text-[#786655] tracking-wide">
            Marcos Históricos ({clan.history?.length ?? 0})
          </div>
          <div className="max-h-44 overflow-y-auto warm-scroll rounded-lg border border-[#E8DEC8] bg-[#FDFBF7] p-2 space-y-1 text-xs">
            {(!clan.history || clan.history.length === 0) ? (
              <div className="text-[11px] text-[#8C7A6B] italic">Nenhum marco registrado ainda.</div>
            ) : (
              clan.history.map((milestone, idx) => (
                <div key={idx} className="flex items-start gap-1.5 text-[11px] text-[#4A3B2F]">
                  <span className="text-[#A27838] mt-0.5 shrink-0">•</span>
                  <span>{milestone}</span>
                </div>
              ))
            )}
          </div>
        </div>

        {/* Ação: Ver Jazigo da Família */}
        <div className="pt-1 border-t border-[#E8DEC8]">
          {familyTomb ? (
            <button
              type="button"
              onClick={handleGoToTomb}
              className="w-full flex items-center justify-center gap-2 rounded-lg border border-[#B09A7A] bg-[#EFE4D0] hover:bg-[#E5D7BE] px-3 py-2 text-xs font-semibold text-[#3C2F26] transition-colors shadow-sm"
            >
              <span>🪦</span>
              <span>Ver Jazigo da Família no Cemitério</span>
            </button>
          ) : (
            <div className="text-center text-[11px] text-[#8C7A6B] italic py-1">
              Jazigo da Família ainda não foi construído no Cemitério.
            </div>
          )}
          {onOpenGeopolitics && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenGeopolitics();
              }}
              className="mt-2 w-full min-h-[44px] sm:min-h-[34px] flex items-center justify-center gap-1.5 rounded-lg border border-[#C9B390] bg-[#FAF5E8] hover:bg-[#EFE6D4] px-3 py-1.5 text-xs font-semibold text-[#3C2F26] transition-colors cursor-pointer"
            >
              <span>Ver painel de Clãs &amp; Reinos</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
