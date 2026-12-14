import React, { useEffect, useMemo, useState } from 'react';
import { Minus, Plus, Search, ShoppingBag, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { formatBRL, todayISO } from '../lib/format';
import { Cliente, PaymentMethod, Produto } from '../types/gema';

interface NewOrderModalProps {
  isOpen: boolean;
  preselectedClient: Cliente | null;
  onClose: () => void;
  onOrderCreated: () => void;
}

interface CartLine {
  produto: Produto;
  quantidade: number;
}

export const NewOrderModal: React.FC<NewOrderModalProps> = ({
  isOpen,
  preselectedClient,
  onClose,
  onOrderCreated,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [products, setProducts] = useState<Produto[]>([]);
  const [loadingData, setLoadingData] = useState(false);

  const [clientMode, setClientMode] = useState<'cadastrado' | 'avulso'>('cadastrado');
  const [selectedClientId, setSelectedClientId] = useState('');
  const [avulsoNome, setAvulsoNome] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [formaPagamento, setFormaPagamento] = useState<PaymentMethod>('pix');
  const [dataEntrega, setDataEntrega] = useState(todayISO());
  const [observacoes, setObservacoes] = useState('');
  const [productSearch, setProductSearch] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!isOpen) return;

    const load = async () => {
      setLoadingData(true);
      try {
        const [cRes, pRes] = await Promise.all([
          supabase.from('clientes').select('*').order('nome', { ascending: true }),
          supabase
            .from('produtos')
            .select('*')
            .eq('ativo', true)
            .order('nome', { ascending: true }),
        ]);

        const loadedClients = (cRes.data || []) as Cliente[];
        const loadedProducts = (pRes.data || []) as Produto[];
        setClients(loadedClients);
        setProducts(loadedProducts);

        if (preselectedClient) {
          setClientMode('cadastrado');
          setSelectedClientId(preselectedClient.id);
          setTaxaEntrega(String(preselectedClient.taxa_entrega_padrao ?? 0));
        } else {
          setClientMode('cadastrado');
          setSelectedClientId('');
          setTaxaEntrega('0');
        }
      } catch {
        toast.error('Erro ao carregar clientes e produtos');
      } finally {
        setLoadingData(false);
      }
    };

    setAvulsoNome('');
    setFormaPagamento('pix');
    setDataEntrega(todayISO());
    setObservacoes('');
    setProductSearch('');
    setCart([]);
    load();
  }, [isOpen, preselectedClient]);

  const handleSelectClient = (clientId: string) => {
    setSelectedClientId(clientId);
    const found = clients.find((c) => c.id === clientId);
    if (found) {
      setTaxaEntrega(String(found.taxa_entrega_padrao ?? 0));
    }
  };

  const addProduct = (p: Produto) => {
    setCart((prev) => {
      const existing = prev.find((line) => line.produto.id === p.id);
      if (existing) {
        return prev.map((line) =>
          line.produto.id === p.id
            ? { ...line, quantidade: line.quantidade + 1 }
            : line
        );
      }
      return [...prev, { produto: p, quantidade: 1 }];
    });
  };

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((line) =>
          line.produto.id === productId
            ? { ...line, quantidade: line.quantidade + delta }
            : line
        )
        .filter((line) => line.quantidade > 0)
    );
  };

  const totals = useMemo(() => {
    const valorProdutos = cart.reduce(
      (sum, line) => sum + (Number(line.produto.preco_venda) || 0) * line.quantidade,
      0
    );
    const lucroEstimado = cart.reduce(
      (sum, line) =>
        sum +
        ((Number(line.produto.preco_venda) || 0) -
          (Number(line.produto.preco_custo) || 0)) *
          line.quantidade,
      0
    );
    const delivery = Number(String(taxaEntrega).replace(',', '.')) || 0;
    const valorTotal = valorProdutos + delivery;

    return { valorProdutos, delivery, valorTotal, lucroEstimado };
  }, [cart, taxaEntrega]);

  const filteredProducts = useMemo(() => {
    const q = productSearch.trim().toLowerCase();
    if (!q) return products;
    return products.filter(
      (p) =>
        p.nome.toLowerCase().includes(q) ||
        (p.variacao || '').toLowerCase().includes(q)
    );
  }, [products, productSearch]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();

    let clienteId: string | null = null;
    let clienteNome = '';

    if (clientMode === 'cadastrado') {
      const found = clients.find((c) => c.id === selectedClientId);
      if (!found) {
        toast.error('Selecione um cliente cadastrado ou use "Cliente Avulso"');
        return;
      }
      clienteId = found.id;
      clienteNome = found.nome;
    } else {
      if (!avulsoNome.trim()) {
        toast.error('Digite o nome do cliente');
        return;
      }
      clienteNome = avulsoNome.trim();
    }

    if (cart.length === 0) {
      toast.error('Adicione pelo menos um produto ao pedido');
      return;
    }

    setSaving(true);
    try {
      // 1. Insert order into pedidos
      const { data: orderData, error: orderErr } = await supabase
        .from('pedidos')
        .insert([
          {
            cliente_id: clienteId,
            cliente_nome: clienteNome,
            status: 'pendente',
            forma_pagamento: formaPagamento,
            valor_produtos: totals.valorProdutos,
            taxa_entrega: totals.delivery,
            valor_total: totals.valorTotal,
            lucro_estimado: totals.lucroEstimado,
            data_entrega: dataEntrega || todayISO(),
            observacoes: observacoes.trim() || null,
          },
        ])
        .select()
        .single();

      if (orderErr) throw orderErr;

      // 2. Insert items into pedido_itens
      const itemsPayload = cart.map((line) => ({
        pedido_id: orderData.id,
        produto_id: line.produto.id,
        produto_nome: line.produto.variacao
          ? `${line.produto.nome} (${line.produto.variacao})`
          : line.produto.nome,
        quantidade: line.quantidade,
        preco_unitario_venda: Number(line.produto.preco_venda) || 0,
        preco_unitario_custo: Number(line.produto.preco_custo) || 0,
      }));

      const { error: itemsErr } = await supabase.from('pedido_itens').insert(itemsPayload);
      if (itemsErr) throw itemsErr;

      // 3. Deduct stock from produtos
      for (const line of cart) {
        const nextStock = Math.max(0, (Number(line.produto.estoque_atual) || 0) - line.quantidade);
        await supabase
          .from('produtos')
          .update({ estoque_atual: nextStock })
          .eq('id', line.produto.id);
      }

      toast.success('Pedido criado e estoque atualizado');
      onOrderCreated();
      onClose();
    } catch (err: any) {
      console.error('NewOrder error:', err);
      toast.error(err?.message || 'Erro ao salvar pedido');
    } finally {
      setSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
        <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <ShoppingBag className="w-5 h-5 text-primary" />
            <h2 className="font-display text-lg font-bold text-ink">Novo Pedido</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-6 space-y-5">
          {/* Cliente */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <label className="text-xs font-semibold text-muted">Cliente</label>
              <div className="inline-flex p-0.5 bg-slate-100 rounded-lg border border-border">
                <button
                  type="button"
                  onClick={() => setClientMode('cadastrado')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    clientMode === 'cadastrado' ? 'bg-white text-ink shadow-xs' : 'text-muted'
                  }`}
                >
                  Cadastrado
                </button>
                <button
                  type="button"
                  onClick={() => setClientMode('avulso')}
                  className={`px-3 py-1 rounded-md text-xs font-semibold cursor-pointer ${
                    clientMode === 'avulso' ? 'bg-white text-ink shadow-xs' : 'text-muted'
                  }`}
                >
                  Avulso
                </button>
              </div>
            </div>

            {clientMode === 'cadastrado' ? (
              <select
                value={selectedClientId}
                onChange={(e) => handleSelectClient(e.target.value)}
                disabled={loadingData}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              >
                <option value="">Selecione um cliente...</option>
                {clients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.nome} {c.bairro ? `(${c.bairro})` : ''}
                  </option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Nome do cliente avulso..."
                value={avulsoNome}
                onChange={(e) => setAvulsoNome(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            )}
          </div>

          {/* Produtos */}
          <div className="space-y-3">
            <div className="flex items-center justify-between">
              <label className="text-xs font-semibold text-muted">Adicionar Produtos</label>
              <span className="text-xs text-muted tabular-nums">
                {cart.reduce((s, l) => s + l.quantidade, 0)} item(ns)
              </span>
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                placeholder="Filtrar produtos ativos..."
                value={productSearch}
                onChange={(e) => setProductSearch(e.target.value)}
                className="w-full min-h-[44px] pl-10 pr-4 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto pr-1">
              {filteredProducts.map((p) => {
                const inCart = cart.find((l) => l.produto.id === p.id);
                return (
                  <button
                    key={p.id}
                    type="button"
                    onClick={() => addProduct(p)}
                    className={`min-h-[54px] p-3 rounded-xl border text-left transition-colors flex items-center justify-between gap-2 cursor-pointer ${
                      inCart
                        ? 'border-primary bg-teal-50/60'
                        : 'border-border bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">{p.nome}</p>
                      <p className="text-xs text-muted truncate">
                        {p.variacao || 'Padrão'} · Estoque: {p.estoque_atual}
                      </p>
                    </div>
                    <div className="text-right shrink-0">
                      <p className="font-mono-num text-sm font-bold text-primary">
                        {formatBRL(p.preco_venda)}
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
              {!loadingData && filteredProducts.length === 0 && (
                <p className="col-span-full text-xs text-muted py-4 text-center">
                  Nenhum produto ativo disponível.
                </p>
              )}
            </div>

            {/* Selected Cart Lines */}
            {cart.length > 0 && (
              <div className="border border-border rounded-xl divide-y divide-border bg-slate-50/70">
                {cart.map((line) => (
                  <div
                    key={line.produto.id}
                    className="px-3.5 py-2.5 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-semibold text-ink truncate">
                        {line.produto.nome}
                      </p>
                      <p className="text-xs text-muted font-mono-num">
                        {formatBRL(line.produto.preco_venda)} × {line.quantidade} ={' '}
                        <strong className="text-ink">
                          {formatBRL(line.produto.preco_venda * line.quantidade)}
                        </strong>
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQty(line.produto.id, -1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-border text-ink hover:bg-slate-100 cursor-pointer"
                        aria-label="Diminuir quantidade"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="font-mono-num min-w-[28px] text-center text-sm font-bold">
                        {line.quantidade}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(line.produto.id, 1)}
                        className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg bg-white border border-border text-ink hover:bg-slate-100 cursor-pointer"
                        aria-label="Aumentar quantidade"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Delivery fee, date & payment */}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">Taxa de Entrega (R$)</label>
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

            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">Data da Entrega</label>
              <input
                type="date"
                value={dataEntrega}
                onChange={(e) => setDataEntrega(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Forma de Pagamento</label>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  { id: 'pix', label: 'PIX' },
                  { id: 'dinheiro', label: 'Dinheiro' },
                  { id: 'cartao', label: 'Cartão' },
                ] as const
              ).map((pm) => (
                <button
                  key={pm.id}
                  type="button"
                  onClick={() => setFormaPagamento(pm.id)}
                  className={`min-h-[44px] rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                    formaPagamento === pm.id
                      ? 'bg-ink text-white border-ink'
                      : 'bg-white text-muted border-border hover:text-ink'
                  }`}
                >
                  {pm.label}
                </button>
              ))}
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Observações</label>
            <input
              type="text"
              placeholder="Troco, horário de entrega..."
              value={observacoes}
              onChange={(e) => setObservacoes(e.target.value)}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </form>

        {/* Sticky Bottom Summary & Confirm CTA */}
        <div className="px-6 py-4 border-t border-border bg-slate-50 space-y-3 shrink-0">
          <div className="flex items-center justify-between text-xs text-muted">
            <span>
              Produtos: <strong className="font-mono-num text-ink">{formatBRL(totals.valorProdutos)}</strong>
              {' · '}
              Lucro est.: <strong className="font-mono-num text-primary">{formatBRL(totals.lucroEstimado)}</strong>
            </span>
            <span className="font-mono-num text-lg font-bold text-ink">
              {formatBRL(totals.valorTotal)}
            </span>
          </div>

          <div className="flex gap-3">
            <button
              type="button"
              onClick={onClose}
              className="flex-1 min-h-[48px] rounded-xl border border-border bg-white text-sm font-semibold text-muted hover:bg-slate-100 cursor-pointer"
            >
              Cancelar
            </button>
            <button
              type="button"
              disabled={saving || cart.length === 0}
              onClick={handleSubmit}
              className="flex-[2] min-h-[48px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
            >
              {saving ? 'Salvando...' : 'Confirmar Pedido'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
