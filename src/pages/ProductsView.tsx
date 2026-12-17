import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Layers, Minus, Package, Plus, Search, Trash2 } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { formatBRL, getProductAvailableStock } from '../lib/format';
import { ProductType, Produto, UsuarioEquipe } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { ModalShell } from '../components/ui/Modal';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface ProductsViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onProductsChanged: () => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onProductsChanged,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  const canEditProducts = isAdmin;
  const [products, setProducts] = useState<Produto[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ativos' | 'raiz' | 'kits' | 'todos'>('ativos');
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Produto | null>(null);
  const [tipoProduto, setTipoProduto] = useState<ProductType>('raiz');
  const [produtoRaizId, setProdutoRaizId] = useState('');
  const [quantidadePorKit, setQuantidadePorKit] = useState('1');
  const [nome, setNome] = useState('');
  const [variacao, setVariacao] = useState('');
  const [precoCusto, setPrecoCusto] = useState('');
  const [precoVenda, setPrecoVenda] = useState('');
  const [estoqueAtual, setEstoqueAtual] = useState('0');
  const [ativo, setAtivo] = useState(true);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const selectCols = isAdmin
        ? '*'
        : 'id, created_at, nome, variacao, preco_venda, estoque_atual, ativo, tipo_produto, produto_raiz_id, quantidade_por_kit';
      const { data, error } = await supabase
        .from('produtos')
        .select(selectCols)
        .order('nome', { ascending: true });

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      setProducts((data || []) as unknown as Produto[]);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar produtos'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin]);

  useEffect(() => {
    loadProducts();
  }, [loadProducts, refreshTrigger]);

  const rootProducts = useMemo(
    () => products.filter((p) => (p.tipo_produto || 'raiz') === 'raiz'),
    [products]
  );

  const openCreate = () => {
    setEditing(null);
    setTipoProduto('raiz');
    setProdutoRaizId(rootProducts[0]?.id || '');
    setQuantidadePorKit('1');
    setNome('');
    setVariacao('');
    setPrecoCusto('');
    setPrecoVenda('');
    setEstoqueAtual('0');
    setAtivo(true);
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEdit = (p: Produto) => {
    const isKit = p.tipo_produto === 'kit';
    setEditing(p);
    setTipoProduto(isKit ? 'kit' : 'raiz');
    setProdutoRaizId(p.produto_raiz_id || rootProducts.find((r) => r.id !== p.id)?.id || '');
    setQuantidadePorKit(String(p.quantidade_por_kit ?? 1));
    setNome(p.nome);
    setVariacao(p.variacao || '');
    setPrecoCusto(String(p.preco_custo ?? 0));
    setPrecoVenda(String(p.preco_venda ?? 0));
    setEstoqueAtual(String(p.estoque_atual ?? 0));
    setAtivo(p.ativo !== false);
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sale = Number(String(precoVenda).replace(',', '.'));
    const cost = Number(String(precoCusto).replace(',', '.')) || 0;
    const stock = parseInt(estoqueAtual, 10) || 0;
    const kitQty = parseInt(quantidadePorKit, 10) || 0;

    if (!nome.trim()) {
      toast.error('Informe o nome do produto');
      return;
    }
    if (Number.isNaN(sale) || sale < 0) {
      toast.error('Informe um preço de venda válido');
      return;
    }
    if (tipoProduto === 'kit') {
      if (!produtoRaizId) {
        toast.error('Selecione o Produto Raiz vinculado a este kit');
        return;
      }
      if (kitQty <= 0) {
        toast.error('A quantidade por kit deve ser maior que zero');
        return;
      }
    }

    setSaving(true);
    setModalError(null);
    try {
      const payload: Record<string, any> = {
        nome: nome.trim(),
        variacao: variacao.trim() || null,
        preco_venda: sale,
        estoque_atual: tipoProduto === 'raiz' ? Math.max(0, stock) : 0,
        ativo,
        tipo_produto: tipoProduto,
        produto_raiz_id: tipoProduto === 'kit' ? produtoRaizId : null,
        quantidade_por_kit: tipoProduto === 'kit' ? kitQty : 1,
      };
      if (isAdmin) {
        payload.preco_custo = cost;
      } else if (!editing) {
        payload.preco_custo = 0;
      }

      if (editing) {
        const { error } = await supabase.from('produtos').update(payload).eq('id', editing.id);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        toast.success('Produto atualizado');
      } else {
        const { error } = await supabase.from('produtos').insert([payload]);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        toast.success('Produto cadastrado');
      }

      setIsModalOpen(false);
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar produto');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const adjustStock = async (p: Produto, delta: number) => {
    const nextStock = Math.max(0, (Number(p.estoque_atual) || 0) + delta);
    try {
      const { error } = await supabase
        .from('produtos')
        .update({ estoque_atual: nextStock })
        .eq('id', p.id);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao ajustar estoque'));
    }
  };

  const handleDelete = async (p: Produto) => {
    const linkedKits = products.filter(
      (item) => item.tipo_produto === 'kit' && item.produto_raiz_id === p.id
    );
    if (linkedKits.length > 0) {
      toast.error('Remova ou desvincule os kits deste Produto Raiz antes de excluí-lo');
      return;
    }

    try {
      const { error } = await supabase.from('produtos').delete().eq('id', p.id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }
      toast.success('Produto removido');
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir produto'));
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const isKit = p.tipo_produto === 'kit';
      if (filterMode === 'ativos' && p.ativo === false) return false;
      if (filterMode === 'raiz' && isKit) return false;
      if (filterMode === 'kits' && !isKit) return false;
      if (!q) return true;
      return (
        p.nome.toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, filterMode]);

  const previewVirtualStock = useMemo(() => {
    if (tipoProduto !== 'kit' || !produtoRaizId) return null;
    const root = products.find((p) => p.id === produtoRaizId);
    if (!root) return null;
    const qty = Math.max(1, parseInt(quantidadePorKit, 10) || 1);
    return {
      rootName: root.nome,
      rootStock: Math.max(0, Number(root.estoque_atual) || 0),
      availableKits: Math.floor(Math.max(0, Number(root.estoque_atual) || 0) / qty),
    };
  }, [tipoProduto, produtoRaizId, quantidadePorKit, products]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 flex-wrap">
            <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
              {isAdmin ? 'Produtos & Estoque' : 'Catálogo de Produtos'}
            </h1>
            <Badge tone="purple">{filtered.length} itens</Badge>
          </div>
          <p className="text-sm text-muted mt-0.5">
            {isAdmin
              ? 'Produtos Raiz controlam o estoque físico; Kits calculam disponibilidade em tempo real.'
              : 'Consulte preços de venda, variações e quantidade disponível para pedidos.'}
          </p>
        </div>

        {canEditProducts && (
          <Button
            variant="gradient"
            size="md"
            onClick={openCreate}
            leftIcon={<Plus className="w-4 h-4" />}
            className="self-start sm:self-auto"
          >
            Novo Produto
          </Button>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Filter & Search */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto, kit ou variação..."
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-surface border border-border rounded-2xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary gema-card-shadow"
          />
        </div>

        <div className="inline-flex p-1 bg-surface-2 rounded-2xl border border-border self-start overflow-x-auto max-w-full gap-1">
          {(isAdmin
            ? ([
                { id: 'ativos', label: 'Ativos' },
                { id: 'raiz', label: 'Raiz' },
                { id: 'kits', label: 'Kits' },
                { id: 'todos', label: 'Todos' },
              ] as const)
            : ([
                { id: 'ativos', label: 'Disponíveis' },
                { id: 'kits', label: 'Kits' },
                { id: 'todos', label: 'Todos' },
              ] as const)
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`min-h-[38px] px-3.5 py-1.5 rounded-xl text-xs font-semibold transition-all whitespace-nowrap shrink-0 cursor-pointer ${
                filterMode === tab.id
                  ? 'bg-surface text-ink shadow-xs border border-border'
                  : 'text-muted hover:text-ink border border-transparent'
              }`}
            >
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Products Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <GemaCard key={i} padding="md">
              <SkeletonBlock className="h-32 w-full rounded-2xl" />
            </GemaCard>
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={<Package className="w-6 h-6" />}
          title="Nenhum produto encontrado"
          description={
            canEditProducts
              ? 'Toque em "Novo Produto" para cadastrar um Produto Raiz ou Kit.'
              : 'Nenhum produto correspondente ao filtro selecionado.'
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const isKit = p.tipo_produto === 'kit' && Boolean(p.produto_raiz_id);
            const rootProduct = isKit
              ? products.find((r) => r.id === p.produto_raiz_id)
              : null;
            const availableStock = getProductAvailableStock(p, products);
            const margin = isAdmin
              ? (Number(p.preco_venda) || 0) - (Number(p.preco_custo) || 0)
              : 0;
            const lowStock = availableStock <= 5;
            const qtyPerKit = Math.max(1, Number(p.quantidade_por_kit) || 1);

            if (!isAdmin) {
              return (
                <GemaCard
                  key={p.id}
                  padding="md"
                  className={`flex flex-col justify-between gap-4 ${
                    p.ativo === false || availableStock === 0 ? 'opacity-70' : ''
                  }`}
                >
                  <div className="min-w-0 space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-base font-bold text-ink truncate">
                        {p.nome}
                      </h3>
                      {isKit && <Badge tone="purple">Kit {qtyPerKit}un</Badge>}
                    </div>
                    <p className="text-xs text-muted">
                      Variação: <strong className="text-ink">{p.variacao || 'Padrão'}</strong>
                    </p>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-border">
                    <span className="text-xs font-medium text-muted">Preço de Venda</span>
                    <span className="font-mono-num text-lg font-bold text-primary">
                      {formatBRL(p.preco_venda)}
                    </span>
                  </div>

                  <div className="flex items-center justify-between pt-3 border-t border-border">
                    <span className="text-xs font-semibold text-muted flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-muted shrink-0" />
                      Disponível / Em Estoque
                    </span>
                    <Badge
                      tone={
                        availableStock === 0
                          ? 'danger'
                          : lowStock
                          ? 'warning'
                          : 'success'
                      }
                    >
                      {availableStock === 0
                        ? 'Sem estoque'
                        : `${availableStock} ${availableStock === 1 ? 'unidade' : 'unidades'}`}
                    </Badge>
                  </div>
                </GemaCard>
              );
            }

            return (
              <GemaCard
                key={p.id}
                padding="md"
                className={`flex flex-col justify-between gap-4 ${
                  p.ativo === false ? 'opacity-65' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0 space-y-1.5">
                    <h3 className="font-display text-base font-bold text-ink truncate">
                      {p.nome}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
                      <Badge tone={isKit ? 'purple' : 'neutral'}>
                        {isKit ? `Kit · ${qtyPerKit} un` : 'Produto Raiz'}
                      </Badge>
                      <span>{p.variacao || 'Padrão'}</span>
                      {!p.ativo && <Badge tone="danger">Inativo</Badge>}
                      {lowStock && <Badge tone="warning">Estoque baixo</Badge>}
                    </div>
                  </div>

                  {canEditProducts && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(p)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors"
                        aria-label={`Editar ${p.nome}`}
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(p)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-muted hover:text-danger hover:bg-rose-50 dark:hover:bg-rose-950/40 cursor-pointer transition-colors"
                        aria-label={`Excluir ${p.nome}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {/* Prices & Margin (Cost & Profit strictly Admin-only) */}
                <div className="grid grid-cols-3 gap-2 p-3 rounded-2xl bg-surface-2/80 border border-border">
                  <div>
                    <p className="text-[11px] text-muted">Venda</p>
                    <p className="font-mono-num text-sm font-bold text-ink">
                      {formatBRL(p.preco_venda)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted">Custo</p>
                    <p className="font-mono-num text-sm font-semibold text-muted">
                      {formatBRL(p.preco_custo)}
                    </p>
                  </div>
                  <div>
                    <p className="text-[11px] text-muted">Lucro/un</p>
                    <p
                      className={`font-mono-num text-sm font-bold ${
                        margin >= 0 ? 'text-primary' : 'text-danger'
                      }`}
                    >
                      {formatBRL(margin)}
                    </p>
                  </div>
                </div>

                {/* Physical Root Stock vs Virtual Kit Stock */}
                {isKit ? (
                  <div className="pt-2 border-t border-border flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-muted flex items-center gap-1.5">
                        <Layers className="w-3.5 h-3.5 text-primary shrink-0" />
                        <span className="truncate">
                          Raiz: {rootProduct ? rootProduct.nome : 'Não vinculada'}
                        </span>
                      </p>
                      <p className="text-[11px] text-muted tabular-nums mt-0.5">
                        {rootProduct
                          ? `${rootProduct.estoque_atual} un no estoque físico`
                          : 'Vincule um produto raiz'}
                      </p>
                    </div>
                    <Badge
                      tone={
                        availableStock === 0
                          ? 'danger'
                          : lowStock
                          ? 'warning'
                          : 'purple'
                      }
                    >
                      {availableStock} {availableStock === 1 ? 'disponível' : 'disponíveis'}
                    </Badge>
                  </div>
                ) : (
                  <div className="flex items-center justify-between pt-2 border-t border-border">
                    <span className="text-xs font-semibold text-muted flex items-center gap-1.5">
                      <Package className="w-3.5 h-3.5 text-muted shrink-0" />
                      Estoque físico
                    </span>
                    <div className="flex items-center gap-2">
                      {canEditProducts && (
                        <button
                          type="button"
                          onClick={() => adjustStock(p, -1)}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:bg-primary-soft hover:text-primary transition-colors cursor-pointer"
                          aria-label="Diminuir estoque"
                        >
                          <Minus className="w-4 h-4" />
                        </button>
                      )}
                      <span
                        className={`font-mono-num min-w-[36px] text-center text-base font-bold ${
                          lowStock ? 'text-warning' : 'text-ink'
                        }`}
                      >
                        {p.estoque_atual}
                      </span>
                      {canEditProducts && (
                        <button
                          type="button"
                          onClick={() => adjustStock(p, 1)}
                          className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:bg-primary-soft hover:text-primary transition-colors cursor-pointer"
                          aria-label="Aumentar estoque"
                        >
                          <Plus className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                )}
              </GemaCard>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal (Admin only) */}
      <ModalShell
        open={canEditProducts && isModalOpen}
        onClose={() => setIsModalOpen(false)}
        title={editing ? 'Editar Produto' : 'Novo Produto'}
        subtitle={
          tipoProduto === 'kit'
            ? 'Kit vinculado ao estoque físico de um Produto Raiz'
            : 'Produto Raiz com controle direto de estoque'
        }
        icon={<Package className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        <form onSubmit={handleSave} className="p-5 sm:p-6 space-y-4">
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          {/* Tipo de Produto */}
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Tipo de Produto</label>
            <div className="grid grid-cols-2 gap-2 p-1 bg-surface-2 rounded-2xl border border-border">
              <button
                type="button"
                onClick={() => setTipoProduto('raiz')}
                className={`min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                  tipoProduto === 'raiz'
                    ? 'bg-surface text-ink shadow-xs border border-border'
                    : 'text-muted border border-transparent'
                }`}
              >
                Produto Raiz
              </button>
              <button
                type="button"
                onClick={() => {
                  setTipoProduto('kit');
                  if (!produtoRaizId) {
                    const firstRoot = rootProducts.find((r) => r.id !== editing?.id);
                    if (firstRoot) setProdutoRaizId(firstRoot.id);
                  }
                }}
                className={`min-h-[40px] rounded-xl text-xs font-semibold cursor-pointer transition-all ${
                  tipoProduto === 'kit'
                    ? 'bg-surface text-ink shadow-xs border border-border'
                    : 'text-muted border border-transparent'
                }`}
              >
                Kit / Venda Avulsa
              </button>
            </div>
          </div>

          {tipoProduto === 'kit' && (
            <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-3">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">
                  Produto Raiz Vinculado *
                </label>
                <select
                  required
                  value={produtoRaizId}
                  onChange={(e) => setProdutoRaizId(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="">Selecione o Produto Raiz...</option>
                  {rootProducts
                    .filter((r) => r.id !== editing?.id)
                    .map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.nome} ({r.estoque_atual} un no estoque)
                      </option>
                    ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">
                  Unidades do Raiz por Kit *
                </label>
                <input
                  required
                  type="number"
                  min="1"
                  step="1"
                  inputMode="numeric"
                  value={quantidadePorKit}
                  onChange={(e) => setQuantidadePorKit(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

              {previewVirtualStock && (
                <p className="text-xs text-muted tabular-nums">
                  Estoque virtual calculado:{' '}
                  <strong className="text-primary">
                    {previewVirtualStock.availableKits}{' '}
                    {previewVirtualStock.availableKits === 1 ? 'disponível' : 'disponíveis'}
                  </strong>{' '}
                  ({previewVirtualStock.rootStock} un em {previewVirtualStock.rootName})
                </p>
              )}
            </div>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Nome *</label>
            <input
              required
              type="text"
              placeholder={
                tipoProduto === 'kit'
                  ? 'Ex: Kit 4 Galinhas ou Avulsa 1 Galinha'
                  : 'Ex: Galinha Caipira'
              }
              value={nome}
              onChange={(e) => setNome(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Variação</label>
            <input
              type="text"
              placeholder="Ex: Bandeja 30 un, Pacote 4 un..."
              value={variacao}
              onChange={(e) => setVariacao(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>

          <div className={isAdmin ? 'grid grid-cols-2 gap-3' : 'space-y-1.5'}>
            {isAdmin && (
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Preço Custo (R$)</label>
                <input
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="0,00"
                  value={precoCusto}
                  onChange={(e) => setPrecoCusto(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
            )}
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">Preço Venda (R$) *</label>
              <input
                required
                type="number"
                step="0.01"
                min="0"
                inputMode="decimal"
                placeholder="0,00"
                value={precoVenda}
                onChange={(e) => setPrecoVenda(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          {tipoProduto === 'raiz' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Estoque Físico Atual
              </label>
              <input
                type="number"
                min="0"
                inputMode="numeric"
                value={estoqueAtual}
                onChange={(e) => setEstoqueAtual(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />
            </div>
          )}

          <label className="flex items-center gap-3 min-h-[44px] cursor-pointer">
            <input
              type="checkbox"
              checked={ativo}
              onChange={(e) => setAtivo(e.target.checked)}
              className="w-5 h-5 accent-primary rounded"
            />
            <span className="text-sm font-medium text-ink">Produto ativo para vendas</span>
          </label>

          <div className="flex gap-3 pt-2">
            <Button
              variant="outline"
              onClick={() => setIsModalOpen(false)}
              className="flex-1"
            >
              Cancelar
            </Button>
            <Button
              type="submit"
              variant="gradient"
              loading={saving}
              className="flex-[2]"
            >
              Salvar Produto
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
