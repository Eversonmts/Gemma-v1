import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, Minus, Plus, Search, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { formatBRL } from '../lib/format';
import { Produto } from '../types/gema';

interface ProductsViewProps {
  refreshTrigger: number;
  onProductsChanged: () => void;
}

export const ProductsView: React.FC<ProductsViewProps> = ({
  refreshTrigger,
  onProductsChanged,
}) => {
  const [products, setProducts] = useState<Produto[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'ativos' | 'todos'>('ativos');

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Produto | null>(null);
  const [nome, setNome] = useState('');
  const [variacao, setVariacao] = useState('');
  const [precoCusto, setPrecoCusto] = useState('');
  const [precoVenda, setPrecoVenda] = useState('');
  const [estoqueAtual, setEstoqueAtual] = useState('0');
  const [ativo, setAtivo] = useState(true);

  const loadProducts = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('produtos')
        .select('*')
        .order('nome', { ascending: true });
      if (error) throw error;
      setProducts((data || []) as Produto[]);
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao carregar produtos');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadProducts();
  }, [loadProducts, refreshTrigger]);

  const openCreate = () => {
    setEditing(null);
    setNome('');
    setVariacao('');
    setPrecoCusto('');
    setPrecoVenda('');
    setEstoqueAtual('0');
    setAtivo(true);
    setIsModalOpen(true);
  };

  const openEdit = (p: Produto) => {
    setEditing(p);
    setNome(p.nome);
    setVariacao(p.variacao || '');
    setPrecoCusto(String(p.preco_custo ?? 0));
    setPrecoVenda(String(p.preco_venda ?? 0));
    setEstoqueAtual(String(p.estoque_atual ?? 0));
    setAtivo(p.ativo !== false);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const sale = Number(String(precoVenda).replace(',', '.'));
    const cost = Number(String(precoCusto).replace(',', '.')) || 0;
    const stock = parseInt(estoqueAtual, 10) || 0;

    if (!nome.trim()) {
      toast.error('Informe o nome do produto');
      return;
    }
    if (Number.isNaN(sale) || sale < 0) {
      toast.error('Informe um preço de venda válido');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        nome: nome.trim(),
        variacao: variacao.trim() || null,
        preco_custo: cost,
        preco_venda: sale,
        estoque_atual: stock,
        ativo,
      };

      if (editing) {
        const { error } = await supabase.from('produtos').update(payload).eq('id', editing.id);
        if (error) throw error;
        toast.success('Produto atualizado');
      } else {
        const { error } = await supabase.from('produtos').insert([payload]);
        if (error) throw error;
        toast.success('Produto cadastrado');
      }

      setIsModalOpen(false);
      await loadProducts();
      onProductsChanged();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao salvar produto');
    } finally {
      setSaving(false);
    }
  };

  const adjustStock = async (p: Produto, delta: number) => {
    const nextStock = Math.max(0, (Number(p.estoque_atual) || 0) + delta);
    setProducts((prev) =>
      prev.map((item) => (item.id === p.id ? { ...item, estoque_atual: nextStock } : item))
    );
    const { error } = await supabase
      .from('produtos')
      .update({ estoque_atual: nextStock })
      .eq('id', p.id);
    if (error) {
      toast.error('Erro ao ajustar estoque');
      loadProducts();
    } else {
      onProductsChanged();
    }
  };

  const handleDelete = async (p: Produto) => {
    try {
      const { error } = await supabase.from('produtos').delete().eq('id', p.id);
      if (error) throw error;
      setProducts((prev) => prev.filter((item) => item.id !== p.id));
      toast.success('Produto removido');
      onProductsChanged();
    } catch (err: any) {
      toast.error(err?.message || 'Não foi possível excluir (pode haver pedidos vinculados)');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      if (filterMode === 'ativos' && p.ativo === false) return false;
      if (!q) return true;
      return (
        p.nome.toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q)
      );
    });
  }, [products, search, filterMode]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Produtos
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Catálogo, margens de lucro e ajuste rápido de estoque.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Novo Produto
        </button>
      </div>

      {/* Filter & Search */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Buscar produto ou variação..."
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
          />
        </div>

        <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border self-start">
          {(
            [
              { id: 'ativos', label: 'Ativos' },
              { id: 'todos', label: 'Todos' },
            ] as const
          ).map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setFilterMode(tab.id)}
              className={`min-h-[38px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                filterMode === tab.id ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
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
            <div key={i} className="h-36 rounded-2xl bg-white border border-border animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">Nenhum produto encontrado</p>
          <p className="text-xs text-muted mt-1">
            Toque em "Novo Produto" para cadastrar itens no catálogo.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((p) => {
            const margin = (Number(p.preco_venda) || 0) - (Number(p.preco_custo) || 0);
            const lowStock = (Number(p.estoque_atual) || 0) <= 5;
            return (
              <article
                key={p.id}
                className={`bg-white rounded-2xl border border-border p-5 flex flex-col justify-between gap-4 ${
                  p.ativo === false ? 'opacity-65' : ''
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-ink truncate">
                      {p.nome}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted mt-0.5">
                      <span>{p.variacao || 'Padrão'}</span>
                      <span aria-hidden="true">·</span>
                      <span>{p.ativo ? 'Ativo' : 'Inativo'}</span>
                      {lowStock && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="text-amber-700 font-semibold">Estoque baixo</span>
                        </>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-ink hover:bg-slate-100 cursor-pointer"
                      aria-label={`Editar ${p.nome}`}
                    >
                      <Edit2 className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handleDelete(p)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-red-600 hover:bg-red-50 cursor-pointer"
                      aria-label={`Excluir ${p.nome}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {/* Prices & Margin */}
                <div className="grid grid-cols-3 gap-2 pt-3 border-t border-border">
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
                        margin >= 0 ? 'text-primary' : 'text-red-600'
                      }`}
                    >
                      {formatBRL(margin)}
                    </p>
                  </div>
                </div>

                {/* Quick Stock Adjuster */}
                <div className="flex items-center justify-between pt-3 border-t border-border">
                  <span className="text-xs font-semibold text-muted">Estoque atual</span>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={() => adjustStock(p, -1)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-border bg-slate-50 text-ink hover:bg-slate-100 cursor-pointer"
                      aria-label="Diminuir estoque"
                    >
                      <Minus className="w-4 h-4" />
                    </button>
                    <span
                      className={`font-mono-num min-w-[36px] text-center text-base font-bold ${
                        lowStock ? 'text-amber-700' : 'text-ink'
                      }`}
                    >
                      {p.estoque_atual}
                    </span>
                    <button
                      type="button"
                      onClick={() => adjustStock(p, 1)}
                      className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl border border-border bg-slate-50 text-ink hover:bg-slate-100 cursor-pointer"
                      aria-label="Aumentar estoque"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Create/Edit Modal */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
              <h3 className="font-display text-lg font-bold text-ink">
                {editing ? 'Editar Produto' : 'Novo Produto'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Nome *</label>
                <input
                  required
                  type="text"
                  placeholder="Ex: Ovos Caipiras"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Variação</label>
                <input
                  type="text"
                  placeholder="Ex: Bandeja 30 un, Pote 500g..."
                  value={variacao}
                  onChange={(e) => setVariacao(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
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
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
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
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Estoque Atual</label>
                <input
                  type="number"
                  min="0"
                  inputMode="numeric"
                  value={estoqueAtual}
                  onChange={(e) => setEstoqueAtual(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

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
                  {saving ? 'Salvando...' : 'Salvar Produto'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
