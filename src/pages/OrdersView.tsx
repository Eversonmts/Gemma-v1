import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Ban,
  BellRing,
  Calendar,
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Layers,
  MessageCircle,
  Plus,
  Search,
  Settings,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildOrderInRouteWhatsAppUrl,
  buildWhatsAppUrl,
  formatBRL,
  formatShortDate,
  shiftISO,
  todayISO,
} from '../lib/format';
import { recordAuditLog } from '../lib/auditLog';
import { PAYMENT_METHOD_DISPLAY } from '../lib/orderMutations';
import { deleteOrderWithReversal, transitionOrderStatus } from '../lib/orderTransitions';
import {
  fetchFinanceiroResultadoEntregas,
  syncDeliveredOrderDeliveryCost,
} from '../lib/financeApi';
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  fetchWhatsAppTemplates,
  renderWhatsAppTemplate,
  WhatsAppTemplatesConfig,
} from '../lib/whatsappTemplates';
import {
  FinanceiroResultadoEntrega,
  OrderStatus,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';
import {
  OrderCompletionModal,
  OrderCompletionSubmission,
} from '../components/OrderCompletionModal';
import {
  DeliveryConfigPayload,
  DriverOption,
  OrderAdjustSheet,
} from '../components/OrderAdjustSheet';
import { OrderQueueCard } from '../components/OrderQueueCard';
import { GemaCard } from '../components/ui/Card';
import { Button } from '../components/ui/Button';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { ModalShell } from '../components/ui/Modal';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface OrdersViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  orderFocus?: { date: string | null; key: number } | null;
  onOpenNewOrder: () => void;
  onEditOrder: (order: Pedido) => void;
  onOrderUpdated: () => void;
  onOpenHistory: () => void;
  onOpenWhatsAppConfig?: () => void;
}

interface InRouteWhatsAppBanner {
  orderId: string;
  clienteNome: string;
  telefone: string | null;
  enderecoCompleto: string;
  valorTotal: number;
  formaPagamentoLabel: string;
}

interface ProximaWhatsAppModalState {
  order: Pedido;
  phoneInput: string;
  message: string;
}

type QueueViewFilter = 'todos_ativos' | OrderStatus;

const STATUS_LABEL: Record<OrderStatus, string> = {
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima',
  entregue: 'Finalizado',
  cancelado: 'Cancelado',
};

