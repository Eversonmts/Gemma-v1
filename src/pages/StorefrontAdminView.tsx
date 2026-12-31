import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  Copy,
  ExternalLink,
  Eye,
  Link2,
  MessageCircle,
  Package,
  Save,
  Store,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { AdminAIChatPanel } from '../components/AdminAIChatPanel';
import { StorefrontDemoPreviewModal } from '../components/storefront/StorefrontDemoPreviewModal';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  buildWhatsAppUrl,
  formatBRL,
  getProductAvailableStock,
} from '../lib/format';
import {
  buildRelativeStoreUrl,
  buildSellerStoreUrl,
  DEFAULT_STOREFRONT_SETTINGS,
  fetchStorefrontSellers,
  fetchStorefrontSettings,
  getSellerStoreSlug,
  isProductVisibleInStorefront,
  saveStorefrontSettings,
  StorefrontSellerLink,
  StorefrontSettings,
} from '../lib/storefrontApi';
import { buildTenantStoreUrl, getCanonicalStorePath, isSafePublicImageUrl } from '../lib/storefrontConfig';
import { supabase } from '../lib/supabase';
import { Produto, UsuarioEquipe } from '../types/gema';

export type StorefrontAdminSection = 'loja' | 'ia' | 'links' | 'minha_loja';

interface StorefrontAdminViewProps {
  section: StorefrontAdminSection;
  currentUser: UsuarioEquipe;
  refreshTrigger?: number;
  onOpenProducts?: () => void;
}

