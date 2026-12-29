import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Banknote,
  CheckCircle2,
  CreditCard,
  Minus,
  Package,
  Percent,
  Plus,
  QrCode,
  Search,
  Send,
  ShoppingBag,
  ShoppingCart,
  Store,
  Tag,
  Trash2,
  Truck,
  UserCheck,
  UserPlus,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  cleanPhoneDigits,
  formatBRL,
  getHojeLocalISO,
  getProductAvailableStock,
} from '../lib/format';
import {
  buscarClientesRpc,
  formatClientPhoneShort,
  formatFullAddressLine,
  isClientSearchTermValid,
} from '../lib/clientSearchApi';
import { fetchTodasVariacoes } from '../lib/variacoesApi';
import {
  computeProductCartDiscount,
  getProductPromoBadgeLabel,
  productHasAnyPromo,
} from '../lib/promoDiscounts';
import {
  Cliente,
  PaymentMethod,
  Produto,
  ProdutoVariacao,
  UsuarioEquipe,
} from '../types/gema';

interface PosViewProps {
  currentUser: UsuarioEquipe;
  refreshTrigger?: number;
  onBack: () => void;
  onOrderCreated?: () => void;
  onNavigateToOrders?: () => void;
}

type PosSaleMode = 'balcao' | 'entrega';
type PosPaymentChoice = 'pix' | 'dinheiro' | 'cartao_debito' | 'cartao_credito';
type MobileTab = 'produtos' | 'carrinho';
type ManualDiscountMode = 'valor' | 'percentual';
type CatalogFilter = 'todos' | 'promocao' | 'estoque';
type ClientModalTab = 'buscar' | 'novo';

interface PosCartItem {
  key: string;
  produto: Produto;
  variacao?: ProdutoVariacao | null;
  quantidade: number;
  unitPrice: number;
  manualDiscountMode: ManualDiscountMode;
  manualDiscountValue: string;
  manualDiscountOpen: boolean;
}

const PAYMENT_OPTIONS: Array<{
  id: PosPaymentChoice;
  label: string;
  dbMethod: PaymentMethod;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'pix', label: 'Pix', dbMethod: 'pix', icon: QrCode },
  { id: 'dinheiro', label: 'Dinheiro', dbMethod: 'dinheiro', icon: Banknote },
  { id: 'cartao_debito', label: 'Cartão Débito', dbMethod: 'cartao', icon: CreditCard },
  { id: 'cartao_credito', label: 'Cartão Crédito', dbMethod: 'cartao', icon: CreditCard },
];

function roundMoney(n: number): number {
  return Number((Number.isFinite(n) ? n : 0).toFixed(2));
}

function isMissingColumnError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

