import React, { useEffect, useMemo, useState } from 'react';
import {
  Banknote,
  CheckCircle2,
  Copy,
  CreditCard,
  Info,
  MapPin,
  Minus,
  Package,
  Plus,
  QrCode,
  ShoppingBag,
  Store,
  UserCheck,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { GemaLogo } from '../components/ui/GemaLogo';
import { Button } from '../components/ui/Button';
import {
  COMMON_CITIES,
  formatBRL,
  getProductAvailableStock,
} from '../lib/format';
import {
  fetchPublicStorefrontContext,
  StorefrontSettings,
  DEFAULT_STOREFRONT_SETTINGS,
  submitPublicStorefrontOrder,
} from '../lib/storefrontApi';
import { Produto } from '../types/gema';

interface PublicStorefrontViewProps {
  sellerSlug?: string | null;
  isResellerMode?: boolean;
}

type InformativePayment = 'dinheiro' | 'cartao' | 'pix';

export const PublicStorefrontView: React.FC<PublicStorefrontViewProps> = ({
  sellerSlug = null,
  isResellerMode = false,
}) => {
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [settings, setSettings] = useState<StorefrontSettings>(
    DEFAULT_STOREFRONT_SETTINGS
  );
  const [seller, setSeller] = useState<{ id: string; nome: string; slug: string } | null>(
    null
  );
  const [allProducts, setAllProducts] = useState<Produto[]>([]);
  const [products, setProducts] = useState<Produto[]>([]);
  const [quantities, setQuantities] = useState<Record<string, number>>({});

  // Formulário simples (sem checkout)
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [numero, setNumero] = useState('');
  const [cidade, setCidade] = useState('Pinhais');
  const [bairro, setBairro] = useState('');
  const [formaPagamento, setFormaPagamento] = useState<InformativePayment>('pix');

  const [submitting, setSubmitting] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmation, setConfirmation] = useState<{
    pedidoId: string;
    total: number;
    itensCount: number;
  } | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);

    fetchPublicStorefrontContext({
      sellerSlug,
      isResellerMode,
    })
      .then((res) => {
        if (!active) return;
        setSettings(res.settings);
        setSeller(res.seller);
        setAllProducts(res.allProducts);
        setProducts(res.visibleProducts);
        if (res.error) {
          setLoadError(res.error.message);
        }
      })
      .catch(() => {
        if (!active) return;
        setLoadError('Não foi possível carregar o catálogo agora. Tente novamente.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [sellerSlug, isResellerMode]);

  const selectedItems = useMemo(() => {
    return products
      .map((p) => ({
        produto: p,
        quantidade: Math.max(0, quantities[p.id] || 0),
      }))
      .filter((it) => it.quantidade > 0);
  }, [products, quantities]);

  const totalItemsCount = useMemo(
    () => selectedItems.reduce((sum, it) => sum + it.quantidade, 0),
    [selectedItems]
  );

  const subtotal = useMemo(
    () =>
      selectedItems.reduce(
        (sum, it) => sum + (Number(it.produto.preco_venda) || 0) * it.quantidade,
        0
      ),
    [selectedItems]
  );

  const updateQty = (product: Produto, delta: number) => {
    const maxStock = getProductAvailableStock(product, allProducts);
    setQuantities((prev) => {
      const current = prev[product.id] || 0;
      const next = Math.max(0, Math.min(maxStock, current + delta));
      return { ...prev, [product.id]: next };
    });
  };

  const handleCopyPix = async () => {
    if (!settings.chave_pix) return;
    try {
      await navigator.clipboard.writeText(settings.chave_pix);
      toast.success('Chave Pix copiada!');
    } catch {
      toast.error('Não foi possível copiar automaticamente.');
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSubmitError(null);

    if (selectedItems.length === 0) {
      setSubmitError('Escolha pelo menos 1 produto do catálogo acima.');
      return;
    }
    if (!nome.trim()) {
      setSubmitError('Informe seu nome.');
      return;
    }
    if (!telefone.trim()) {
      setSubmitError('Informe seu telefone / WhatsApp.');
      return;
    }
    if (!endereco.trim() || !cidade.trim() || !bairro.trim()) {
      setSubmitError('Preencha Rua/Av., Cidade e Bairro para entregarmos seu pedido.');
      return;
    }

    setSubmitting(true);
    try {
      const res = await submitPublicStorefrontOrder({
        nome,
        telefone,
        endereco,
        numero,
        cidade,
        bairro,
        formaPagamento,
        vendedorId: seller?.id || null,
        vendedorNome: seller?.nome || null,
        isResellerMode,
        items: selectedItems,
        allProducts,
        taxaEntrega: 0,
      });

      if (!res.ok || !res.data) {
        setSubmitError(
          res.error?.message || 'Erro ao enviar seu pedido. Tente novamente.'
        );
        return;
      }

      setConfirmation({
        pedidoId: res.data.pedidoId,
        total: res.data.total,
        itensCount: totalItemsCount,
      });
      setQuantities({});
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink">
      {/* Compact Top Bar */}
      <header className="sticky top-0 z-20 bg-surface/95 backdrop-blur border-b border-border">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <GemaLogo size="sm" />
            {isResellerMode && (
              <span className="px-2 py-0.5 rounded-md bg-amber-500/15 border border-amber-500/35 text-amber-700 dark:text-amber-300 text-[10px] font-bold uppercase tracking-wide shrink-0">
                Revenda
              </span>
            )}
          </div>

          {seller && (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-primary-soft/80 border border-primary/25 text-primary text-[11px] font-semibold max-w-[60%] truncate">
              <UserCheck className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Atendimento por: {seller.nome}</span>
            </div>
          )}
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-5 pb-14 space-y-5">
        {loading ? (
          <div className="space-y-3 py-8 text-center">
            <div className="w-7 h-7 border-2 border-primary border-t-transparent rounded-full animate-spin mx-auto" />
            <p className="text-xs font-semibold text-muted">Carregando produtos disponíveis...</p>
          </div>
        ) : !settings.loja_ativa ? (
          <div className="bg-surface border border-border rounded-2xl p-6 text-center space-y-3 gema-card-shadow">
            <div className="w-12 h-12 rounded-2xl bg-primary-soft text-primary flex items-center justify-center mx-auto">
              <Store className="w-6 h-6" />
            </div>
            <h1 className="font-display text-lg font-bold text-ink">
              Loja temporariamente fechada
            </h1>
            <p className="text-sm text-muted max-w-md mx-auto">
              Estamos pausando novos pedidos online por um instante. Fale com nossa equipe pelo WhatsApp ou volte em breve.
            </p>
          </div>
        ) : confirmation ? (
          <div className="bg-surface border border-emerald-500/40 rounded-2xl p-6 text-center space-y-4 gema-card-shadow">
            <div className="w-14 h-14 rounded-full bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-8 h-8" />
            </div>
            <div className="space-y-2">
              <h1 className="font-display text-xl font-bold text-ink">
                Pedido enviado com sucesso!
              </h1>
              <p className="text-sm text-muted leading-relaxed">
                Nossa equipe vai entrar em contato pelo WhatsApp para confirmar o melhor dia de entrega (prazo de até 3 dias).
              </p>
            </div>

            <div className="p-3.5 rounded-xl bg-surface-2 border border-border text-xs space-y-1.5 max-w-sm mx-auto">
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Protocolo</span>
                <span className="font-mono-num font-bold text-ink">
                  #{confirmation.pedidoId.slice(0, 8).toUpperCase()}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2">
                <span className="text-muted">Itens selecionados</span>
                <span className="font-mono-num font-bold text-ink">
                  {confirmation.itensCount}
                </span>
              </div>
              <div className="flex items-center justify-between gap-2 border-t border-border pt-1.5">
                <span className="font-semibold text-ink">Valor dos produtos</span>
                <span className="font-mono-num text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                  {formatBRL(confirmation.total)}
                </span>
              </div>
            </div>

            <Button
              type="button"
              variant="outline"
              onClick={() => setConfirmation(null)}
              className="mx-auto"
            >
              Fazer novo pedido
            </Button>
          </div>
        ) : (
          <>
            {/* Intro */}
            <section className="space-y-1">
              <h1 className="font-display text-xl font-bold text-ink">
                {isResellerMode ? 'Catálogo Revenda' : 'Faça seu pedido online'}
              </h1>
              <p className="text-xs sm:text-sm text-muted">
                Escolha os produtos abaixo e informe seu endereço. Sem pagamento antecipado.
              </p>
            </section>

            {loadError && (
              <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-medium">
                {loadError}
              </div>
            )}

            {/* Catálogo */}
            <section className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-muted inline-flex items-center gap-1.5">
                  <Package className="w-3.5 h-3.5 text-primary" />
                  <span>Produtos Disponíveis ({products.length})</span>
                </h2>
                {totalItemsCount > 0 && (
                  <span className="text-xs font-bold text-primary font-mono-num">
                    {totalItemsCount} selecionado(s) · {formatBRL(subtotal)}
                  </span>
                )}
              </div>

              {products.length === 0 ? (
                <div className="bg-surface border border-border rounded-2xl p-6 text-center text-sm text-muted">
                  Nenhum produto disponível no momento para este catálogo.
                </div>
              ) : (
                <div className="space-y-2">
                  {products.map((p) => {
                    const qty = quantities[p.id] || 0;
                    const maxStock = getProductAvailableStock(p, allProducts);
                    const isKit = p.tipo_produto === 'kit';
                    const kitQty = Math.max(1, Number(p.quantidade_por_kit) || 1);

                    return (
                      <div
                        key={p.id}
                        className={`p-3 rounded-2xl border transition-all flex items-center justify-between gap-3 ${
                          qty > 0
                            ? 'bg-primary-soft/35 border-primary/50 shadow-sm'
                            : 'bg-surface border-border gema-card-shadow'
                        }`}
                      >
                        <div className="min-w-0 flex-1 space-y-0.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="text-sm font-bold text-ink leading-tight">
                              {p.nome}
                            </span>
                            {isKit && (
                              <span className="px-1.5 py-0.5 rounded bg-primary-soft text-primary text-[10px] font-bold">
                                Kit {kitQty}un
                              </span>
                            )}
                          </div>
                          {p.variacao && (
                            <p className="text-[11px] text-muted truncate">{p.variacao}</p>
                          )}
                          <div className="flex items-center gap-2 pt-0.5">
                            <span className="text-sm font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
                              {formatBRL(p.preco_venda)}
                            </span>
                            <span className="text-[10px] text-muted font-mono-num">
                              • {maxStock} disp.
                            </span>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => updateQty(p, -1)}
                            disabled={qty <= 0}
                            aria-label={`Remover ${p.nome}`}
                            className="w-8 h-8 rounded-xl border border-border bg-surface-2 hover:border-primary/40 flex items-center justify-center text-ink disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-6 text-center font-mono-num text-sm font-bold text-ink">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateQty(p, 1)}
                            disabled={qty >= maxStock}
                            aria-label={`Adicionar ${p.nome}`}
                            className="w-8 h-8 rounded-xl gema-gradient text-white flex items-center justify-center disabled:opacity-40 cursor-pointer shadow-xs"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </section>

            {/* Formulário Simples */}
            <form
              onSubmit={handleSubmit}
              className="bg-surface border border-border rounded-2xl p-4 space-y-4 gema-card-shadow"
            >
              {/* Seus Dados */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
                  Seus Dados
                </h2>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Nome *
                    </label>
                    <input
                      type="text"
                      required
                      value={nome}
                      onChange={(e) => setNome(e.target.value)}
                      placeholder="Seu nome completo"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Telefone / WhatsApp *
                    </label>
                    <input
                      type="tel"
                      required
                      value={telefone}
                      onChange={(e) => setTelefone(e.target.value)}
                      placeholder="(41) 99999-9999"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              {/* Endereço (4 campos separados) */}
              <div className="space-y-2.5">
                <h2 className="text-xs font-bold uppercase tracking-wide text-muted inline-flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-primary" />
                  <span>Endereço de Entrega</span>
                </h2>
                <div className="grid grid-cols-10 gap-2">
                  <div className="col-span-7 space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Rua / Av. *
                    </label>
                    <input
                      type="text"
                      required
                      value={endereco}
                      onChange={(e) => setEndereco(e.target.value)}
                      placeholder="Ex.: Rua das Flores"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="col-span-3 space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Número
                    </label>
                    <input
                      type="text"
                      value={numero}
                      onChange={(e) => setNumero(e.target.value)}
                      placeholder="Ex.: 120"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Cidade *
                    </label>
                    <input
                      type="text"
                      required
                      list="gema-store-cities"
                      value={cidade}
                      onChange={(e) => setCidade(e.target.value)}
                      placeholder="Ex.: Pinhais"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                    <datalist id="gema-store-cities">
                      {COMMON_CITIES.map((city) => (
                        <option key={city} value={city} />
                      ))}
                    </datalist>
                  </div>
                  <div className="space-y-1">
                    <label className="block text-[11px] font-semibold text-muted">
                      Bairro *
                    </label>
                    <input
                      type="text"
                      required
                      value={bairro}
                      onChange={(e) => setBairro(e.target.value)}
                      placeholder="Ex.: Centro"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>
              </div>

              {/* Forma de Pagamento (informativa) */}
              <div className="space-y-2">
                <h2 className="text-xs font-bold uppercase tracking-wide text-muted">
                  Forma de Pagamento (apenas informativa)
                </h2>
                <div className="grid grid-cols-3 gap-2">
                  {(
                    [
                      { id: 'dinheiro', label: 'Dinheiro', icon: Banknote },
                      { id: 'cartao', label: 'Cartão', icon: CreditCard },
                      { id: 'pix', label: 'Pix', icon: QrCode },
                    ] as Array<{
                      id: InformativePayment;
                      label: string;
                      icon: React.ComponentType<{ className?: string }>;
                    }>
                  ).map((opt) => {
                    const Icon = opt.icon;
                    const active = formaPagamento === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setFormaPagamento(opt.id)}
                        className={`h-11 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-all ${
                          active
                            ? 'gema-gradient text-white border-transparent shadow-xs'
                            : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                        }`}
                      >
                        <Icon className="w-4 h-4 shrink-0" />
                        <span>{opt.label}</span>
                      </button>
                    );
                  })}
                </div>

                {formaPagamento === 'pix' && settings.chave_pix && (
                  <div className="p-3 rounded-xl bg-surface-2/80 border border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[10px] font-bold uppercase tracking-wide text-muted">
                        Chave Pix (opcional)
                      </p>
                      <p className="text-xs font-mono-num font-semibold text-ink truncate">
                        {settings.chave_pix}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={handleCopyPix}
                      className="h-8 px-2.5 rounded-lg bg-primary-soft text-primary text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 hover:bg-primary hover:text-white transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copiar</span>
                    </button>
                  </div>
                )}
              </div>

              {/* Resumo Rápido */}
              {selectedItems.length > 0 && (
                <div className="p-3 rounded-xl bg-surface-2 border border-border space-y-1 text-xs">
                  {selectedItems.map((it) => (
                    <div
                      key={it.produto.id}
                      className="flex items-center justify-between gap-2"
                    >
                      <span className="text-ink truncate">
                        {it.quantidade}x {it.produto.nome}
                      </span>
                      <span className="font-mono-num font-semibold text-ink shrink-0">
                        {formatBRL((Number(it.produto.preco_venda) || 0) * it.quantidade)}
                      </span>
                    </div>
                  ))}
                  <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-border">
                    <span className="font-bold text-ink">Subtotal dos produtos</span>
                    <span className="font-mono-num text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
                      {formatBRL(subtotal)}
                    </span>
                  </div>
                </div>
              )}

              {/* Alerta Obrigatório Anti-Abandono */}
              <div className="p-3.5 rounded-xl bg-primary-soft/55 border border-primary/30 flex items-start gap-2.5 text-xs text-ink">
                <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                <p className="leading-relaxed">
                  <strong>Você não precisa pagar nada agora!</strong> O pagamento só é feito no momento da entrega (ou após confirmarmos o pedido com você).
                </p>
              </div>

              {submitError && (
                <div className="p-3 rounded-xl border border-rose-500/40 bg-rose-500/10 text-rose-700 dark:text-rose-300 text-xs font-semibold">
                  {submitError}
                </div>
              )}

              <Button
                type="submit"
                variant="gradient"
                loading={submitting}
                disabled={products.length === 0}
                leftIcon={<ShoppingBag className="w-4 h-4" />}
                className="w-full h-11 text-sm font-bold rounded-xl"
              >
                {submitting ? 'Enviando pedido...' : 'Enviar Pedido'}
              </Button>
            </form>
          </>
        )}
      </main>
    </div>
  );
};
