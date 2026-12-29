import React, { useState } from 'react';
import {
  Boxes,
  ExternalLink,
  Link2,
  MapPin,
  Store,
} from 'lucide-react';
import { StorefrontConfigPanel } from '../components/storefront/StorefrontConfigPanel';
import { StorefrontAdminView } from './StorefrontAdminView';
import { SettingsView } from './SettingsView';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import { buildTenantStoreUrl } from '../lib/storefrontConfig';
import { UsuarioEquipe } from '../types/gema';

export type StorefrontHubSection = 'config' | 'taxas' | 'status' | 'links';

interface StorefrontHubViewProps {
  currentUser: UsuarioEquipe;
  refreshTrigger?: number;
  initialSection?: StorefrontHubSection;
  onConfigChanged?: () => void;
  onOpenProducts?: () => void;
}

export const StorefrontHubView: React.FC<StorefrontHubViewProps> = ({
  currentUser,
  refreshTrigger = 0,
  initialSection = 'config',
  onConfigChanged,
  onOpenProducts,
}) => {
  const { empresa } = useEmpresaAtiva();
  const [section, setSection] = useState<StorefrontHubSection>(initialSection);

  const publicStoreUrl = empresa?.slug
    ? buildTenantStoreUrl(empresa) || `/lojavirtual/${empresa.slug}`
    : '/lojavirtual';

  const navItems: Array<{
    id: StorefrontHubSection;
    label: string;
    description: string;
    icon: React.ComponentType<{ className?: string }>;
  }> = [
    {
      id: 'config',
      label: 'Configuração da loja',
      description: 'Identidade, SEO, frete e checkout',
      icon: Store,
    },
    {
      id: 'taxas',
      label: 'Taxas de entrega',
      description: 'Regras por cidade e bairro',
      icon: MapPin,
    },
    {
      id: 'status',
      label: 'Lojas online e status',
      description: 'Catálogo publicado e disponibilidade',
      icon: Boxes,
    },
    {
      id: 'links',
      label: 'Links de vendedores',
      description: 'Endereços individuais por vendedor',
      icon: Link2,
    },
  ];

  return (
    <div className="w-full max-w-full space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink">
            Loja Virtual
          </h1>
          <p className="text-xs text-muted truncate">
            {empresa?.nome
              ? `Gerenciamento da vitrine e checkout de ${empresa.nome}`
              : 'Configure identidade, taxas, catálogo online e links de vendedores'}
          </p>
        </div>

        <a
          href={publicStoreUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="h-8 px-3 rounded-lg border border-border bg-surface hover:border-primary/45 text-xs font-semibold text-ink inline-flex items-center gap-1.5 transition-colors shrink-0"
        >
          <ExternalLink className="w-3.5 h-3.5 text-primary" />
          <span>Ver loja pública</span>
        </a>
      </div>

      <div className="flex flex-col lg:flex-row gap-4 items-start min-w-0">
        {/* Barra lateral interna da Loja Virtual */}
        <aside
          aria-label="Menu interno da Loja Virtual"
          className="w-full lg:w-60 shrink-0 lg:sticky lg:top-20 rounded-xl bg-surface border border-border p-1.5"
        >
          <nav className="flex lg:flex-col gap-1 overflow-x-auto lg:overflow-visible no-scrollbar">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  className={`flex items-center lg:items-start gap-2.5 px-3 py-2 rounded-lg text-left transition-colors cursor-pointer shrink-0 lg:w-full ${
                    active
                      ? 'bg-primary text-white shadow-xs'
                      : 'text-ink hover:bg-surface-2'
                  }`}
                >
                  <Icon
                    className={`w-4 h-4 shrink-0 lg:mt-0.5 ${
                      active ? 'text-white' : 'text-primary'
                    }`}
                  />
                  <div className="min-w-0">
                    <span className="block text-xs font-bold whitespace-nowrap lg:whitespace-normal">
                      {item.label}
                    </span>
                    <span
                      className={`hidden lg:block text-[10.5px] leading-snug mt-0.5 ${
                        active ? 'text-white/80' : 'text-muted'
                      }`}
                    >
                      {item.description}
                    </span>
                  </div>
                </button>
              );
            })}

            <div className="hidden lg:block my-1 border-t border-border" />

            <a
              href={publicStoreUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="flex items-center lg:items-start gap-2.5 px-3 py-2 rounded-lg text-left text-ink hover:bg-surface-2 transition-colors shrink-0 lg:w-full"
            >
              <ExternalLink className="w-4 h-4 shrink-0 lg:mt-0.5 text-emerald-600 dark:text-emerald-400" />
              <div className="min-w-0">
                <span className="block text-xs font-bold whitespace-nowrap lg:whitespace-normal">
                  Ver loja pública
                </span>
                <span className="hidden lg:block text-[10.5px] leading-snug text-muted mt-0.5 truncate">
                  {empresa?.slug ? `/lojavirtual/${empresa.slug}` : 'Abrir vitrine'}
                </span>
              </div>
            </a>
          </nav>
        </aside>

        {/* Área principal */}
        <div className="flex-1 min-w-0 w-full">
          {section === 'config' && (
            <StorefrontConfigPanel
              onOpenRegionalFees={() => setSection('taxas')}
              onConfigSaved={onConfigChanged}
            />
          )}

          {section === 'taxas' && (
            <SettingsView
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
              embeddedTab="taxas"
              onConfigChanged={onConfigChanged}
            />
          )}

          {section === 'status' && (
            <StorefrontAdminView
              section="loja"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
              onOpenProducts={onOpenProducts}
            />
          )}

          {section === 'links' && (
            <StorefrontAdminView
              section="links"
              currentUser={currentUser}
              refreshTrigger={refreshTrigger}
            />
          )}
        </div>
      </div>
    </div>
  );
};
