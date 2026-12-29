import React from 'react';
import {
  ArrowRight,
  BarChart3,
  Boxes,
  DollarSign,
  Package,
  Settings,
  ShoppingCart,
  Sparkles,
  Store,
  Users,
} from 'lucide-react';
import { useSystemBranding } from '../lib/systemBranding';
import { UsuarioEquipe } from '../types/gema';

export interface NeutralHomeShortcut {
  id: string;
  label: string;
  description: string;
  onClick: () => void;
}

interface NeutralHomeViewProps {
  currentUser: UsuarioEquipe;
  empresaNome?: string | null;
  shortcuts: NeutralHomeShortcut[];
  onOpenStartupSettings?: () => void;
}

function getIconForShortcut(id: string) {
  switch (id) {
    case 'pdv':
      return ShoppingCart;
    case 'painel':
      return BarChart3;
    case 'pedidos':
      return Package;
    case 'financeiro':
      return DollarSign;
    case 'clientes':
      return Users;
    case 'remarketing':
      return Sparkles;
    case 'produtos':
      return Boxes;
    case 'loja_virtual':
      return Store;
    default:
      return Settings;
  }
}

export const NeutralHomeView: React.FC<NeutralHomeViewProps> = ({
  currentUser,
  empresaNome,
  shortcuts,
  onOpenStartupSettings,
}) => {
  const branding = useSystemBranding();
  const firstName = String(currentUser.nome || 'Equipe').trim().split(/\s+/)[0] || 'Equipe';

  return (
    <div className="w-full max-w-5xl mx-auto space-y-5 py-2">
      <div className="flex flex-wrap items-end justify-between gap-3 border-b border-border pb-4">
        <div className="space-y-1 min-w-0">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-muted">
            {branding.name} · {branding.subtitle || 'Gestão Comercial'}
          </p>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Olá, {firstName}
          </h1>
          <p className="text-sm text-muted">
            {empresaNome
              ? `Ambiente de ${empresaNome}. Escolha um módulo para começar.`
              : 'Selecione abaixo o módulo que deseja acessar.'}
          </p>
        </div>

        {onOpenStartupSettings && (
          <button
            type="button"
            onClick={onOpenStartupSettings}
            className="h-8 px-3 rounded-lg border border-border bg-surface hover:border-primary/40 text-xs font-semibold text-muted hover:text-ink inline-flex items-center gap-1.5 cursor-pointer transition-colors shrink-0"
          >
            <Settings className="w-3.5 h-3.5" />
            <span>Definir tela inicial</span>
          </button>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5">
        {shortcuts.map((item) => {
          const Icon = getIconForShortcut(item.id);
          return (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className="group text-left p-4 rounded-xl bg-surface border border-border hover:border-primary/45 transition-all cursor-pointer flex items-start justify-between gap-3"
            >
              <div className="flex items-start gap-3 min-w-0">
                <div className="w-9 h-9 rounded-lg bg-primary-soft text-primary flex items-center justify-center shrink-0">
                  <Icon className="w-4 h-4" />
                </div>
                <div className="min-w-0 space-y-0.5">
                  <p className="text-sm font-bold text-ink group-hover:text-primary transition-colors truncate">
                    {item.label}
                  </p>
                  <p className="text-xs text-muted line-clamp-2">{item.description}</p>
                </div>
              </div>
              <ArrowRight className="w-4 h-4 text-muted/60 group-hover:text-primary group-hover:translate-x-0.5 transition-all shrink-0 mt-1" />
            </button>
          );
        })}
      </div>
    </div>
  );
};