export const PosView: React.FC<PosViewProps> = ({
  currentUser,
  refreshTrigger = 0,
  onBack,
  onOrderCreated,
  onNavigateToOrders,
}) => {
  const { empresa, empresaId } = useEmpresaAtiva();
  const [products, setProducts] = useState<Produto[]>([]);
  const [variacoesByProduct, setVariacoesByProduct] = useState<Record<string, ProdutoVariacao[]>>({});
  const [loadingProducts, setLoadingProducts] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [imgErrors, setImgErrors] = useState<Record<string, boolean>>({});
  const [logoError, setLogoError] = useState(false);

  // Catalog filters & mobile tab
  const [productSearch, setProductSearch] = useState('');
  const [catalogFilter, setCatalogFilter] = useState<CatalogFilter>('todos');
  const [mobileTab, setMobileTab] = useState<MobileTab>('produtos');
  const [variationPickerProduct, setVariationPickerProduct] = useState<Produto | null>(null);

  // Sale mode & cart (Cliente 100% opcional: começa sempre como Consumidor Final / Balcão)
  const [saleMode, setSaleMode] = useState<PosSaleMode>('balcao');
  const [cart, setCart] = useState<PosCartItem[]>([]);
  const [cartExtraDiscountMode, setCartExtraDiscountMode] = useState<ManualDiscountMode>('valor');
  const [cartExtraDiscountValue, setCartExtraDiscountValue] = useState('');
  const [deliveryFeeInput, setDeliveryFeeInput] = useState('');
  const [paymentChoice, setPaymentChoice] = useState<PosPaymentChoice>('pix');
  const [observacaoVenda, setObservacaoVenda] = useState('');
  const [submitting, setSubmitting] = useState<'entregue' | 'pendente' | null>(null);

  // Optional client modal (só abre quando usuário clica em "Vincular cliente")
  const [selectedClient, setSelectedClient] = useState<Cliente | null>(null);
  const [clientModalOpen, setClientModalOpen] = useState(false);
  const [clientModalTab, setClientModalTab] = useState<ClientModalTab>('buscar');
  const [clientQuery, setClientQuery] = useState('');
  const [clientResults, setClientResults] = useState<Cliente[]>([]);
  const [clientSearching, setClientSearching] = useState(false);
  const [clientSearchError, setClientSearchError] = useState<string | null>(null);

  // Quick create inside client modal
  const [qcNome, setQcNome] = useState('');
  const [qcTelefone, setQcTelefone] = useState('');
  const [qcEndereco, setQcEndereco] = useState('');
  const [qcNumero, setQcNumero] = useState('');
  const [qcBairro, setQcBairro] = useState('');
  const [qcCidade, setQcCidade] = useState('');
  const [qcSaving, setQcSaving] = useState(false);
  const [qcError, setQcError] = useState<string | null>(null);

  // Last completed sale banner
  const [lastSaleSummary, setLastSaleSummary] = useState<{
    status: 'entregue' | 'pendente';
    total: number;
    descontoTotal: number;
    clienteNome: string;
    paymentLabel: string;
  } | null>(null);

  const closeClientModal = useCallback(() => {
    setClientModalOpen(false);
    setQcError(null);
    setClientSearchError(null);
    setQcSaving(false);
  }, []);

  // ESC fecha qualquer painel aberto imediatamente (nunca trava a tela)
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      if (variationPickerProduct) {
        e.preventDefault();
        setVariationPickerProduct(null);
        return;
      }
      if (clientModalOpen) {
        e.preventDefault();
        closeClientModal();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [variationPickerProduct, clientModalOpen, closeClientModal]);

  const loadCatalog = useCallback(async () => {
    setLoadingProducts(true);
    try {
      let query = supabase
        .from('produtos')
        .select('*')
        .eq('ativo', true)
        .order('nome', { ascending: true });
      if (empresaId) {
        query = query.eq('empresa_id', empresaId);
      }

      let res = await query;
      if (res.error && isMissingColumnError(res.error)) {
        res = await supabase
          .from('produtos')
          .select('*')
          .eq('ativo', true)
          .order('nome', { ascending: true });
      }

      if (res.error) {
        setLoadError(res.error.message || 'Não foi possível carregar os produtos.');
        return;
      }

      setLoadError(null);
      setProducts((res.data || []) as Produto[]);

      const vRes = await fetchTodasVariacoes(empresaId);
      if (!vRes.error && Array.isArray(vRes.data)) {
        const map: Record<string, ProdutoVariacao[]> = {};
        for (const v of vRes.data) {
          if (!v.produto_id || v.ativo === false) continue;
          if (!map[v.produto_id]) map[v.produto_id] = [];
          map[v.produto_id].push(v);
        }
        setVariacoesByProduct(map);
      }
    } catch (err: any) {
      setLoadError(err?.message || 'Erro ao carregar catálogo do PDV.');
    } finally {
      setLoadingProducts(false);
    }
  }, [empresaId]);

  useEffect(() => {
    void loadCatalog();
  }, [loadCatalog, refreshTrigger]);

  useEffect(() => {
    setLogoError(false);
  }, [empresa?.logo_url]);

  // Real-time RPC search only while client modal is open
  useEffect(() => {
    if (!clientModalOpen || clientModalTab !== 'buscar') {
      return;
    }
    const trimmed = clientQuery.trim();
    if (!isClientSearchTermValid(trimmed)) {
      setClientResults([]);
      setClientSearchError(null);
      setClientSearching(false);
      return;
    }

    let cancelled = false;
    setClientSearching(true);
    setClientSearchError(null);
    const timer = window.setTimeout(async () => {
      const res = await buscarClientesRpc({ empresaId, termo: trimmed });
      if (cancelled) return;
      if (!res.ok) {
        setClientResults([]);
        setClientSearchError(res.errorMessage || 'Erro ao buscar clientes.');
      } else {
        setClientSearchError(null);
        setClientResults(res.clients);
      }
      setClientSearching(false);
    }, 250);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
    };
  }, [clientModalOpen, clientModalTab, clientQuery, empresaId]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    return products.filter((p) => {
      if (catalogFilter === 'promocao' && !productHasAnyPromo(p)) return false;
      if (catalogFilter === 'estoque' && getProductAvailableStock(p, products) <= 0) {
        return false;
      }
      if (!q) return true;
      const varList = variacoesByProduct[p.id] || [];
      const matchesVar = varList.some(
        (v) =>
          (v.codigo_sku || '').toLowerCase().includes(q) ||
          (v.codigo_barras || '').toLowerCase().includes(q) ||
          (v.tamanho || '').toLowerCase().includes(q) ||
          (v.cor || '').toLowerCase().includes(q)
      );
      return (
        p.nome.toLowerCase().includes(q) ||
        (p.codigo_curto || '').toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q) ||
        matchesVar
      );
    });
  }, [products, variacoesByProduct, productSearch, catalogFilter]);

  const addProductToCart = (produto: Produto, variacao?: ProdutoVariacao | null) => {
    const key = variacao ? `${produto.id}::${variacao.id}` : produto.id;
    const baseUnitPrice =
      variacao?.preco_override != null && Number(variacao.preco_override) > 0
        ? Number(variacao.preco_override)
        : Number(produto.preco_venda) || 0;

    setCart((prev) => {
      const existing = prev.find((it) => it.key === key);
      if (existing) {
        return prev.map((it) =>
          it.key === key ? { ...it, quantidade: it.quantidade + 1 } : it
        );
      }
      return [
        ...prev,
        {
          key,
          produto,
          variacao: variacao || null,
          quantidade: 1,
          unitPrice: baseUnitPrice,
          manualDiscountMode: 'valor',
          manualDiscountValue: '',
          manualDiscountOpen: false,
        },
      ];
    });
    setLastSaleSummary(null);
    toast.success(
      `${produto.nome}${variacao?.tamanho ? ` (${variacao.tamanho})` : ''} adicionado!`,
      { duration: 1200 }
    );
  };

  const handleProductCardClick = (produto: Produto) => {
    const vars = variacoesByProduct[produto.id] || [];
    if (produto.usa_grade && vars.length > 0) {
      setVariationPickerProduct(produto);
      return;
    }
    addProductToCart(produto, null);
  };

  const updateCartItemQty = (key: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((it) =>
          it.key === key ? { ...it, quantidade: it.quantidade + delta } : it
        )
        .filter((it) => it.quantidade > 0)
    );
  };

  const removeCartItem = (key: string) => {
    setCart((prev) => prev.filter((it) => it.key !== key));
  };

  const updateCartItemField = (
    key: string,
    patch: Partial<
      Pick<PosCartItem, 'manualDiscountMode' | 'manualDiscountValue' | 'manualDiscountOpen'>
    >
  ) => {
    setCart((prev) =>
      prev.map((it) => (it.key === key ? { ...it, ...patch } : it))
    );
  };

  // Calculations for every line and totals
  const computedCart = useMemo(() => {
    const lines = cart.map((item) => {
      const auto = computeProductCartDiscount(
        item.produto,
        item.unitPrice,
        item.quantidade
      );
      const rawManual = Math.max(
        0,
        Number(String(item.manualDiscountValue || '').replace(',', '.')) || 0
      );
      const manualDiscount =
        rawManual <= 0
          ? 0
          : item.manualDiscountMode === 'percentual'
            ? roundMoney(auto.totalLiquidoAuto * (Math.min(100, rawManual) / 100))
            : Math.min(auto.totalLiquidoAuto, roundMoney(rawManual));

      const lineDiscountTotal = roundMoney(auto.descontoAuto + manualDiscount);
      const lineFinalTotal = Math.max(
        0,
        roundMoney(auto.subtotalBruto - lineDiscountTotal)
      );
      return {
        item,
        subtotalBruto: auto.subtotalBruto,
        descontoAuto: auto.descontoAuto,
        motivoAuto: auto.motivoAuto,
        manualDiscount,
        lineDiscountTotal,
        lineFinalTotal,
      };
    });

    const subtotalBruto = roundMoney(lines.reduce((s, l) => s + l.subtotalBruto, 0));
    const descontosItens = roundMoney(
      lines.reduce((s, l) => s + l.lineDiscountTotal, 0)
    );
    const afterItems = Math.max(0, roundMoney(subtotalBruto - descontosItens));

    const rawCartExtra = Math.max(
      0,
      Number(String(cartExtraDiscountValue || '').replace(',', '.')) || 0
    );
    const descontoExtraCarrinho =
      rawCartExtra <= 0
        ? 0
        : cartExtraDiscountMode === 'percentual'
          ? roundMoney(afterItems * (Math.min(100, rawCartExtra) / 100))
          : Math.min(afterItems, roundMoney(rawCartExtra));

    const totalDescontos = roundMoney(descontosItens + descontoExtraCarrinho);
    const valorProdutosLiquido = Math.max(
      0,
      roundMoney(subtotalBruto - totalDescontos)
    );
    const taxaEntrega =
      saleMode === 'entrega'
        ? Math.max(0, roundMoney(Number(deliveryFeeInput.replace(',', '.')) || 0))
        : 0;
    const totalFinal = roundMoney(valorProdutosLiquido + taxaEntrega);
    const totalUnits = cart.reduce((s, it) => s + it.quantidade, 0);

    return {
      lines,
      subtotalBruto,
      descontosItens,
      descontoExtraCarrinho,
      totalDescontos,
      valorProdutosLiquido,
      taxaEntrega,
      totalFinal,
      totalUnits,
    };
  }, [cart, cartExtraDiscountMode, cartExtraDiscountValue, saleMode, deliveryFeeInput]);

  const openVincularClienteModal = (initialTab: ClientModalTab = 'buscar') => {
    setClientModalTab(initialTab);
    setClientSearchError(null);
    setQcError(null);
    setClientModalOpen(true);
  };

  const handleCreateQuickClient = async (e: React.FormEvent) => {
    e.preventDefault();
    setQcError(null);
    const nome = qcNome.trim();
    const telefone = cleanPhoneDigits(qcTelefone);
    if (!nome) {
      setQcError('Informe o nome do cliente.');
      return;
    }

    setQcSaving(true);
    try {
      const payload: Record<string, any> = {
        nome,
        telefone: telefone || null,
        endereco: qcEndereco.trim() || null,
        numero: qcNumero.trim() || null,
        bairro: qcBairro.trim() || null,
        cidade: qcCidade.trim() || null,
        tipo_cliente: 'final',
        eh_revenda: false,
        taxa_entrega_padrao: 0,
        saldo_devedor: 0,
        vendedor_id: currentUser?.id || null,
        ...(empresaId ? { empresa_id: empresaId } : {}),
      };

      let res = await supabase.from('clientes').insert([payload]).select('*').single();
      if (res.error && isMissingColumnError(res.error)) {
        delete payload.eh_revenda;
        delete payload.empresa_id;
        res = await supabase.from('clientes').insert([payload]).select('*').single();
      }

      if (res.error || !res.data) {
        setQcError(res.error?.message || 'Não foi possível cadastrar o cliente.');
        return;
      }

      const created = res.data as Cliente;
      setSelectedClient(created);
      setClientQuery('');
      setQcNome('');
      setQcTelefone('');
      setQcEndereco('');
      setQcNumero('');
      setQcBairro('');
      setQcCidade('');
      closeClientModal();
      toast.success(`Cliente "${created.nome}" vinculado!`);
    } catch (err: any) {
      setQcError(err?.message || 'Erro ao cadastrar cliente.');
    } finally {
      setQcSaving(false);
    }
  };

  const handleFinalizeSale = async (targetStatus: 'entregue' | 'pendente') => {
    if (cart.length === 0) {
      toast.error('Adicione pelo menos 1 produto ao carrinho.');
      return;
    }

    // Cliente é 100% opcional: nunca bloqueia nem abre modal de cliente!
    setSubmitting(targetStatus);
    try {
      const payMeta =
        PAYMENT_OPTIONS.find((p) => p.id === paymentChoice) || PAYMENT_OPTIONS[0];
      const clienteNomeFinal = selectedClient?.nome || 'Consumidor Final / Balcão';
      const custoTotal = roundMoney(
        computedCart.lines.reduce(
          (sum, line) =>
            sum + (Number(line.item.produto.preco_custo) || 0) * line.item.quantidade,
          0
        )
      );
      const lucroEstimado = roundMoney(computedCart.valorProdutosLiquido - custoTotal);

      const obsParts: string[] = [
        targetStatus === 'entregue' ? 'Venda PDV (Na Hora)' : 'Pedido PDV (Entrega)',
        `Pagamento: ${payMeta.label}`,
      ];
      if (computedCart.totalDescontos > 0) {
        obsParts.push(`Desconto total: -${formatBRL(computedCart.totalDescontos)}`);
      }
      if (computedCart.descontoExtraCarrinho > 0) {
        obsParts.push(
          `Desc. extra carrinho: -${formatBRL(computedCart.descontoExtraCarrinho)}`
        );
      }
      for (const line of computedCart.lines) {
        if (line.motivoAuto && line.descontoAuto > 0) {
          obsParts.push(
            `${line.item.produto.nome}: ${line.motivoAuto} (-${formatBRL(line.descontoAuto)})`
          );
        }
        if (line.manualDiscount > 0) {
          obsParts.push(
            `${line.item.produto.nome}: desc. manual (-${formatBRL(line.manualDiscount)})`
          );
        }
      }
      if (observacaoVenda.trim()) {
        obsParts.push(observacaoVenda.trim());
      }

      const hoje = getHojeLocalISO();
      const orderPayload: Record<string, any> = {
        cliente_id: selectedClient?.id || null,
        cliente_nome: clienteNomeFinal,
        vendedor_id: currentUser?.id || null,
        vendedor_nome: currentUser?.nome || null,
        status: targetStatus,
        origem: 'painel',
        forma_pagamento: payMeta.dbMethod,
        status_pagamento: targetStatus === 'entregue' ? 'pago' : 'aguardando',
        valor_produtos: computedCart.valorProdutosLiquido,
        taxa_entrega: computedCart.taxaEntrega,
        valor_total: computedCart.totalFinal,
        custo_total_produtos: custoTotal,
        lucro_estimado: lucroEstimado,
        data_entrega: hoje,
        ...(targetStatus === 'entregue' ? { entregue_em: new Date().toISOString() } : {}),
        observacoes: obsParts.join(' • '),
        ...(empresaId ? { empresa_id: empresaId } : {}),
      };

      let orderRes = await supabase
        .from('pedidos')
        .insert([orderPayload])
        .select('id')
        .single();

      if (orderRes.error && isMissingColumnError(orderRes.error)) {
        delete orderPayload.origem;
        delete orderPayload.empresa_id;
        delete orderPayload.entregue_em;
        orderRes = await supabase
          .from('pedidos')
          .insert([orderPayload])
          .select('id')
          .single();
      }

      if (orderRes.error || !orderRes.data?.id) {
        toast.error(orderRes.error?.message || 'Erro ao registrar a venda.');
        return;
      }

      const pedidoId = String(orderRes.data.id);

      const itemRows = computedCart.lines.map((line) => {
        const effUnit =
          line.item.quantidade > 0
            ? roundMoney(line.lineFinalTotal / line.item.quantidade)
            : line.item.unitPrice;
        const varLabel = [line.item.variacao?.tamanho, line.item.variacao?.cor]
          .filter(Boolean)
          .join(' / ');
        const fullName = varLabel
          ? `${line.item.produto.nome} (${varLabel})`
          : line.item.produto.nome;
        return {
          pedido_id: pedidoId,
          produto_id: line.item.produto.id,
          produto_nome: fullName,
          quantidade: line.item.quantidade,
          preco_unitario_venda: effUnit,
          preco_unitario_custo: Number(line.item.produto.preco_custo) || 0,
          ...(line.item.variacao?.id ? { variacao_id: line.item.variacao.id } : {}),
          ...(line.item.variacao?.codigo_sku
            ? { codigo_sku: line.item.variacao.codigo_sku }
            : {}),
        };
      });

      let itemsRes = await supabase.from('pedido_itens').insert(itemRows);
      if (itemsRes.error && isMissingColumnError(itemsRes.error)) {
        const stripped = itemRows.map(
          ({ variacao_id, codigo_sku, ...rest }: any) => rest
        );
        itemsRes = await supabase.from('pedido_itens').insert(stripped);
      }

      if (itemsRes.error) {
        toast.error(itemsRes.error.message || 'Venda criada, mas erro ao gravar itens.');
        return;
      }

      if (targetStatus === 'entregue') {
        for (const line of computedCart.lines) {
          if (line.item.variacao?.id) {
            const nextVarQty = Math.max(
              0,
              (Number(line.item.variacao.estoque_qtd) || 0) - line.item.quantidade
            );
            await supabase
              .from('produto_variacoes')
              .update({ estoque_qtd: nextVarQty })
              .eq('id', line.item.variacao.id);
          }
        }
      }

      setLastSaleSummary({
        status: targetStatus,
        total: computedCart.totalFinal,
        descontoTotal: computedCart.totalDescontos,
        clienteNome: clienteNomeFinal,
        paymentLabel: payMeta.label,
      });

      toast.success(
        targetStatus === 'entregue'
          ? `Venda concluída — ${formatBRL(computedCart.totalFinal)}!`
          : `Pedido enviado para Pedidos — ${formatBRL(computedCart.totalFinal)}!`
      );

      setCart([]);
      setCartExtraDiscountValue('');
      setDeliveryFeeInput('');
      setObservacaoVenda('');
      setSelectedClient(null);
      setClientQuery('');
      setMobileTab('produtos');
      onOrderCreated?.();
      void loadCatalog();
    } catch (err: any) {
      toast.error(err?.message || 'Erro inesperado ao finalizar venda.');
    } finally {
      setSubmitting(null);
    }
  };

  return (
    <div className="min-h-screen w-full flex flex-col bg-canvas text-ink">
      {/* Cabeçalho Tela Cheia do PDV: Voltar + Logo/Nome da Loja + Cliente (opcional) + Balcão/Entrega */}
      <header className="sticky top-0 z-20 bg-surface border-b border-border px-3 sm:px-5 h-16 flex items-center justify-between gap-2 sm:gap-4 shrink-0">
        <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="h-9 px-2.5 sm:px-3 rounded-xl border border-border bg-surface-2 hover:bg-surface text-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar</span>
          </button>

          {empresa?.logo_url && !logoError ? (
            <img
              src={empresa.logo_url}
              alt={empresa.nome || 'Logo da loja'}
              onError={() => setLogoError(true)}
              className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl object-cover border border-border bg-white shrink-0"
            />
          ) : (
            <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-xl gema-gradient text-white flex items-center justify-center shrink-0">
              <Store className="w-5 h-5" />
            </div>
          )}

          <div className="min-w-0">
            <p className="text-[10px] font-bold uppercase tracking-wider text-primary leading-none hidden sm:block">
              Painel de Vendas · PDV
            </p>
            <h1 className="font-display text-sm sm:text-base font-extrabold text-ink truncate">
              {empresa?.nome || 'Minha Loja'}
            </h1>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          {/* Seletor discreto de cliente (opcional) */}
          {selectedClient ? (
            <div className="inline-flex items-center gap-1 h-9 pl-2.5 pr-1 rounded-xl bg-emerald-500/12 border border-emerald-500/35 text-xs font-bold text-emerald-800 dark:text-emerald-200 max-w-[190px]">
              <button
                type="button"
                onClick={() => openVincularClienteModal('buscar')}
                className="inline-flex items-center gap-1 min-w-0 cursor-pointer"
                title="Trocar cliente vinculado"
              >
                <UserCheck className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">{selectedClient.nome}</span>
              </button>
              <button
                type="button"
                onClick={() => setSelectedClient(null)}
                aria-label="Voltar para Consumidor Final"
                title="Voltar para Consumidor Final / Balcão"
                className="w-6 h-6 rounded-lg hover:bg-emerald-500/20 inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => openVincularClienteModal('buscar')}
              className="h-9 px-2.5 sm:px-3 rounded-xl border border-border bg-surface-2 hover:border-primary text-ink text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
              title="Cliente opcional — por padrão a venda sai como Consumidor Final / Balcão"
            >
              <UserPlus className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="hidden sm:inline">Vincular cliente</span>
              <span className="sm:hidden">Cliente</span>
            </button>
          )}

          {/* Alternador Balcão vs Entrega */}
          <div className="hidden md:inline-flex items-center p-1 rounded-xl bg-surface-2 border border-border gap-1">
            <button
              type="button"
              onClick={() => setSaleMode('balcao')}
              className={`h-7 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                saleMode === 'balcao'
                  ? 'bg-surface text-ink shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <Store className="w-3.5 h-3.5" />
              <span>Balcão</span>
            </button>
            <button
              type="button"
              onClick={() => setSaleMode('entrega')}
              className={`h-7 px-2.5 rounded-lg text-xs font-bold inline-flex items-center gap-1 cursor-pointer transition-colors ${
                saleMode === 'entrega'
                  ? 'bg-surface text-primary shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              <Truck className="w-3.5 h-3.5" />
              <span>Entrega</span>
            </button>
          </div>
        </div>
      </header>

      {/* Banner de confirmação rápida da última venda */}
      {lastSaleSummary && (
        <div className="px-3 sm:px-5 pt-2.5 shrink-0">
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-50 dark:bg-emerald-950/35 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-xs text-emerald-900 dark:text-emerald-100">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span>
                {lastSaleSummary.status === 'entregue'
                  ? 'Venda na hora concluída'
                  : 'Pedido enviado para Pedidos'}{' '}
                · <strong>{lastSaleSummary.clienteNome}</strong> ·{' '}
                <strong className="font-mono-num">{formatBRL(lastSaleSummary.total)}</strong>{' '}
                ({lastSaleSummary.paymentLabel})
                {lastSaleSummary.descontoTotal > 0 && (
                  <span className="ml-1.5 text-emerald-700 dark:text-emerald-300 font-semibold">
                    · Desc.: -{formatBRL(lastSaleSummary.descontoTotal)}
                  </span>
                )}
              </span>
            </div>
            <div className="flex items-center gap-2">
              {lastSaleSummary.status === 'pendente' && onNavigateToOrders && (
                <button
                  type="button"
                  onClick={onNavigateToOrders}
                  className="text-xs font-bold text-emerald-700 dark:text-emerald-300 underline cursor-pointer"
                >
                  Ver em Pedidos
                </button>
              )}
              <button
                type="button"
                onClick={() => setLastSaleSummary(null)}
                aria-label="Fechar aviso"
                className="w-6 h-6 rounded-md text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15 inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Abas Mobile: Produtos / Carrinho + Toggle Balcão/Entrega */}
      <div className="lg:hidden px-3 pt-2.5 space-y-2 shrink-0">
        <div className="grid grid-cols-2 p-1 bg-surface border border-border rounded-xl gap-1">
          <button
            type="button"
            onClick={() => setMobileTab('produtos')}
            className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileTab === 'produtos'
                ? 'gema-gradient text-white shadow-xs'
                : 'text-muted'
            }`}
          >
            <Package className="w-3.5 h-3.5" />
            <span>Produtos</span>
          </button>
          <button
            type="button"
            onClick={() => setMobileTab('carrinho')}
            className={`h-9 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
              mobileTab === 'carrinho'
                ? 'gema-gradient text-white shadow-xs'
                : 'text-muted'
            }`}
          >
            <ShoppingCart className="w-3.5 h-3.5" />
            <span>Carrinho ({computedCart.totalUnits})</span>
          </button>
        </div>
      </div>

      {/* Área Principal Split-Screen em 100% da tela útil */}
      <div className="flex-1 w-full grid grid-cols-1 lg:grid-cols-12 min-h-0">
        {/* COLUNA PRINCIPAL: Busca + Cards de Produtos */}
        <section
          className={`lg:col-span-7 xl:col-span-8 p-3 sm:p-5 space-y-3 pb-24 lg:pb-6 overflow-y-auto ${
            mobileTab === 'carrinho' ? 'hidden lg:block' : 'block'
          }`}
        >
          <div className="bg-surface border border-border rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center gap-2.5">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                placeholder="Buscar produto por nome, código curto ou SKU..."
                className="w-full h-10 pl-9 pr-8 bg-surface-2 border border-border rounded-xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
              />
              {productSearch && (
                <button
                  type="button"
                  onClick={() => setProductSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
                  aria-label="Limpar busca de produto"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            <div className="flex items-center gap-1.5 overflow-x-auto shrink-0">
              {(
                [
                  { id: 'todos', label: 'Todos' },
                  { id: 'promocao', label: 'Com Promoção' },
                  { id: 'estoque', label: 'Em Estoque' },
                ] as Array<{ id: CatalogFilter; label: string }>
              ).map((f) => (
                <button
                  key={f.id}
                  type="button"
                  onClick={() => setCatalogFilter(f.id)}
                  className={`h-8 px-3 rounded-lg text-[11px] font-bold cursor-pointer shrink-0 transition-colors ${
                    catalogFilter === f.id
                      ? 'gema-gradient text-white shadow-xs'
                      : 'bg-surface-2 text-muted hover:text-ink border border-border'
                  }`}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          {loadError && (
            <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
              {loadError}
            </div>
          )}

          {loadingProducts ? (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-3">
              {[1, 2, 3, 4, 5, 6, 7, 8].map((n) => (
                <div
                  key={n}
                  className="h-48 rounded-2xl bg-surface border border-border animate-pulse"
                />
              ))}
            </div>
          ) : filteredProducts.length === 0 ? (
            <div className="bg-surface border border-border rounded-2xl p-10 text-center space-y-1">
              <Package className="w-8 h-8 text-muted mx-auto" />
              <p className="text-sm font-bold text-ink">Nenhum produto encontrado</p>
              <p className="text-xs text-muted">
                Tente outro termo de busca ou altere o filtro acima.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-4 gap-2.5 sm:gap-3">
              {filteredProducts.map((p) => {
                const stock = getProductAvailableStock(p, products);
                const promoBadge = getProductPromoBadgeLabel(p);
                const basePrice = Number(p.preco_venda) || 0;
                const promoPrice =
                  p.preco_promocional != null &&
                  Number(p.preco_promocional) > 0 &&
                  Number(p.preco_promocional) < basePrice
                    ? Number(p.preco_promocional)
                    : null;
                const hasVars =
                  Boolean(p.usa_grade) && (variacoesByProduct[p.id]?.length || 0) > 0;
                const cartQty = cart
                  .filter((it) => it.produto.id === p.id)
                  .reduce((s, it) => s + it.quantidade, 0);

                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => handleProductCardClick(p)}
                    className={`group text-left bg-surface border rounded-2xl p-2.5 flex flex-col gap-2 cursor-pointer transition-all hover:border-primary hover:shadow-sm ${
                      cartQty > 0
                        ? 'border-primary ring-1 ring-primary/25'
                        : 'border-border'
                    }`}
                  >
                    <div className="relative w-full aspect-[4/3] rounded-xl overflow-hidden bg-surface-2 border border-border/60 flex items-center justify-center">
                      {p.imagem_url && !imgErrors[p.id] ? (
                        <img
                          src={p.imagem_url}
                          alt={p.nome}
                          onError={() =>
                            setImgErrors((prev) => ({ ...prev, [p.id]: true }))
                          }
                          className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-200"
                        />
                      ) : (
                        <ShoppingBag className="w-7 h-7 text-muted/40" />
                      )}

                      {cartQty > 0 && (
                        <span className="absolute top-1.5 right-1.5 min-w-[22px] h-[22px] px-1.5 rounded-full bg-primary text-white text-[11px] font-extrabold font-mono-num inline-flex items-center justify-center shadow-sm">
                          {cartQty}
                        </span>
                      )}

                      {p.codigo_curto && (
                        <span className="absolute top-1.5 left-1.5 px-1.5 py-0.5 rounded bg-black/65 text-white text-[10px] font-mono-num font-bold">
                          {p.codigo_curto}
                        </span>
                      )}
                    </div>

                    <div className="flex-1 flex flex-col gap-1 min-w-0">
                      <h3 className="text-xs font-bold text-ink leading-snug line-clamp-2">
                        {p.nome}
                      </h3>
                      {p.variacao && (
                        <p className="text-[10px] text-muted truncate">{p.variacao}</p>
                      )}
                      {promoBadge && (
                        <span className="self-start inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                          <Tag className="w-2.5 h-2.5" />
                          {promoBadge}
                        </span>
                      )}
                    </div>

                    <div className="flex items-end justify-between gap-1 pt-1 border-t border-border/60">
                      <div className="min-w-0">
                        {promoPrice !== null ? (
                          <div className="leading-tight">
                            <span className="block text-[10px] font-mono-num text-muted line-through">
                              {formatBRL(basePrice)}
                            </span>
                            <span className="text-sm font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
                              {formatBRL(promoPrice)}
                            </span>
                          </div>
                        ) : (
                          <span className="text-sm font-extrabold font-mono-num text-ink">
                            {formatBRL(basePrice)}
                          </span>
                        )}
                      </div>
                      <span
                        className={`text-[10px] font-mono-num font-bold shrink-0 ${
                          stock <= 0
                            ? 'text-rose-600'
                            : stock <= 5
                              ? 'text-amber-600'
                              : 'text-muted'
                        }`}
                      >
                        {hasVars ? 'Grade' : `${stock} un`}
                      </span>
                    </div>
                  </button>
                );
              })}
            </div>
          )}
        </section>

        {/* COLUNA LATERAL: Carrinho, Subtotal, Descontos e Botões Finais */}
        <aside
          className={`lg:col-span-5 xl:col-span-4 bg-surface lg:border-l border-border flex flex-col justify-between p-3.5 sm:p-5 gap-3 lg:sticky lg:top-16 lg:h-[calc(100vh-4rem)] lg:overflow-y-auto ${
            mobileTab === 'produtos' ? 'hidden lg:flex' : 'flex'
          }`}
        >
          <div className="space-y-3 flex-1 min-h-0 flex flex-col">
            {/* Resumo discreto do cliente atual (sempre opcional) */}
            <div className="rounded-xl bg-surface-2 border border-border px-3 py-2 flex items-center justify-between gap-2 shrink-0">
              <div className="min-w-0">
                <p className="text-[10px] uppercase font-bold tracking-wider text-muted">
                  Cliente da venda
                </p>
                <p className="text-xs font-extrabold text-ink truncate">
                  {selectedClient?.nome || 'Consumidor Final / Balcão'}
                </p>
                {selectedClient?.telefone && (
                  <p className="text-[10px] font-mono-num text-muted">
                    {formatClientPhoneShort(selectedClient.telefone)}
                  </p>
                )}
              </div>
              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={() => openVincularClienteModal('buscar')}
                  className="h-7 px-2.5 rounded-lg border border-border bg-surface hover:border-primary text-[11px] font-bold text-ink cursor-pointer"
                >
                  {selectedClient ? 'Trocar' : 'Vincular'}
                </button>
                {selectedClient && (
                  <button
                    type="button"
                    onClick={() => setSelectedClient(null)}
                    aria-label="Remover cliente"
                    className="w-7 h-7 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </div>

            {/* Alternador Balcão / Entrega no mobile dentro do carrinho */}
            <div className="grid grid-cols-2 md:hidden p-1 rounded-xl bg-surface-2 border border-border gap-1 shrink-0">
              <button
                type="button"
                onClick={() => setSaleMode('balcao')}
                className={`h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                  saleMode === 'balcao'
                    ? 'bg-surface text-ink shadow-xs'
                    : 'text-muted'
                }`}
              >
                <Store className="w-3.5 h-3.5" />
                Balcão
              </button>
              <button
                type="button"
                onClick={() => setSaleMode('entrega')}
                className={`h-8 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer ${
                  saleMode === 'entrega'
                    ? 'bg-surface text-primary shadow-xs'
                    : 'text-muted'
                }`}
              >
                <Truck className="w-3.5 h-3.5" />
                Entrega
              </button>
            </div>

            {/* Lista de Itens */}
            <div className="flex items-center justify-between shrink-0">
              <span className="text-xs font-bold text-ink">
                Carrinho ({computedCart.totalUnits}{' '}
                {computedCart.totalUnits === 1 ? 'item' : 'itens'})
              </span>
              {cart.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setCart([]);
                    setCartExtraDiscountValue('');
                  }}
                  className="text-[11px] font-semibold text-rose-600 hover:underline cursor-pointer"
                >
                  Limpar
                </button>
              )}
            </div>

            {computedCart.lines.length === 0 ? (
              <div className="flex-1 min-h-[120px] rounded-xl border border-dashed border-border flex flex-col items-center justify-center p-6 text-center gap-1.5">
                <ShoppingCart className="w-6 h-6 text-muted/60" />
                <p className="text-xs font-semibold text-muted">
                  Toque em um produto à esquerda para iniciar a venda
                </p>
              </div>
            ) : (
              <div className="flex-1 min-h-0 overflow-y-auto space-y-2 pr-0.5">
                {computedCart.lines.map((line) => {
                  const { item } = line;
                  const descParts = [
                    item.produto.variacao,
                    item.variacao?.tamanho ? `Tam: ${item.variacao.tamanho}` : null,
                    item.variacao?.cor ? `Cor: ${item.variacao.cor}` : null,
                  ].filter(Boolean);
                  const hasAnyLineDiscount = line.lineDiscountTotal > 0;

                  return (
                    <div
                      key={item.key}
                      className="rounded-xl bg-surface-2 border border-border p-2.5 space-y-1.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-ink leading-snug">
                            {item.produto.nome}
                          </p>
                          {descParts.length > 0 && (
                            <p className="text-[10px] text-muted truncate">
                              {descParts.join(' · ')}
                            </p>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => removeCartItem(item.key)}
                          className="text-muted hover:text-rose-600 cursor-pointer shrink-0"
                          aria-label="Remover item"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>

                      <div className="flex items-center justify-between gap-2">
                        <div className="inline-flex items-center rounded-lg border border-border bg-surface">
                          <button
                            type="button"
                            onClick={() => updateCartItemQty(item.key, -1)}
                            className="w-7 h-7 inline-flex items-center justify-center text-ink hover:bg-surface-2 rounded-l-lg cursor-pointer"
                            aria-label="Diminuir quantidade"
                          >
                            <Minus className="w-3 h-3" />
                          </button>
                          <span className="w-7 text-center text-xs font-mono-num font-bold text-ink">
                            {item.quantidade}
                          </span>
                          <button
                            type="button"
                            onClick={() => updateCartItemQty(item.key, 1)}
                            className="w-7 h-7 inline-flex items-center justify-center text-ink hover:bg-surface-2 rounded-r-lg cursor-pointer"
                            aria-label="Aumentar quantidade"
                          >
                            <Plus className="w-3 h-3" />
                          </button>
                        </div>

                        <div className="text-right font-mono-num">
                          <div className="text-[10px] text-muted">
                            {hasAnyLineDiscount ? (
                              <span className="line-through mr-1">
                                {formatBRL(item.unitPrice)}
                              </span>
                            ) : (
                              <span>{formatBRL(item.unitPrice)}/un</span>
                            )}
                          </div>
                          <span className="text-xs font-extrabold text-ink">
                            {formatBRL(line.lineFinalTotal)}
                          </span>
                        </div>
                      </div>

                      {line.descontoAuto > 0 && line.motivoAuto && (
                        <p className="text-[10px] font-bold text-emerald-700 dark:text-emerald-300 bg-emerald-500/10 rounded-md px-2 py-1">
                          {line.motivoAuto} — -{formatBRL(line.descontoAuto)}
                        </p>
                      )}

                      <div className="flex items-center justify-between gap-2 pt-0.5">
                        <button
                          type="button"
                          onClick={() =>
                            updateCartItemField(item.key, {
                              manualDiscountOpen: !item.manualDiscountOpen,
                            })
                          }
                          className="text-[10px] font-semibold text-primary hover:underline cursor-pointer inline-flex items-center gap-1"
                        >
                          <Percent className="w-2.5 h-2.5" />
                          {item.manualDiscountOpen
                            ? 'Ocultar desconto extra'
                            : line.manualDiscount > 0
                              ? `Desc. extra: -${formatBRL(line.manualDiscount)}`
                              : 'Desconto extra no item'}
                        </button>
                      </div>

                      {item.manualDiscountOpen && (
                        <div className="flex items-center gap-1.5 pt-1">
                          <select
                            value={item.manualDiscountMode}
                            onChange={(e) =>
                              updateCartItemField(item.key, {
                                manualDiscountMode: e.target.value as ManualDiscountMode,
                              })
                            }
                            className="h-7 px-1.5 rounded-md bg-surface border border-border text-[10px] font-bold text-ink"
                          >
                            <option value="valor">R$</option>
                            <option value="percentual">%</option>
                          </select>
                          <input
                            type="number"
                            min="0"
                            step="0.5"
                            value={item.manualDiscountValue}
                            onChange={(e) =>
                              updateCartItemField(item.key, {
                                manualDiscountValue: e.target.value,
                              })
                            }
                            placeholder="0,00"
                            className="flex-1 h-7 px-2 rounded-md bg-surface border border-border text-xs font-mono-num text-ink outline-none focus:border-primary"
                          />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Rodapé fixo do carrinho */}
          <div className="space-y-2.5 pt-3 border-t border-border shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[11px] font-semibold text-muted shrink-0">
                Desc. extra total:
              </span>
              <select
                value={cartExtraDiscountMode}
                onChange={(e) =>
                  setCartExtraDiscountMode(e.target.value as ManualDiscountMode)
                }
                className="h-8 px-1.5 rounded-lg bg-surface-2 border border-border text-[11px] font-bold text-ink"
              >
                <option value="valor">R$</option>
                <option value="percentual">%</option>
              </select>
              <input
                type="number"
                min="0"
                step="0.5"
                value={cartExtraDiscountValue}
                onChange={(e) => setCartExtraDiscountValue(e.target.value)}
                placeholder="0,00"
                className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>

            {saleMode === 'entrega' && (
              <div className="flex items-center gap-2">
                <span className="text-[11px] font-semibold text-muted shrink-0">
                  Taxa de entrega (R$):
                </span>
                <input
                  type="number"
                  min="0"
                  step="0.5"
                  value={deliveryFeeInput}
                  onChange={(e) => setDeliveryFeeInput(e.target.value)}
                  placeholder="0,00"
                  className="flex-1 min-w-0 h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            )}

            <div className="grid grid-cols-2 gap-1.5">
              {PAYMENT_OPTIONS.map((opt) => {
                const Icon = opt.icon;
                const active = paymentChoice === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaymentChoice(opt.id)}
                    className={`h-8 px-2 rounded-lg border text-[11px] font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-colors ${
                      active
                        ? 'gema-gradient text-white border-transparent shadow-xs'
                        : 'bg-surface-2 text-ink border-border hover:border-primary'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{opt.label}</span>
                  </button>
                );
              })}
            </div>

            <input
              type="text"
              value={observacaoVenda}
              onChange={(e) => setObservacaoVenda(e.target.value)}
              placeholder="Observação rápida (opcional)..."
              className="w-full h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-xs text-ink placeholder:text-muted/70 outline-none focus:border-primary"
            />

            <div className="rounded-xl bg-surface-2 border border-border p-3 space-y-1 text-xs">
              <div className="flex items-center justify-between text-muted">
                <span>Subtotal (preço cheio)</span>
                <span className="font-mono-num font-semibold text-ink">
                  {formatBRL(computedCart.subtotalBruto)}
                </span>
              </div>
              <div className="flex items-center justify-between">
                <span className="font-semibold text-emerald-700 dark:text-emerald-300">
                  Total de descontos
                </span>
                <span className="font-mono-num font-bold text-emerald-700 dark:text-emerald-300">
                  {computedCart.totalDescontos > 0
                    ? `-${formatBRL(computedCart.totalDescontos)}`
                    : formatBRL(0)}
                </span>
              </div>
              {saleMode === 'entrega' && (
                <div className="flex items-center justify-between text-muted">
                  <span>Taxa de entrega</span>
                  <span className="font-mono-num font-semibold text-ink">
                    {formatBRL(computedCart.taxaEntrega)}
                  </span>
                </div>
              )}
              <div className="pt-1.5 border-t border-border flex items-center justify-between">
                <span className="text-sm font-extrabold text-ink">
                  Total final a pagar
                </span>
                <span className="text-lg font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
                  {formatBRL(computedCart.totalFinal)}
                </span>
              </div>
            </div>

            <div className="space-y-1.5">
              <button
                type="button"
                disabled={cart.length === 0 || submitting !== null}
                onClick={() => void handleFinalizeSale('entregue')}
                className="w-full h-11 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-sm font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer shadow-sm transition-colors"
              >
                <CheckCircle2 className="w-4 h-4" />
                <span>
                  {submitting === 'entregue'
                    ? 'Finalizando venda...'
                    : 'Venda na Hora (Entregue)'}
                </span>
              </button>
              <button
                type="button"
                disabled={cart.length === 0 || submitting !== null}
                onClick={() => void handleFinalizeSale('pendente')}
                className="w-full h-10 rounded-xl border border-primary/40 bg-primary/10 hover:bg-primary/20 disabled:opacity-50 text-primary text-xs font-extrabold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors"
              >
                <Send className="w-3.5 h-3.5" />
                <span>
                  {submitting === 'pendente'
                    ? 'Enviando...'
                    : 'Enviar para Pedidos'}
                </span>
              </button>
            </div>
          </div>
        </aside>
      </div>

      {/* Barra inferior rápida no mobile quando há itens */}
      {mobileTab === 'produtos' && computedCart.totalUnits > 0 && (
        <div className="lg:hidden fixed bottom-4 left-3 right-3 z-20">
          <button
            type="button"
            onClick={() => setMobileTab('carrinho')}
            className="w-full h-12 px-4 rounded-2xl gema-gradient text-white shadow-lg flex items-center justify-between text-xs font-extrabold cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ShoppingCart className="w-4 h-4" />
              Ver Carrinho ({computedCart.totalUnits})
            </span>
            <span className="font-mono-num text-sm">
              {formatBRL(computedCart.totalFinal)}
            </span>
          </button>
        </div>
      )}

      {/* Modal leve opcional: Vincular cliente (fecha imediatamente com X, Cancelar, ESC ou clique fora) */}
      {clientModalOpen && (
        <div
          className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Vincular cliente"
          onClick={(e) => {
            if (e.target === e.currentTarget) closeClientModal();
          }}
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[88vh]">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-surface-2/60">
              <div>
                <h2 className="text-sm font-extrabold text-ink">
                  Vincular cliente (opcional)
                </h2>
                <p className="text-[11px] text-muted">
                  Você pode vender normalmente sem cliente como Consumidor Final.
                </p>
              </div>
              <button
                type="button"
                onClick={closeClientModal}
                aria-label="Fechar"
                className="w-8 h-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="px-4 pt-3 flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setClientModalTab('buscar')}
                className={`flex-1 h-9 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  clientModalTab === 'buscar'
                    ? 'gema-gradient text-white'
                    : 'bg-surface-2 text-muted hover:text-ink border border-border'
                }`}
              >
                Buscar existente
              </button>
              <button
                type="button"
                onClick={() => setClientModalTab('novo')}
                className={`flex-1 h-9 rounded-lg text-xs font-bold cursor-pointer transition-colors ${
                  clientModalTab === 'novo'
                    ? 'gema-gradient text-white'
                    : 'bg-surface-2 text-muted hover:text-ink border border-border'
                }`}
              >
                + Novo cliente rápido
              </button>
            </div>

            <div className="p-4 overflow-y-auto space-y-3">
              {clientModalTab === 'buscar' ? (
                <>
                  <div className="relative">
                    <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="text"
                      autoFocus
                      value={clientQuery}
                      onChange={(e) => {
                        setClientQuery(e.target.value);
                        setClientSearchError(null);
                      }}
                      placeholder="Buscar por nome ou dígitos do WhatsApp (ex.: 5829)"
                      className="w-full h-10 pl-9 pr-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  {clientSearchError ? (
                    <div className="p-3 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      Erro ao buscar clientes: {clientSearchError}
                    </div>
                  ) : clientSearching ? (
                    <p className="text-xs text-muted text-center py-4">Buscando...</p>
                  ) : !isClientSearchTermValid(clientQuery) ? (
                    <p className="text-xs text-muted text-center py-4">
                      Digite pelo menos 2 letras ou 2 dígitos do WhatsApp.
                    </p>
                  ) : clientResults.length > 0 ? (
                    <ul className="divide-y divide-border rounded-xl border border-border overflow-hidden">
                      {clientResults.slice(0, 15).map((c) => (
                        <li key={c.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedClient(c);
                              setClientQuery('');
                              closeClientModal();
                              toast.success(`Cliente "${c.nome}" vinculado!`);
                            }}
                            className="w-full text-left px-3 py-2.5 bg-surface hover:bg-surface-2 cursor-pointer space-y-0.5"
                          >
                            <p className="text-xs font-bold text-ink truncate">{c.nome}</p>
                            <p className="text-[11px] text-muted truncate">
                              {c.telefone ? formatClientPhoneShort(c.telefone) : 'Sem fone'}
                              {formatFullAddressLine(c as any)
                                ? ` · ${formatFullAddressLine(c as any)}`
                                : ''}
                            </p>
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <div className="text-center py-4 space-y-2">
                      <p className="text-xs text-muted">Nenhum cliente encontrado.</p>
                      <button
                        type="button"
                        onClick={() => {
                          const raw = clientQuery.trim();
                          const digits = cleanPhoneDigits(raw);
                          if (digits.length >= 2 && !/[a-zA-ZÀ-ÿ]/.test(raw)) {
                            setQcTelefone(digits);
                            setQcNome('');
                          } else {
                            setQcNome(raw);
                            setQcTelefone('');
                          }
                          setClientModalTab('novo');
                        }}
                        className="h-8 px-3 rounded-lg bg-primary text-white text-xs font-bold cursor-pointer"
                      >
                        + Cadastrar rápido
                      </button>
                    </div>
                  )}

                  <div className="flex items-center gap-2 pt-1">
                    {selectedClient && (
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedClient(null);
                          closeClientModal();
                        }}
                        className="h-9 px-3 rounded-xl border border-border bg-surface-2 text-xs font-bold text-ink cursor-pointer"
                      >
                        Usar Consumidor Final
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={closeClientModal}
                      className="flex-1 h-9 px-3 rounded-xl border border-border bg-surface text-xs font-bold text-muted hover:text-ink cursor-pointer"
                    >
                      Cancelar
                    </button>
                  </div>
                </>
              ) : (
                <form onSubmit={handleCreateQuickClient} className="space-y-3">
                  {qcError && (
                    <div className="p-2.5 rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 text-xs font-semibold text-rose-700 dark:text-rose-300">
                      {qcError}
                    </div>
                  )}

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-muted">
                      Nome *
                    </label>
                    <input
                      type="text"
                      required
                      value={qcNome}
                      onChange={(e) => setQcNome(e.target.value)}
                      placeholder="Nome completo"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-[11px] font-bold text-muted">
                      WhatsApp <span className="font-normal">(opcional)</span>
                    </label>
                    <input
                      type="tel"
                      value={qcTelefone}
                      onChange={(e) => setQcTelefone(e.target.value)}
                      placeholder="(41) 99999-9999"
                      className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="grid grid-cols-12 gap-2">
                    <div className="col-span-8 space-y-1">
                      <label className="block text-[11px] font-bold text-muted">
                        Rua <span className="font-normal">(opcional)</span>
                      </label>
                      <input
                        type="text"
                        value={qcEndereco}
                        onChange={(e) => setQcEndereco(e.target.value)}
                        placeholder="Endereço"
                        className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                    <div className="col-span-4 space-y-1">
                      <label className="block text-[11px] font-bold text-muted">Nº</label>
                      <input
                        type="text"
                        value={qcNumero}
                        onChange={(e) => setQcNumero(e.target.value)}
                        placeholder="S/N"
                        className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-2">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-muted">
                        Bairro
                      </label>
                      <input
                        type="text"
                        value={qcBairro}
                        onChange={(e) => setQcBairro(e.target.value)}
                        placeholder="Bairro"
                        className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-bold text-muted">
                        Cidade
                      </label>
                      <input
                        type="text"
                        value={qcCidade}
                        onChange={(e) => setQcCidade(e.target.value)}
                        placeholder="Cidade"
                        className="w-full h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div className="flex items-center gap-2 pt-1">
                    <button
                      type="button"
                      onClick={closeClientModal}
                      className="flex-1 h-10 rounded-xl border border-border bg-surface text-xs font-bold text-muted hover:text-ink cursor-pointer"
                    >
                      Cancelar
                    </button>
                    <button
                      type="submit"
                      disabled={qcSaving}
                      className="flex-[2] h-10 rounded-xl gema-gradient text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                    >
                      {qcSaving ? 'Salvando...' : 'Salvar e vincular'}
                    </button>
                  </div>
                </form>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Modal leve: Escolher Variação (Grade) */}
      {variationPickerProduct && (
        <div
          className="fixed inset-0 z-40 bg-black/45 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Escolher variação"
          onClick={(e) => {
            if (e.target === e.currentTarget) setVariationPickerProduct(null);
          }}
        >
          <div className="w-full max-w-md bg-surface border border-border rounded-2xl shadow-2xl overflow-hidden">
            <div className="px-4 py-3 border-b border-border flex items-center justify-between gap-2 bg-surface-2/60">
              <div className="min-w-0">
                <h2 className="text-sm font-extrabold text-ink truncate">
                  {variationPickerProduct.nome}
                </h2>
                <p className="text-[11px] text-muted">
                  Selecione o tamanho / cor para adicionar
                </p>
              </div>
              <button
                type="button"
                onClick={() => setVariationPickerProduct(null)}
                aria-label="Fechar"
                className="w-8 h-8 rounded-lg border border-border bg-surface text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="p-4 grid grid-cols-2 sm:grid-cols-3 gap-2 max-h-[65vh] overflow-y-auto">
              {(variacoesByProduct[variationPickerProduct.id] || []).map((v) => {
                const varPrice =
                  v.preco_override != null && Number(v.preco_override) > 0
                    ? Number(v.preco_override)
                    : Number(variationPickerProduct.preco_venda) || 0;
                return (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      addProductToCart(variationPickerProduct, v);
                      setVariationPickerProduct(null);
                    }}
                    className="p-2.5 rounded-xl border border-border bg-surface-2 hover:border-primary text-left cursor-pointer space-y-1"
                  >
                    <p className="text-xs font-bold text-ink truncate">
                      {[v.tamanho, v.cor].filter(Boolean).join(' · ') || v.codigo_sku}
                    </p>
                    <p className="text-[10px] font-mono-num text-muted">
                      SKU: {v.codigo_sku} · {Math.max(0, Number(v.estoque_qtd) || 0)} un
                    </p>
                    <p className="text-xs font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
                      {formatBRL(varPrice)}
                    </p>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
