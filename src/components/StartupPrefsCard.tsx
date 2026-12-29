import React, { useState } from 'react';
import toast from 'react-hot-toast';
import { GemaCard } from './ui/Card';
import {
  getUserStartupPrefs,
  saveUserStartupPrefs,
  StartupFallbackMode,
} from '../lib/userStartupPrefs';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import { UsuarioEquipe } from '../types/gema';

interface StartupPrefsCardProps {
  currentUser?: UsuarioEquipe | null;
}

export const StartupPrefsCard: React.FC<StartupPrefsCardProps> = ({ currentUser }) => {
  const { empresaId } = useEmpresaAtiva();
  const [prefs, setPrefs] = useState(() => getUserStartupPrefs(currentUser?.id, empresaId));

  const handleToggleAutoOpen = () => {
    const next = saveUserStartupPrefs(currentUser?.id, empresaId, {
      autoOpenDashboard: !prefs.autoOpenDashboard,
    });
    setPrefs(next);
    toast.success(
      next.autoOpenDashboard
        ? 'O Painel de Vendas abrirá automaticamente ao iniciar.'
        : 'O Painel de Vendas não abrirá automaticamente ao iniciar.'
    );
  };

  const handleFallbackChange = (mode: StartupFallbackMode) => {
    const next = saveUserStartupPrefs(currentUser?.id, empresaId, {
      fallbackLanding: mode,
    });
    setPrefs(next);
    toast.success('Preferência de abertura atualizada para o seu usuário.');
  };

  return (
    <GemaCard padding="sm" className="space-y-3">
      <div className="pb-2 border-b border-border">
        <h2 className="text-sm font-bold text-ink">Comportamento ao abrir o aplicativo</h2>
        <p className="text-[11px] text-muted">
          Configuração individual do seu usuário — não altera as preferências de outros membros.
        </p>
      </div>

      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-bold text-ink">
            Abrir Painel de Vendas automaticamente ao iniciar
          </p>
          <p className="text-[11px] text-muted">
            Quando desligada, o aplicativo abre na tela inicial neutra ou na última área utilizada.
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={prefs.autoOpenDashboard}
          onClick={handleToggleAutoOpen}
          className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors cursor-pointer ${
            prefs.autoOpenDashboard
              ? 'bg-primary border-primary'
              : 'bg-surface-2 border-border'
          }`}
        >
          <span
            className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
              prefs.autoOpenDashboard ? 'translate-x-6' : 'translate-x-1'
            }`}
          />
        </button>
      </div>

      {!prefs.autoOpenDashboard && (
        <div className="pt-2 border-t border-border/70 space-y-2">
          <p className="text-[11px] font-bold text-muted">
            Quando o Painel de Vendas estiver desativado ao iniciar:
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {(
              [
                {
                  id: 'neutral',
                  title: 'Tela inicial neutra',
                  desc: 'Atalhos rápidos para os módulos permitidos',
                },
                {
                  id: 'last_area',
                  title: 'Última área utilizada',
                  desc: 'Retoma exatamente onde você parou',
                },
              ] as const
            ).map((opt) => {
              const selected = prefs.fallbackLanding === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleFallbackChange(opt.id)}
                  className={`p-2.5 rounded-lg border text-left transition-colors cursor-pointer ${
                    selected
                      ? 'bg-primary-soft border-primary/50 text-primary'
                      : 'bg-surface-2/60 border-border text-ink hover:border-primary/30'
                  }`}
                >
                  <p className="text-xs font-bold">{opt.title}</p>
                  <p className="text-[10.5px] text-muted mt-0.5">{opt.desc}</p>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </GemaCard>
  );
};