function sortOrdersByQueue(list: Pedido[]): Pedido[] {
  return [...list].sort((a, b) => {
    const oa =
      a.ordem_entrega !== null && a.ordem_entrega !== undefined
        ? Number(a.ordem_entrega)
        : Number.MAX_SAFE_INTEGER;
    const ob =
      b.ordem_entrega !== null && b.ordem_entrega !== undefined
        ? Number(b.ordem_entrega)
        : Number.MAX_SAFE_INTEGER;
    if (oa !== ob) return oa - ob;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  refreshTrigger,
  currentUser = null,
  orderFocus = null,
  onOpenNewOrder,
  onEditOrder,
  onOrderUpdated,
  onOpenHistory,
  onOpenWhatsAppConfig,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  const isDriver = currentUser?.perfil === 'entregador';
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes && !isDriver);

  const canCreateOrder =
    !isDriver && (!currentUser || isSeller || Boolean(currentUser.criar_pedidos));
  const canEditOrders =
    !isDriver && (!currentUser || isSeller || Boolean(currentUser.editar_pedidos));
  const canDeleteOrders =
    !isDriver && (!currentUser || Boolean(currentUser.excluir_pedidos));
  const canChangeStatus =
    isDriver || !currentUser || isSeller || Boolean(currentUser.mudar_status_entrega);
  const canViewHistory =
    !isDriver && (!currentUser || isSeller || Boolean(currentUser.ver_historico_geral));

  const [orders, setOrders] = useState<Pedido[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [deliveryResultsMap, setDeliveryResultsMap] = useState<
    Record<string, FinanceiroResultadoEntrega>
  >({});
  const [whatsappTemplates, setWhatsappTemplates] = useState<WhatsAppTemplatesConfig>(
    DEFAULT_WHATSAPP_TEMPLATES
  );
  const [loading, setLoading] = useState(true);

  const [driverMode, setDriverMode] = useState<boolean>(() => isDriver);
  const [showAllActive, setShowAllActive] = useState(false);
  const [queueFilter, setQueueFilter] = useState<QueueViewFilter>(() =>
    isDriver ? 'todos_ativos' : 'pendente'
  );
  const [calendarDateFilter, setCalendarDateFilter] = useState<string | null>(null);
  const [calendarPopoverOpen, setCalendarPopoverOpen] = useState(false);
  const [search, setSearch] = useState('');

  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [adjustingOrder, setAdjustingOrder] = useState<Pedido | null>(null);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<Pedido | null>(null);
  const [completingSaving, setCompletingSaving] = useState(false);
  const [completionError, setCompletionError] = useState<SupabaseErrorState | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [inRouteBanner, setInRouteBanner] = useState<InRouteWhatsAppBanner | null>(null);
  const [proximaModal, setProximaModal] = useState<ProximaWhatsAppModalState | null>(null);

  // Drag-and-drop state & refs
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const calendarPopoverRef = useRef<HTMLDivElement | null>(null);
  const ordersSnapshotRef = useRef<Pedido[]>([]);
  const ordersRef = useRef<Pedido[]>([]);
  ordersRef.current = orders;

  const registerCardRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  }, []);

  useEffect(() => {
    if (isDriver) {
      setDriverMode(true);
      setQueueFilter((prev) => (prev === 'cancelado' ? 'todos_ativos' : prev));
    }
  }, [isDriver]);

  // Close calendar popover on outside click
  useEffect(() => {
    if (!calendarPopoverOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        calendarPopoverRef.current &&
        !calendarPopoverRef.current.contains(e.target as Node)
      ) {
        setCalendarPopoverOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [calendarPopoverOpen]);

  const loadOrders = useCallback(async () => {
    setLoading(true);
    try {
      const orderSelect = isAdmin
        ? '*, pedido_itens(*), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)'
        : 'id, created_at, cliente_id, cliente_nome, status, forma_pagamento, status_pagamento, valor_produtos, taxa_entrega, valor_total, data_entrega, entregue_em, ordem_entrega, entregador_id, observacoes, vendedor_id, vendedor_nome, pedido_itens(id, pedido_id, produto_id, produto_nome, quantidade, preco_unitario_venda), clientes(id, nome, telefone, endereco, bairro, tipo_cliente, preco_padrao_revenda)';

      let query = supabase
        .from('pedidos')
        .select(orderSelect)
        .order('ordem_entrega', { ascending: true, nullsFirst: false })
        .order('created_at', { ascending: true });

      if (isDriver && currentUser?.id) {
        query = query.eq('entregador_id', currentUser.id);
      } else if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }

      const [ordersRes, deliveryRes, driversRes, templatesRes] = await Promise.all([
        query,
        isAdmin
          ? fetchFinanceiroResultadoEntregas()
          : Promise.resolve({ ok: true, data: [] as FinanceiroResultadoEntrega[] }),
        isAdmin
          ? supabase
              .from('usuarios_equipe')
              .select('id, nome')
              .eq('perfil', 'entregador')
              .eq('ativo', true)
              .order('nome', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        fetchWhatsAppTemplates(),
      ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }

      setSupabaseError(null);
      setOrders(sortOrdersByQueue((ordersRes.data || []) as unknown as Pedido[]));
      setWhatsappTemplates(templatesRes.data);

      if (deliveryRes.ok && deliveryRes.data) {
        const nextMap: Record<string, FinanceiroResultadoEntrega> = {};
        for (const item of deliveryRes.data) {
          nextMap[item.pedido_id] = item;
        }
        setDeliveryResultsMap(nextMap);
      } else {
        setDeliveryResultsMap({});
      }

      if (!driversRes.error && driversRes.data) {
        setDrivers(driversRes.data as DriverOption[]);
      } else if (!isAdmin) {
        setDrivers([]);
      }
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar pedidos'));
    } finally {
      setLoading(false);
    }
  }, [isAdmin, isDriver, restrictBySeller, currentUser?.id]);

  useEffect(() => {
    loadOrders();
  }, [loadOrders, refreshTrigger]);

  useEffect(() => {
    if (!orderFocus) return;
    const today = todayISO();
    const focusDate = orderFocus.date ? orderFocus.date.slice(0, 10) : null;
    setCalendarDateFilter(null);
    if (focusDate && focusDate > today) {
      setShowAllActive(true);
      setQueueFilter('todos_ativos');
    } else {
      setShowAllActive(false);
      setQueueFilter('pendente');
    }
  }, [orderFocus?.key, orderFocus?.date]);

  const driverNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of drivers) {
      map.set(d.id, d.nome);
    }
    return map;
  }, [drivers]);

  // Role isolation guard on client side as well
  const roleScopedOrders = useMemo(() => {
    if (isDriver && currentUser) {
      return orders.filter((o) => o.entregador_id === currentUser.id);
    }
    if (restrictBySeller && currentUser) {
      return orders.filter((o) => o.vendedor_id === currentUser.id);
    }
    return orders;
  }, [orders, isDriver, restrictBySeller, currentUser]);

  const today = todayISO();
  const referenceCompletedDate = calendarDateFilter || today;

  // Orders matching the active queue rule:
  // - If calendarDateFilter is picked: exact data_entrega === calendarDateFilter
  // - Else if showAllActive is ON or queueFilter === 'todos_ativos': ALL active orders regardless of date
  // - Else (Default Fila do Dia): data_entrega === null OR data_entrega <= today (never vanish!)
  const matchesActiveDateScope = useCallback(
    (order: Pedido, includeFutureScheduled: boolean): boolean => {
      const dateStr = (order.data_entrega || '').slice(0, 10);
      if (calendarDateFilter) {
        return dateStr === calendarDateFilter;
      }
      if (includeFutureScheduled) return true;
      return !dateStr || dateStr <= today;
    },
    [calendarDateFilter, today]
  );

  const isCompletedOnRefDate = useCallback(
    (order: Pedido): boolean => {
      if (order.status !== 'entregue') return false;
      const doneDate = (
        order.entregue_em ||
        order.data_entrega ||
        order.created_at ||
        ''
      ).slice(0, 10);
      return doneDate === referenceCompletedDate;
    },
    [referenceCompletedDate]
  );

  const isCanceledOnRefDate = useCallback(
    (order: Pedido): boolean => {
      if (order.status !== 'cancelado') return false;
      const refDate = (order.data_entrega || order.created_at || '').slice(0, 10);
      return refDate === referenceCompletedDate;
    },
    [referenceCompletedDate]
  );

  // Live KPI counts
  const counts = useMemo(() => {
    const includeFuture = showAllActive;
    let pendente = 0;
    let emRota = 0;
    let proxima = 0;
    let finalizadosHoje = 0;
    let canceladosHoje = 0;

    for (const o of roleScopedOrders) {
      if (o.status === 'pendente' && matchesActiveDateScope(o, includeFuture)) {
        pendente += 1;
      } else if (o.status === 'em_rota' && matchesActiveDateScope(o, includeFuture)) {
        emRota += 1;
      } else if (o.status === 'proxima' && matchesActiveDateScope(o, includeFuture)) {
        proxima += 1;
      } else if (isCompletedOnRefDate(o)) {
        finalizadosHoje += 1;
      } else if (isCanceledOnRefDate(o)) {
        canceladosHoje += 1;
      }
    }

    return {
      pendente,
      em_rota: emRota,
      proxima,
      entregue: finalizadosHoje,
      cancelado: canceladosHoje,
    };
  }, [
    roleScopedOrders,
    showAllActive,
    matchesActiveDateScope,
    isCompletedOnRefDate,
    isCanceledOnRefDate,
  ]);

  const searchQuery = driverMode ? '' : search.trim().toLowerCase();

  const matchesSearch = useCallback(
    (o: Pedido) => {
      if (!searchQuery) return true;
      const itemsText = (o.pedido_itens || []).map((it) => it.produto_nome).join(' ');
      return (
        o.cliente_nome?.toLowerCase().includes(searchQuery) ||
        o.clientes?.bairro?.toLowerCase().includes(searchQuery) ||
        o.clientes?.endereco?.toLowerCase().includes(searchQuery) ||
        o.observacoes?.toLowerCase().includes(searchQuery) ||
        itemsText.toLowerCase().includes(searchQuery)
      );
    },
    [searchQuery]
  );

  // Main visible list
  const primaryOrders = useMemo(() => {
    if (driverMode) {
      // Modo Entrega shows Em Rota + Próxima + Pendente (respecting filter chip)
      return roleScopedOrders.filter((o) => {
        if (queueFilter === 'pendente') {
          return o.status === 'pendente' && matchesActiveDateScope(o, showAllActive);
        }
        if (queueFilter === 'em_rota') {
          return o.status === 'em_rota' && matchesActiveDateScope(o, showAllActive);
        }
        if (queueFilter === 'proxima') {
          return o.status === 'proxima' && matchesActiveDateScope(o, showAllActive);
        }
        if (queueFilter === 'entregue') {
          return isCompletedOnRefDate(o);
        }
        return (
          (o.status === 'em_rota' || o.status === 'proxima' || o.status === 'pendente') &&
          matchesActiveDateScope(o, true)
        );
      });
    }

    return roleScopedOrders.filter((o) => {
      if (!matchesSearch(o)) return false;

      if (showAllActive || queueFilter === 'todos_ativos') {
        return (
          (o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima') &&
          matchesActiveDateScope(o, true)
        );
      }

      if (
        queueFilter === 'pendente' ||
        queueFilter === 'em_rota' ||
        queueFilter === 'proxima'
      ) {
        return o.status === queueFilter && matchesActiveDateScope(o, false);
      }
      if (queueFilter === 'entregue') {
        return isCompletedOnRefDate(o);
      }
      if (queueFilter === 'cancelado') {
        return isCanceledOnRefDate(o);
      }
      return false;
    });
  }, [
    driverMode,
    roleScopedOrders,
    queueFilter,
    showAllActive,
    matchesActiveDateScope,
    isCompletedOnRefDate,
    isCanceledOnRefDate,
    matchesSearch,
  ]);

  // Softer bottom section "Finalizados hoje" shown when "Exibir Todos" is ON
  const completedTodayOrders = useMemo(() => {
    if (!showAllActive || driverMode) return [];
    return roleScopedOrders
      .filter((o) => isCompletedOnRefDate(o) && matchesSearch(o))
      .sort((a, b) =>
        (b.entregue_em || b.created_at || '').localeCompare(
          a.entregue_em || a.created_at || ''
        )
      );
  }, [showAllActive, driverMode, roleScopedOrders, isCompletedOnRefDate, matchesSearch]);

  // Drag-and-drop pointer handling
  const persistQueueOrder = useCallback(async (orderedAllOrders: Pedido[]) => {
    const activeIds = orderedAllOrders
      .filter(
        (o) =>
          o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima'
      )
      .map((o) => o.id);

    if (activeIds.length <= 1) return;

    const { error } = await supabase.rpc('reordenar_pedidos_entrega', {
      p_ids: activeIds,
    });

    if (error) {
      setOrders(ordersSnapshotRef.current);
      setSupabaseError(extractSupabaseError(error));
      return;
    }

    toast.success('Ordem da fila salva', { id: 'queue-reorder-ok' });
  }, []);

  const handleStartDrag = useCallback((orderId: string, _clientY: number) => {
    ordersSnapshotRef.current = ordersRef.current;
    setDraggingId(orderId);
  }, []);

  useEffect(() => {
    if (!draggingId) return;

    const handlePointerMove = (e: PointerEvent) => {
      e.preventDefault();
      const visibleActiveIds = primaryOrders
        .filter(
          (o) =>
            o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima'
        )
        .map((o) => o.id);

      if (visibleActiveIds.length <= 1) return;

      let targetId: string | null = null;
      for (const candidateId of visibleActiveIds) {
        if (candidateId === draggingId) continue;
        const el = cardRefs.current.get(candidateId);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const midY = rect.top + rect.height / 2;
        if (e.clientY < midY) {
          targetId = candidateId;
          break;
        }
      }

      setOrders((prev) => {
        const dragIdx = prev.findIndex((o) => o.id === draggingId);
        if (dragIdx === -1) return prev;

        let nextList: Pedido[];
        if (targetId) {
          const targetIdx = prev.findIndex((o) => o.id === targetId);
          if (targetIdx === -1 || targetIdx === dragIdx) return prev;
          nextList = [...prev];
          const [moved] = nextList.splice(dragIdx, 1);
          const adjustedIdx = nextList.findIndex((o) => o.id === targetId);
          nextList.splice(adjustedIdx, 0, moved);
        } else {
          // Dropped below all visible active cards -> move after last visible active card
          const lastVisibleId = visibleActiveIds[visibleActiveIds.length - 1];
          if (!lastVisibleId || lastVisibleId === draggingId) return prev;
          nextList = [...prev];
          const [moved] = nextList.splice(dragIdx, 1);
          const lastIdx = nextList.findIndex((o) => o.id === lastVisibleId);
          nextList.splice(lastIdx + 1, 0, moved);
        }

        // Keep ordem_entrega indices aligned in local state
        let seq = 1;
        return nextList.map((item) =>
          item.status === 'pendente' ||
          item.status === 'em_rota' ||
          item.status === 'proxima'
            ? { ...item, ordem_entrega: seq++ }
            : item
        );
      });
    };

    const handlePointerEnd = () => {
      const finalOrders = ordersRef.current;
      setDraggingId(null);
      void persistQueueOrder(finalOrders);
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerEnd);
    window.addEventListener('pointercancel', handlePointerEnd);

    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerEnd);
      window.removeEventListener('pointercancel', handlePointerEnd);
    };
  }, [draggingId, primaryOrders, persistQueueOrder]);

  const handleMarkAsNext = async (order: Pedido) => {
    if (updatingId === order.id) return;

    if (order.status !== 'proxima') {
      setUpdatingId(order.id);
      setSupabaseError(null);

      const res = await transitionOrderStatus(order, 'proxima', currentUser);
      setUpdatingId(null);

      if (!res.ok) {
        if (res.error) setSupabaseError(res.error);
        return;
      }

      toast.success(`${order.cliente_nome} marcado como Próxima entrega!`);
    }

    const tplRes = await fetchWhatsAppTemplates();
    const activeTemplates = tplRes.ok ? tplRes.data : whatsappTemplates;
    setWhatsappTemplates(activeTemplates);

    const renderedMessage = renderWhatsAppTemplate(
      activeTemplates.msg_whatsapp_proxima,
      order
    );

    setProximaModal({
      order: { ...order, status: 'proxima' },
      phoneInput: order.clientes?.telefone || '',
      message: renderedMessage,
    });

    await loadOrders();
    onOrderUpdated();
  };

  const handleStatusChange = async (order: Pedido, nextStatus: OrderStatus) => {
    if (order.status === nextStatus) return;

    if (nextStatus === 'proxima') {
      await handleMarkAsNext(order);
      return;
    }

    if (nextStatus === 'entregue') {
      setCompletionError(null);
      setCompletingOrder(order);
      return;
    }

    setUpdatingId(order.id);
    setSupabaseError(null);

    const res = await transitionOrderStatus(order, nextStatus, currentUser);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success(`Pedido atualizado para ${STATUS_LABEL[nextStatus]}`);

    if (nextStatus === 'em_rota') {
      const addr = [order.clientes?.endereco, order.clientes?.bairro]
        .filter(Boolean)
        .join(', ');
      const payLabel =
        order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado'
          ? 'Fiado (Revenda)'
          : PAYMENT_METHOD_DISPLAY[order.forma_pagamento] || order.forma_pagamento;
      setInRouteBanner({
        orderId: order.id,
        clienteNome: order.cliente_nome,
        telefone: order.clientes?.telefone || null,
        enderecoCompleto: addr,
        valorTotal: Number(order.valor_total) || 0,
        formaPagamentoLabel: payLabel,
      });
    }

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmCompletion = async (submission: OrderCompletionSubmission) => {
    if (!completingOrder || completingSaving) return;

    setCompletingSaving(true);
    setCompletionError(null);
    setUpdatingId(completingOrder.id);

    const res = await transitionOrderStatus(
      completingOrder,
      'entregue',
      currentUser,
      submission
    );

    setCompletingSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setCompletionError(res.error);
      return;
    }

    setCompletingOrder(null);
    toast.success(
      isDriver
        ? 'Entrega concluída!'
        : res.alreadyReconciled
        ? 'Pedido já estava concluído e conciliado no financeiro'
        : 'Pedido concluído e integrado ao financeiro'
    );
    await loadOrders();
    onOrderUpdated();
  };

  const handleSaveDeliveryConfig = async (
    order: Pedido,
    config: DeliveryConfigPayload
  ) => {
    setAdjustSaving(true);
    setSupabaseError(null);

    const nextCusto =
      config.tipoEntregador === 'proprio'
        ? 0
        : Number((Number(config.custoEntrega) || 0).toFixed(2));
    const nextDriverId =
      config.tipoEntregador === 'proprio' ? null : config.entregadorId || null;

    try {
      const { error } = await supabase
        .from('pedidos')
        .update({
          tipo_entregador: config.tipoEntregador,
          custo_entrega: nextCusto,
          entregador_id: nextDriverId,
        })
        .eq('id', order.id);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      if (order.status === 'entregue') {
        const syncRes = await syncDeliveredOrderDeliveryCost({
          order,
          tipoEntregador: config.tipoEntregador,
          custoEntrega: nextCusto,
          currentUser,
        });
        if (!syncRes.ok) {
          if (syncRes.error) setSupabaseError(syncRes.error);
          return;
        }
      }

      const oldMode =
        order.tipo_entregador === 'motouber' || (Number(order.custo_entrega) || 0) > 0
          ? `MotoUber (${formatBRL(order.custo_entrega || 0)})`
          : 'Próprio';
      const newMode =
        config.tipoEntregador === 'motouber'
          ? `MotoUber (${formatBRL(nextCusto)})`
          : 'Próprio';

      const changes: string[] = [`Modo de entrega: ${oldMode} -> ${newMode}`];
      const oldDriverId = order.entregador_id || null;
      if (oldDriverId !== nextDriverId) {
        const oldName = oldDriverId
          ? driverNameMap.get(oldDriverId) || 'Entregador'
          : 'Eu mesmo / Não atribuído';
        const newName = nextDriverId
          ? driverNameMap.get(nextDriverId) || 'Entregador'
          : 'Sem entregador / Eu mesmo';
        changes.push(`Entregador: ${oldName} -> ${newName}`);
      }

      await recordAuditLog({
        currentUser,
        entidade: 'pedido',
        registroId: order.id,
        registroReferencia: order.cliente_nome,
        changes,
      });

      toast.success(
        config.tipoEntregador === 'motouber'
          ? `MotoUber (${formatBRL(nextCusto)}) salvo!`
          : 'Modo de entrega salvo: Próprio'
      );
      setAdjustingOrder(null);
      await loadOrders();
      onOrderUpdated();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao salvar modo de entrega'));
    } finally {
      setAdjustSaving(false);
    }
  };

  const handleConfirmDelete = async () => {
    if (!deletingOrder) return;
    setDeleting(true);
    setSupabaseError(null);

    const res = await deleteOrderWithReversal(deletingOrder);
    setDeleting(false);
    setDeletingOrder(null);

    if (!res.ok) {
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success('Pedido excluído e valores estornados');
    await loadOrders();
    onOrderUpdated();
  };

  const handleToggleShowAll = () => {
    setShowAllActive((prev) => {
      const next = !prev;
      setQueueFilter(next ? 'todos_ativos' : 'pendente');
      if (next) setCalendarDateFilter(null);
      return next;
    });
  };

  const handleSelectKpi = (status: OrderStatus) => {
    setShowAllActive(false);
    setQueueFilter(status);
  };

  const inRouteWaUrl = inRouteBanner
    ? buildOrderInRouteWhatsAppUrl({
        telefone: inRouteBanner.telefone,
        clienteNome: inRouteBanner.clienteNome,
        enderecoCompleto: inRouteBanner.enderecoCompleto,
        valorTotal: inRouteBanner.valorTotal,
        formaPagamentoLabel: inRouteBanner.formaPagamentoLabel,
      })
    : null;

  const canReorderNow =
    (canChangeStatus || isDriver) &&
    queueFilter !== 'entregue' &&
    queueFilter !== 'cancelado';

  return (
    <div className="w-full max-w-full space-y-4 overflow-x-hidden">
      {/* Header & Top Action Controls */}
      <div className="flex flex-col gap-3">
        <div className="flex flex-wrap items-start justify-between gap-2.5">
          <div className="min-w-0">
            <div className="flex items-center gap-2 flex-wrap">
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
                {driverMode ? '🚗 Modo Entrega' : isDriver ? 'Minhas Entregas' : 'Pedidos e Entregas'}
              </h1>
              <Badge tone="purple">
                {calendarDateFilter
                  ? formatShortDate(calendarDateFilter)
                  : showAllActive
                  ? 'Fila Completa'
                  : 'Fila Ativa'}
              </Badge>
            </div>
            <p className="text-xs sm:text-sm text-muted mt-0.5">
              {driverMode
                ? 'Cartões ampliados para rota rápida. Segure e arraste para reordenar sua fila.'
                : 'Fila contínua sem rolagem lateral. Segure e arraste para ordenar as entregas.'}
            </p>
          </div>

          <div className="flex items-center gap-2 flex-wrap">
            {/* Prominent Driver Mode Toggle */}
            <button
              type="button"
              aria-pressed={driverMode}
              onClick={() => {
                setDriverMode((prev) => {
                  const next = !prev;
                  if (next) {
                    setQueueFilter('todos_ativos');
                  } else if (isDriver) {
                    setQueueFilter('todos_ativos');
                  }
                  return next;
                });
              }}
              className={`min-h-[42px] px-3.5 rounded-2xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap border ${
                driverMode
                  ? 'gema-gradient text-white border-transparent shadow-md shadow-[#4B0BDB]/25'
                  : 'bg-surface text-ink border-border hover:border-primary/40 gema-card-shadow'
              }`}
            >
              <Car className="w-4 h-4 shrink-0" />
              <span>🚗 Modo Entrega</span>
            </button>

            {!driverMode && isAdmin && onOpenWhatsAppConfig && (
              <Button
                variant="outline"
                size="md"
                onClick={onOpenWhatsAppConfig}
                leftIcon={<Settings className="w-4 h-4 text-primary" />}
              >
                Mensagens
              </Button>
            )}

            {!driverMode && canViewHistory && (
              <Button
                variant="outline"
                size="md"
                onClick={onOpenHistory}
                leftIcon={<History className="w-4 h-4 text-primary" />}
              >
                Histórico
              </Button>
            )}

            {!driverMode && canCreateOrder && (
              <Button
                variant="gradient"
                size="md"
                onClick={onOpenNewOrder}
                leftIcon={<Plus className="w-4 h-4" />}
              >
                Novo Pedido
              </Button>
            )}
          </div>
        </div>

        {/* 5 Compact Horizontal Tabs with Live Counters */}
        <div
          className={`flex flex-nowrap lg:grid gap-2 overflow-x-auto pb-1 max-w-full min-w-0 ${
            isDriver ? 'lg:grid-cols-4' : 'lg:grid-cols-5'
          }`}
          role="tablist"
          aria-label="Status dos pedidos"
        >
          <button
            type="button"
            role="tab"
            aria-selected={queueFilter === 'pendente' && !showAllActive}
            onClick={() => handleSelectKpi('pendente')}
            className={`shrink-0 min-w-[120px] lg:min-w-0 text-left px-3 py-2.5 rounded-2xl border transition-all cursor-pointer ${
              queueFilter === 'pendente' && !showAllActive
                ? 'bg-amber-50/90 dark:bg-amber-950/40 border-amber-400 dark:border-amber-600 shadow-xs'
                : 'bg-surface border-border hover:border-amber-300/60 gema-card-shadow'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-bold text-ink tracking-tight whitespace-nowrap">
                Pendentes ({counts.pendente})
              </span>
              <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={queueFilter === 'em_rota' && !showAllActive}
            onClick={() => handleSelectKpi('em_rota')}
            className={`shrink-0 min-w-[116px] lg:min-w-0 text-left px-3 py-2.5 rounded-2xl border transition-all cursor-pointer ${
              queueFilter === 'em_rota' && !showAllActive
                ? 'bg-primary-soft border-primary shadow-xs'
                : 'bg-surface border-border hover:border-primary/40 gema-card-shadow'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-bold text-ink tracking-tight whitespace-nowrap">
                Em Rota ({counts.em_rota})
              </span>
              <Truck className="w-3.5 h-3.5 text-primary shrink-0" />
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={queueFilter === 'proxima' && !showAllActive}
            onClick={() => handleSelectKpi('proxima')}
            className={`shrink-0 min-w-[116px] lg:min-w-0 text-left px-3 py-2.5 rounded-2xl border transition-all cursor-pointer ${
              queueFilter === 'proxima' && !showAllActive
                ? 'bg-amber-100/90 dark:bg-amber-950/60 border-amber-500 dark:border-amber-500 shadow-xs'
                : counts.proxima > 0
                ? 'bg-amber-50/70 dark:bg-amber-950/30 border-amber-300/80 dark:border-amber-700/60 hover:border-amber-400 gema-card-shadow'
                : 'bg-surface border-border hover:border-amber-300/60 gema-card-shadow'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span
                className={`text-[11px] font-bold tracking-tight whitespace-nowrap ${
                  counts.proxima > 0 || (queueFilter === 'proxima' && !showAllActive)
                    ? 'text-amber-800 dark:text-amber-300'
                    : 'text-ink'
                }`}
              >
                Próxima ({counts.proxima})
              </span>
              <BellRing
                className={`w-3.5 h-3.5 shrink-0 ${
                  counts.proxima > 0 ? 'text-amber-600 dark:text-amber-400' : 'text-amber-500'
                }`}
              />
            </div>
          </button>

          <button
            type="button"
            role="tab"
            aria-selected={queueFilter === 'entregue' && !showAllActive}
            onClick={() => handleSelectKpi('entregue')}
            className={`shrink-0 min-w-[126px] lg:min-w-0 text-left px-3 py-2.5 rounded-2xl border transition-all cursor-pointer ${
              queueFilter === 'entregue' && !showAllActive
                ? 'bg-emerald-50/90 dark:bg-emerald-950/40 border-emerald-400 dark:border-emerald-600 shadow-xs'
                : 'bg-surface border-border hover:border-emerald-400/50 gema-card-shadow'
            }`}
          >
            <div className="flex items-center justify-between gap-1.5">
              <span className="text-[11px] font-bold text-ink tracking-tight whitespace-nowrap">
                Finalizados ({counts.entregue})
              </span>
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
            </div>
          </button>

          {!isDriver && (
            <button
              type="button"
              role="tab"
              aria-selected={queueFilter === 'cancelado' && !showAllActive}
              onClick={() => handleSelectKpi('cancelado')}
              className={`shrink-0 min-w-[124px] lg:min-w-0 text-left px-3 py-2.5 rounded-2xl border transition-all cursor-pointer ${
                queueFilter === 'cancelado' && !showAllActive
                  ? 'bg-rose-50/90 dark:bg-rose-950/40 border-rose-400 dark:border-rose-600 shadow-xs'
                  : 'bg-surface border-border hover:border-rose-300/60 gema-card-shadow'
              }`}
            >
              <div className="flex items-center justify-between gap-1.5">
                <span className="text-[11px] font-bold text-ink tracking-tight whitespace-nowrap">
                  Cancelados ({counts.cancelado})
                </span>
                <Ban className="w-3.5 h-3.5 text-rose-600 shrink-0" />
              </div>
            </button>
          )}
        </div>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Automatic "Em Rota" WhatsApp Action Banner */}
      {inRouteBanner && (
        <div className="p-3.5 rounded-3xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex flex-col sm:flex-row sm:items-center justify-between gap-3 gema-card-shadow">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-emerald-100 dark:bg-emerald-900/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center shrink-0">
              <Truck className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <p className="text-xs font-bold text-emerald-950 dark:text-emerald-100 truncate">
                {inRouteBanner.clienteNome} saiu para entrega!
              </p>
              <p className="text-[11px] text-emerald-800 dark:text-emerald-300 truncate">
                {inRouteBanner.enderecoCompleto || 'Endereço não cadastrado'} ·{' '}
                {formatBRL(inRouteBanner.valorTotal)} ({inRouteBanner.formaPagamentoLabel})
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {inRouteWaUrl ? (
              <a
                href={inRouteWaUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap"
              >
                <MessageCircle className="w-4 h-4" />
                Avisar Cliente (Em Rota)
              </a>
            ) : (
              <span className="text-xs font-medium text-emerald-800 dark:text-emerald-300">
                Cliente sem telefone cadastrado
              </span>
            )}
            <button
              type="button"
              onClick={() => setInRouteBanner(null)}
              className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-emerald-800 dark:text-emerald-300 hover:bg-emerald-100 dark:hover:bg-emerald-900/50 cursor-pointer"
              aria-label="Fechar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* Search + Prominent "Exibir Todos" + Collapsed Calendar Icon Popover */}
      {driverMode ? (
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-1.5 flex-wrap">
            <button
              type="button"
              onClick={() => setQueueFilter('todos_ativos')}
              className={`min-h-[40px] px-3.5 rounded-2xl text-xs font-bold border transition-all cursor-pointer ${
                queueFilter === 'todos_ativos'
                  ? 'gema-gradient text-white border-transparent shadow-sm'
                  : 'bg-surface text-ink border-border'
              }`}
            >
              Todos Ativos ({counts.pendente + counts.em_rota + counts.proxima})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('em_rota')}
              className={`min-h-[40px] px-3.5 rounded-2xl text-xs font-bold border transition-all cursor-pointer ${
                queueFilter === 'em_rota'
                  ? 'gema-gradient text-white border-transparent shadow-sm'
                  : 'bg-surface text-ink border-border'
              }`}
            >
              Em Rota ({counts.em_rota})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('proxima')}
              className={`min-h-[40px] px-3.5 rounded-2xl text-xs font-bold border transition-all cursor-pointer ${
                queueFilter === 'proxima'
                  ? 'bg-amber-500 text-white border-transparent shadow-sm'
                  : counts.proxima > 0
                  ? 'bg-amber-50/90 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-300'
                  : 'bg-surface text-ink border-border'
              }`}
            >
              Próxima ({counts.proxima})
            </button>
            <button
              type="button"
              onClick={() => setQueueFilter('pendente')}
              className={`min-h-[40px] px-3.5 rounded-2xl text-xs font-bold border transition-all cursor-pointer ${
                queueFilter === 'pendente'
                  ? 'gema-gradient text-white border-transparent shadow-sm'
                  : 'bg-surface text-ink border-border'
              }`}
            >
              Pendentes ({counts.pendente})
            </button>
          </div>
        </div>
      ) : (
        <div className="relative flex items-center gap-2 w-full max-w-full min-w-0">
          <div className="relative flex-1 min-w-0">
            <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar cliente, bairro ou item..."
              className="w-full min-w-0 min-h-[44px] pl-10 pr-3 py-2 bg-surface border border-border rounded-2xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary gema-card-shadow"
            />
          </div>

          <button
            type="button"
            aria-pressed={showAllActive}
            onClick={handleToggleShowAll}
            className={`min-h-[44px] px-3.5 rounded-2xl border text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap shrink-0 ${
              showAllActive
                ? 'gema-gradient text-white border-transparent shadow-sm shadow-[#4B0BDB]/25'
                : 'bg-surface text-ink border-border hover:border-primary/40 gema-card-shadow'
            }`}
          >
            <Layers className="w-4 h-4 shrink-0" />
            <span>Exibir Todos</span>
          </button>

          {/* Compact Calendar Icon Popover */}
          <div ref={calendarPopoverRef} className="relative shrink-0">
            <button
              type="button"
              aria-label="Filtrar por data no calendário"
              aria-expanded={calendarPopoverOpen}
              onClick={() => setCalendarPopoverOpen((prev) => !prev)}
              className={`min-h-[44px] min-w-[44px] px-3 rounded-2xl border inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer ${
                calendarDateFilter
                  ? 'bg-primary text-white border-primary shadow-sm'
                  : 'bg-surface text-ink border-border hover:border-primary/40 gema-card-shadow'
              }`}
            >
              <Calendar className="w-4 h-4 shrink-0" />
              {calendarDateFilter && (
                <span className="hidden sm:inline text-xs font-bold tabular-nums">
                  {formatShortDate(calendarDateFilter).slice(0, 5)}
                </span>
              )}
            </button>

            {calendarPopoverOpen && (
              <div className="absolute right-0 top-[52px] z-30 w-72 max-w-[calc(100vw-2rem)] p-3.5 rounded-2xl bg-surface border border-border shadow-xl space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-bold text-ink">Filtrar Data Específica</span>
                  <button
                    type="button"
                    onClick={() => setCalendarPopoverOpen(false)}
                    className="p-1 rounded-lg text-muted hover:text-ink cursor-pointer"
                    aria-label="Fechar calendário"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllActive(false);
                      setCalendarDateFilter((prev) => shiftISO(prev || today, -1));
                    }}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 cursor-pointer"
                    aria-label="Dia anterior"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>

                  <input
                    type="date"
                    value={calendarDateFilter || ''}
                    onChange={(e) => {
                      setShowAllActive(false);
                      setCalendarDateFilter(e.target.value || null);
                    }}
                    className="flex-1 min-w-0 min-h-[40px] px-2.5 py-1.5 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />

                  <button
                    type="button"
                    onClick={() => {
                      setShowAllActive(false);
                      setCalendarDateFilter((prev) => shiftISO(prev || today, 1));
                    }}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 cursor-pointer"
                    aria-label="Próximo dia"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setShowAllActive(false);
                      setCalendarDateFilter(today);
                      setCalendarPopoverOpen(false);
                    }}
                    className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-surface-2 border border-border text-xs font-semibold text-ink hover:border-primary/40 cursor-pointer"
                  >
                    Somente Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalendarDateFilter(null);
                      setCalendarPopoverOpen(false);
                    }}
                    className="flex-1 min-h-[38px] px-2.5 rounded-xl bg-primary-soft text-primary text-xs font-bold hover:brightness-95 cursor-pointer"
                  >
                    Fila Contínua
                  </button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {calendarDateFilter && !driverMode && (
        <div className="flex items-center justify-between gap-2 px-3.5 py-2 rounded-2xl bg-primary-soft border border-primary/20 text-xs">
          <span className="font-semibold text-primary">
            Filtro de data ativo: {formatShortDate(calendarDateFilter)}
          </span>
          <button
            type="button"
            onClick={() => setCalendarDateFilter(null)}
            className="font-bold text-primary hover:underline cursor-pointer"
          >
            Voltar para Fila Contínua
          </button>
        </div>
      )}

      {/* Primary Cards List (100% Mobile-Framed Vertical Cards) */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3].map((i) => (
            <GemaCard key={i} padding="md">
              <SkeletonBlock className="h-28 w-full rounded-2xl" />
            </GemaCard>
          ))}
        </div>
      ) : primaryOrders.length === 0 ? (
        <EmptyState
          icon={<Truck className="w-6 h-6" />}
          title={
            showAllActive
              ? 'Nenhum pedido ativo na fila'
              : `Nenhum pedido em "${
                  queueFilter === 'todos_ativos' ? 'Fila Ativa' : STATUS_LABEL[queueFilter]
                }"`
          }
          description={
            isDriver
              ? 'Você não possui entregas atribuídas neste filtro no momento.'
              : showAllActive
              ? 'Crie um novo pedido ou confira os pedidos finalizados hoje abaixo.'
              : 'Use os cards no topo ou toque em "Exibir Todos" para ver pedidos agendados e em andamento.'
          }
        />
      ) : (
        <div className="space-y-3">
          {primaryOrders.map((order) => (
            <OrderQueueCard
              key={order.id}
              order={order}
              driverMode={driverMode}
              isAdmin={isAdmin}
              isDriver={isDriver}
              isSeller={isSeller}
              canChangeStatus={canChangeStatus}
              canAdjust={!isDriver && (isAdmin || canEditOrders || canDeleteOrders)}
              canReorder={
                canReorderNow &&
                (order.status === 'pendente' ||
                  order.status === 'em_rota' ||
                  order.status === 'proxima')
              }
              isDragging={draggingId === order.id}
              updating={updatingId === order.id}
              driverName={
                order.entregador_id ? driverNameMap.get(order.entregador_id) || 'Entregador' : null
              }
              deliveryResult={deliveryResultsMap[order.id]}
              proximaTemplate={whatsappTemplates.msg_whatsapp_proxima}
              registerCardRef={registerCardRef}
              onStartDrag={handleStartDrag}
              onAdvanceStatus={handleStatusChange}
              onMarkAsNext={handleMarkAsNext}
              onOpenAdjust={(ord) => setAdjustingOrder(ord)}
            />
          ))}
        </div>
      )}

      {/* Bottom Section: Finalizados Hoje (Shown softly when "Exibir Todos" is ON) */}
      {showAllActive && !driverMode && completedTodayOrders.length > 0 && (
        <div className="pt-4 border-t border-border space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600" />
              <h2 className="font-display text-sm sm:text-base font-bold text-ink">
                Finalizados hoje
              </h2>
            </div>
            <Badge tone="success">{completedTodayOrders.length}</Badge>
          </div>

          <div className="space-y-2.5">
            {completedTodayOrders.map((order) => (
              <OrderQueueCard
                key={order.id}
                order={order}
                driverMode={false}
                isAdmin={isAdmin}
                isDriver={isDriver}
                isSeller={isSeller}
                canChangeStatus={canChangeStatus}
                canAdjust={!isDriver && (isAdmin || canEditOrders || canDeleteOrders)}
                canReorder={false}
                isDragging={false}
                updating={updatingId === order.id}
                softCompleted
                driverName={
                  order.entregador_id
                    ? driverNameMap.get(order.entregador_id) || 'Entregador'
                    : null
                }
                deliveryResult={deliveryResultsMap[order.id]}
                proximaTemplate={whatsappTemplates.msg_whatsapp_proxima}
                registerCardRef={registerCardRef}
                onStartDrag={handleStartDrag}
                onAdvanceStatus={handleStatusChange}
                onMarkAsNext={handleMarkAsNext}
                onOpenAdjust={(ord) => setAdjustingOrder(ord)}
              />
            ))}
          </div>
        </div>
      )}

      <OrderAdjustSheet
        order={adjustingOrder}
        drivers={drivers}
        isAdmin={isAdmin}
        canEdit={
          canEditOrders &&
          (!isSeller || adjustingOrder?.vendedor_id === currentUser?.id)
        }
        canDelete={
          canDeleteOrders &&
          (!isSeller || adjustingOrder?.vendedor_id === currentUser?.id)
        }
        canChangeStatus={canChangeStatus}
        saving={adjustSaving || updatingId === adjustingOrder?.id}
        onClose={() => setAdjustingOrder(null)}
        onSaveDeliveryConfig={handleSaveDeliveryConfig}
        onEditOrder={onEditOrder}
        onChangeStatus={handleStatusChange}
        onRequestDelete={(ord) => setDeletingOrder(ord)}
      />

      <DeleteOrderConfirmModal
        order={deletingOrder}
        deleting={deleting}
        onCancel={() => setDeletingOrder(null)}
        onConfirm={handleConfirmDelete}
      />

      <OrderCompletionModal
        order={completingOrder}
        currentUser={currentUser}
        submitting={completingSaving}
        error={completionError}
        onDismissError={() => setCompletionError(null)}
        onCancel={() => {
          if (completingSaving) return;
          setCompletingOrder(null);
          setCompletionError(null);
        }}
        onConfirm={handleConfirmCompletion}
      />

      {/* Editable WhatsApp Preview Modal when marking an order as "Próxima" */}
      {proximaModal && (() => {
        const waTargetUrl = buildWhatsAppUrl(
          proximaModal.phoneInput,
          proximaModal.message
        );
        return (
          <ModalShell
            open={Boolean(proximaModal)}
            onClose={() => setProximaModal(null)}
            maxWidth="md"
            headerTone="default"
            icon={<BellRing className="w-5 h-5 text-amber-600" />}
            title="Avisar Próxima Entrega"
            subtitle={`${proximaModal.order.cliente_nome} · ${formatBRL(
              proximaModal.order.valor_total
            )}`}
            footer={
              <div className="flex flex-col-reverse sm:flex-row sm:items-center justify-end gap-2.5">
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setProximaModal(null)}
                >
                  Fechar
                </Button>
                {waTargetUrl ? (
                  <a
                    href={waTargetUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => setProximaModal(null)}
                    className="min-h-[44px] px-5 rounded-2xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                  >
                    <MessageCircle className="w-4 h-4 shrink-0" />
                    <span>📤 Enviar no WhatsApp</span>
                  </a>
                ) : (
                  <span className="min-h-[44px] px-4 rounded-2xl bg-surface-2 border border-border text-xs font-semibold text-muted inline-flex items-center justify-center">
                    Informe o telefone acima para enviar
                  </span>
                )}
              </div>
            }
          >
            <div className="p-4 sm:p-5 space-y-3.5 overflow-x-hidden min-w-0">
              <div className="p-3 rounded-2xl bg-amber-50/90 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-950 dark:text-amber-200">
                Status atualizado para <strong>Próxima</strong>! Revise ou edite a mensagem antes de enviar no WhatsApp.
              </div>

              {!proximaModal.order.clientes?.telefone && (
                <div className="space-y-1">
                  <label
                    htmlFor="proxima-phone-input"
                    className="block text-xs font-semibold text-muted"
                  >
                    Telefone / WhatsApp do Cliente
                  </label>
                  <input
                    id="proxima-phone-input"
                    type="tel"
                    inputMode="tel"
                    value={proximaModal.phoneInput}
                    onChange={(e) =>
                      setProximaModal((prev) =>
                        prev ? { ...prev, phoneInput: e.target.value } : null
                      )
                    }
                    placeholder="Ex: (11) 99999-9999"
                    className="w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-2xl text-base text-ink outline-none focus:border-primary"
                  />
                </div>
              )}

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <label
                    htmlFor="proxima-wa-message"
                    className="text-xs font-semibold text-muted"
                  >
                    Mensagem para WhatsApp
                  </label>
                  {proximaModal.phoneInput && (
                    <span className="text-[11px] font-medium text-muted tabular-nums">
                      {proximaModal.phoneInput}
                    </span>
                  )}
                </div>
                <textarea
                  id="proxima-wa-message"
                  rows={5}
                  value={proximaModal.message}
                  onChange={(e) =>
                    setProximaModal((prev) =>
                      prev ? { ...prev, message: e.target.value } : null
                    )
                  }
                  className="w-full min-w-0 px-3.5 py-2.5 bg-surface-2 border border-border rounded-2xl text-base sm:text-sm text-ink outline-none focus:border-primary resize-y leading-relaxed"
                />
              </div>
            </div>
          </ModalShell>
        );
      })()}
    </div>
  );
};