export const StorefrontAdminView: React.FC<StorefrontAdminViewProps> = ({
  section,
  currentUser,
  refreshTrigger = 0,
  onOpenProducts,
}) => {
  const { empresa } = useEmpresaAtiva();
  const isAdmin = currentUser.perfil === 'admin';
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [demoOpen, setDemoOpen] = useState(false);
  const [settings, setSettings] = useState<StorefrontSettings>(
    DEFAULT_STOREFRONT_SETTINGS
  );
  const [chavePixInput, setChavePixInput] = useState('');
  const [products, setProducts] = useState<Produto[]>([]);
  const [sellers, setSellers] = useState<StorefrontSellerLink[]>([]);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const tenantStorePath = getCanonicalStorePath(empresa?.slug);
  const tenantStoreUrl = buildTenantStoreUrl(empresa);
  const tenantStoreName = empresa?.nome || settings.nome_loja || 'Loja Online';

  const loadData = useCallback(async () => {
    if (section === 'ia' || section === 'minha_loja') {
      setLoading(false);
      return;
    }
    setLoading(true);
    try {
      const [loadedSettings, prodRes, sellersRes] = await Promise.all([
        fetchStorefrontSettings(),
        section === 'loja'
          ? supabase.from('produtos').select('*').order('nome', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        section === 'links'
          ? fetchStorefrontSellers()
          : Promise.resolve({ ok: true, data: [] as StorefrontSellerLink[] }),
      ]);

      setSettings(loadedSettings);
      setChavePixInput(loadedSettings.chave_pix || '');
      if (!prodRes.error && Array.isArray(prodRes.data)) {
        setProducts(prodRes.data as Produto[]);
      }
      if (sellersRes.ok && sellersRes.data) {
        setSellers(sellersRes.data);
      }
    } finally {
      setLoading(false);
    }
  }, [section]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  const handleCopy = async (text: string, key: string, successLabel = 'Link copiado!') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedKey(key);
      toast.success(successLabel);
      setTimeout(() => {
        setCopiedKey((prev) => (prev === key ? null : prev));
      }, 1800);
    } catch {
      toast.error('Não foi possível copiar o link.');
    }
  };

  const handleToggleStoreActive = async () => {
    const nextValue = !settings.loja_ativa;
    setSaving(true);
    try {
      const res = await saveStorefrontSettings({ loja_ativa: nextValue });
      if (res.ok && res.data) {
        setSettings(res.data);
        toast.success(
          nextValue ? 'Loja Virtual ativada!' : 'Loja Virtual pausada temporariamente.'
        );
      } else {
        toast.error(res.error?.message || 'Erro ao atualizar status da loja.');
      }
    } finally {
      setSaving(false);
    }
  };

  const handleSavePixKey = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const res = await saveStorefrontSettings({ chave_pix: chavePixInput.trim() });
      if (res.ok && res.data) {
        setSettings(res.data);
        toast.success('Configuração da Loja Virtual salva!');
      } else {
        toast.error(res.error?.message || 'Erro ao salvar chave Pix.');
      }
    } finally {
      setSaving(false);
    }
  };

  const catalogBreakdown = useMemo(() => {
    const finalVisible = products.filter((p) =>
      isProductVisibleInStorefront(p, products, false)
    );
    const revendaVisible = products.filter((p) =>
      isProductVisibleInStorefront(p, products, true)
    );
    return { finalVisible, revendaVisible };
  }, [products]);

  // Acesso do Vendedor: apenas "Minha Loja Virtual" com botão "Copiar Meu Link"
  if (section === 'minha_loja' || (!isAdmin && section !== 'ia')) {
    const mySlug = getSellerStoreSlug(currentUser);
    const myUrl = buildSellerStoreUrl(mySlug, { empresaSlug: empresa?.slug });
    const myPreviewUrl = buildRelativeStoreUrl(mySlug, { empresaSlug: empresa?.slug });
    const waShareUrl = buildWhatsAppUrl(
      undefined,
      `Olá! Faça seu pedido direto pela nossa loja online (${tenantStoreName}): ${myUrl}`
    );

    return (
      <div className="w-full max-w-2xl space-y-3">
        <div className="space-y-0.5">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink inline-flex items-center gap-2">
            <Store className="w-5 h-5 text-primary" />
            <span>Minha Loja Virtual</span>
          </h1>
          <p className="text-xs text-muted">
            Compartilhe seu link exclusivo com clientes — todo pedido entra automaticamente vinculado ao seu nome.
          </p>
        </div>

        <GemaCard padding="md" className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-[11px] font-bold uppercase tracking-wide text-muted">
              Seu link exclusivo
            </label>
            <div className="p-3 rounded-xl bg-surface-2 border border-border flex items-center justify-between gap-2">
              <span className="text-xs sm:text-sm font-mono-num font-semibold text-primary break-all">
                {myUrl}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            <Button
              type="button"
              variant="gradient"
              onClick={() => handleCopy(myUrl, 'my_link', 'Seu link foi copiado!')}
              leftIcon={
                copiedKey === 'my_link' ? (
                  <Check className="w-4 h-4" />
                ) : (
                  <Copy className="w-4 h-4" />
                )
              }
              className="h-10"
            >
              {copiedKey === 'my_link' ? 'Link Copiado!' : 'Copiar Meu Link'}
            </Button>

            {waShareUrl && (
              <a
                href={waShareUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors"
              >
                <MessageCircle className="w-4 h-4" />
                <span>Enviar no WhatsApp</span>
              </a>
            )}
          </div>

          <div className="pt-2 border-t border-border flex items-center justify-between gap-2 text-xs">
            <span className="text-muted">
              Pedidos feitos por este link vão para a fila como pendentes.
            </span>
            <a
              href={myPreviewUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 font-bold text-primary hover:underline shrink-0"
            >
              <span>Abrir</span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </GemaCard>
      </div>
    );
  }

  // Submenu 2: Agente de IA
  if (section === 'ia') {
    return (
      <div className="w-full max-w-full space-y-3">
        <div className="space-y-0.5">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink inline-flex items-center gap-2">
            <Bot className="w-5 h-5 text-primary" />
            <span>Agente de IA</span>
          </h1>
          <p className="text-xs text-muted">
            Configure o atendimento automático, mensagens do WhatsApp e o link público do chat inteligente.
          </p>
        </div>
        <AdminAIChatPanel refreshTrigger={refreshTrigger} />
      </div>
    );
  }

  // Submenu 3: Links dos Vendedores
  if (section === 'links') {
    const resellerUrl = buildTenantStoreUrl(empresa, { revenda: true });
    const quickOrderOrigin =
      typeof window !== 'undefined' && window.location?.origin
        ? window.location.origin
        : '';
    const quickOrderPath =
      empresa?.slug &&
      typeof window !== 'undefined' &&
      !window.location.hostname.startsWith(`${empresa.slug}.`)
        ? `/pedido/${empresa.slug}`
        : '/pedido';
    const quickOrderUrl = `${quickOrderOrigin}${quickOrderPath}`;

    return (
      <div className="w-full max-w-3xl space-y-3">
        <div className="space-y-0.5">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink inline-flex items-center gap-2">
            <Link2 className="w-5 h-5 text-primary" />
            <span>Links dos Vendedores</span>
          </h1>
          <p className="text-xs text-muted">
            Envie o link exclusivo para cada vendedor ativo. Pedidos recebidos entram automaticamente com o vendedor vinculado.
          </p>
        </div>

        {/* Atalho geral + Revenda + Pedido Rápido */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <GemaCard padding="sm" className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <p className="text-xs font-bold text-ink">Loja Consumidor Final</p>
              <p className="text-[11px] text-muted truncate font-mono-num">
                {tenantStoreUrl}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy(tenantStoreUrl, 'general')}
                className="h-8 px-2.5 rounded-lg bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'general' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
              <a
                href={tenantStorePath}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border flex items-center justify-center text-ink hover:border-primary/40"
                title="Abrir loja pública"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </GemaCard>

          <GemaCard padding="sm" className="flex items-center justify-between gap-2 border-emerald-500/35">
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-700 dark:text-emerald-300">
                Pedido Rápido (/pedido)
              </p>
              <p className="text-[11px] text-muted truncate font-mono-num">
                {quickOrderUrl}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy(quickOrderUrl, 'quick_order', 'Link de Pedido Rápido copiado!')}
                className="h-8 px-2.5 rounded-lg bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'quick_order' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
              <a
                href={quickOrderPath}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border flex items-center justify-center text-ink hover:border-emerald-400"
                title="Abrir Pedido Rápido"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </GemaCard>

          <GemaCard padding="sm" className="flex items-center justify-between gap-2 border-amber-500/35">
            <div className="min-w-0">
              <p className="text-xs font-bold text-amber-700 dark:text-amber-300">
                Loja Revenda (?tipo=revenda)
              </p>
              <p className="text-[11px] text-muted truncate font-mono-num">
                {resellerUrl}
              </p>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => handleCopy(resellerUrl, 'reseller')}
                className="h-8 px-2.5 rounded-lg bg-amber-500/15 text-amber-700 dark:text-amber-300 text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                {copiedKey === 'reseller' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                <span>Copiar</span>
              </button>
              <a
                href={`${tenantStorePath}?tipo=revenda`}
                target="_blank"
                rel="noopener noreferrer"
                className="h-8 w-8 rounded-lg bg-surface-2 border border-border flex items-center justify-center text-ink hover:border-amber-400"
                title="Abrir loja de revenda"
              >
                <ExternalLink className="w-3.5 h-3.5" />
              </a>
            </div>
          </GemaCard>
        </div>

        <GemaCard padding="none" className="overflow-hidden">
          <div className="px-3.5 py-2.5 border-b border-border flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink inline-flex items-center gap-1.5">
              <Users className="w-3.5 h-3.5 text-primary" />
              <span>Vendedores Ativos ({sellers.length})</span>
            </span>
          </div>

          {loading ? (
            <div className="p-6 text-center text-xs text-muted">
              Carregando links dos vendedores...
            </div>
          ) : sellers.length === 0 ? (
            <div className="p-6 text-center text-xs text-muted">
              Nenhum vendedor ativo encontrado em usuarios_equipe.
            </div>
          ) : (
            <ul className="divide-y divide-border">
              {sellers.map((s) => {
                const waUrl = buildWhatsAppUrl(
                  s.telefone,
                  `Oi ${s.nome}! Esse é o seu link exclusivo da loja ${tenantStoreName}:\n${s.url}`
                );
                return (
                  <li
                    key={s.id}
                    className="p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-ink truncate">{s.nome}</p>
                      <p className="text-[11px] text-primary font-mono-num truncate">
                        {s.url}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleCopy(s.url, s.id, `Link de ${s.nome} copiado!`)}
                        className="h-8 px-3 rounded-lg bg-primary-soft text-primary hover:bg-primary hover:text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                      >
                        {copiedKey === s.id ? (
                          <Check className="w-3.5 h-3.5" />
                        ) : (
                          <Copy className="w-3.5 h-3.5" />
                        )}
                        <span>Copiar</span>
                      </button>

                      {waUrl && (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1 transition-colors"
                          title={`Enviar link para ${s.nome} no WhatsApp`}
                        >
                          <MessageCircle className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </GemaCard>
      </div>
    );
  }

  // Submenu 1: Loja Online (Admin)
  return (
    <div className="w-full max-w-4xl space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="space-y-0.5">
          <h1 className="font-display text-base sm:text-lg font-bold text-ink inline-flex items-center gap-2">
            <Store className="w-5 h-5 text-primary" />
            <span>Loja Online</span>
          </h1>
          <p className="text-xs text-muted">
            Ative ou pause o catálogo público {tenantStorePath}, configure a chave Pix opcional e revise os itens visíveis.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setDemoOpen(true)}
            leftIcon={<Eye className="w-3.5 h-3.5" />}
          >
            Prévia Demonstrativa
          </Button>
          <a
            href={tenantStorePath}
            target="_blank"
            rel="noopener noreferrer"
            className="h-9 px-3 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center gap-1.5 shadow-sm"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>Abrir {tenantStorePath}</span>
          </a>
        </div>
      </div>

      {/* Toggle Loja Ativa */}
      <GemaCard padding="md" className="flex items-center justify-between gap-4">
        <div className="min-w-0">
          <p className="text-sm font-bold text-ink">
            Loja Virtual {settings.loja_ativa ? 'Ativa' : 'Pausada'}
          </p>
          <p className="text-xs text-muted">
            {settings.loja_ativa
              ? 'Clientes podem enviar pedidos normalmente sem login e sem checkout.'
              : 'Clientes verão um aviso informando que a loja está temporariamente fechada.'}
          </p>
        </div>
        <button
          type="button"
          role="switch"
          disabled={saving}
          aria-checked={settings.loja_ativa}
          onClick={handleToggleStoreActive}
          className={`relative w-12 h-7 rounded-full transition-colors cursor-pointer shrink-0 disabled:opacity-50 ${
            settings.loja_ativa ? 'bg-emerald-500' : 'bg-border'
          }`}
        >
          <span
            className={`absolute top-0.5 left-0.5 w-6 h-6 rounded-full bg-white shadow transition-transform ${
              settings.loja_ativa ? 'translate-x-5' : 'translate-x-0'
            }`}
          />
        </button>
      </GemaCard>

      {/* Chave Pix opcional (informativa) */}
      <GemaCard padding="md">
        <form onSubmit={handleSavePixKey} className="space-y-2.5">
          <label className="block text-xs font-bold text-ink">
            Chave Pix da Loja (opcional — exibida apenas quando o cliente escolhe Pix)
          </label>
          <div className="flex flex-col sm:flex-row gap-2">
            <input
              type="text"
              value={chavePixInput}
              onChange={(e) => setChavePixInput(e.target.value)}
              placeholder="CPF, CNPJ, telefone, e-mail ou chave aleatória"
              className="flex-1 h-9 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
            <Button
              type="submit"
              variant="gradient"
              loading={saving}
              leftIcon={<Save className="w-3.5 h-3.5" />}
              className="h-9"
            >
              Salvar
            </Button>
          </div>
        </form>
      </GemaCard>

      {/* Resumo do Catálogo Público */}
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <GemaCard padding="sm" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
              Consumidor Final ({catalogBreakdown.finalVisible.length})
            </h2>
            <a
              href={tenantStorePath}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-primary hover:underline inline-flex items-center gap-1"
            >
              <span>Ver</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          {loading ? (
            <p className="text-xs text-muted py-2">Carregando...</p>
          ) : catalogBreakdown.finalVisible.length === 0 ? (
            <p className="text-xs text-muted py-2">
              Nenhum produto visível (ativo + exibir na loja + estoque &gt; 0).
            </p>
          ) : (
            <ul className="divide-y divide-border/70">
              {catalogBreakdown.finalVisible.map((p) => (
                <li
                  key={p.id}
                  className="py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-semibold text-ink truncate">{p.nome}</span>
                  <span className="font-mono-num text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                    {formatBRL(p.preco_venda)} · {getProductAvailableStock(p, products)} un
                  </span>
                </li>
              ))}
            </ul>
          )}
        </GemaCard>

        <GemaCard padding="sm" className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-amber-600 dark:text-amber-400">
              Revenda ({catalogBreakdown.revendaVisible.length})
            </h2>
            <a
              href={`${tenantStorePath}?tipo=revenda`}
              target="_blank"
              rel="noopener noreferrer"
              className="text-[11px] font-bold text-amber-600 dark:text-amber-400 hover:underline inline-flex items-center gap-1"
            >
              <span>Ver ?tipo=revenda</span>
              <ExternalLink className="w-3 h-3" />
            </a>
          </div>
          {loading ? (
            <p className="text-xs text-muted py-2">Carregando...</p>
          ) : catalogBreakdown.revendaVisible.length === 0 ? (
            <p className="text-xs text-muted py-2">
              Nenhum produto configurado para revenda com estoque.
            </p>
          ) : (
            <ul className="divide-y divide-border/70">
              {catalogBreakdown.revendaVisible.map((p) => (
                <li
                  key={p.id}
                  className="py-1.5 flex items-center justify-between gap-2 text-xs"
                >
                  <span className="font-semibold text-ink truncate">{p.nome}</span>
                  <span className="font-mono-num text-emerald-600 dark:text-emerald-400 font-bold shrink-0">
                    {formatBRL(p.preco_venda)} · {getProductAvailableStock(p, products)} un
                  </span>
                </li>
              ))}
            </ul>
          )}
        </GemaCard>
      </div>

      {onOpenProducts && (
        <div className="flex justify-end">
          <Button
            type="button"
            variant="outline"
            onClick={onOpenProducts}
            leftIcon={<Package className="w-4 h-4" />}
          >
            Editar visibilidade em Produtos
          </Button>
        </div>
      )}

      <StorefrontDemoPreviewModal
        open={demoOpen}
        onClose={() => setDemoOpen(false)}
        storeName={empresa?.nome}
        primaryColor={empresa?.cor_primaria || undefined}
        secondaryColor={empresa?.cor_secundaria || undefined}
        logoUrl={isSafePublicImageUrl(empresa?.logo_url) ? empresa!.logo_url! : ''}
        bannerUrl={
          isSafePublicImageUrl(empresa?.seo_imagem_url)
            ? empresa!.seo_imagem_url!
            : ''
        }
        slogan={empresa?.loja_descricao || empresa?.seo_descricao || ''}
      />
    </div>
  );
};
