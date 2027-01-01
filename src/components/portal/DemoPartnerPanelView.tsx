import React, { useEffect, useMemo, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  Flame,
  LogOut,
  MapPin,
  Package,
  Printer,
  Settings,
  Store,
  Truck,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import { getTrackedOrderStatusMeta } from '../../lib/storefrontTracking';
import {
  clearDemoPartnerSession,
  createDemoOrder,
  DemoOrder,
  DemoPartnerSession,
  getDemoOrders,
  getDemoPartnerStoreById,
  subscribePortalDemoState,
  updateDemoOrderStatus,
} from '../../lib/portalDemoData';
import {
  getPrintDestinationLabel,
  getStoreOpenStatus,
  readPartnerWorkspace,
  subscribePartnerWorkspace,
  type PartnerWorkspaceState,
  type PizzaBuildSelection,
} from '../../lib/partnerConfigApi';
import { applyGlobalLojakyIdentity } from '../../lib/systemBranding';
import { PartnerSettingsTab } from './PartnerSettingsTab';
import { PartnerCatalogTab } from './PartnerCatalogTab';
import { PizzaBuilderModal } from './PizzaBuilderModal';
import { DualThermalLabelModal } from './DualThermalLabelModal';

interface DemoPartnerPanelViewProps {
  session: DemoPartnerSession;
  onExit: () => void;
}

export const DemoPartnerPanelView: React.FC<DemoPartnerPanelViewProps> = ({
  session,
  onExit,
}) => {
  const [activeTab, setActiveTab] = useState<
    'pedidos' | 'catalogo' | 'configuracoes' | 'impressao'
  >('pedidos');
  const [orderFilter, setOrderFilter] = useState<
    'em_analise' | 'pendente' | 'em_rota' | 'entregue' | 'todos'
  >('em_analise');
  const [tick, setTick] = useState(0);
  const [wsTick, setWsTick] = useState(0);

  // Modais operacionais
  const [isPizzaBuilderOpen, setIsPizzaBuilderOpen] = useState(false);
  const [printOrder, setPrintOrder] = useState<DemoOrder | null>(null);
  const [pizzaMetaByOrder, setPizzaMetaByOrder] = useState<
    Record<
      string,
      { tamanho?: string; sabores?: string[]; borda?: string; exclusoes?: string[] }
    >
  >({});

  const demoStore = useMemo(
    () => getDemoPartnerStoreById(session.empresaId),
    [session.empresaId, tick]
  );

  const isPizzaria = useMemo(() => {
    const lower = `${session.nome} ${session.slug}`.toLowerCase();
    return lower.includes('pizza') || demoStore?.categoria === 'Pizzarias';
  }, [session.nome, session.slug, demoStore]);

  const workspace = useMemo<PartnerWorkspaceState>(() => {
    return readPartnerWorkspace(session.empresaId, {
      nome: demoStore?.nome || session.nome,
      slug: demoStore?.slug || session.slug,
      descricao: demoStore?.descricao,
      tipo: isPizzaria
        ? 'pizzaria'
        : session.slug.includes('gas')
          ? 'distribuidora_gas'
          : session.slug.includes('caipira')
            ? 'aviario'
            : 'padrao',
    });
  }, [session.empresaId, session.nome, session.slug, demoStore, isPizzaria, wsTick]);

  const openStatus = useMemo(
    () => getStoreOpenStatus(workspace.config),
    [workspace.config]
  );

  useEffect(() => {
    applyGlobalLojakyIdentity(`Lojaky — ${workspace.config.nome_exibicao}`);
    const unsubDemo = subscribePortalDemoState(() => setTick((t) => t + 1));
    const unsubWs = subscribePartnerWorkspace((changedId) => {
      if (!changedId || changedId === session.empresaId) {
        setWsTick((t) => t + 1);
      }
    });
    return () => {
      unsubDemo();
      unsubWs();
    };
  }, [session.empresaId, workspace.config.nome_exibicao]);

  const orders = useMemo<DemoOrder[]>(() => {
    return getDemoOrders({ empresaId: session.empresaId });
  }, [session.empresaId, tick]);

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

  const handlePizzaBuiltOrder = (selection: PizzaBuildSelection) => {
    const obsParts = [
      selection.exclusoes.length > 0
        ? `Exclusões: ${selection.exclusoes.join(', ')}`
        : '',
      selection.observacoes,
    ].filter(Boolean);

    const created = createDemoOrder({
      empresaId: session.empresaId,
      empresaSlug: session.slug,
      empresaNome: workspace.config.nome_exibicao,
      clienteNome: 'Cliente Balcão / Teste Montador',
      clienteTelefone: '41999990000',
      endereco: 'Rua das Flores',
      numero: '120',
      bairro: 'Centro',
      cidade: 'Pinhais',
      estado: 'PR',
      formaPagamento: 'pix',
      canal: 'portal',
      taxaEntrega: demoStore?.taxa_entrega_padrao ?? 8,
      itens: [
        {
          produto_id: `pizza-${Date.now()}`,
          nome: selection.resumo_cozinha,
          quantidade: 1,
          preco_unitario: selection.preco_total,
          subtotal: selection.preco_total,
        },
      ],
      observacoes: obsParts.join(' · ') || null,
    });

    setPizzaMetaByOrder((prev) => ({
      ...prev,
      [created.id]: {
        tamanho: `${selection.tamanho.nome} (${selection.tamanho.fatias} fatias)`,
        sabores: selection.sabores.map((s) => s.nome),
        borda: selection.borda.nome,
        exclusoes: selection.exclusoes,
      },
    }));

    setOrderFilter('em_analise');
    setActiveTab('pedidos');
    setTick((t) => t + 1);
    toast.success(`Pedido #${created.codigo_curto} criado em Em Análise!`);
  };

  const handleExit = () => {
    clearDemoPartnerSession();
    onExit();
  };

  const primaryColor = demoStore?.cor_primaria || '#0052FF';

  const navItems = [
    {
      id: 'pedidos' as const,
      label: 'Pedidos',
      icon: Clock,
      badge: counts.em_analise > 0 ? counts.em_analise : undefined,
    },
    {
      id: 'catalogo' as const,
      label: 'Catálogo & Combos',
      icon: Package,
      badge: workspace.produtos.length + workspace.combos.length,
    },
    {
      id: 'impressao' as const,
      label: 'Fila de Impressão',
      icon: Printer,
      badge: workspace.fila_impressao.length > 0 ? workspace.fila_impressao.length : undefined,
    },
    {
      id: 'configuracoes' as const,
      label: 'Configurações da Loja',
      icon: Settings,
    },
  ];

  return (
    <div
      className="min-h-screen bg-[#EAECEF] text-[#0F172A] flex"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif" }}
    >
      {/* Sidebar isolada do parceiro */}
      <aside className="hidden md:flex md:flex-col w-64 shrink-0 bg-[#EAECEF] p-4 justify-between">
        <div className="space-y-6">
          <div className="flex items-center gap-3 px-1">
            <div
              className="w-10 h-10 rounded-xl text-white font-extrabold text-sm flex items-center justify-center shrink-0 overflow-hidden"
              style={{ backgroundColor: primaryColor }}
            >
              {workspace.config.logo_url ? (
                <img
                  src={workspace.config.logo_url}
                  alt={workspace.config.nome_exibicao}
                  className="w-full h-full object-cover"
                />
              ) : (
                workspace.config.nome_exibicao.slice(0, 2).toUpperCase()
              )}
            </div>
            <div className="min-w-0">
              <p className="text-sm font-extrabold truncate">
                {workspace.config.nome_exibicao}
              </p>
              <span
                className={`inline-flex px-1.5 py-0.5 rounded text-[10px] font-extrabold ${
                  openStatus.aberto
                    ? 'bg-emerald-200 text-emerald-950'
                    : 'bg-rose-200 text-rose-950'
                }`}
              >
                {openStatus.aberto ? 'ABERTO' : 'FECHADO'}
              </span>
            </div>
          </div>

          <nav className="space-y-1">
            {navItems.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`w-full h-10 px-3 rounded-xl text-xs font-bold flex items-center justify-between cursor-pointer transition-colors ${
                    active
                      ? 'bg-white text-[#0F172A] shadow-xs'
                      : 'text-[#475569] hover:bg-white/60'
                  }`}
                >
                  <span className="inline-flex items-center gap-2 truncate">
                    <Icon className="w-4 h-4 shrink-0" />
                    <span className="truncate">{item.label}</span>
                  </span>
                  {item.badge !== undefined && (
                    <span className="px-1.5 py-0.5 rounded-md bg-slate-200 text-[#0F172A] text-[10px] font-extrabold tabular-nums">
                      {item.badge}
                    </span>
                  )}
                </button>
              );
            })}

            {isPizzaria && (
              <button
                type="button"
                onClick={() => setIsPizzaBuilderOpen(true)}
                className="w-full h-10 px-3 rounded-xl text-xs font-extrabold bg-orange-600 hover:bg-orange-700 text-white flex items-center gap-2 cursor-pointer mt-2"
              >
                <Flame className="w-4 h-4 shrink-0" />
                <span>Montador de Pizza</span>
              </button>
            )}

            <a
              href={`/lojavirtual/${session.slug}`}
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
          <span>Voltar ao Admin / Sair</span>
        </button>
      </aside>

      {/* Área principal */}
      <main className="flex-1 bg-white md:rounded-tl-3xl md:my-2 md:mr-2 shadow-sm min-w-0 flex flex-col">
        <header className="px-4 sm:px-6 py-4 border-b border-[#E6E9EF] flex items-center justify-between gap-3 flex-wrap">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="text-lg font-extrabold truncate">
                {workspace.config.nome_exibicao}
              </h1>
              <span
                className={`px-2 py-0.5 rounded-md text-[10px] font-extrabold border ${
                  openStatus.aberto
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                    : 'bg-rose-50 text-rose-800 border-rose-200'
                }`}
              >
                {openStatus.label} · {openStatus.detalhe}
              </span>
            </div>
            <p className="text-xs text-[#64748B]">
              Ambiente isolado · parceiro_id:{' '}
              <span className="tabular-nums font-semibold">{session.empresaId}</span>
            </p>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {isPizzaria && (
              <button
                type="button"
                onClick={() => setIsPizzaBuilderOpen(true)}
                className="h-9 px-3 rounded-xl bg-orange-600 hover:bg-orange-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Flame className="w-3.5 h-3.5" />
                <span>Montar pizza</span>
              </button>
            )}
            <button
              type="button"
              onClick={handleExit}
              className="h-9 px-3 rounded-xl bg-[#0F172A] text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Voltar</span>
            </button>
          </div>
        </header>

        <div className="p-4 sm:p-6 space-y-5 flex-1">
          {/* Tabs mobile */}
          <div className="flex md:hidden items-center gap-2 overflow-x-auto pb-1">
            {navItems.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setActiveTab(item.id)}
                className={`h-9 px-3 rounded-xl text-xs font-bold border shrink-0 ${
                  activeTab === item.id
                    ? 'bg-[#0F172A] text-white border-[#0F172A]'
                    : 'bg-white border-[#DCE2EC] text-[#475569]'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          {/* ABA PEDIDOS */}
          {activeTab === 'pedidos' && (
            <>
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
                <div className="py-12 text-center border border-dashed border-[#DCE2EC] rounded-2xl space-y-2">
                  <p className="text-sm font-bold text-[#334155]">
                    Nenhum pedido neste status
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Novos pedidos nascem explicitamente em Em Análise e passam para Pendente ao aprovar.
                  </p>
                  {isPizzaria && (
                    <button
                      type="button"
                      onClick={() => setIsPizzaBuilderOpen(true)}
                      className="h-9 px-4 rounded-xl bg-orange-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>Criar pedido teste no Montador</span>
                    </button>
                  )}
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

                        {ord.observacoes && (
                          <p className="text-[11px] text-amber-900 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 font-medium">
                            {ord.observacoes}
                          </p>
                        )}

                        <p className="text-xs text-[#64748B] flex items-center gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                          <span>{ord.endereco_resumo}</span>
                        </p>

                        <div className="flex items-center justify-between pt-2 border-t border-[#E6E9EF]">
                          <span className="text-xs text-[#64748B] capitalize">
                            Pagamento:{' '}
                            <strong className="text-[#0F172A]">{ord.forma_pagamento}</strong>
                          </span>
                          <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                            {formatBRL(ord.valor_total)}
                          </span>
                        </div>

                        {/* Botão Etiquetas Duplas (Cozinha + Entrega) */}
                        <button
                          type="button"
                          onClick={() => setPrintOrder(ord)}
                          className="w-full h-9 px-3 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                        >
                          <Printer className="w-3.5 h-3.5 text-[#0052FF]" />
                          <span>Imprimir Etiquetas (Cozinha + Entrega)</span>
                        </button>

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
                                handleStatusChange(
                                  ord.id,
                                  'em_rota',
                                  'Pedido saiu para entrega!'
                                )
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
                                handleStatusChange(
                                  ord.id,
                                  'entregue',
                                  'Pedido marcado como entregue!'
                                )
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
                                handleStatusChange(
                                  ord.id,
                                  'cancelado',
                                  'Pedido cancelado.'
                                )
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
          )}

          {/* ABA CATÁLOGO & COMBOS */}
          {activeTab === 'catalogo' && (
            <PartnerCatalogTab
              parceiroId={session.empresaId}
              workspace={workspace}
              isPizzaria={isPizzaria}
              onChanged={() => setWsTick((t) => t + 1)}
            />
          )}

          {/* ABA FILA DE IMPRESSÃO */}
          {activeTab === 'impressao' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <h2 className="text-sm font-extrabold text-[#0F172A]">
                    Fila de Impressão (<code>parceiro_portal.fila_impressao</code>)
                  </h2>
                  <p className="text-xs text-[#64748B]">
                    Histórico das vias térmicas de Cozinha e Entrega emitidas para este parceiro.
                  </p>
                </div>
              </div>

              {workspace.fila_impressao.length === 0 ? (
                <div className="py-12 text-center border border-dashed border-[#DCE2EC] rounded-2xl space-y-1">
                  <Printer className="w-8 h-8 text-[#94A3B8] mx-auto" />
                  <p className="text-sm font-bold text-[#334155]">
                    Nenhuma etiqueta na fila ainda
                  </p>
                  <p className="text-xs text-[#64748B]">
                    Abra um pedido e clique em “Imprimir Etiquetas (Cozinha + Entrega)”.
                  </p>
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  {workspace.fila_impressao.map((t) => (
                    <div
                      key={t.id}
                      className="border border-[#E6E9EF] rounded-2xl p-4 bg-[#FAFBFD] space-y-2"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-extrabold uppercase">
                          #{t.pedido_codigo} · VIA {t.via}
                        </span>
                        <span className="px-2 py-0.5 rounded bg-slate-200 text-[10px] font-bold">
                          {getPrintDestinationLabel(t.destino_impressao)}
                        </span>
                      </div>
                      <pre className="font-mono text-[10.5px] leading-snug bg-white border border-[#E2E8F0] rounded-xl p-2.5 whitespace-pre-wrap max-h-48 overflow-y-auto">
                        {t.conteudo_texto}
                      </pre>
                      <div className="flex items-center justify-between text-[10.5px] text-[#64748B]">
                        <span>
                          Status: <strong className="uppercase">{t.status}</strong>
                        </span>
                        <span>
                          {t.sincronizado_banco ? 'Banco sincronizado' : 'Salvo localmente'}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {/* ABA CONFIGURAÇÕES DA LOJA */}
          {activeTab === 'configuracoes' && (
            <PartnerSettingsTab
              parceiroId={session.empresaId}
              config={workspace.config}
              categorias={workspace.categorias}
              onSaved={() => setWsTick((t) => t + 1)}
            />
          )}
        </div>
      </main>

      {/* Montador Guiado de Pizzaria */}
      <PizzaBuilderModal
        open={isPizzaBuilderOpen}
        parceiroId={session.empresaId}
        parceiroNome={workspace.config.nome_exibicao}
        allowAdminCreate={true}
        confirmLabel="Gerar pedido em análise"
        onClose={() => setIsPizzaBuilderOpen(false)}
        onConfirm={handlePizzaBuiltOrder}
      />

      {/* Modal Etiquetas Duplas (Cozinha + Entrega) */}
      <DualThermalLabelModal
        order={printOrder}
        parceiroId={session.empresaId}
        config={workspace.config}
        pizzaInfo={printOrder ? pizzaMetaByOrder[printOrder.id] : undefined}
        onClose={() => setPrintOrder(null)}
        onEnqueued={() => setWsTick((t) => t + 1)}
      />
    </div>
  );
};
