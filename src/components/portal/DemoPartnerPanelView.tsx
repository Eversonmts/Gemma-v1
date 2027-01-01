import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  LogOut,
  MapPin,
  Package,
  Store,
  Truck,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import { getTrackedOrderStatusMeta } from '../../lib/storefrontTracking';
import {
  clearDemoPartnerSession,
  DemoOrder,
  DemoPartnerSession,
  getDemoOrders,
  getDemoPartnerStoreById,
  subscribePortalDemoState,
  updateDemoOrderStatus,
} from '../../lib/portalDemoData';
import { applyGlobalLojakyIdentity } from '../../lib/systemBranding';

interface DemoPartnerPanelViewProps {
  session: DemoPartnerSession;
  onExit: () => void;
}

export const DemoPartnerPanelView: React.FC<DemoPartnerPanelViewProps> = ({
  session,
  onExit,
}) => {
  const [activeTab, setActiveTab] = useState<'pedidos' | 'produtos'>('pedidos');
  const [orderFilter, setOrderFilter] = useState<
    'em_analise' | 'pendente' | 'em_rota' | 'entregue' | 'todos'
  >('em_analise');
  const [tick, setTick] = useState(0);

  const store = useMemo(
    () => getDemoPartnerStoreById(session.empresaId),
    [session.empresaId, tick]
  );

  useEffect(() => {
    applyGlobalLojakyIdentity(`Lojaky — ${session.nome} (DEMO)`);
    return subscribePortalDemoState(() => setTick((t) => t + 1));
  }, [session.nome]);

  const orders = useMemo<DemoOrder[]>(() => {
    if (!store) return [];
    return getDemoOrders({ empresaId: store.id });
  }, [store, tick]);

  const counts = useMemo(
    () => ({
      em_analise: orders.filter((o) => o.status === 'em_analise').length,
      pendente: orders.filter((o) => o.status === 'pendente').length,
      em_rota: orders.filter((o) => o.status === 'em_rota').length,
      entregue: orders.filter((o) => o.status === 'entregue').length,
      todos: orders.length,
    }),
    [orders]
  );

  const filteredOrders =
    orderFilter === 'todos' ? orders : orders.filter((o) => o.status === orderFilter);

  const handleStatusChange = (
    orderId: string,
    next: DemoOrder['status'],
    msg: string
  ) => {
    const res = updateDemoOrderStatus(orderId, next);
    if (res) {
      toast.success(msg);
      setTick((t) => t + 1);
    }
  };

  const handleExit = () => {
    clearDemoPartnerSession();
    onExit();
  };

  if (!store) {
    return (
      <div className="min-h-screen flex items-center justify-center p-6 bg-[#F4F6FA]">
        <div className="bg-white border rounded-2xl p-6 text-center space-y-3">
          <p className="text-sm font-bold">Loja demo não encontrada.</p>
          <button
            type="button"
            onClick={handleExit}
            className="h-10 px-4 rounded-xl bg-[#0F172A] text-white text-xs font-bold cursor-pointer"
          >
            Voltar
          </button>
        </div>
      </div>
    );
  }

  return (
    <div
      className="min-h-screen bg-[#EAECEF] text-[#0F172A] flex"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* Sidebar isolada do parceiro demo */}
      <aside className="hidden md:flex md:flex-col w-64 shrink-0 bg-[#EAECEF] p-4 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-1">
            <div
              className="w-10 h-10 rounded-xl text-white font-extrabold text-sm flex items-center justify-center shrink-0"
              style={{ backgroundColor: store.cor_primaria }}
            >
              {store.nome.slice(0, 2).toUpperCase()}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate">{store.nome}</p>
              <span className="inline-flex px-1.5 py-0.5 rounded bg-amber-200 text-amber-950 text-[10px] font-extrabold">
                DEMO PARCEIRO
              </span>
            </div>
          </div>

          <nav className="space-y-1">
            <button
              type="button"
              onClick={() => setActiveTab('pedidos')}
              className={`w-full h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer ${
                activeTab === 'pedidos'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:bg-white/60'
              }`}
            >
              <span className="inline-flex items-center gap-2">
                <Clock className="w-4 h-4" />
                <span>Pedidos</span>
              </span>
              {counts.em_analise > 0 && (
                <span className="px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-900 text-[10px] font-extrabold tabular-nums">
                  {counts.em_analise}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('produtos')}
              className={`w-full h-10 px-3 rounded-xl text-xs font-bold flex items-center gap-2 cursor-pointer ${
                activeTab === 'produtos'
                  ? 'bg-white text-[#0F172A] shadow-xs'
                  : 'text-[#475569] hover:bg-white/60'
              }`}
            >
              <Package className="w-4 h-4" />
              <span>Produtos ({store.produtos.length})</span>
            </button>

            <a
              href={`/lojavirtual/${store.slug}`}
              target="_blank"
              rel="noopener noreferrer"
              className="w-full h-10 px-3 rounded-xl text-xs font-bold text-[#475569] hover:bg-white/60 flex items-center justify-between"
            >
              <span className="inline-flex items-center gap-2">
                <Store className="w-4 h-4" />
                <span>Ver loja pública</span>
              </span>
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </nav>
        </div>

        <button
          type="button"
          onClick={handleExit}
          className="h-10 px-3 rounded-xl bg-white border border-[#DCE2EC] text-xs font-bold text-rose-700 hover:bg-rose-50 inline-flex items-center justify-center gap-2 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sair do modo demo</span>
        </button>
      </aside>

      {/* Área principal */}
      <main className="flex-1 bg-white md:rounded-tl-3xl md:my-2 md:mr-2 shadow-sm min-w-0 flex flex-col">
        <header className="px-4 sm:px-6 py-4 border-b border-[#E6E9EF] flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-extrabold truncate">{store.nome}</h1>
              <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-900 border border-amber-200 text-[10px] font-extrabold">
                DEMO
              </span>
            </div>
            <p className="text-xs text-[#64748B]">
              Ambiente isolado · empresa_id: <span className="tabular-nums font-semibold">{store.id}</span>
            </p>
          </div>
          <div className="flex items-center gap-2">
            <a
              href={`/lojavirtual/${store.slug}`}
              className="md:hidden h-9 px-3 rounded-xl border border-[#DCE2EC] text-xs font-bold inline-flex items-center gap-1.5"
            >
              <Store className="w-3.5 h-3.5" />
              <span>Loja</span>
            </a>
            <button
              type="button"
              onClick={handleExit}
              className="h-9 px-3 rounded-xl bg-[#0F172A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Voltar ao Admin / Sair</span>
            </button>
          </div>
        </header>

        <div className="p-4 sm:p-6 space-y-5 flex-1">
          {/* Tabs mobile */}
          <div className="flex md:hidden items-center gap-2">
            <button
              type="button"
              onClick={() => setActiveTab('pedidos')}
              className={`h-9 px-3 rounded-xl text-xs font-bold border ${
                activeTab === 'pedidos'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white border-[#DCE2EC] text-[#475569]'
              }`}
            >
              Pedidos ({orders.length})
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('produtos')}
              className={`h-9 px-3 rounded-xl text-xs font-bold border ${
                activeTab === 'produtos'
                  ? 'bg-[#0F172A] text-white border-[#0F172A]'
                  : 'bg-white border-[#DCE2EC] text-[#475569]'
              }`}
            >
              Produtos ({store.produtos.length})
            </button>
          </div>

          {activeTab === 'pedidos' ? (
            <>
              {/* Filtros de status */}
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {(
                  [
                    { key: 'em_analise', label: 'Em Análise', count: counts.em_analise },
                    { key: 'pendente', label: 'Pendentes', count: counts.pendente },
                    { key: 'em_rota', label: 'Em Rota', count: counts.em_rota },
                    { key: 'entregue', label: 'Entregues', count: counts.entregue },
                    { key: 'todos', label: 'Todos', count: counts.todos },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.key}
                    type="button"
                    onClick={() => setOrderFilter(tab.key)}
                    className={`h-9 px-3.5 rounded-xl text-xs font-bold border shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                      orderFilter === tab.key
                        ? 'bg-[#0F172A] text-white border-[#0F172A]'
                        : 'bg-[#F8FAFC] text-[#475569] border-[#E2E8F0] hover:bg-[#F1F5F9]'
                    }`}
                  >
                    <span>{tab.label}</span>
                    <span className="tabular-nums opacity-80">{tab.count}</span>
                  </button>
                ))}
              </div>

              {filteredOrders.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-[#DCE2EC] rounded-2xl space-y-1.5">
                  <p className="text-sm font-bold text-[#334155]">
                    Nenhum pedido neste status
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Novos pedidos feitos na loja {store.nome} nascem em Em Análise.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {filteredOrders.map((ord) => {
                    const meta = getTrackedOrderStatusMeta(ord.status);
                    return (
                      <article
                        key={ord.id}
                        className="border border-[#E6E9EF] rounded-2xl p-4 space-y-3 bg-[#FAFBFD]"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="text-xs font-extrabold tabular-nums">
                                #{ord.codigo_curto}
                              </span>
                              <span className="px-1.5 py-0.5 rounded bg-slate-200/70 text-[10px] font-bold uppercase text-[#475569]">
                                canal: {ord.canal}
                              </span>
                            </div>
                            <p className="text-sm font-extrabold text-[#0F172A] mt-0.5">
                              {ord.cliente_nome}
                            </p>
                          </div>
                          <span
                            className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border ${meta.badgeClass}`}
                          >
                            {meta.label}
                          </span>
                        </div>

                        <p className="text-xs text-[#334155] font-medium">
                          {ord.itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', ')}
                        </p>

                        <p className="text-xs text-[#64748B] flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>{ord.endereco_resumo}</span>
                        </p>

                        <div className="flex items-center justify-between pt-2 border-t border-[#E6E9EF]">
                          <span className="text-xs text-[#64748B] capitalize">
                            Pagamento: <strong className="text-[#0F172A]">{ord.forma_pagamento}</strong>
                          </span>
                          <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                            {formatBRL(ord.valor_total)}
                          </span>
                        </div>

                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {ord.status === 'em_analise' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleStatusChange(
                                  ord.id,
                                  'pendente',
                                  'Pedido aprovado e movido para Pendentes!'
                                )
                              }
                              className="flex-1 h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Aprovar pedido</span>
                            </button>
                          )}

                          {ord.status === 'pendente' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleStatusChange(ord.id, 'em_rota', 'Pedido saiu para entrega!')
                              }
                              className="flex-1 h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>Despachar</span>
                            </button>
                          )}

                          {ord.status === 'em_rota' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleStatusChange(ord.id, 'entregue', 'Pedido marcado como entregue!')
                              }
                              className="flex-1 h-9 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Marcar entregue</span>
                            </button>
                          )}

                          {ord.status !== 'entregue' && ord.status !== 'cancelado' && (
                            <button
                              type="button"
                              onClick={() =>
                                handleStatusChange(ord.id, 'cancelado', 'Pedido cancelado.')
                              }
                              className="h-9 px-3 rounded-xl border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 text-xs font-bold cursor-pointer inline-flex items-center gap-1"
                            >
                              <XCircle className="w-3.5 h-3.5" />
                              <span>Cancelar</span>
                            </button>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              )}
            </>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
              {store.produtos.map((p) => (
                <div
                  key={p.id}
                  className="border border-[#E6E9EF] rounded-2xl p-4 space-y-2 bg-[#FAFBFD]"
                >
                  <div className="flex items-start justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-[#0F172A]">{p.nome}</h3>
                    <span className="px-2 py-0.5 rounded bg-slate-200/70 text-[10px] font-bold text-[#475569]">
                      {p.variacao}
                    </span>
                  </div>
                  <p className="text-xs text-[#64748B]">{p.descricao}</p>
                  <div className="flex items-center justify-between pt-2 border-t border-[#E6E9EF]">
                    <span className="text-xs text-[#64748B]">
                      Estoque: <strong className="tabular-nums">{p.estoque_atual}</strong>
                    </span>
                    <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                      {formatBRL(p.preco_venda)}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      </main>
    </div>
  );
};
