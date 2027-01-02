import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  CheckCircle2,
  ChefHat,
  Clock,
  Copy,
  ExternalLink,
  Flame,
  LogOut,
  MapPin,
  MessageCircle,
  Package,
  Printer,
  Settings,
  Shield,
  Store,
  Truck,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import { getTrackedOrderStatusMeta } from '../../lib/storefrontTracking';
import {
  DEFAULT_WA_TEMPLATES,
  type WhatsAppTemplateKey,
} from '../../lib/publicChatApi';
import type { PortalClienteParceiro } from '../../lib/portalApi';
import type { Pedido } from '../../types/gema';
import { WhatsAppTemplateModal } from '../WhatsAppTemplateModal';
import { PartnerClientsTab } from './PartnerClientsTab';
import {
  clearDemoPartnerSession,
  createDemoOrder,
  DemoOrder,
  DemoPartnerSession,
  generateDeliveryCode4Digits,
  getDemoOrders,
  type PartnerOrderStatus,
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

type OrderFilterTab =
  | 'em_analise'
  | 'em_producao'
  | 'pronto'
  | 'em_rota'
  | 'entregue'
  | 'todos';

export const DemoPartnerPanelView: React.FC<DemoPartnerPanelViewProps> = ({
  session,
  onExit,
}) => {
  const [activeTab, setActiveTab] = useState<
    'pedidos' | 'clientes' | 'catalogo' | 'configuracoes' | 'impressao'
  >('pedidos');
  const [orderFilter, setOrderFilter] = useState<OrderFilterTab>('em_analise');
  const [tick, setTick] = useState(0);
  const [wsTick, setWsTick] = useState(0);

  // Modais operacionais
  const [isPizzaBuilderOpen, setIsPizzaBuilderOpen] = useState(false);
  const [printOrder, setPrintOrder] = useState<DemoOrder | null>(null);
  const [dispatchHighlightOrder, setDispatchHighlightOrder] = useState<DemoOrder | null>(null);
  const [copiedCode, setCopiedCode] = useState(false);
  const [waModalState, setWaModalState] = useState<{
    order: Pedido;
    templateKey: WhatsAppTemplateKey;
    deliveryCode: string | null;
    itemsSummary: string | null;
  } | null>(null);
  const [pizzaMetaByOrder, setPizzaMetaByOrder] = useState<
    Record<
      string,
      { tamanho?: string; sabores?: string[]; borda?: string; exclusoes?: string[] }
    >
  >({});

  const isPizzaria = useMemo(() => {
    const lower = `${session.nome} ${session.slug}`.toLowerCase();
    return lower.includes('pizza');
  }, [session.nome, session.slug]);

  const workspace = useMemo<PartnerWorkspaceState>(() => {
    return readPartnerWorkspace(session.empresaId, {
      nome: session.nome,
      slug: session.slug,
      tipo: isPizzaria
        ? 'pizzaria'
        : session.slug.includes('gas')
          ? 'distribuidora_gas'
          : session.slug.includes('caipira')
            ? 'aviario'
            : 'padrao',
    });
  }, [session.empresaId, session.nome, session.slug, isPizzaria, wsTick]);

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
      em_producao: orders.filter(
        (o) => o.status === 'em_producao' || o.status === 'pendente'
      ).length,
      pronto: orders.filter((o) => o.status === 'pronto').length,
      em_rota: orders.filter((o) => o.status === 'em_rota').length,
      entregue: orders.filter((o) => o.status === 'entregue').length,
      todos: orders.length,
    }),
    [orders]
  );

  const filteredOrders = useMemo(() => {
    if (orderFilter === 'todos') return orders;
    if (orderFilter === 'em_producao') {
      return orders.filter(
        (o) => o.status === 'em_producao' || o.status === 'pendente'
      );
    }
    return orders.filter((o) => o.status === orderFilter);
  }, [orders, orderFilter]);

  const handleStatusChange = (
    orderId: string,
    next: PartnerOrderStatus,
    msg: string,
    codigoOverride?: string | null
  ): DemoOrder | null => {
    const res = updateDemoOrderStatus(orderId, next, undefined, codigoOverride);
    if (res) {
      toast.success(msg);
      setTick((t) => t + 1);
    }
    return res;
  };

  const buildPartnerPedidoAdapter = (ord: DemoOrder): Pedido => ({
    id: ord.id,
    created_at: ord.created_at,
    cliente_id: ord.cliente_id || ord.id,
    cliente_nome: ord.cliente_nome,
    empresa_id: session.empresaId,
    data_entrega: null,
    status: ord.status as any,
    valor_produtos: ord.subtotal_produtos,
    taxa_entrega: ord.taxa_entrega,
    valor_total: ord.valor_total,
    lucro_estimado: 0,
    forma_pagamento: ord.forma_pagamento as any,
    observacoes: ord.observacoes || null,
    vendedor_id: null,
    clientes: {
      id: ord.cliente_id || ord.id,
      nome: ord.cliente_nome,
      telefone: ord.cliente_telefone || '',
      endereco: ord.endereco_resumo || '',
      bairro: ord.endereco_bairro || '',
      cidade: ord.endereco_cidade || '',
      estado: ord.endereco_estado || '',
      created_at: ord.created_at,
    } as any,
    pedido_itens: ord.itens.map((it, idx) => ({
      id: `${ord.id}-it-${idx}`,
      pedido_id: ord.id,
      produto_id: it.produto_id,
      nome_produto: it.nome,
      quantidade: it.quantidade,
      preco_unitario: it.preco_unitario,
      subtotal: it.subtotal,
    })) as any,
  });

  const openWaForDemoOrder = (ord: DemoOrder, templateKey: WhatsAppTemplateKey) => {
    const itemsSummary = ord.itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', ');
    setWaModalState({
      order: buildPartnerPedidoAdapter(ord),
      templateKey,
      deliveryCode: ord.codigo_entrega || ord.codigo_curto || null,
      itemsSummary,
    });
  };

  const openWaForClient = (client: PortalClienteParceiro) => {
    const adapted: Pedido = {
      id: client.id,
      created_at: client.ultimo_pedido_em || new Date().toISOString(),
      cliente_id: client.id,
      cliente_nome: client.nome,
      empresa_id: session.empresaId,
      data_entrega: null,
      status: 'em_analise' as any,
      valor_produtos: client.ultimo_pedido_total ?? client.total_gasto,
      taxa_entrega: 0,
      valor_total: client.ultimo_pedido_total ?? client.total_gasto,
      lucro_estimado: 0,
      forma_pagamento: 'pix' as any,
      observacoes: null,
      vendedor_id: null,
      clientes: {
        id: client.id,
        nome: client.nome,
        telefone: client.telefone || '',
        endereco: client.ultimo_endereco || '',
        created_at: client.ultimo_pedido_em || new Date().toISOString(),
      } as any,
    };
    setWaModalState({
      order: adapted,
      templateKey: 'confirmacao',
      deliveryCode: client.ultimo_pedido_codigo || null,
      itemsSummary: client.ultimo_pedido_itens || null,
    });
  };

  const handleMarkPronto = (ord: DemoOrder) => {
    const code = ord.codigo_entrega || generateDeliveryCode4Digits();
    const updated = handleStatusChange(
      ord.id,
      'pronto',
      `Pedido pronto! Código para o motoboy: #${code}`,
      code
    );
    if (updated) {
      setOrderFilter('pronto');
      openWaForDemoOrder(updated, 'proxima');
    }
  };

  const handleDispatchMotoboy = (ord: DemoOrder) => {
    const code = ord.codigo_entrega || generateDeliveryCode4Digits();
    const updated = handleStatusChange(
      ord.id,
      'em_rota',
      `Pedido despachado para entrega! Código #${code}`,
      code
    );
    if (updated) {
      setDispatchHighlightOrder(updated);
      setCopiedCode(false);
    }
  };

  const handleCopyDispatchCode = async (ord: DemoOrder) => {
    const code = ord.codigo_entrega || '';
    const text = `Entrega ${workspace.config.nome_exibicao} · Pedido #${ord.codigo_curto} · Código do motoboy: #${code} · Cliente: ${ord.cliente_nome} · Endereço: ${ord.endereco_resumo}`;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedCode(true);
      toast.success('Código e dados copiados!');
      window.setTimeout(() => setCopiedCode(false), 1800);
    } catch {
      toast.error('Não foi possível copiar.');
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
      clienteNome: 'Cliente Balcão',
      clienteTelefone: '41999990000',
      endereco: 'Retirada / Balcão',
      numero: '',
      bairro: 'Centro',
      cidade: 'Pinhais',
      estado: 'PR',
      formaPagamento: 'pix',
      canal: 'portal',
      taxaEntrega: 0,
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

  const primaryColor = '#0052FF';

  const navItems = [
    {
      id: 'pedidos' as const,
      label: 'Produção & Pedidos',
      icon: Clock,
      badge: counts.em_analise + counts.em_producao + counts.pronto || undefined,
    },
    {
      id: 'clientes' as const,
      label: 'Clientes',
      icon: Users,
    },
    {
      id: 'catalogo' as const,
      label: 'Catálogo & Combos',
      icon: Package,
      badge: workspace.produtos.length + workspace.combos.length || undefined,
    },
    {
      id: 'impressao' as const,
      label: 'Fila de Impressão',
      icon: Printer,
      badge:
        workspace.fila_impressao.length > 0
          ? workspace.fila_impressao.length
          : undefined,
    },
    {
      id: 'configuracoes' as const,
      label: 'Configurações da Loja',
      icon: Settings,
    },
  ];

  const stageTabs: { key: OrderFilterTab; label: string; count: number }[] = [
    { key: 'em_analise', label: 'Em análise', count: counts.em_analise },
    { key: 'em_producao', label: 'Na cozinha', count: counts.em_producao },
    { key: 'pronto', label: 'Pronto', count: counts.pronto },
    { key: 'em_rota', label: 'Saiu p/ entrega', count: counts.em_rota },
    { key: 'entregue', label: 'Entregue', count: counts.entregue },
    { key: 'todos', label: 'Todos', count: counts.todos },
  ];

  return (
    <div
      className="min-h-screen bg-[#EAECEF] text-[#0F172A] flex"
      style={{
        fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif",
      }}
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
          <span>{session.modoEspelhadoAdmin ? 'Voltar ao Admin Master' : 'Sair'}</span>
        </button>
      </aside>

      {/* Área principal */}
      <main className="flex-1 bg-white md:rounded-tl-3xl md:my-2 md:mr-2 shadow-sm min-w-0 flex flex-col">
        {session.modoEspelhadoAdmin && (
          <div className="px-4 sm:px-6 py-2 bg-[#0F172A] text-white text-xs font-semibold flex items-center justify-between gap-2 md:rounded-tl-3xl">
            <span className="inline-flex items-center gap-2">
              <Shield className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
              <span>
                <strong>Gestão Espelhada (Admin Master)</strong> — Editando diretamente o parceiro real{' '}
                <code className="text-blue-200">{session.nome}</code> sem trocar de conta.
              </span>
            </span>
            <button
              type="button"
              onClick={handleExit}
              className="text-[11px] font-bold text-blue-200 hover:text-white underline cursor-pointer shrink-0"
            >
              Voltar
            </button>
          </div>
        )}

        <header className="px-4 sm:px-6 py-4 border-b border-[#E6E9EF] flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-3 min-w-0">
            {workspace.config.favicon_url && (
              <img
                src={workspace.config.favicon_url}
                alt="Favicon"
                className="w-8 h-8 rounded-lg border border-[#E2E8F0] object-cover shrink-0"
                title="Favicon da loja"
              />
            )}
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
                parceiro_id:{' '}
                <span className="tabular-nums font-mono font-semibold text-[#334155]">
                  {session.empresaId}
                </span>
              </p>
            </div>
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
              <span>{session.modoEspelhadoAdmin ? 'Fechar espelho' : 'Sair'}</span>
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

          {/* ABA PEDIDOS — FILA MANUAL EM 5 ESTÁGIOS */}
          {activeTab === 'pedidos' && (
            <>
              <div className="flex items-center gap-2 overflow-x-auto pb-1">
                {stageTabs.map((tab) => (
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
                    Nenhum pedido neste estágio
                  </p>
                  <p className="text-xs text-[#64748B] max-w-md mx-auto">
                    Fluxo manual: <strong>Em análise</strong> →{' '}
                    <strong>Na cozinha</strong> → <strong>Pronto</strong> (gera código de 4 dígitos) →{' '}
                    <strong>Saiu p/ entrega</strong> → <strong>Entregue</strong>.
                  </p>
                  {isPizzaria && (
                    <button
                      type="button"
                      onClick={() => setIsPizzaBuilderOpen(true)}
                      className="h-9 px-4 rounded-xl bg-orange-600 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Flame className="w-3.5 h-3.5" />
                      <span>Novo pedido no Montador</span>
                    </button>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                  {filteredOrders.map((ord) => {
                    const meta = getTrackedOrderStatusMeta(ord.status);
                    const isKitchenStage =
                      ord.status === 'em_producao' || ord.status === 'pendente';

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
                              {ord.codigo_entrega && (
                                <span className="px-2 py-0.5 rounded-md bg-amber-300 text-amber-950 text-[11px] font-extrabold tabular-nums border border-amber-400">
                                  Código #{ord.codigo_entrega}
                                </span>
                              )}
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

                        {/* Botões Etiquetas Duplas + WhatsApp */}
                        <div className="grid grid-cols-1 sm:grid-cols-[1fr_auto] gap-2">
                          <button
                            type="button"
                            onClick={() => setPrintOrder(ord)}
                            className="h-9 px-3 rounded-xl border border-[#CBD5E1] bg-white hover:bg-[#F1F5F9] text-[#0F172A] text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                          >
                            <Printer className="w-3.5 h-3.5 text-[#0052FF]" />
                            <span>Imprimir Etiquetas</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              const key: WhatsAppTemplateKey =
                                ord.status === 'entregue'
                                  ? 'entregue'
                                  : ord.status === 'em_rota'
                                    ? 'em_rota'
                                    : ord.status === 'pronto'
                                      ? 'proxima'
                                      : ord.status === 'em_producao'
                                        ? 'aprovado'
                                        : 'confirmacao';
                              openWaForDemoOrder(ord, key);
                            }}
                            className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                            aria-label={`Enviar WhatsApp para ${ord.cliente_nome}`}
                          >
                            <MessageCircle className="w-3.5 h-3.5" />
                            <span>WhatsApp</span>
                          </button>
                        </div>

                        {/* Botões manuais dos 5 estágios */}
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          {ord.status === 'em_analise' && (
                            <button
                              type="button"
                              onClick={() => {
                                const updated = handleStatusChange(
                                  ord.id,
                                  'em_producao',
                                  'Pedido aprovado e enviado para a cozinha!'
                                );
                                setOrderFilter('em_producao');
                                if (updated) openWaForDemoOrder(updated, 'aprovado');
                              }}
                              className="flex-1 h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <ChefHat className="w-3.5 h-3.5" />
                              <span>Aprovar / Enviar para cozinha</span>
                            </button>
                          )}

                          {isKitchenStage && (
                            <button
                              type="button"
                              onClick={() => handleMarkPronto(ord)}
                              className="flex-1 h-9 px-3 rounded-xl bg-amber-500 hover:bg-amber-600 text-amber-950 text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>Marcar Pronto (OK)</span>
                            </button>
                          )}

                          {ord.status === 'pronto' && (
                            <button
                              type="button"
                              onClick={() => handleDispatchMotoboy(ord)}
                              className="flex-1 h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                            >
                              <Truck className="w-3.5 h-3.5" />
                              <span>Despachar para motoboy</span>
                            </button>
                          )}

                          {ord.status === 'em_rota' && (
                            <>
                              {ord.codigo_entrega && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDispatchHighlightOrder(ord);
                                    setCopiedCode(false);
                                  }}
                                  className="h-9 px-3 rounded-xl border border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-950 text-xs font-extrabold cursor-pointer tabular-nums"
                                >
                                  Ver #{ord.codigo_entrega}
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => {
                                  const updated = handleStatusChange(
                                    ord.id,
                                    'entregue',
                                    'Entrega confirmada!'
                                  );
                                  if (updated) openWaForDemoOrder(updated, 'entregue');
                                }}
                                className="flex-1 h-9 px-3 rounded-xl bg-emerald-700 hover:bg-emerald-800 text-white text-xs font-extrabold cursor-pointer inline-flex items-center justify-center gap-1.5"
                              >
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Confirmar entrega</span>
                              </button>
                            </>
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

          {/* ABA CLIENTES (CRM) */}
          {activeTab === 'clientes' && (
            <PartnerClientsTab
              parceiroId={session.empresaId}
              parceiroNome={workspace.config.nome_exibicao}
              localOrders={orders}
              onOpenWhatsApp={openWaForClient}
            />
          )}

          {/* ABA CATÁLOGO & COMBOS */}
          {activeTab === 'catalogo' && (
            <PartnerCatalogTab
              parceiroId={session.empresaId}
              workspace={workspace}
              isPizzaria={isPizzaria}
              tipoPreview={
                isPizzaria
                  ? 'pizzaria'
                  : session.slug.includes('gas')
                    ? 'distribuidora_gas'
                    : session.slug.includes('caipira')
                      ? 'aviario'
                      : 'padrao'
              }
              onChanged={() => setWsTick((t) => t + 1)}
            />
          )}

          {/* ABA FILA DE IMPRESSÃO */}
          {activeTab === 'impressao' && (
            <div className="space-y-4">
              <div>
                <h2 className="text-sm font-extrabold text-[#0F172A]">
                  Fila de Impressão (<code>parceiro_portal.fila_impressao</code>)
                </h2>
                <p className="text-xs text-[#64748B]">
                  Histórico das vias térmicas de Cozinha e Entrega emitidas para este parceiro.
                </p>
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
              parceiroSlug={session.slug}
              config={workspace.config}
              categorias={workspace.categorias}
              onSaved={() => setWsTick((t) => t + 1)}
            />
          )}
        </div>
      </main>

      {/* Modal Código de Entrega para Motoboy (4 dígitos) */}
      {dispatchHighlightOrder && (
        <div
          className="fixed inset-0 z-50 bg-black/60 backdrop-blur-[2px] flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Código de entrega para motoboy"
          onClick={(e) => {
            if (e.target === e.currentTarget) setDispatchHighlightOrder(null);
          }}
        >
          <div className="w-full max-w-md bg-white rounded-3xl border border-[#E6E9EF] shadow-2xl overflow-hidden">
            <div className="px-5 py-4 bg-indigo-600 text-white flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Truck className="w-5 h-5" />
                <div>
                  <h3 className="text-sm font-extrabold">Despachado para Motoboy</h3>
                  <p className="text-[11px] text-indigo-100">
                    Pedido #{dispatchHighlightOrder.codigo_curto}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDispatchHighlightOrder(null)}
                className="w-8 h-8 rounded-full bg-white/20 hover:bg-white/30 inline-flex items-center justify-center cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-6 space-y-5 text-center">
              <div className="space-y-1">
                <p className="text-[11px] font-extrabold uppercase tracking-wider text-[#64748B]">
                  Código de confirmação de entrega
                </p>
                <div className="py-4 rounded-2xl bg-amber-50 border-2 border-amber-300">
                  <span className="text-4xl font-extrabold tracking-[0.2em] text-amber-950 tabular-nums">
                    #{dispatchHighlightOrder.codigo_entrega}
                  </span>
                </div>
              </div>

              <div className="text-left p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0] space-y-1 text-xs text-[#334155]">
                <p>
                  <strong>Cliente:</strong> {dispatchHighlightOrder.cliente_nome}
                </p>
                <p>
                  <strong>Endereço:</strong> {dispatchHighlightOrder.endereco_resumo}
                </p>
                <p>
                  <strong>Total:</strong> {formatBRL(dispatchHighlightOrder.valor_total)} (
                  {dispatchHighlightOrder.forma_pagamento.toUpperCase()})
                </p>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => void handleCopyDispatchCode(dispatchHighlightOrder)}
                  className="h-10 px-4 rounded-xl bg-[#0F172A] hover:bg-[#1E293B] text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  {copiedCode ? (
                    <>
                      <Check className="w-4 h-4 text-emerald-400" />
                      <span>Copiado!</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-4 h-4" />
                      <span>Copiar código</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    const ord = dispatchHighlightOrder;
                    setDispatchHighlightOrder(null);
                    openWaForDemoOrder(ord, 'em_rota');
                  }}
                  className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar WhatsApp</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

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

      {/* Mesmo modal de WhatsApp da Sabor Caipira, usando exclusivamente os textos e prazo desta loja */}
      <WhatsAppTemplateModal
        open={Boolean(waModalState)}
        order={waModalState?.order || null}
        initialTemplateKey={waModalState?.templateKey || 'confirmacao'}
        templates={{
          msg_whatsapp_confirmacao:
            workspace.config.whatsapp_templates?.recebido ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_confirmacao,
          msg_whatsapp_aprovado:
            workspace.config.whatsapp_templates?.aceito ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_aprovado,
          msg_whatsapp_proxima:
            workspace.config.whatsapp_templates?.aceito ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_proxima,
          msg_whatsapp_em_rota:
            workspace.config.whatsapp_templates?.em_rota ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_em_rota,
          msg_whatsapp_entregue:
            workspace.config.whatsapp_templates?.concluido ||
            DEFAULT_WA_TEMPLATES.msg_whatsapp_entregue,
        }}
        skipTrackingToken={true}
        partnerStoreName={workspace.config.nome_exibicao}
        partnerDeliveryTime={workspace.config.prazo_entrega_padrao}
        partnerDeliveryCode={waModalState?.deliveryCode || null}
        partnerItemsSummary={waModalState?.itemsSummary || null}
        onClose={() => setWaModalState(null)}
      />
    </div>
  );
};
