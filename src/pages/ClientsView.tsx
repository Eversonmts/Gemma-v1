import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Edit2,
  History,
  MapPin,
  MessageCircle,
  Minus,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  cleanPhoneDigits,
  formatBRL,
  formatShortDate,
  phonesMatch,
  resolveRootProductSpec,
  todayISO,
} from '../lib/format';
import { createOrderWithInventoryAndFiado } from '../lib/orderMutations';
import { diffClientChanges, recordAuditLog } from '../lib/auditLog';
import {
  Cliente,
  ClientType,
  CreatedOrderSummary,
  PaymentMethod,
  PaymentStatus,
  Produto,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { ResellerWalletModal } from '../components/ResellerWalletModal';
import { ClientHistoryModal } from '../components/ClientHistoryModal';

interface ClientsViewProps {
  refreshTrigger: number;
  subTab: ClientType;
  currentUser?: UsuarioEquipe | null;
  onSubTabChange: (tab: ClientType) => void;
  onStartOrderForClient: (client: Cliente) => void;
  onImmediateOrderCreated?: (summary?: CreatedOrderSummary) => void;
  onClientsChanged: () => void;
}

interface InlineCartLine {
  produto: Produto;
  produtoId: string;
  produtoNome: string;
  quantidade: number;
  precoUnitario: string;
  precoCusto: number;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  refreshTrigger,
  subTab,
  currentUser = null,
  onSubTabChange,
  onStartOrderForClient,
  onImmediateOrderCreated,
  onClientsChanged,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Wallet & History modals
  const [walletClient, setWalletClient] = useState<Cliente | null>(null);
  const [historyClient, setHistoryClient] = useState<Cliente | null>(null);

  // Delete confirmation modal
  const [deletingClient, setDeletingClient] = useState<Cliente | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create/Edit modal + immediate order flow
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Cliente | null>(null);
  const [tipoCliente, setTipoCliente] = useState<ClientType>('final');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [precoRevenda, setPrecoRevenda] = useState('');
  const [observacoes, setObservacoes] = useState('');

  // Anti-duplicate lookup & Same-screen Immediate Order State
  const [duplicateClient, setDuplicateClient] = useState<Cliente | null>(null);
  const [readyClientForOrder, setReadyClientForOrder] = useState<Cliente | null>(null);
  const [allProducts, setAllProducts] = useState<Produto[]>([]);
  const [loadingProducts, setLoadingProducts] = useState(false);
  const [inlineCart, setInlineCart] = useState<InlineCartLine[]>([]);
  const [inlineTaxaEntrega, setInlineTaxaEntrega] = useState('0');
  const [inlinePagamento, setInlinePagamento] = useState<PaymentMethod>('pix');
  const [inlineStatusPag, setInlineStatusPag] = useState<PaymentStatus>('pago');
  const [inlineDataEntrega, setInlineDataEntrega] = useState(todayISO());
  const [inlineObs, setInlineObs] = useState('');
  const [savingOrder, setSavingOrder] = useState(false);

  const isAdmin = currentUser?.perfil === 'admin';
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes);
  const canCreateClients = !currentUser || Boolean(currentUser.cadastrar_clientes);
  const canEditClients = !currentUser || Boolean(currentUser.editar_clientes);
  const canDeleteClients = !currentUser || Boolean(currentUser.excluir_clientes);
  const canManageFiado = isAdmin || Boolean(currentUser?.gerenciar_fiado_revenda);
  const canCreateOrders = !currentUser || Boolean(currentUser.criar_pedidos);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      let query = supabase
        .from('clientes')
        .select('*')
        .order('nome', { ascending: true });

      if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }

      const { data, error } = await query;

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      const rows = (data || []) as Cliente[];
      const sellerIds = Array.from(
        new Set(
          rows
            .map((c) => c.vendedor_id)
            .filter((id): id is string => Boolean(id))
        )
      );

      const sellerNameMap = new Map<string, string>();
      if (currentUser?.id && currentUser?.nome) {
        sellerNameMap.set(currentUser.id, currentUser.nome);
      }

      if (sellerIds.length > 0) {
        const { data: sellersData, error: sellersErr } = await supabase
          .from('usuarios_equipe')
          .select('id, nome')
          .in('id', sellerIds);

        if (!sellersErr && sellersData) {
          for (const seller of sellersData as Array<{ id: string; nome: string }>) {
            if (seller.id && seller.nome) {
              sellerNameMap.set(seller.id, seller.nome);
            }
          }
        }
      }

      setClients(
        rows.map((c) => ({
          ...c,
          vendedor:
            c.vendedor_id && sellerNameMap.has(c.vendedor_id)
              ? { id: c.vendedor_id, nome: sellerNameMap.get(c.vendedor_id)! }
              : null,
        }))
      );
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar clientes'));
    } finally {
      setLoading(false);
    }
  }, [restrictBySeller, currentUser?.id, currentUser?.nome]);

  useEffect(() => {
    loadClients();
  }, [loadClients, refreshTrigger]);

  const loadProductsForInlineOrder = useCallback(async () => {
    setLoadingProducts(true);
    try {
      const selectCols = isAdmin
        ? '*'
        : 'id, created_at, nome, variacao, preco_venda, estoque_atual, ativo, tipo_produto, produto_raiz_id, quantidade_por_kit';
      const { data, error } = await supabase
        .from('produtos')
        .select(selectCols)
        .order('nome', { ascending: true });
      if (!error && data) {
        setAllProducts(data as unknown as Produto[]);
      }
    } finally {
      setLoadingProducts(false);
    }
  }, [isAdmin]);

  const prepareInlineOrderForClient = useCallback(
    (clientObj: Cliente) => {
      const isRev = clientObj.tipo_cliente === 'revenda';
      setReadyClientForOrder(clientObj);
      setInlineCart([]);
      setInlineTaxaEntrega(isRev ? '0' : String(clientObj.taxa_entrega_padrao ?? 0));
      setInlinePagamento(isRev ? 'fiado' : 'pix');
      setInlineStatusPag(isRev ? 'fiado' : 'pago');
      setInlineDataEntrega(todayISO());
      setInlineObs('');
      loadProductsForInlineOrder();
    },
    [loadProductsForInlineOrder]
  );

  // Real-time silent anti-duplicate lookup by exact phone (contact fields only — no financial history)
  useEffect(() => {
    if (!isModalOpen || editing) return;
    const digits = cleanPhoneDigits(telefone);
    if (digits.length < 8) {
      setDuplicateClient(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select(
          'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
        );
      if (cancelled || error || !data) return;
      const allGlobalClients = data as unknown as Cliente[];
      const found = allGlobalClients.find((c) => phonesMatch(telefone, c.telefone)) || null;
      if (found) {
        setDuplicateClient(found);
        const isRev = found.tipo_cliente === 'revenda';
        setTipoCliente(isRev ? 'revenda' : 'final');
        setNome(found.nome);
        setEndereco(found.endereco || '');
        setBairro(found.bairro || '');
        setTaxaEntrega(isRev ? '0' : String(found.taxa_entrega_padrao ?? 0));
        setPrecoRevenda(
          found.preco_padrao_revenda !== null && found.preco_padrao_revenda !== undefined
            ? String(found.preco_padrao_revenda)
            : ''
        );
        setObservacoes(found.observacoes || '');
        prepareInlineOrderForClient(found);
      } else {
        setDuplicateClient(null);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [telefone, isModalOpen, editing, prepareInlineOrderForClient]);

  const openCreate = () => {
    setEditing(null);
    setDuplicateClient(null);
    setReadyClientForOrder(null);
    setInlineCart([]);
    setTipoCliente(subTab);
    setTelefone('');
    setNome('');
    setEndereco('');
    setBairro('');
    setTaxaEntrega('0');
    setPrecoRevenda('');
    setObservacoes('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEdit = (c: Cliente) => {
    if (!canEditClients || (isSeller && c.vendedor_id !== currentUser?.id)) {
      toast.error('Você só pode editar clientes cadastrados por você.');
      return;
    }
    const isRevenda = c.tipo_cliente === 'revenda';
    setEditing(c);
    setDuplicateClient(null);
    setReadyClientForOrder(null);
    setInlineCart([]);
    setTipoCliente(isRevenda ? 'revenda' : 'final');
    setTelefone(c.telefone || '');
    setNome(c.nome);
    setEndereco(c.endereco || '');
    setBairro(c.bairro || '');
    setTaxaEntrega(isRevenda ? '0' : String(c.taxa_entrega_padrao ?? 0));
    setPrecoRevenda(
      c.preco_padrao_revenda !== null && c.preco_padrao_revenda !== undefined
        ? String(c.preco_padrao_revenda)
        : ''
    );
    setObservacoes(c.observacoes || '');
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (duplicateClient) {
      if (canCreateOrders) {
        prepareInlineOrderForClient(duplicateClient);
        toast.success(`Cliente "${duplicateClient.nome}" carregado para pedido`);
      } else {
        toast.success(`Cliente "${duplicateClient.nome}" já está cadastrado`);
        setIsModalOpen(false);
      }
      return;
    }

    if (!nome.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    const numericRevendaPrice = Number(String(precoRevenda).replace(',', '.'));
    if (tipoCliente === 'revenda' && (!numericRevendaPrice || numericRevendaPrice <= 0)) {
      toast.error('Informe o preço padrão de revenda maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      const payload = {
        nome: nome.trim(),
        telefone: telefone.trim() || null,
        endereco: endereco.trim() || null,
        bairro: bairro.trim() || null,
        taxa_entrega_padrao:
          tipoCliente === 'revenda'
            ? 0
            : Number(String(taxaEntrega).replace(',', '.')) || 0,
        observacoes: observacoes.trim() || null,
        tipo_cliente: tipoCliente,
        preco_padrao_revenda: tipoCliente === 'revenda' ? numericRevendaPrice : null,
        ...(editing
          ? {}
          : {
              saldo_devedor: 0,
              vendedor_id: currentUser?.id || null,
            }),
      };

      if (editing) {
        if (!canEditClients || (isSeller && editing.vendedor_id !== currentUser?.id)) {
          toast.error('Você só pode editar clientes cadastrados por você.');
          return;
        }

        const changes = diffClientChanges(editing, {
          nome: payload.nome,
          telefone: payload.telefone,
          endereco: payload.endereco,
          bairro: payload.bairro,
          taxa_entrega_padrao: payload.taxa_entrega_padrao,
          tipo_cliente: payload.tipo_cliente,
          preco_padrao_revenda: payload.preco_padrao_revenda,
          observacoes: payload.observacoes,
        });

        const { error } = await supabase.from('clientes').update(payload).eq('id', editing.id);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }

        if (changes.length > 0) {
          const auditRes = await recordAuditLog({
            currentUser,
            entidade: 'cliente',
            registroId: editing.id,
            registroReferencia: payload.nome,
            changes,
          });
          if (!auditRes.ok && auditRes.error) {
            setModalError(auditRes.error);
            setSupabaseError(auditRes.error);
            return;
          }
        }

        toast.success('Cliente atualizado');
        setIsModalOpen(false);
        onSubTabChange(tipoCliente);
        await loadClients();
        onClientsChanged();
        return;
      }

      // Create new client AND keep modal open for immediate order ("Cadastro -> Pedido Imediato")
      const { data: createdClient, error } = await supabase
        .from('clientes')
        .insert([payload])
        .select()
        .single();

      if (error) {
        const parsed = extractSupabaseError(error);
        setModalError(parsed);
        setSupabaseError(parsed);
        return;
      }

      onSubTabChange(tipoCliente);
      await loadClients();
      onClientsChanged();
      if (createdClient && canCreateOrders) {
        toast.success('Cliente salvo! Adicione os produtos abaixo para concluir o pedido.');
        prepareInlineOrderForClient(createdClient as Cliente);
      } else {
        toast.success('Cliente cadastrado!');
        setIsModalOpen(false);
      }
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar cliente');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  // Inline Order helpers
  const activeProducts = useMemo(
    () => allProducts.filter((p) => p.ativo !== false),
    [allProducts]
  );

  const inlineRootConsumptionMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const line of inlineCart) {
      const spec = resolveRootProductSpec(line.produto, allProducts);
      if (!spec) continue;
      map.set(
        spec.rootId,
        (map.get(spec.rootId) || 0) + line.quantidade * spec.multiplier
      );
    }
    return map;
  }, [inlineCart, allProducts]);

  const getInlineRemainingForProduct = (p: Produto): number => {
    const spec = resolveRootProductSpec(p, allProducts);
    if (!spec) return 0;
    const dbRootStock = Math.max(0, Number(spec.rootProduct.estoque_atual) || 0);
    const alreadyConsumed = inlineRootConsumptionMap.get(spec.rootId) || 0;
    const remainingRoot = Math.max(0, dbRootStock - alreadyConsumed);
    return Math.floor(remainingRoot / spec.multiplier);
  };

  const getClientProductPrice = (p: Produto, clientObj: Cliente | null): number => {
    if (
      clientObj?.tipo_cliente === 'revenda' &&
      Number(clientObj.preco_padrao_revenda) > 0
    ) {
      const multiplier =
        p.tipo_produto === 'kit' ? Math.max(1, Number(p.quantidade_por_kit) || 1) : 1;
      return Number(((Number(clientObj.preco_padrao_revenda) || 0) * multiplier).toFixed(2));
    }
    return Number(p.preco_venda) || 0;
  };

  const getProductCost = (p: Produto): number => {
    const explicit = Number(p.preco_custo) || 0;
    if (explicit > 0) return explicit;
    const spec = resolveRootProductSpec(p, allProducts);
    if (spec && p.tipo_produto === 'kit') {
      return (Number(spec.rootProduct.preco_custo) || 0) * spec.multiplier;
    }
    return 0;
  };

  const addInlineProduct = (p: Produto) => {
    const remaining = getInlineRemainingForProduct(p);
    if (remaining <= 0) {
      toast.error(`Estoque insuficiente para adicionar "${p.nome}".`);
      return;
    }
    setInlineCart((prev) => {
      const existing = prev.find((l) => l.produtoId === p.id);
      if (existing) {
        return prev.map((l) =>
          l.produtoId === p.id ? { ...l, quantidade: l.quantidade + 1 } : l
        );
      }
      return [
        ...prev,
        {
          produto: p,
          produtoId: p.id,
          produtoNome: p.variacao ? `${p.nome} (${p.variacao})` : p.nome,
          quantidade: 1,
          precoUnitario: String(getClientProductPrice(p, readyClientForOrder)),
          precoCusto: getProductCost(p),
        },
      ];
    });
  };

  const updateInlineQty = (produtoId: string, delta: number) => {
    const line = inlineCart.find((l) => l.produtoId === produtoId);
    if (!line) return;
    if (delta > 0 && getInlineRemainingForProduct(line.produto) < delta) {
      toast.error(`Limite de estoque atingido.`);
      return;
    }
    setInlineCart((prev) =>
      prev
        .map((l) =>
          l.produtoId === produtoId ? { ...l, quantidade: l.quantidade + delta } : l
        )
        .filter((l) => l.quantidade > 0)
    );
  };

  const inlineTotals = useMemo(() => {
    const produtos = inlineCart.reduce((sum, l) => {
      const price = Number(String(l.precoUnitario).replace(',', '.')) || 0;
      return sum + price * l.quantidade;
    }, 0);
    const entrega = Math.max(0, Number(String(inlineTaxaEntrega).replace(',', '.')) || 0);
    return { produtos, entrega, total: produtos + entrega };
  }, [inlineCart, inlineTaxaEntrega]);

  const handleSaveImmediateOrder = async () => {
    if (!readyClientForOrder) return;
    if (inlineCart.length === 0) {
      toast.error('Selecione pelo menos 1 produto para concluir o pedido');
      return;
    }

    setSavingOrder(true);
    setModalError(null);
    const res = await createOrderWithInventoryAndFiado({
      client: readyClientForOrder,
      cartItems: inlineCart.map((l) => ({
        produtoId: l.produtoId,
        produtoNome: l.produtoNome,
        quantidade: l.quantidade,
        precoUnitario: Number(String(l.precoUnitario).replace(',', '.')) || 0,
        precoCusto: l.precoCusto,
      })),
      taxaEntrega: inlineTotals.entrega,
      formaPagamento: inlinePagamento,
      statusPagamento: inlineStatusPag,
      dataEntrega: inlineDataEntrega || todayISO(),
      observacoes: inlineObs,
      currentUser,
    });
    setSavingOrder(false);

    if (!res.ok) {
      if (res.error) setModalError(res.error);
      return;
    }

    toast.success('Pedido imediato criado!');
    setIsModalOpen(false);
    setReadyClientForOrder(null);
    setDuplicateClient(null);
    await loadClients();
    onClientsChanged();
    onImmediateOrderCreated?.(res.summary);
  };

  const confirmDelete = async () => {
    if (!deletingClient) return;
    setDeleting(true);
    setSupabaseError(null);
    try {
      const { error } = await supabase.from('clientes').delete().eq('id', deletingClient.id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        setDeletingClient(null);
        return;
      }
      toast.success('Cliente excluído');
      setDeletingClient(null);
      await loadClients();
      onClientsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir cliente'));
      setDeletingClient(null);
    } finally {
      setDeleting(false);
    }
  };

  const roleScopedClients = useMemo(() => {
    if (restrictBySeller && currentUser) {
      return clients.filter((c) => c.vendedor_id === currentUser.id);
    }
    return clients;
  }, [clients, restrictBySeller, currentUser]);

  const counts = useMemo(() => {
    let final = 0;
    let revenda = 0;
    for (const c of roleScopedClients) {
      if (c.tipo_cliente === 'revenda') revenda += 1;
      else final += 1;
    }
    return { final, revenda };
  }, [roleScopedClients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleScopedClients.filter((c) => {
      const isRevenda = c.tipo_cliente === 'revenda';
      if (subTab === 'revenda' && !isRevenda) return false;
      if (subTab === 'final' && isRevenda) return false;
      if (!q) return true;
      return (
        c.nome.toLowerCase().includes(q) ||
        (c.telefone || '').toLowerCase().includes(q) ||
        (c.bairro || '').toLowerCase().includes(q) ||
        (c.endereco || '').toLowerCase().includes(q)
      );
    });
  }, [roleScopedClients, subTab, search]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Clientes
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Lista compacta com cadastro rápido e pedido imediato na mesma tela.
          </p>
        </div>

        {canCreateClients && (
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {subTab === 'revenda' ? 'Novo Revendedor' : 'Novo Cliente'}
          </button>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Sub-tabs: Clientes Finais vs Clientes Revenda */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border self-start">
          <button
            type="button"
            onClick={() => onSubTabChange('final')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
              subTab === 'final' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
            }`}
          >
            <span>Clientes Finais</span>
            <span className="tabular-nums text-muted">{counts.final}</span>
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('revenda')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
              subTab === 'revenda' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
            }`}
          >
            <span>Clientes Revenda</span>
            <span className="tabular-nums text-muted">{counts.revenda}</span>
          </button>
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              subTab === 'revenda'
                ? 'Buscar revendedor por nome, telefone ou bairro...'
                : 'Buscar cliente final por nome, telefone ou bairro...'
            }
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Compact Client List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-border p-3 space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-10 text-center">
          <p className="text-sm font-semibold text-ink">
            {subTab === 'revenda'
              ? 'Nenhum cliente revenda encontrado'
              : 'Nenhum cliente final encontrado'}
          </p>
          <p className="text-xs text-muted mt-1">
            Toque em "{subTab === 'revenda' ? 'Novo Revendedor' : 'Novo Cliente'}" para cadastrar.
          </p>
        </div>
      ) : (
        <div className="bg-white rounded-2xl border border-border divide-y divide-border overflow-hidden">
          {filtered.map((c) => {
            const isRevenda = c.tipo_cliente === 'revenda';
            const waUrl = buildWhatsAppUrl(c.telefone);
            const mapsUrl = buildMapsUrl(c.endereco, c.bairro);
            const saldoDevedor = Number(c.saldo_devedor) || 0;
            const hasDebt = saldoDevedor > 0;

            return (
              <div
                key={c.id}
                className="px-4 py-3 hover:bg-slate-50/70 transition-colors space-y-2"
              >
                {/* Linha 1: Nome do Cliente + mini badge REV apenas se revenda */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="text-sm font-bold text-ink truncate">{c.nome}</p>
                    {isRevenda && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-200 shrink-0">
                        REV
                      </span>
                    )}
                    {c.bairro && (
                      <span className="hidden sm:inline text-xs text-muted truncate">
                        · {c.bairro}
                      </span>
                    )}
                    {c.vendedor?.nome && (
                      <span className="hidden md:inline text-xs text-muted truncate">
                        · Vend.: {c.vendedor.nome}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {isRevenda ? (
                      <span
                        className={`font-mono-num font-bold ${
                          hasDebt ? 'text-red-700' : 'text-amber-800'
                        }`}
                      >
                        Deve: {formatBRL(saldoDevedor)}
                      </span>
                    ) : (
                      <span className="text-muted tabular-nums">
                        {c.telefone || 'Sem tel.'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Linha 2: Botões pequenos e diretos */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-700 transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  ) : (
                    <span className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap">
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </span>
                  )}

                  {mapsUrl ? (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-blue-700 transition-colors whitespace-nowrap"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      Maps
                    </a>
                  ) : (
                    <span className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap">
                      <MapPin className="w-3.5 h-3.5" />
                      Maps
                    </span>
                  )}

                  {canCreateOrders && (
                    <button
                      type="button"
                      onClick={() => onStartOrderForClient(c)}
                      className="h-8 px-2.5 rounded-lg bg-primary text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-primary-hover transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Pedido
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setHistoryClient(c)}
                    className="h-8 px-2.5 rounded-lg border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5 text-muted" />
                    Histórico
                  </button>

                  {isRevenda && canManageFiado && (
                    <button
                      type="button"
                      onClick={() => setWalletClient(c)}
                      className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      Fiado
                    </button>
                  )}

                  {canEditClients && (!isSeller || c.vendedor_id === currentUser?.id) && (
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="h-8 px-2.5 rounded-lg border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-muted" />
                      Editar
                    </button>
                  )}

                  {canDeleteClients && (!isSeller || c.vendedor_id === currentUser?.id) && (
                    <button
                      type="button"
                      onClick={() => setDeletingClient(c)}
                      className="h-8 px-2 rounded-lg border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-red-100 transition-colors whitespace-nowrap cursor-pointer ml-auto"
                      aria-label={`Excluir ${c.nome}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Modal: Reseller Fiado Wallet */}
      <ResellerWalletModal
        client={walletClient}
        currentUser={currentUser}
        onClose={() => setWalletClient(null)}
        onWalletUpdated={async () => {
          await loadClients();
          onClientsChanged();
        }}
      />

      {/* Modal: Client Order History */}
      <ClientHistoryModal
        client={historyClient}
        currentUser={currentUser}
        canCreateOrder={canCreateOrders}
        canManageFiado={canManageFiado}
        onClose={() => setHistoryClient(null)}
        onNewOrder={(c) => onStartOrderForClient(c)}
        onOpenWallet={(c) => setWalletClient(c)}
      />

      {/* Modal: Confirm Delete Client */}
      {deletingClient && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
              <h3 className="font-display text-lg font-bold text-ink">Excluir Cliente</h3>
              <button
                type="button"
                onClick={() => setDeletingClient(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-ink leading-relaxed">
                Tem certeza que deseja excluir este cliente?
              </p>
              <p className="text-xs font-semibold text-muted">
                Cliente: <strong className="text-ink">{deletingClient.nome}</strong>
              </p>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeletingClient(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={confirmDelete}
                  className="flex-1 min-h-[44px] rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Excluindo...' : 'Sim, Excluir'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create/Edit Client + Same-Screen Immediate Order */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
              <h3 className="font-display text-lg font-bold text-ink">
                {editing
                  ? 'Editar Cliente'
                  : readyClientForOrder
                  ? 'Cadastro -> Pedido Imediato'
                  : 'Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsModalOpen(false);
                  setReadyClientForOrder(null);
                  setDuplicateClient(null);
                }}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-6 space-y-5">
              <SupabaseErrorAlert
                error={modalError}
                onDismiss={() => setModalError(null)}
              />

              {/* Client Form */}
              <form onSubmit={handleSave} className="space-y-4">
                {/* 1st Field: Telefone (with global anti-duplicate check) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Telefone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    placeholder="(41) 99999-9999"
                    value={telefone}
                    onChange={(e) => setTelefone(e.target.value)}
                    disabled={Boolean(readyClientForOrder && !duplicateClient && !editing)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary disabled:opacity-70"
                  />
                </div>

                {/* Anti-duplicate alert */}
                {duplicateClient && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex items-start gap-2.5">
                    <UserCheck className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
                    <div className="text-xs text-amber-950 space-y-0.5">
                      <p className="font-bold">
                        Cliente já cadastrado: {duplicateClient.nome}
                      </p>
                      <p className="text-amber-800">
                        Dados carregados automaticamente. Você pode concluir um novo pedido logo abaixo sem duplicar o cadastro.
                      </p>
                    </div>
                  </div>
                )}

                {!readyClientForOrder && (
                  <>
                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-muted">
                        Tipo de Cliente
                      </label>
                      <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-border">
                        <button
                          type="button"
                          onClick={() => setTipoCliente('final')}
                          className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                            tipoCliente === 'final'
                              ? 'bg-white text-ink shadow-xs'
                              : 'text-muted'
                          }`}
                        >
                          Cliente Final
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setTipoCliente('revenda');
                            setTaxaEntrega('0');
                          }}
                          className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                            tipoCliente === 'revenda'
                              ? 'bg-white text-ink shadow-xs'
                              : 'text-muted'
                          }`}
                        >
                          Cliente Revenda
                        </button>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-muted">Nome *</label>
                      <input
                        required
                        type="text"
                        placeholder={
                          tipoCliente === 'revenda'
                            ? 'Ex: Padaria Pão Quente, Mercadinho...'
                            : 'Nome completo'
                        }
                        value={nome}
                        onChange={(e) => setNome(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                      />
                    </div>

                    {tipoCliente === 'revenda' ? (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-muted">
                          Preço Padrão Revenda (R$) *
                        </label>
                        <input
                          required
                          type="number"
                          step="0.01"
                          min="0.01"
                          inputMode="decimal"
                          placeholder="Ex: 24,00"
                          value={precoRevenda}
                          onChange={(e) => setPrecoRevenda(e.target.value)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                        />
                      </div>
                    ) : (
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-muted">
                          Taxa Entrega Padrão (R$)
                        </label>
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          inputMode="decimal"
                          value={taxaEntrega}
                          onChange={(e) => setTaxaEntrega(e.target.value)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                        />
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-muted">
                          Endereço
                        </label>
                        <input
                          type="text"
                          placeholder="Rua, número..."
                          value={endereco}
                          onChange={(e) => setEndereco(e.target.value)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                        />
                      </div>
                      <div className="space-y-1.5">
                        <label className="block text-xs font-semibold text-muted">Bairro</label>
                        <input
                          type="text"
                          placeholder="Ex: Centro, Batel..."
                          value={bairro}
                          onChange={(e) => setBairro(e.target.value)}
                          className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                        />
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <label className="block text-xs font-semibold text-muted">
                        Observações
                      </label>
                      <input
                        type="text"
                        placeholder="Ponto de referência, preferência..."
                        value={observacoes}
                        onChange={(e) => setObservacoes(e.target.value)}
                        className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                      />
                    </div>

                    <div className="flex gap-3 pt-1">
                      <button
                        type="button"
                        onClick={() => setIsModalOpen(false)}
                        className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={saving}
                        className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                      >
                        {saving ? 'Salvando...' : 'Salvar Cliente'}
                      </button>
                    </div>
                  </>
                )}
              </form>

              {/* Same-Screen Immediate Order Block */}
              {readyClientForOrder && (
                <div className="pt-4 border-t border-border space-y-4">
                  <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-emerald-950 truncate">
                          Pedido imediato para {readyClientForOrder.nome}
                        </p>
                        <p className="text-[11px] text-emerald-800 truncate">
                          {[readyClientForOrder.endereco, readyClientForOrder.bairro]
                            .filter(Boolean)
                            .join(', ') || 'Sem endereço'}
                        </p>
                      </div>
                    </div>
                    <ShoppingBag className="w-4 h-4 text-emerald-700 shrink-0" />
                  </div>

                  {/* Product Grid */}
                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-muted">
                      Selecione os Produtos
                    </label>
                    {loadingProducts ? (
                      <div className="h-20 rounded-xl bg-slate-100 animate-pulse" />
                    ) : (
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                        {activeProducts.map((p) => {
                          const remaining = getInlineRemainingForProduct(p);
                          const unitPrice = getClientProductPrice(
                            p,
                            readyClientForOrder
                          );
                          const inCart = inlineCart.find((l) => l.produtoId === p.id);
                          const outOfStock = remaining <= 0;
                          return (
                            <button
                              key={p.id}
                              type="button"
                              disabled={outOfStock}
                              onClick={() => addInlineProduct(p)}
                              className={`min-h-[52px] p-2.5 rounded-xl border text-left flex items-center justify-between gap-2 ${
                                outOfStock
                                  ? 'border-border bg-slate-50 opacity-55 cursor-not-allowed'
                                  : inCart
                                  ? 'border-primary bg-teal-50/60 cursor-pointer'
                                  : 'border-border bg-white hover:bg-slate-50 cursor-pointer'
                              }`}
                            >
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-ink truncate">
                                  {p.nome}
                                </p>
                                <p className="text-[11px] text-muted tabular-nums">
                                  Restam {remaining}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                <p className="font-mono-num text-xs font-bold text-primary">
                                  {formatBRL(unitPrice)}
                                </p>
                                {inCart && (
                                  <p className="text-[11px] font-bold text-ink tabular-nums">
                                    {inCart.quantidade}x
                                  </p>
                                )}
                              </div>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>

                  {/* Selected Cart Items */}
                  {inlineCart.length > 0 && (
                    <div className="border border-border rounded-xl divide-y divide-border bg-slate-50">
                      {inlineCart.map((line) => (
                        <div
                          key={line.produtoId}
                          className="px-3 py-2 flex items-center justify-between gap-2"
                        >
                          <span className="text-xs font-semibold text-ink truncate flex-1">
                            {line.produtoNome}
                          </span>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => updateInlineQty(line.produtoId, -1)}
                              className="h-7 w-7 rounded-lg bg-white border border-border flex items-center justify-center cursor-pointer"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <span className="font-mono-num text-xs font-bold w-5 text-center">
                              {line.quantidade}
                            </span>
                            <button
                              type="button"
                              onClick={() => updateInlineQty(line.produtoId, 1)}
                              className="h-7 w-7 rounded-lg bg-white border border-border flex items-center justify-center cursor-pointer"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                            <span className="font-mono-num text-xs font-bold text-ink min-w-[64px] text-right">
                              {formatBRL(
                                (Number(String(line.precoUnitario).replace(',', '.')) || 0) *
                                  line.quantidade
                              )}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  )}

                  {/* Payment & Date */}
                  <div className="grid grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-muted">
                        Taxa Entrega (R$)
                      </label>
                      <input
                        type="number"
                        step="0.01"
                        min="0"
                        value={inlineTaxaEntrega}
                        onChange={(e) => setInlineTaxaEntrega(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-1.5 bg-slate-50 border border-border rounded-xl text-xs font-mono-num text-ink outline-none focus:border-primary"
                      />
                    </div>
                    <div className="space-y-1">
                      <label className="block text-[11px] font-semibold text-muted">
                        Data Entrega
                      </label>
                      <input
                        type="date"
                        value={inlineDataEntrega}
                        onChange={(e) => setInlineDataEntrega(e.target.value)}
                        className="w-full min-h-[40px] px-3 py-1.5 bg-slate-50 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
                    {(
                      [
                        { id: 'pix', label: 'PIX', resellerOnly: false },
                        { id: 'dinheiro', label: 'Dinheiro', resellerOnly: false },
                        { id: 'cartao', label: 'Cartão', resellerOnly: false },
                        { id: 'fiado', label: 'Fiado', resellerOnly: true },
                      ] as const
                    ).map((pm) => {
                      const disabled =
                        pm.resellerOnly && readyClientForOrder.tipo_cliente !== 'revenda';
                      return (
                        <button
                          key={pm.id}
                          type="button"
                          disabled={disabled}
                          onClick={() => {
                            setInlinePagamento(pm.id);
                            setInlineStatusPag(pm.id === 'fiado' ? 'fiado' : 'pago');
                          }}
                          className={`min-h-[38px] rounded-xl border text-xs font-semibold ${
                            disabled
                              ? 'bg-slate-50 text-muted border-border opacity-40 cursor-not-allowed'
                              : inlinePagamento === pm.id
                              ? 'bg-ink text-white border-ink cursor-pointer'
                              : 'bg-white text-muted border-border hover:text-ink cursor-pointer'
                          }`}
                        >
                          {pm.label}
                        </button>
                      );
                    })}
                  </div>

                  <input
                    type="text"
                    placeholder="Observações do pedido (opcional)..."
                    value={inlineObs}
                    onChange={(e) => setInlineObs(e.target.value)}
                    className="w-full min-h-[40px] px-3 py-1.5 bg-slate-50 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                  />

                  <div className="flex items-center justify-between gap-3 pt-2">
                    <div>
                      <span className="text-[11px] text-muted block">Total do Pedido</span>
                      <span className="font-mono-num text-lg font-bold text-primary">
                        {formatBRL(inlineTotals.total)}
                      </span>
                    </div>

                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setIsModalOpen(false);
                          setReadyClientForOrder(null);
                          setDuplicateClient(null);
                        }}
                        className="min-h-[44px] px-3.5 rounded-xl border border-border text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                      >
                        Fechar
                      </button>
                      <button
                        type="button"
                        disabled={savingOrder || inlineCart.length === 0}
                        onClick={handleSaveImmediateOrder}
                        className="min-h-[44px] px-4 rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                      >
                        {savingOrder ? 'Confirmando...' : 'Confirmar Pedido'}
                      </button>
                    </div>
                  </div>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
