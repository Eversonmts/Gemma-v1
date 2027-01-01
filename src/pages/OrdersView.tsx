import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Car,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
  Info,
  MapPin,
  Package,
  Phone,
  Plus,
  Search,
  SlidersHorizontal,
  Store,
  Truck,
  X,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { emitSessionExpired, isJwtExpiredError, SESSION_EXPIRED_MESSAGE } from '../lib/authSession';
import { getActiveEmpresaId } from '../lib/empresaTenant';
import {
  compareOrdersByCityAndBairro,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  formatFullAddressForMaps,
  formatShortDate,
  formatOrderMacroAddress,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
  getOrderQuantitySummary,
  isOrderInAnalysisStatus,
  NO_CITY_LABEL,
  shiftISO,
} from '../lib/format';
import { getHojeServidorISO } from '../lib/serverTime';
import {
  DEFAULT_WA_TEMPLATES,
  fetchWhatsappTemplates,
  WhatsAppTemplateKey,
  WhatsAppTemplatesConfig,
} from '../lib/publicChatApi';
import { recordAuditLog } from '../lib/auditLog';
import {
  deleteOrderWithReversal,
  persistRouteOrderInSupabase,
  transitionOrderStatus,
  updateOrderDeliveryDate,
} from '../lib/orderTransitions';
import { notifyOrderEnteredRoute } from '../hooks/useRouteGps';
import {
  ajustarPagamentoPedido,
  fetchFinanceiroResultadoEntregas,
  syncDeliveredOrderDeliveryCost,
} from '../lib/financeApi';
import {
  fetchPedidosCompletos,
  limparDatasPedidosAtrasados,
} from '../lib/pedidosViewApi';
import { useBodyScrollLock } from '../lib/scrollLock';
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
import { notificarEventoPedido } from '../lib/notifications';
import { ChangeDeliveryDateModal } from '../components/ChangeDeliveryDateModal';
import { CancelOrderModal } from '../components/CancelOrderModal';
import {
  RescheduleOrderModal,
  RescheduleOrderSubmission,
} from '../components/RescheduleOrderModal';
import { DeleteOrderConfirmModal } from '../components/DeleteOrderConfirmModal';
import {
  OrderCompletionModal,
  OrderCompletionSubmission,
} from '../components/OrderCompletionModal';
import {
  DeliveryConfigPayload,
  DriverOption,
  OrderAdjustSheet,
  PaymentAdjustmentPayload,
} from '../components/OrderAdjustSheet';
import { OrderDetailModal } from '../components/OrderDetailModal';
import {
  matchesDispatchDate,
  OrderDispatchModal,
  ProductDispatchSpec,
} from '../components/OrderDispatchModal';
import { OrderQueueCard } from '../components/OrderQueueCard';
import { WhatsAppTemplateModal } from '../components/WhatsAppTemplateModal';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';

interface OrdersViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  orderFocus?: { date: string | null; key: number } | null;
  statusFocus?: { status: OrderStatus; dateMode?: 'hoje' | 'todos' | null; key: number } | null;
  externalDateFilter?: string | null;
  onExternalDateFilterChange?: (date: string | null) => void;
  onOpenNewOrder: () => void;
  onEditOrder: (order: Pedido) => void;
  onOrderUpdated: () => void;
  onOpenHistory: () => void;
}

interface SellerOption {
  id: string;
  nome: string;
}

type OrderQueueTab = OrderStatus | 'todos';

const STATUS_TABS: { key: OrderQueueTab; label: string; shortLabel: string }[] = [
  { key: 'todos', label: 'Todos', shortLabel: 'Todos' },
  { key: 'analise', label: 'Em Análise', shortLabel: 'Análise' },
  { key: 'pendente', label: 'Pendentes', shortLabel: 'Pendentes' },
  { key: 'em_rota', label: 'Em Rota', shortLabel: 'Em Rota' },
  { key: 'remarcar', label: 'Remarcar', shortLabel: 'Remarcar' },
  { key: 'entregue', label: 'Entregues', shortLabel: 'Entregues' },
  { key: 'cancelado', label: 'Cancelados', shortLabel: 'Cancelados' },
];

const STATUS_LABEL: Record<OrderQueueTab, string> = {
  todos: 'Todos',
  em_analise: 'Em Análise',
  analise: 'Em Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima Entrega',
  remarcar: 'Remarcar',
  entregue: 'Entregue',
  cancelado: 'Cancelado',
};

function getOrderQueueRank(order: Pedido): number {
  if (order.ordem_rota !== null && order.ordem_rota !== undefined) {
    return Number(order.ordem_rota);
  }
  if (order.ordem_entrega !== null && order.ordem_entrega !== undefined) {
    return Number(order.ordem_entrega);
  }
  return Number.MAX_SAFE_INTEGER;
}

function sortOrdersByQueue(list: Pedido[]): Pedido[] {
  return [...list].sort((a, b) => {
    const oa = getOrderQueueRank(a);
    const ob = getOrderQueueRank(b);
    if (oa !== ob) return oa - ob;
    return (a.created_at || '').localeCompare(b.created_at || '');
  });
}

interface PendingDateGroup {
  key: string;
  tone: 'overdue' | 'today' | 'future' | 'unscheduled';
  label: string;
  countSummary: string;
  orders: Pedido[];
}

function formatPendingGroupDateHeader(dateISO: string): { ddmm: string; weekday: string } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateISO);
  if (!match) return { ddmm: dateISO, weekday: '' };
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const d = new Date(year, month - 1, day, 12, 0, 0);
  const rawWeekday = new Intl.DateTimeFormat('pt-BR', { weekday: 'long' }).format(d);
  const weekday = rawWeekday.charAt(0).toUpperCase() + rawWeekday.slice(1);
  return {
    ddmm: `${match[3]}/${match[2]}`,
    weekday,
  };
}

function formatGroupCountSummary(orders: Pedido[]): string {
  const orderCount = orders.length;
  const itemCount = orders.reduce(
    (sum, o) =>
      sum +
      (o.pedido_itens || []).reduce(
        (s, it) => s + (Number(it.quantidade) || 0),
        0
      ),
    0
  );
  const pedLabel = orderCount === 1 ? '1 pedido' : `${orderCount} pedidos`;
  const itemLabel = itemCount === 1 ? '1 item' : `${itemCount} itens`;
  return `${pedLabel} • ${itemLabel}`;
}

const PRIORITY_CITY_ORDER = [
  'curitiba',
  'são josé dos pinhais',
  'sao jose dos pinhais',
  'piraquara',
];

function getCityPriorityRank(cityKey: string, hasCity: boolean): number {
  if (!hasCity) return Number.MAX_SAFE_INTEGER;
  const idx = PRIORITY_CITY_ORDER.indexOf(cityKey);
  return idx >= 0 ? idx : PRIORITY_CITY_ORDER.length;
}

interface CityOrderGroup {
  key: string;
  label: string;
  hasCity: boolean;
  countSummary: string;
  orders: Pedido[];
}

function groupOrdersByCity(orders: Pedido[]): CityOrderGroup[] {
  const map = new Map<
    string,
    { key: string; label: string; hasCity: boolean; orders: Pedido[] }
  >();
  for (const order of orders) {
    const info = extractOrderCity(order);
    const existing = map.get(info.key);
    if (existing) existing.orders.push(order);
    else map.set(info.key, { ...info, orders: [order] });
  }
  return Array.from(map.values())
    .sort((a, b) => {
      const rankDiff =
        getCityPriorityRank(a.key, a.hasCity) -
        getCityPriorityRank(b.key, b.hasCity);
      if (rankDiff !== 0) return rankDiff;
      return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
    })
    .map((g) => ({
      ...g,
      countSummary: formatGroupCountSummary(g.orders),
    }));
}

function extractOrderCity(order: Pedido): { label: string; key: string; hasCity: boolean } {
  const { cidade } = getOrderAddressParts(order);
  if (!cidade) {
    return { label: NO_CITY_LABEL, key: '__sem_cidade__', hasCity: false };
  }
  return { label: cidade, key: cidade.toLowerCase(), hasCity: true };
}

function extractLocationTokens(order: Pedido): string[] {
  const tokens: string[] = [];
  const { bairro, endereco } = getOrderAddressParts(order);
  if (bairro) {
    tokens.push(bairro);
  }
  if (endereco) {
    const dashParts = endereco.split(/\s+-\s+/);
    if (dashParts.length > 1) {
      const last = dashParts[dashParts.length - 1].trim();
      if (last.length >= 2 && last.length <= 40 && !/^\d+$/.test(last)) {
        tokens.push(last);
      }
    }
    const commaParts = endereco.split(',').map((p) => p.trim());
    if (commaParts.length >= 3) {
      const tail = commaParts[commaParts.length - 1].split(/\s+-\s+/)[0].trim();
      if (tail.length >= 2 && tail.length <= 40 && !/^\d+$/.test(tail)) {
        tokens.push(tail);
      }
    }
  }
  return tokens;
}

export const OrdersView: React.FC<OrdersViewProps> = ({
  refreshTrigger,
  currentUser = null,
  orderFocus = null,
  statusFocus = null,
  externalDateFilter = undefined,
  onExternalDateFilterChange,
  onOpenNewOrder,
  onEditOrder,
  onOrderUpdated,
  onOpenHistory,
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
  const [products, setProducts] = useState<ProductDispatchSpec[]>([]);
  const [drivers, setDrivers] = useState<DriverOption[]>([]);
  const [sellers, setSellers] = useState<SellerOption[]>([]);
  const [deliveryResultsMap, setDeliveryResultsMap] = useState<
    Record<string, FinanceiroResultadoEntrega>
  >({});
  const [loading, setLoading] = useState(true);
  const [dispatchModalOpen, setDispatchModalOpen] = useState(false);


  const [driverMode, setDriverMode] = useState<boolean>(() => isDriver);
  const [queueFilter, setQueueFilter] = useState<OrderQueueTab>('pendente');
  const prevTabBeforeSearchRef = useRef<OrderQueueTab | null>(null);
  const [clientPhoneById, setClientPhoneById] = useState<Record<string, string>>({});
  const [rejectingOrder, setRejectingOrder] = useState<Pedido | null>(null);
  const [search, setSearch] = useState('');

  // Advanced Filters Drawer/Popover
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [filterPopoverOpenUp, setFilterPopoverOpenUp] = useState(false);
  const [sellerFilter, setSellerFilter] = useState<string>('');
  const [cityFilter, setCityFilter] = useState<string>('');
  const [locationFilter, setLocationFilter] = useState<string>('');
  const [locationSearchFilter, setLocationSearchFilter] = useState<string>('');
  const [driverFilter, setDriverFilter] = useState<string>('');
  const [sortByRegion, setSortByRegion] = useState<boolean>(false);
  const [calendarDateFilter, setCalendarDateFilterState] = useState<string | null>(
    externalDateFilter ?? null
  );
  const [showAllClosedDates, setShowAllClosedDates] = useState<boolean>(false);
  const prevExternalDateRef = useRef<string | null | undefined>(externalDateFilter);
  const calendarDateFilterRef = useRef<string | null>(calendarDateFilter);
  calendarDateFilterRef.current = calendarDateFilter;

  const setCalendarDateFilter = useCallback(
    (updater: string | null | ((prev: string | null) => string | null)) => {
      const prev = calendarDateFilterRef.current;
      const next = typeof updater === 'function' ? updater(prev) : updater;
      if (next === prev) return;
      calendarDateFilterRef.current = next;
      prevExternalDateRef.current = next;
      setCalendarDateFilterState(next);
      onExternalDateFilterChange?.(next);
    },
    [onExternalDateFilterChange]
  );

  useEffect(() => {
    if (externalDateFilter === undefined) return;
    if (externalDateFilter !== prevExternalDateRef.current) {
      if (externalDateFilter === null && prevExternalDateRef.current !== undefined) {
        setShowAllClosedDates(true);
      } else if (externalDateFilter) {
        setShowAllClosedDates(false);
      }
      prevExternalDateRef.current = externalDateFilter;
      setCalendarDateFilterState(externalDateFilter);
    }
  }, [externalDateFilter]);

  const [expandedOrderId, setExpandedOrderId] = useState<string | null>(null);
  const [openMenuOrderId, setOpenMenuOrderId] = useState<string | null>(null);
  const [collapsedCities, setCollapsedCities] = useState<Record<string, boolean>>({});
  const [detailOrder, setDetailOrder] = useState<Pedido | null>(null);

  const toggleCityCollapsed = useCallback((cityKey: string) => {
    setCollapsedCities((prev) => ({
      ...prev,
      [cityKey]: !prev[cityKey],
    }));
  }, []);

  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [adjustingOrder, setAdjustingOrder] = useState<Pedido | null>(null);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [paymentSaving, setPaymentSaving] = useState(false);
  const [paymentError, setPaymentError] = useState<SupabaseErrorState | null>(null);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<Pedido | null>(null);
  const [completingSaving, setCompletingSaving] = useState(false);
  const [completionError, setCompletionError] = useState<SupabaseErrorState | null>(null);
  const [cancelingOrder, setCancelingOrder] = useState<Pedido | null>(null);
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState<SupabaseErrorState | null>(null);
  const [reschedulingOrder, setReschedulingOrder] = useState<Pedido | null>(null);
  const [rescheduleSaving, setRescheduleSaving] = useState(false);
  const [rescheduleError, setRescheduleError] = useState<SupabaseErrorState | null>(null);
  const [editingDateOrder, setEditingDateOrder] = useState<Pedido | null>(null);
  const [dateSaving, setDateSaving] = useState(false);
  const [dateError, setDateError] = useState<SupabaseErrorState | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [waTemplates, setWaTemplates] = useState<WhatsAppTemplatesConfig>(
    DEFAULT_WA_TEMPLATES
  );
  const [waModalState, setWaModalState] = useState<{
    order: Pedido;
    templateKey: WhatsAppTemplateKey;
  } | null>(null);

  const filterDrawerRef = useRef<HTMLDivElement | null>(null);
  const ordersSnapshotRef = useRef<Pedido[]>([]);
  const ordersRef = useRef<Pedido[]>([]);
  const hasLoadedOnceRef = useRef(false);
  ordersRef.current = orders;

  useEffect(() => {
    if (isDriver) {
      setDriverMode(true);
    }
  }, [isDriver]);

  useBodyScrollLock(filtersOpen || Boolean(openMenuOrderId));

  // Close row contextual menu or filter popover on outside click / Escape
  useEffect(() => {
    if (!openMenuOrderId && !filtersOpen) return;
    const handlePointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (openMenuOrderId && !target?.closest('[data-order-menu-root]')) {
        setOpenMenuOrderId(null);
      }
      if (
        filtersOpen &&
        filterDrawerRef.current &&
        !filterDrawerRef.current.contains(target as Node)
      ) {
        setFiltersOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuOrderId(null);
        setFiltersOpen(false);
      }
    };
    document.addEventListener('pointerdown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuOrderId, filtersOpen]);

  const loadOrders = useCallback(async () => {
    if (!hasLoadedOnceRef.current) {
      setLoading(true);
    }
    try {
      await limparDatasPedidosAtrasados();
      const activeEmpresaId = getActiveEmpresaId();
      let productsQuery = supabase
        .from('produtos')
        .select('id, nome, tipo_produto, produto_raiz_id, quantidade_por_kit');
      if (activeEmpresaId) {
        productsQuery = productsQuery.eq('empresa_id', activeEmpresaId);
      }
      let clientPhonesQuery = supabase.from('clientes').select('id, telefone').limit(2000);
      if (activeEmpresaId) {
        clientPhonesQuery = clientPhonesQuery.eq('empresa_id', activeEmpresaId);
      }

      const [ordersRes, productsRes, deliveryRes, driversRes, sellersRes, clientPhonesRes] = await Promise.all([
        fetchPedidosCompletos({
          empresaId: activeEmpresaId,
          entregadorId: isDriver && currentUser?.id ? currentUser.id : null,
          vendedorId:
            !isDriver && restrictBySeller && currentUser?.id ? currentUser.id : null,
          orderBy: 'queue',
          limit: 1500,
        }),
        productsQuery,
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
        isAdmin
          ? supabase
              .from('usuarios_equipe')
              .select('id, nome')
              .eq('perfil', 'vendedor')
              .eq('ativo', true)
              .order('nome', { ascending: true })
          : Promise.resolve({ data: [], error: null }),
        clientPhonesQuery,
      ]);

      const expiredErr =
        (isJwtExpiredError(ordersRes.error) && ordersRes.error) ||
        (isJwtExpiredError(productsRes.error) && productsRes.error) ||
        (isJwtExpiredError(clientPhonesRes.error) && clientPhonesRes.error) ||
        null;

      if (expiredErr) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
        setSupabaseError(extractSupabaseError(expiredErr, SESSION_EXPIRED_MESSAGE));
        return;
      }

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
      }

      if (!clientPhonesRes.error && Array.isArray(clientPhonesRes.data)) {
        const phoneMap: Record<string, string> = {};
        for (const c of clientPhonesRes.data as Array<{ id?: string; telefone?: string | null }>) {
          if (c?.id && c?.telefone) {
            phoneMap[String(c.id)] = String(c.telefone);
          }
        }
        setClientPhoneById(phoneMap);
      }

      setSupabaseError(null);
      setOrders(sortOrdersByQueue((ordersRes.data || []) as unknown as Pedido[]));
      if (!productsRes.error && productsRes.data) {
        setProducts(productsRes.data as ProductDispatchSpec[]);
      }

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

      if (!sellersRes.error && sellersRes.data) {
        setSellers(sellersRes.data as SellerOption[]);
      } else if (!isAdmin) {
        setSellers([]);
      }
    } catch (err: any) {
      if (isJwtExpiredError(err)) {
        emitSessionExpired(SESSION_EXPIRED_MESSAGE);
      }
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar pedidos'));
    } finally {
      hasLoadedOnceRef.current = true;
      setLoading(false);
    }
  }, [isAdmin, isDriver, restrictBySeller, currentUser?.id]);

  useEffect(() => {
    loadOrders();
    void fetchWhatsappTemplates().then((res) => {
      if (res.data) setWaTemplates(res.data);
    });
  }, [loadOrders, refreshTrigger]);

  const openWhatsAppPreview = useCallback(
    (order: Pedido, explicitKey?: WhatsAppTemplateKey) => {
      const key: WhatsAppTemplateKey =
        explicitKey ||
        (isOrderInAnalysisStatus(order.status)
          ? 'aprovado'
          : order.status === 'proxima'
          ? 'proxima'
          : order.status === 'em_rota'
          ? 'em_rota'
          : order.status === 'entregue'
          ? 'entregue'
          : 'confirmacao');
      setWaModalState({ order, templateKey: key });
      void fetchWhatsappTemplates(order.empresa_id).then((res) => {
        if (res.data) {
          const next = res.data;
          setWaTemplates((prev) =>
            prev.msg_whatsapp_aprovado === next.msg_whatsapp_aprovado &&
            prev.msg_whatsapp_confirmacao === next.msg_whatsapp_confirmacao &&
            prev.msg_whatsapp_em_rota === next.msg_whatsapp_em_rota &&
            prev.msg_whatsapp_proxima === next.msg_whatsapp_proxima &&
            prev.msg_whatsapp_entregue === next.msg_whatsapp_entregue
              ? prev
              : next
          );
        }
      });
    },
    []
  );

  useEffect(() => {
    if (!orderFocus) return;
    setCalendarDateFilter(null);
    setQueueFilter('pendente');
  }, [orderFocus?.key, orderFocus?.date]);

  useEffect(() => {
    if (!statusFocus) return;
    if (statusFocus.dateMode === 'hoje') {
      setShowAllClosedDates(false);
      setCalendarDateFilter(getHojeServidorISO());
    } else if (statusFocus.dateMode === 'todos') {
      setCalendarDateFilter(null);
      setShowAllClosedDates(true);
    } else {
      setCalendarDateFilter(null);
    }
    setQueueFilter(statusFocus.status === 'proxima' ? 'em_rota' : statusFocus.status);
  }, [statusFocus?.key, statusFocus?.status, statusFocus?.dateMode, setCalendarDateFilter]);

  const driverNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const d of drivers) {
      map.set(d.id, d.nome);
    }
    return map;
  }, [drivers]);

  const productUnitsById = useMemo(() => {
    const map = new Map<string, number>();
    for (const p of products) {
      const units =
        p.tipo_produto === 'kit'
          ? Math.max(1, Number(p.quantidade_por_kit) || 1)
          : 1;
      map.set(p.id, units);
    }
    return map;
  }, [products]);

  // Role isolation guard on client side
  const roleScopedOrders = useMemo(() => {
    if (isDriver && currentUser) {
      return orders.filter((o) => o.entregador_id === currentUser.id);
    }
    if (restrictBySeller && currentUser) {
      return orders.filter((o) => o.vendedor_id === currentUser.id);
    }
    return orders;
  }, [orders, isDriver, restrictBySeller, currentUser]);

  // Dynamic Seller options (active sellers + any sellers referenced in existing orders)
  const sellerOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of sellers) {
      map.set(s.id, s.nome);
    }
    for (const o of roleScopedOrders) {
      if (o.vendedor_id && o.vendedor_nome && !map.has(o.vendedor_id)) {
        map.set(o.vendedor_id, o.vendedor_nome);
      }
    }
    return Array.from(map.entries())
      .map(([id, nome]) => ({ id, nome }))
      .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
  }, [sellers, roleScopedOrders]);

  // Dynamic Cidade options (primary hierarchy, "Sem Cidade" always last)
  const cityOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; hasCity: boolean; count: number }>();
    for (const o of roleScopedOrders) {
      if (queueFilter !== 'todos' && o.status !== queueFilter) continue;
      const info = extractOrderCity(o);
      const prev = map.get(info.key);
      if (prev) prev.count += 1;
      else map.set(info.key, { ...info, count: 1 });
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.hasCity !== b.hasCity) return a.hasCity ? -1 : 1; // Sem Cidade always last
      return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
    });
  }, [roleScopedOrders, queueFilter]);

  const allCityOptions = useMemo(() => {
    const map = new Map<string, { key: string; label: string; hasCity: boolean }>();
    for (const o of roleScopedOrders) {
      const info = extractOrderCity(o);
      if (!map.has(info.key)) {
        map.set(info.key, info);
      }
    }
    return Array.from(map.values()).sort((a, b) => {
      if (a.hasCity !== b.hasCity) return a.hasCity ? -1 : 1;
      return a.label.localeCompare(b.label, 'pt-BR', { sensitivity: 'base' });
    });
  }, [roleScopedOrders]);

  // Dynamic Bairro options (cascading from selected Cidade when set)
  const locationOptions = useMemo(() => {
    const map = new Map<string, string>();
    for (const o of roleScopedOrders) {
      if (cityFilter) {
        const info = extractOrderCity(o);
        if (info.key !== cityFilter) continue;
      }
      for (const token of extractLocationTokens(o)) {
        const key = token.toLowerCase();
        if (!map.has(key)) {
          map.set(key, token);
        }
      }
    }
    return Array.from(map.values()).sort((a, b) => a.localeCompare(b, 'pt-BR'));
  }, [roleScopedOrders, cityFilter]);

  const today = getHojeServidorISO();

  const todayActiveDispatchCount = useMemo(
    () =>
      roleScopedOrders.filter(
        (o) =>
          (o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima') &&
          matchesDispatchDate(o, 'hoje', today, today)
      ).length,
    [roleScopedOrders, today]
  );

  const dispatchDivergenceParts = useMemo(() => {
    const futureOrOtherActive = roleScopedOrders.filter(
      (o) =>
        (o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima') &&
        !matchesDispatchDate(o, 'hoje', today, today)
    ).length;
    const remarcarTotal = roleScopedOrders.filter((o) => o.status === 'remarcar').length;
    const analiseTotal = roleScopedOrders.filter((o) =>
      isOrderInAnalysisStatus(o.status)
    ).length;
    const parts: string[] = [];
    if (remarcarTotal > 0) parts.push(`${remarcarTotal} em Remarcar`);
    if (analiseTotal > 0) parts.push(`${analiseTotal} em Análise`);
    if (futureOrOtherActive > 0) parts.push(`${futureOrOtherActive} para outras datas`);
    return parts;
  }, [roleScopedOrders, today]);

  const matchesDateForOrder = useCallback(
    (order: Pedido): boolean => {
      const isActiveStatus =
        isOrderInAnalysisStatus(order.status) ||
        order.status === 'pendente' ||
        order.status === 'em_rota' ||
        order.status === 'proxima' ||
        order.status === 'remarcar';

      if (calendarDateFilter) {
        if (order.status === 'entregue') {
          return getOrderEffectiveDateISO(order) === calendarDateFilter;
        }
        if (calendarDateFilter === today && isActiveStatus) {
          const deliveryDateISO = extractLocalISODate(order.data_entrega);
          return (
            !deliveryDateISO ||
            deliveryDateISO === today ||
            deliveryDateISO < today
          );
        }
        const dateStr =
          extractLocalISODate(order.data_entrega) ||
          extractLocalISODate(order.created_at);
        return dateStr === calendarDateFilter;
      }

      if (isActiveStatus) {
        return true;
      }

      if (showAllClosedDates) return true;

      if (order.status === 'entregue') {
        return getOrderEffectiveDateISO(order) === today;
      }

      const cancelDate =
        extractLocalISODate(order.data_entrega) ||
        extractLocalISODate(order.created_at);
      return cancelDate === today;
    },
    [calendarDateFilter, showAllClosedDates, today]
  );

  const searchQuery = search.trim().toLowerCase();
  const searchDigits = search.replace(/\D/g, '');
  const locSearchQuery = locationSearchFilter.trim().toLowerCase();

  const prevSearchEmptyRef = useRef<boolean>(true);

  // Ao digitar na busca, muda automaticamente para a aba "Todos" para procurar em todos os status;
  // ao limpar a busca, restaura a aba anterior.
  useEffect(() => {
    const isEmpty = !searchQuery;
    if (!isEmpty && prevSearchEmptyRef.current) {
      if (queueFilter !== 'todos') {
        prevTabBeforeSearchRef.current = queueFilter;
        setQueueFilter('todos');
      }
    } else if (isEmpty && !prevSearchEmptyRef.current) {
      if (prevTabBeforeSearchRef.current !== null) {
        const prev = prevTabBeforeSearchRef.current;
        prevTabBeforeSearchRef.current = null;
        setQueueFilter(prev);
      }
    }
    prevSearchEmptyRef.current = isEmpty;
  }, [searchQuery, queueFilter]);

  const matchesSearchTerm = useCallback(
    (o: Pedido): boolean => {
      if (!searchQuery) return true;
      const itemsText = (o.pedido_itens || []).map((it) => it.produto_nome).join(' ');
      const parts = getOrderAddressParts(o);
      const rawPhone = String(
        (o as any).telefone ||
          o.clientes?.telefone ||
          (o.cliente_id ? clientPhoneById[o.cliente_id] : '') ||
          ''
      );
      const orderPhoneDigits = rawPhone.replace(/\D/g, '');
      const phoneMatches =
        searchDigits.length > 0 && orderPhoneDigits.includes(searchDigits);

      const textMatches =
        (o.cliente_nome || '').toLowerCase().trim().includes(searchQuery) ||
        parts.cidade.toLowerCase().trim().includes(searchQuery) ||
        parts.bairro.toLowerCase().trim().includes(searchQuery) ||
        parts.endereco.toLowerCase().trim().includes(searchQuery) ||
        parts.numero.toLowerCase().trim().includes(searchQuery) ||
        (o.vendedor_nome || '').toLowerCase().trim().includes(searchQuery) ||
        (o.observacoes || '').toLowerCase().trim().includes(searchQuery) ||
        itemsText.toLowerCase().trim().includes(searchQuery) ||
        (o.id || '').toLowerCase().includes(searchQuery);

      return phoneMatches || textMatches;
    },
    [searchQuery, searchDigits, clientPhoneById]
  );

  const matchesSearchAndAdvancedFilters = useCallback(
    (o: Pedido): boolean => {
      if (isAdmin && sellerFilter && o.vendedor_id !== sellerFilter) {
        return false;
      }
      if (isAdmin && driverFilter) {
        if (driverFilter === '__unassigned__') {
          if (o.entregador_id) return false;
        } else if (o.entregador_id !== driverFilter) {
          return false;
        }
      }
      if (cityFilter) {
        const info = extractOrderCity(o);
        if (info.key !== cityFilter) return false;
      }
      if (locationFilter) {
        const target = locationFilter.toLowerCase();
        const parts = getOrderAddressParts(o);
        const bairro = parts.bairro.toLowerCase();
        const cidade = parts.cidade.toLowerCase();
        const endereco = parts.endereco.toLowerCase();
        const tokens = extractLocationTokens(o).map((t) => t.toLowerCase());
        if (
          !tokens.includes(target) &&
          !bairro.includes(target) &&
          !cidade.includes(target) &&
          !endereco.includes(target)
        ) {
          return false;
        }
      }
      if (locSearchQuery) {
        const parts = getOrderAddressParts(o);
        if (
          !parts.cidade.toLowerCase().includes(locSearchQuery) &&
          !parts.bairro.toLowerCase().includes(locSearchQuery) &&
          !parts.endereco.toLowerCase().includes(locSearchQuery) &&
          !parts.numero.toLowerCase().includes(locSearchQuery)
        ) {
          return false;
        }
      }
      if (!matchesSearchTerm(o)) return false;
      return true;
    },
    [
      isAdmin,
      sellerFilter,
      driverFilter,
      cityFilter,
      locationFilter,
      locSearchQuery,
      matchesSearchTerm,
    ]
  );

  const filteredBaseOrders = useMemo(
    () =>
      roleScopedOrders.filter(
        (o) =>
          (searchQuery && !calendarDateFilter ? true : matchesDateForOrder(o)) &&
          matchesSearchAndAdvancedFilters(o)
      ),
    [
      roleScopedOrders,
      searchQuery,
      calendarDateFilter,
      matchesDateForOrder,
      matchesSearchAndAdvancedFilters,
    ]
  );

  const hiddenByFiltersSearchCount = useMemo(() => {
    if (!searchQuery) return 0;
    return roleScopedOrders.filter((o) => matchesSearchTerm(o)).length;
  }, [roleScopedOrders, searchQuery, matchesSearchTerm]);

  // Live Status Tab Counters
  const counts = useMemo(() => {
    const map: Record<OrderQueueTab, number> = {
      todos: 0,
      em_analise: 0,
      analise: 0,
      pendente: 0,
      em_rota: 0,
      proxima: 0,
      remarcar: 0,
      entregue: 0,
      cancelado: 0,
    };
    for (const o of filteredBaseOrders) {
      map.todos += 1;
      if (isOrderInAnalysisStatus(o.status)) {
        map.analise += 1;
        map.em_analise += 1;
      } else if (o.status === 'proxima') {
        map.em_rota += 1;
        map.proxima += 1;
      } else {
        map[o.status] = (map[o.status] || 0) + 1;
      }
    }
    return map;
  }, [filteredBaseOrders]);

  const pendingDateGroups = useMemo<PendingDateGroup[]>(() => {
    if (queueFilter !== 'pendente') return [];
    const list = filteredBaseOrders.filter((o) => o.status === 'pendente');
    if (list.length === 0) return [];

    const overdue: Pedido[] = [];
    const todayOrders: Pedido[] = [];
    const futureMap = new Map<string, Pedido[]>();
    const unscheduled: Pedido[] = [];

    for (const order of list) {
      const dateISO = extractLocalISODate(order.data_entrega);
      if (!dateISO) {
        unscheduled.push(order);
      } else if (dateISO < today) {
        overdue.push(order);
      } else if (dateISO === today) {
        todayOrders.push(order);
      } else {
        const existing = futureMap.get(dateISO);
        if (existing) existing.push(order);
        else futureMap.set(dateISO, [order]);
      }
    }

    const sortGroup = (items: Pedido[]) =>
      sortByRegion ? [...items].sort(compareOrdersByCityAndBairro) : sortOrdersByQueue(items);

    const groups: PendingDateGroup[] = [];

    if (overdue.length > 0) {
      const sortedOverdue = [...overdue].sort((a, b) => {
        if (!sortByRegion) {
          const rankDiff = getOrderQueueRank(a) - getOrderQueueRank(b);
          if (rankDiff !== 0) return rankDiff;
        }
        const da = extractLocalISODate(a.data_entrega);
        const db = extractLocalISODate(b.data_entrega);
        const cmp = da.localeCompare(db);
        if (cmp !== 0) return cmp;
        return sortByRegion ? compareOrdersByCityAndBairro(a, b) : (a.created_at || '').localeCompare(b.created_at || '');
      });
      groups.push({
        key: 'overdue',
        tone: 'overdue',
        label: '⚠️ Atrasados',
        countSummary: formatGroupCountSummary(sortedOverdue),
        orders: sortedOverdue,
      });
    }

    if (todayOrders.length > 0) {
      const { ddmm, weekday } = formatPendingGroupDateHeader(today);
      const ordered = sortGroup(todayOrders);
      groups.push({
        key: `today-${today}`,
        tone: 'today',
        label: `📅 Hoje — ${ddmm} — ${weekday}`,
        countSummary: formatGroupCountSummary(ordered),
        orders: ordered,
      });
    }

    const sortedFutureDates = Array.from(futureMap.keys()).sort((a, b) =>
      a.localeCompare(b)
    );
    for (const dateISO of sortedFutureDates) {
      const dateOrders = sortGroup(futureMap.get(dateISO) || []);
      const { ddmm, weekday } = formatPendingGroupDateHeader(dateISO);
      groups.push({
        key: `future-${dateISO}`,
        tone: 'future',
        label: `📆 ${ddmm} — ${weekday}`,
        countSummary: formatGroupCountSummary(dateOrders),
        orders: dateOrders,
      });
    }

    if (unscheduled.length > 0) {
      const orderedUnscheduled = sortGroup(unscheduled);
      groups.push({
        key: 'unscheduled',
        tone: 'unscheduled',
        label: '📌 Sem Data Agendada',
        countSummary: formatGroupCountSummary(orderedUnscheduled),
        orders: orderedUnscheduled,
      });
    }

    return groups;
  }, [filteredBaseOrders, queueFilter, today, sortByRegion]);

  const visibleOrders = useMemo(() => {
    if (queueFilter === 'todos') {
      return [...filteredBaseOrders].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
    }
    if (queueFilter === 'pendente') {
      return pendingDateGroups.flatMap((g) => g.orders);
    }
    if (queueFilter === 'em_rota') {
      const list = filteredBaseOrders.filter(
        (o) => o.status === 'em_rota' || o.status === 'proxima'
      );
      const sorted = sortByRegion
        ? [...list].sort(compareOrdersByCityAndBairro)
        : sortOrdersByQueue(list);
      // Mantém o pedido marcado como 'Próxima' sempre no topo (posição #1)
      return [...sorted].sort((a, b) => {
        const aProx = a.status === 'proxima' ? 0 : 1;
        const bProx = b.status === 'proxima' ? 0 : 1;
        return aProx - bProx;
      });
    }
    const list = filteredBaseOrders.filter((o) =>
      isOrderInAnalysisStatus(queueFilter)
        ? isOrderInAnalysisStatus(o.status)
        : o.status === queueFilter
    );
    if (queueFilter === 'entregue') {
      return [...list].sort((a, b) => {
        const cmpDate = getOrderEffectiveDateISO(b).localeCompare(
          getOrderEffectiveDateISO(a)
        );
        if (cmpDate !== 0) return cmpDate;
        return (b.entregue_em || b.created_at || '').localeCompare(
          a.entregue_em || a.created_at || ''
        );
      });
    }
    if (queueFilter === 'analise' || queueFilter === 'cancelado') {
      return [...list].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
    }
    if (queueFilter === 'remarcar') {
      return [...list].sort((a, b) =>
        (b.remarcado_em || b.updated_at || b.created_at || '').localeCompare(
          a.remarcado_em || a.updated_at || a.created_at || ''
        )
      );
    }
    return sortByRegion ? [...list].sort(compareOrdersByCityAndBairro) : list;
  }, [filteredBaseOrders, pendingDateGroups, queueFilter, sortByRegion]);

  // KPIs globais da aba Pedidos:
  // "Total de pedidos" = COUNT(DISTINCT id) no escopo ativo (sem kits/itens e sem taxa de entrega).
  // "Kits / unidades" = volume físico separado, sem misturar taxa_entrega.
  const ordersKpis = useMemo(() => {
    const uniqueIds = new Set<string>();
    let totalVolumes = 0;
    let totalUnidadesFisicas = 0;
    let totalValorPedidos = 0;

    for (const o of visibleOrders) {
      if (uniqueIds.has(o.id)) continue;
      uniqueIds.add(o.id);
      const qty = getOrderQuantitySummary(o, productUnitsById);
      totalVolumes += qty.totalVolumes;
      totalUnidadesFisicas += qty.totalUnidadesFisicas;
      totalValorPedidos += Number(o.valor_total) || 0;
    }

    return {
      totalPedidos: uniqueIds.size,
      totalVolumes,
      totalUnidadesFisicas,
      totalValorPedidos: Number(totalValorPedidos.toFixed(2)),
    };
  }, [visibleOrders, productUnitsById]);

  const activeAdvancedFilterCount =
    (sellerFilter ? 1 : 0) +
    (cityFilter ? 1 : 0) +
    (locationFilter ? 1 : 0) +
    (locationSearchFilter.trim() ? 1 : 0) +
    (driverFilter ? 1 : 0) +
    (calendarDateFilter ? 1 : 0) +
    (showAllClosedDates ? 1 : 0);

  const hasAnyFilter = activeAdvancedFilterCount > 0 || Boolean(search.trim());

  const clearAllFilters = () => {
    setSellerFilter('');
    setCityFilter('');
    setLocationFilter('');
    setLocationSearchFilter('');
    setDriverFilter('');
    setCalendarDateFilter(null);
    setShowAllClosedDates(false);
    setSearch('');
  };

  const clearFiltersAndSearchAll = () => {
    setSellerFilter('');
    setCityFilter('');
    setLocationFilter('');
    setLocationSearchFilter('');
    setDriverFilter('');
    setCalendarDateFilter(null);
    setShowAllClosedDates(true);
    setQueueFilter('todos');
  };

  // Arrow-based reordering (replaces drag-and-drop) persisted in `ordem_rota`
  const handleMoveOrder = useCallback(
    async (orderId: string, direction: 'up' | 'down') => {
      if (queueFilter !== 'pendente' && queueFilter !== 'em_rota') return;

      const list = [...visibleOrders];
      const currentIdx = list.findIndex((o) => o.id === orderId);
      if (currentIdx === -1) return;

      const targetIdx = direction === 'up' ? currentIdx - 1 : currentIdx + 1;
      if (targetIdx < 0 || targetIdx >= list.length) return;

      // Na aba Em Rota, impede que outro pedido passe na frente do pedido marcado como 'Próxima'
      if (
        queueFilter === 'em_rota' &&
        (list[currentIdx].status === 'proxima' ||
          list[targetIdx].status === 'proxima')
      ) {
        return;
      }

      const prevOrders = ordersRef.current;
      ordersSnapshotRef.current = prevOrders;

      if (sortByRegion) {
        setSortByRegion(false);
      }

      const [moved] = list.splice(currentIdx, 1);
      list.splice(targetIdx, 0, moved);

      const rankById = new Map<string, number>();
      list.forEach((item, idx) => {
        rankById.set(item.id, idx + 1);
      });

      // Atualiza imediatamente a ordem visual (#1, #2, ...)
      setOrders((prev) =>
        sortOrdersByQueue(
          prev.map((item) =>
            rankById.has(item.id)
              ? {
                  ...item,
                  ordem_rota: rankById.get(item.id)!,
                  ordem_entrega: rankById.get(item.id)!,
                }
              : item
          )
        )
      );

      const res = await persistRouteOrderInSupabase(list.map((o) => o.id));
      if (!res.ok) {
        setOrders(prevOrders);
        if (res.error) setSupabaseError(res.error);
        return;
      }

      toast.success('Posição na rota atualizada!', { id: 'queue-reorder-ok' });
    },
    [queueFilter, visibleOrders, sortByRegion]
  );

  // Marca / desmarca um único pedido como 'Próxima Entrega' no topo (#1) de Em Rota
  const handleToggleProxima = useCallback(
    async (order: Pedido) => {
      const prevOrders = ordersRef.current;
      const wasAlreadyProxima = order.status === 'proxima';

      setUpdatingId(order.id);
      setSupabaseError(null);
      setOpenMenuOrderId(null);

      try {
        if (wasAlreadyProxima) {
          const res = await transitionOrderStatus(order, 'em_rota', currentUser);
          if (!res.ok) {
            if (res.error) setSupabaseError(res.error);
            return;
          }
          toast.success('Destaque de Próxima Entrega removido.');
          await loadOrders();
          onOrderUpdated();
          return;
        }

        // Remove o destaque de qualquer outro pedido que esteja como 'proxima'
        const otherProximas = prevOrders.filter(
          (o) => o.id !== order.id && o.status === 'proxima'
        );
        for (const other of otherProximas) {
          await transitionOrderStatus(other, 'em_rota', currentUser);
        }

        // Marca este pedido como 'proxima'
        const res = await transitionOrderStatus(order, 'proxima', currentUser);
        if (!res.ok) {
          if (res.error) setSupabaseError(res.error);
          return;
        }

        // Coloca este pedido no topo (#1) de Em Rota e persiste ordem_rota
        const emRotaOthers = sortOrdersByQueue(
          prevOrders.filter(
            (o) =>
              o.id !== order.id &&
              (o.status === 'em_rota' || o.status === 'proxima')
          )
        );
        const nextOrderedIds = [order.id, ...emRotaOthers.map((o) => o.id)];
        await persistRouteOrderInSupabase(nextOrderedIds);

        toast.success(`⭐ ${order.cliente_nome} marcada como PRÓXIMA ENTREGA!`);
        openWhatsAppPreview({ ...order, status: 'proxima' }, 'proxima');
        await loadOrders();
        onOrderUpdated();
      } finally {
        setUpdatingId(null);
      }
    },
    [currentUser, loadOrders, onOrderUpdated, openWhatsAppPreview]
  );

  // Confirmação do modal Remarcar
  const handleConfirmReschedule = async (submission: RescheduleOrderSubmission) => {
    if (!reschedulingOrder || rescheduleSaving) return;

    const targetOrder = reschedulingOrder;
    setRescheduleSaving(true);
    setRescheduleError(null);
    setUpdatingId(targetOrder.id);

    const res = await transitionOrderStatus(
      targetOrder,
      'remarcar',
      currentUser,
      undefined,
      undefined,
      {
        motivoRemarcacao: submission.motivo || null,
        novaDataEntrega: submission.novaDataEntrega || null,
        remarcadoEm: new Date().toISOString(),
      }
    );

    setRescheduleSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setRescheduleError(res.error);
      return;
    }

    setReschedulingOrder(null);
    setOpenMenuOrderId(null);
    setExpandedOrderId((prev) => (prev === targetOrder.id ? null : prev));
    if (detailOrder?.id === targetOrder.id) setDetailOrder(null);

    toast.success(`Pedido de ${targetOrder.cliente_nome} movido para Remarcar.`);
    await loadOrders();
    onOrderUpdated();
  };

  const handleToggleExpandCard = useCallback((orderId: string) => {
    setOpenMenuOrderId(null);
    const target = ordersRef.current.find((o) => o.id === orderId);
    if (target) {
      setExpandedOrderId(null);
      setDetailOrder(target);
      return;
    }
    setExpandedOrderId((prev) => (prev === orderId ? null : orderId));
  }, []);

  const handleStatusChange = async (order: Pedido, nextStatus: OrderStatus) => {
    if (order.status === nextStatus) return;

    if (nextStatus === 'entregue') {
      setCompletionError(null);
      setCompletingOrder(order);
      return;
    }

    if (nextStatus === 'cancelado') {
      setCancelError(null);
      setCancelingOrder(order);
      return;
    }

    const prevStatus = order.status;
    const prevOrders = ordersRef.current;

    setUpdatingId(order.id);
    setSupabaseError(null);
    setOpenMenuOrderId(null);
    setExpandedOrderId((prev) => (prev === order.id ? null : prev));
    setOrders((prev) =>
      prev.map((o) => (o.id === order.id ? { ...o, status: nextStatus } : o))
    );

    const res = await transitionOrderStatus(order, nextStatus, currentUser);
    setUpdatingId(null);

    if (!res.ok) {
      setOrders(prevOrders);
      if (res.error) setSupabaseError(res.error);
      return;
    }

    toast.success(
      isOrderInAnalysisStatus(prevStatus) && nextStatus === 'pendente'
        ? 'Pedido aprovado e movido para Pendentes!'
        : `Pedido atualizado para ${STATUS_LABEL[nextStatus]}`
    );

    if (isOrderInAnalysisStatus(prevStatus) && nextStatus === 'pendente') {
      openWhatsAppPreview({ ...order, status: 'pendente' }, 'aprovado');
    } else if (nextStatus === 'proxima') {
      openWhatsAppPreview({ ...order, status: 'proxima' }, 'proxima');
    } else if (nextStatus === 'em_rota' && prevStatus !== 'proxima') {
      notifyOrderEnteredRoute({ orderId: order.id, clienteNome: order.cliente_nome });
      openWhatsAppPreview({ ...order, status: 'em_rota' }, 'em_rota');
    } else if (
      nextStatus === 'pendente' &&
      (prevStatus === 'entregue' || prevStatus === 'cancelado')
    ) {
      openWhatsAppPreview({ ...order, status: 'pendente' }, 'confirmacao');
    }

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmCancel = async (motivo: string) => {
    const targetOrder = cancelingOrder || rejectingOrder;
    if (!targetOrder || cancelSaving) return;

    const cleanReason = motivo.trim();
    if (cleanReason.length < 3) return;

    const canceladoPor =
      currentUser?.perfil === 'admin'
        ? 'Admin'
        : currentUser?.nome || 'Usuário';
    const canceladoEm = new Date().toISOString();

    setCancelSaving(true);
    setCancelError(null);
    setUpdatingId(targetOrder.id);

    const res = await transitionOrderStatus(
      targetOrder,
      'cancelado',
      currentUser,
      undefined,
      {
        motivoCancelamento: cleanReason,
        canceladoPor,
        canceladoEm,
      }
    );

    setCancelSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setCancelError(res.error);
      return;
    }

    setCancelingOrder(null);
    setRejectingOrder(null);
    setOpenMenuOrderId(null);
    setExpandedOrderId((prev) => (prev === targetOrder.id ? null : prev));
    if (detailOrder?.id === targetOrder.id) setDetailOrder(null);
    if (adjustingOrder?.id === targetOrder.id) setAdjustingOrder(null);

    const shortId = targetOrder.id.slice(0, 6).toUpperCase();
    toast.success(`Pedido #${shortId} cancelado com sucesso.`);

    if (isAdmin) {
      void notificarEventoPedido({
        titulo: '⚠️ Pedido Cancelado',
        mensagem: `Pedido #${shortId} cancelado por ${canceladoPor} — Motivo: ${cleanReason}`,
        tag: `pedido-cancelado-admin-${targetOrder.id}`,
        tone: 'warning',
      });
    }

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmCompletion = async (submission: OrderCompletionSubmission) => {
    if (!completingOrder || completingSaving) return;

    const targetOrder = completingOrder;
    setCompletingSaving(true);
    setCompletionError(null);
    setUpdatingId(targetOrder.id);

    const res = await transitionOrderStatus(
      targetOrder,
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

    const isResellerOrFiado =
      targetOrder.clientes?.tipo_cliente === 'revenda' ||
      submission.modoPagamento === 'fiado';
    const orderTotal = Number((Number(targetOrder.valor_total) || 0).toFixed(2));
    const completedSnapshot: Pedido = {
      ...targetOrder,
      status: 'entregue',
      data_entrega: submission.dataEntrega,
      forma_pagamento: isResellerOrFiado
        ? 'fiado'
        : submission.formaPagamento || targetOrder.forma_pagamento,
      status_pagamento: isResellerOrFiado ? 'fiado' : 'pago',
      valor_pago: isResellerOrFiado ? Number(targetOrder.valor_pago || 0) : orderTotal,
      saldo_pendente: isResellerOrFiado
        ? Math.max(0, Number((orderTotal - Number(targetOrder.valor_pago || 0)).toFixed(2)))
        : 0,
    };
    openWhatsAppPreview(completedSnapshot, 'entregue');

    await loadOrders();
    onOrderUpdated();
  };

  const handleConfirmChangeDeliveryDate = async (newDateISO: string) => {
    if (!editingDateOrder || dateSaving) return;

    const targetOrder = editingDateOrder;
    setDateSaving(true);
    setDateError(null);
    setUpdatingId(targetOrder.id);

    const res = await updateOrderDeliveryDate(targetOrder, newDateISO, currentUser);

    setDateSaving(false);
    setUpdatingId(null);

    if (!res.ok) {
      if (res.error) setDateError(res.error);
      return;
    }

    setEditingDateOrder(null);
    toast.success(`Data da entrega atualizada para ${formatarDataBR(newDateISO)}`);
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
      const targetEmpresaId = order.empresa_id || getActiveEmpresaId();
      if (!targetEmpresaId) {
        setSupabaseError({
          code: 'NO_TENANT',
          message: 'Empresa ativa não identificada para atualizar este pedido.',
          details: 'Selecione uma empresa válida antes de salvar.',
          hint: 'Recarregue a página ou faça login novamente.',
        });
        return;
      }

      const { error } = await supabase
        .from('pedidos')
        .update({
          tipo_entregador: config.tipoEntregador,
          custo_entrega: nextCusto,
          entregador_id: nextDriverId,
        })
        .eq('id', order.id)
        .eq('empresa_id', targetEmpresaId);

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

  const handleSavePaymentAdjustment = async (
    order: Pedido,
    payload: PaymentAdjustmentPayload
  ): Promise<boolean> => {
    setPaymentSaving(true);
    setPaymentError(null);

    try {
      const res = await ajustarPagamentoPedido(
        {
          pedidoId: order.id,
          empresaId: order.empresa_id || getActiveEmpresaId(),
          formaPagamento: payload.formaPagamento,
          statusPagamento: payload.statusPagamento,
          valorPago: payload.valorPago,
          motivo: payload.motivo,
          confirmarFiadoNaoRevenda: payload.confirmarFiadoNaoRevenda,
        },
        currentUser
      );

      if (!res.ok || !res.data) {
        if (res.error) setPaymentError(res.error);
        return false;
      }

      const nextSnapshot: Pedido = {
        ...order,
        empresa_id: res.data.empresaId,
        forma_pagamento: res.data.formaPagamento,
        status_pagamento: res.data.statusPagamento,
        valor_pago: res.data.valorPago,
        saldo_pendente: res.data.saldoPendente,
      };
      if (adjustingOrder?.id === order.id) {
        setAdjustingOrder(nextSnapshot);
      }
      if (detailOrder?.id === order.id) {
        setDetailOrder(nextSnapshot);
      }

      if (res.data.sanitizedLegacyStatus) {
        toast.success(
          `Registro legado "${res.data.sanitizedLegacyStatus}" saneado e pagamento atualizado!`
        );
      } else {
        toast.success('Pagamento do pedido atualizado e conciliado!');
      }

      if (res.data.missingValorPagoColumn) {
        toast(
          'Atenção: coluna valor_pago ainda não existe no banco; execute a migration para persistir valor_pago diretamente em pedidos.',
          { icon: '⚠️', duration: 6000 }
        );
      }

      await loadOrders();
      onOrderUpdated();
      return true;
    } catch (err: any) {
      setPaymentError(extractSupabaseError(err, 'Erro ao ajustar pagamento do pedido'));
      return false;
    } finally {
      setPaymentSaving(false);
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

  const canReorderNow =
    (canChangeStatus || isDriver) &&
    (queueFilter === 'pendente' || queueFilter === 'em_rota');

  const selectedSellerName = sellerOptions.find((s) => s.id === sellerFilter)?.nome;
  const selectedCityLabel = allCityOptions.find((c) => c.key === cityFilter)?.label;

  return (
    <div className="w-full max-w-full space-y-2.5 overflow-x-clip">
      {/* Compact Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
            {driverMode ? 'Modo Entrega' : isDriver ? 'Minhas Entregas' : 'Pedidos'}
          </h1>
          {!driverMode && (
            <p className="text-[11px] text-muted truncate">
              Encomendas, rotas de entrega, ordem de saída e aprovação
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-pressed={driverMode}
            onClick={() => setDriverMode((prev) => !prev)}
            title="Alternar Modo Entrega"
            className={`h-8 px-2.5 sm:px-3 rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap border ${
              driverMode
                ? 'gema-gradient text-white border-transparent shadow-sm'
                : 'bg-surface text-ink border-border hover:border-primary/40'
            }`}
          >
            <Car className="w-3.5 h-3.5 shrink-0" />
            <span className="hidden xs:inline sm:inline">Modo Entrega</span>
          </button>

          {!driverMode && canViewHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              title="Histórico Geral"
              aria-label="Histórico Geral"
              className="h-8 px-2.5 rounded-lg bg-surface text-ink border border-border hover:border-primary/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="hidden sm:inline">Histórico</span>
            </button>
          )}
        </div>
      </div>

      {/* Menus superiores diretos do módulo Pedidos */}
      {!driverMode && (
        <nav
          aria-label="Atalhos de Pedidos"
          className="flex items-center gap-1 border-b border-border overflow-x-auto no-scrollbar"
        >
          {(
            [
              {
                id: 'analise',
                label: 'Análise',
                count: counts.analise,
                active: queueFilter === 'analise',
                onClick: () => {
                  setCalendarDateFilter(null);
                  setShowAllClosedDates(true);
                  setQueueFilter('analise');
                },
              },
              {
                id: 'hoje',
                label: 'Hoje',
                count: undefined as number | undefined,
                active: calendarDateFilter === today && queueFilter !== 'analise',
                onClick: () => {
                  setCalendarDateFilter(today);
                  setShowAllClosedDates(false);
                  if (queueFilter === 'analise') setQueueFilter('pendente');
                },
              },
              {
                id: 'todos',
                label: 'Todos os pedidos',
                count: undefined as number | undefined,
                active: !calendarDateFilter && queueFilter !== 'analise',
                onClick: () => {
                  setCalendarDateFilter(null);
                  setShowAllClosedDates(true);
                  if (queueFilter === 'analise') setQueueFilter('pendente');
                },
              },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={item.onClick}
              className={`relative px-3 py-2 text-xs font-bold whitespace-nowrap inline-flex items-center gap-1.5 transition-colors cursor-pointer shrink-0 border-b-2 -mb-px ${
                item.active
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted hover:text-ink'
              }`}
            >
              <span>{item.label}</span>
              {item.count !== undefined && item.count > 0 && (
                <span className="px-1.5 py-0 rounded bg-rose-600 text-white text-[10px] font-mono-num font-bold">
                  {item.count}
                </span>
              )}
            </button>
          ))}

          {canCreateOrder && (
            <button
              type="button"
              onClick={onOpenNewOrder}
              className="ml-auto my-1 h-7 px-3 rounded-lg bg-primary text-white text-xs font-bold inline-flex items-center gap-1.5 hover:opacity-90 cursor-pointer shrink-0 whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>Novo pedido</span>
            </button>
          )}
        </nav>
      )}

      {/* KPI Strip Global — Total de pedidos (COUNT DISTINCT id) separado de Kits / unidades */}
      {!driverMode && (
        <section
          aria-label="Resumo da aba Pedidos"
          className="grid grid-cols-2 sm:grid-cols-3 gap-2"
        >
          <div className="p-2.5 sm:px-3.5 sm:py-3 rounded-xl bg-surface border border-border gema-card-shadow">
            <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted">
              Total de pedidos
            </p>
            <p className="mt-0.5 text-xl sm:text-2xl font-black font-mono-num tabular-nums text-ink leading-tight">
              {ordersKpis.totalPedidos}
            </p>
            <p className="text-[10px] text-muted truncate">
              Contagem única · sem taxa de entrega
            </p>
          </div>

          <div className="p-2.5 sm:px-3.5 sm:py-3 rounded-xl bg-surface border border-border gema-card-shadow">
            <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted">
              Kits / unidades
            </p>
            <p className="mt-0.5 text-xl sm:text-2xl font-black font-mono-num tabular-nums text-ink leading-tight">
              {ordersKpis.totalVolumes}
            </p>
            <p className="text-[10px] text-muted truncate">
              {ordersKpis.totalUnidadesFisicas !== ordersKpis.totalVolumes
                ? `${ordersKpis.totalUnidadesFisicas} unid. físicas · só produtos`
                : 'Volume físico · sem taxa de entrega'}
            </p>
          </div>

          {(isAdmin || Boolean(currentUser?.ver_financeiro)) && (
            <div className="col-span-2 sm:col-span-1 p-2.5 sm:px-3.5 sm:py-3 rounded-xl bg-surface border border-border gema-card-shadow">
              <p className="text-[10.5px] font-bold uppercase tracking-wide text-muted">
                Valor dos pedidos
              </p>
              <p className="mt-0.5 text-xl sm:text-2xl font-black font-mono-num tabular-nums text-primary leading-tight">
                {formatBRL(ordersKpis.totalValorPedidos)}
              </p>
              <p className="text-[10px] text-muted truncate">
                {queueFilter === 'todos'
                  ? 'No filtro e período ativos'
                  : `Aba ${STATUS_TABS.find((t) => t.key === queueFilter)?.label || queueFilter}`}
              </p>
            </div>
          )}
        </section>
      )}

      {/* Sticky 1-Line Status Tabs + Compact Search & Advanced Filter Button */}
      <div
        ref={filterDrawerRef}
        className={`sticky top-14 md:top-16 bg-canvas/95 backdrop-blur-xs pt-1 pb-2 space-y-2 border-b border-border/60 ${
          filtersOpen ? 'z-30' : 'z-10'
        }`}
      >
        {/* 1-line Horizontal Status Tabs */}
        <div
          role="tablist"
          aria-label="Status dos pedidos"
          className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-border gema-card-shadow overflow-x-auto whitespace-nowrap no-scrollbar sm:grid sm:grid-cols-7"
        >
          {STATUS_TABS.map((tab) => {
            const active = queueFilter === tab.key;
            const count = counts[tab.key];
            const isRemarcar = tab.key === 'remarcar';
            const isAnalise = tab.key === 'analise';
            const tabClass = active
              ? isAnalise
                ? 'bg-rose-600 text-white shadow-xs'
                : isRemarcar
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'gema-gradient text-white shadow-xs'
              : isAnalise && count > 0
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 hover:bg-rose-500/25'
                : isRemarcar && count > 0
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 hover:bg-amber-500/25'
                  : 'text-muted hover:text-ink hover:bg-surface-2';
            const badgeClass = active
              ? 'bg-white/25 text-white'
              : isAnalise && count > 0
                ? 'bg-rose-600 text-white font-extrabold'
                : isRemarcar && count > 0
                  ? 'bg-amber-500/20 text-amber-800 dark:text-amber-200'
                  : 'bg-surface-2 text-ink/80';

            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  setOpenMenuOrderId(null);
                  setExpandedOrderId(null);
                  setQueueFilter(tab.key);
                }}
                className={`min-h-[36px] px-2.5 sm:px-2 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 whitespace-nowrap sm:min-w-0 ${tabClass}`}
              >
                <span>{tab.label}</span>
                <span
                  className={`font-mono-num tabular-nums text-[10px] sm:text-[11px] px-1.5 py-0.2 rounded-md shrink-0 ${badgeClass}`}
                >
                  {count}
                </span>
              </button>
            );
          })}
        </div>

        {/* Search Input (16px font-size) + Quick Date Chips (Todos / Só Hoje) + Action Buttons */}
        <div className="relative flex flex-col sm:flex-row sm:items-center gap-1.5 min-w-0">
          <div className="flex items-center gap-1.5 flex-1 min-w-0">
            <div className="relative flex-1 min-w-0">
              <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cliente, WhatsApp (ex.: 5829), cidade, bairro ou item..."
                className="w-full min-w-0 h-10 pl-9 pr-8 bg-surface border border-border rounded-xl text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Limpar busca"
                  className="absolute right-2 top-1/2 -translate-y-1/2 w-6 h-6 rounded-md text-muted hover:text-ink inline-flex items-center justify-center cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Quick 1-Tap Date Scope Toggle: Todos (Default) vs Só Hoje */}
            <div
              role="group"
              aria-label="Filtro rápido de data"
              className="inline-flex items-center p-0.5 rounded-xl bg-surface border border-border shrink-0 h-10"
            >
              <button
                type="button"
                onClick={() => {
                  setCalendarDateFilter(null);
                  if (queueFilter === 'entregue' || queueFilter === 'cancelado') {
                    setShowAllClosedDates(true);
                  }
                }}
                aria-pressed={
                  queueFilter === 'entregue' || queueFilter === 'cancelado'
                    ? !calendarDateFilter && showAllClosedDates
                    : !calendarDateFilter
                }
                className={`h-8 px-2 sm:px-2.5 rounded-lg text-[10.5px] sm:text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  (
                    queueFilter === 'entregue' || queueFilter === 'cancelado'
                      ? !calendarDateFilter && showAllClosedDates
                      : !calendarDateFilter
                  )
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                Todos
              </button>
              <button
                type="button"
                onClick={() => {
                  setCalendarDateFilter(today);
                  setShowAllClosedDates(false);
                }}
                aria-pressed={
                  calendarDateFilter === today ||
                  ((queueFilter === 'entregue' || queueFilter === 'cancelado') &&
                    !calendarDateFilter &&
                    !showAllClosedDates)
                }
                className={`h-8 px-2 sm:px-2.5 rounded-lg text-[10.5px] sm:text-[11px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                  calendarDateFilter === today ||
                  ((queueFilter === 'entregue' || queueFilter === 'cancelado') &&
                    !calendarDateFilter &&
                    !showAllClosedDates)
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                📅 Hoje
              </button>
            </div>

            <button
              type="button"
              aria-label="Filtros avançados"
              aria-expanded={filtersOpen}
              onClick={(e) => {
                if (!filtersOpen && typeof window !== 'undefined') {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const spaceBelow = window.innerHeight - rect.bottom;
                  setFilterPopoverOpenUp(spaceBelow < 360 && rect.top > spaceBelow);
                }
                setFiltersOpen((prev) => !prev);
              }}
              className={`sm:hidden relative h-10 min-w-[40px] px-2.5 rounded-xl border inline-flex items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                filtersOpen || activeAdvancedFilterCount > 0
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface text-ink border-border hover:border-primary/40'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              {activeAdvancedFilterCount > 0 && (
                <span className="font-mono-num text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-white/25 text-white">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={() => {
                setFiltersOpen(false);
                setDispatchModalOpen(true);
              }}
              title="Ordem de Saída e Separação de Carga"
              className="h-9 sm:h-10 px-2.5 sm:px-3 rounded-xl border border-border bg-surface hover:border-primary/40 text-ink inline-flex items-center justify-center gap-1.5 text-[11px] sm:text-xs font-bold transition-colors cursor-pointer shrink-0 whitespace-nowrap min-w-0 flex-1 sm:flex-initial"
            >
              <Package className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="truncate">Ordem de Saída</span>
              <span className="font-mono-num text-[10px] font-extrabold px-1.5 py-0.2 rounded-md bg-primary-soft text-primary shrink-0">
                {todayActiveDispatchCount}
              </span>
            </button>

            <button
              type="button"
              aria-label="Filtros avançados"
              aria-expanded={filtersOpen}
              onClick={(e) => {
                if (!filtersOpen && typeof window !== 'undefined') {
                  const rect = e.currentTarget.getBoundingClientRect();
                  const spaceBelow = window.innerHeight - rect.bottom;
                  setFilterPopoverOpenUp(spaceBelow < 360 && rect.top > spaceBelow);
                }
                setFiltersOpen((prev) => !prev);
              }}
              className={`hidden sm:inline-flex relative h-10 min-w-[40px] px-3 rounded-xl border items-center justify-center gap-1.5 text-xs font-bold transition-colors cursor-pointer shrink-0 ${
                filtersOpen || activeAdvancedFilterCount > 0
                  ? 'bg-primary text-white border-primary'
                  : 'bg-surface text-ink border-border hover:border-primary/40'
              }`}
            >
              <SlidersHorizontal className="w-4 h-4 shrink-0" />
              <span>Filtros</span>
              {activeAdvancedFilterCount > 0 && (
                <span className="font-mono-num text-[10px] font-extrabold px-1.5 py-0.2 rounded-full bg-white/25 text-white">
                  {activeAdvancedFilterCount}
                </span>
              )}
            </button>
          </div>

          {/* Advanced Filter Popover / Drawer */}
          {filtersOpen && (
            <div
              className={`absolute left-0 right-0 sm:left-auto sm:w-96 z-50 max-h-[70vh] overflow-y-auto p-3.5 rounded-2xl bg-surface border border-border shadow-2xl space-y-3 ${
                filterPopoverOpenUp ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
              }`}
            >
              <div className="flex items-center justify-between gap-2 border-b border-border pb-2">
                <span className="text-xs font-bold text-ink uppercase tracking-wide">
                  Filtros Avançados
                </span>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  aria-label="Fechar filtros"
                  className="p-1 rounded-lg text-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              {/* 1. Filtrar por Vendedor (Admin) */}
              {isAdmin && (
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-muted uppercase">
                    Filtrar por Vendedor
                  </label>
                  <select
                    value={sellerFilter}
                    onChange={(e) => setSellerFilter(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  >
                    <option value="">Todos os Vendedores</option>
                    {sellerOptions.map((s) => (
                      <option key={s.id} value={s.id}>
                        {s.nome}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 2. Filtrar por Cidade (Primário) e Bairro (Secundário) */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-muted uppercase">
                  Filtrar por Cidade (1º)
                </label>
                <select
                  value={cityFilter}
                  onChange={(e) => {
                    setCityFilter(e.target.value);
                    setLocationFilter('');
                  }}
                  className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="">Todas as Cidades</option>
                  {allCityOptions.map((c) => (
                    <option key={c.key} value={c.key}>
                      {c.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-muted uppercase">
                  Filtrar por Bairro (2º)
                </label>
                <select
                  value={locationFilter}
                  onChange={(e) => setLocationFilter(e.target.value)}
                  className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="">Todos os Bairros</option>
                  {locationOptions.map((loc) => (
                    <option key={loc} value={loc}>
                      {loc}
                    </option>
                  ))}
                </select>
                <input
                  type="text"
                  value={locationSearchFilter}
                  onChange={(e) => setLocationSearchFilter(e.target.value)}
                  placeholder="Ou digite cidade, bairro ou rua..."
                  className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
                />
              </div>

              {/* 3. Filtrar por Entregador (Admin) */}
              {isAdmin && (
                <div className="space-y-1">
                  <label className="block text-[11px] font-bold text-muted uppercase">
                    Filtrar por Entregador
                  </label>
                  <select
                    value={driverFilter}
                    onChange={(e) => setDriverFilter(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  >
                    <option value="">Todos os Entregadores</option>
                    <option value="__unassigned__">Sem entregador atribuído</option>
                    {drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.nome}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {/* 4. Filtrar por Data de Entrega */}
              <div className="space-y-1.5">
                <label className="block text-[11px] font-bold text-muted uppercase">
                  Filtrar por Data de Entrega
                </label>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarDateFilter((prev) => shiftISO(prev || today, -1))
                    }
                    aria-label="Dia anterior"
                    className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 cursor-pointer"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <input
                    type="date"
                    value={calendarDateFilter || ''}
                    onChange={(e) => setCalendarDateFilter(e.target.value || null)}
                    className="flex-1 min-w-0 h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() =>
                      setCalendarDateFilter((prev) => shiftISO(prev || today, 1))
                    }
                    aria-label="Próximo dia"
                    className="h-10 w-10 shrink-0 flex items-center justify-center rounded-xl border border-border bg-surface-2 text-ink hover:border-primary/40 cursor-pointer"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-1.5 pt-0.5">
                  <button
                    type="button"
                    onClick={() => {
                      setCalendarDateFilter(today);
                      setShowAllClosedDates(false);
                    }}
                    className={`h-9 px-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      calendarDateFilter === today
                        ? 'bg-primary text-white border-primary'
                        : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                    }`}
                  >
                    Hoje
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setCalendarDateFilter(null);
                      setShowAllClosedDates((prev) => !prev);
                    }}
                    className={`h-9 px-2.5 rounded-xl border text-xs font-semibold cursor-pointer transition-colors ${
                      !calendarDateFilter && showAllClosedDates
                        ? 'bg-primary-soft text-primary border-primary/40'
                        : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                    }`}
                  >
                    {showAllClosedDates ? 'Histórico Completo' : 'Incluir Datas Antigas'}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2 pt-2 border-t border-border">
                <button
                  type="button"
                  onClick={clearAllFilters}
                  className="h-9 px-3 rounded-xl text-xs font-bold text-rose-600 dark:text-rose-400 hover:bg-rose-50 dark:hover:bg-rose-950/30 cursor-pointer"
                >
                  Limpar Filtros
                </button>
                <button
                  type="button"
                  onClick={() => setFiltersOpen(false)}
                  className="h-9 px-4 rounded-xl gema-gradient text-white text-xs font-bold cursor-pointer"
                >
                  Aplicar
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Nota compacta explicando divergência entre total das abas e Ordem de Saída */}
        {dispatchDivergenceParts.length > 0 && (
          <div className="flex items-start gap-1.5 px-2.5 py-1.5 rounded-lg bg-amber-500/8 border border-amber-500/25 text-[11px] text-amber-800 dark:text-amber-200 leading-snug">
            <Info className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
            <span>
              <strong>Ordem de Saída ({todayActiveDispatchCount})</strong> inclui apenas Pendentes e Em Rota de hoje — fora dela:{' '}
              {dispatchDivergenceParts.join(', ')}.
            </span>
          </div>
        )}

        {/* Quick Cidade Filter Bar + Region/Manual Sort Toggle */}
        {(queueFilter === 'pendente' ||
          queueFilter === 'em_rota' ||
          cityOptions.length > 0) && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(queueFilter === 'pendente' || queueFilter === 'em_rota') && (
              <div
                role="group"
                aria-label="Ordenação da lista"
                className="inline-flex items-center p-0.5 rounded-lg bg-surface border border-border shrink-0"
              >
                <button
                  type="button"
                  onClick={() => setSortByRegion(false)}
                  title="Ordem da rota (permite mover com setas ▲ / ▼)"
                  className={`h-6 px-2 rounded-md text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    !sortByRegion
                      ? 'bg-primary text-white'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  Ordem da Rota
                </button>
                <button
                  type="button"
                  onClick={() => setSortByRegion(true)}
                  title="Ordenar por Cidade → Bairro (Sem Cidade por último)"
                  className={`h-6 px-2 rounded-md text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    sortByRegion
                      ? 'bg-primary text-white'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  Cidade/Bairro
                </button>
              </div>
            )}

            {cityOptions.length > 0 && (
              <>
                <button
                  type="button"
                  onClick={() => {
                    setCityFilter('');
                    setLocationFilter('');
                  }}
                  className={`h-7 px-2.5 rounded-lg border text-[11px] font-bold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    !cityFilter
                      ? 'gema-gradient text-white border-transparent'
                      : 'bg-surface border-border text-muted hover:text-ink'
                  }`}
                >
                  Todas Cidades
                </button>
                {cityOptions.map((c) => {
                  const active = cityFilter === c.key;
                  return (
                    <button
                      key={c.key}
                      type="button"
                      onClick={() => {
                        setCityFilter(active ? '' : c.key);
                        setLocationFilter('');
                      }}
                      className={`h-7 px-2.5 rounded-lg border text-[11px] font-semibold whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                        active
                          ? 'bg-primary text-white border-primary'
                          : 'bg-surface border-border text-ink hover:border-primary/40'
                      }`}
                    >
                      {c.label} ({c.count})
                    </button>
                  );
                })}
              </>
            )}
          </div>
        )}

        {/* Discreet 1-line Active Filter Summary (no heavy pills) */}
        {activeAdvancedFilterCount > 0 && (
          <div className="flex items-center justify-between gap-2 text-[11px] text-primary font-semibold px-0.5">
            <span className="truncate">
              Filtros:{' '}
              {[
                selectedSellerName ? `Vendedor: ${selectedSellerName}` : null,
                selectedCityLabel ? `Cidade: ${selectedCityLabel}` : null,
                locationFilter || locationSearchFilter.trim()
                  ? `Bairro: ${locationFilter || locationSearchFilter.trim()}`
                  : null,
                driverFilter
                  ? `Entregador: ${
                      driverFilter === '__unassigned__'
                        ? 'Sem entregador'
                        : driverNameMap.get(driverFilter) || 'Selecionado'
                    }`
                  : null,
                calendarDateFilter
                  ? `Data: ${formatShortDate(calendarDateFilter)}`
                  : null,
                !calendarDateFilter && showAllClosedDates ? 'Todas as datas' : null,
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            <button
              type="button"
              onClick={clearAllFilters}
              className="shrink-0 font-bold underline hover:opacity-80 cursor-pointer"
            >
              Limpar
            </button>
          </div>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Ultra-Compact Operational List */}
      {loading ? (
        <div className="space-y-1.5">
          {[1, 2, 3, 4, 5, 6].map((i) => (
            <SkeletonBlock key={i} className="h-[68px] w-full rounded-xl" />
          ))}
        </div>
      ) : visibleOrders.length === 0 ? (
        <EmptyState
          icon={<Truck className="w-6 h-6" />}
          title={`Nenhum pedido em "${STATUS_LABEL[queueFilter]}"`}
          description={
            searchQuery && hiddenByFiltersSearchCount > 0
              ? `Encontramos ${hiddenByFiltersSearchCount} pedido(s) para "${search.trim()}" em outros filtros de cidade/data.`
              : hasAnyFilter
              ? 'Nenhum pedido encontrado com os filtros atuais.'
              : queueFilter === 'entregue' || queueFilter === 'cancelado'
              ? 'Nenhum registro encontrado para hoje. Use Filtros para consultar datas anteriores.'
              : isDriver
              ? 'Você não possui entregas atribuídas nesta aba.'
              : 'Crie um novo pedido ou alterne entre as abas acima.'
          }
          action={
            searchQuery && (activeAdvancedFilterCount > 0 || queueFilter !== 'todos') ? (
              <Button
                variant="outline"
                size="sm"
                onClick={clearFiltersAndSearchAll}
              >
                Limpar filtros e buscar em Todos
              </Button>
            ) : hasAnyFilter ? (
              <Button variant="outline" size="sm" onClick={clearAllFilters}>
                Limpar Filtros
              </Button>
            ) : (queueFilter === 'entregue' || queueFilter === 'cancelado') &&
              !showAllClosedDates ? (
              <Button
                variant="outline"
                size="sm"
                onClick={() => setShowAllClosedDates(true)}
              >
                Ver Todas as Datas
              </Button>
            ) : undefined
          }
        />
      ) : queueFilter === 'analise' ? (
        <div className="space-y-2.5 pb-20">
          {visibleOrders.map((order) => {
            const fullAddr = formatOrderMacroAddress(getOrderAddressParts(order)).full;
            const phone = order.clientes?.telefone || '';
            const itensResumo = (order.pedido_itens || [])
              .map((it) => `${it.quantidade}x ${it.produto_nome}`)
              .join(' • ');
            const isUpdatingThis = updatingId === order.id;

            return (
              <div
                key={order.id}
                className="rounded-2xl border border-amber-500/40 bg-surface p-3.5 sm:p-4 space-y-3 gema-card-shadow"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-rose-500/15 text-rose-700 dark:text-rose-300 text-[10px] font-bold uppercase">
                        <Clock className="w-3 h-3" />
                        Aguardando Aprovação
                      </span>
                      {order.origem === 'loja_virtual' && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">
                          <Store className="w-3 h-3" />
                          Loja Virtual
                        </span>
                      )}
                      {order.vendedor_nome && (
                        <span className="text-[11px] font-semibold text-muted">
                          Vendedor: {order.vendedor_nome}
                        </span>
                      )}
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setPaymentError(null);
                        setDetailOrder(order);
                      }}
                      className="text-left text-base font-extrabold text-ink hover:text-primary transition-colors cursor-pointer block truncate"
                    >
                      {order.cliente_nome}
                    </button>

                    <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs text-muted">
                      {phone && (
                        <span className="inline-flex items-center gap-1 font-mono-num">
                          <Phone className="w-3 h-3" />
                          {phone}
                        </span>
                      )}
                      <span className="inline-flex items-center gap-1 truncate">
                        <MapPin className="w-3 h-3 shrink-0" />
                        {fullAddr || 'Endereço não informado'}
                      </span>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-base font-extrabold font-mono-num text-emerald-600 dark:text-emerald-400">
                      {formatBRL(order.valor_total)}
                    </p>
                    <p className="text-[10px] text-muted uppercase font-semibold">
                      {order.forma_pagamento || 'a definir'}
                    </p>
                  </div>
                </div>

                {itensResumo && (
                  <div className="p-2.5 rounded-xl bg-surface-2 border border-border text-xs font-semibold text-ink">
                    {itensResumo}
                  </div>
                )}

                {order.observacoes && (
                  <p className="text-[11px] text-muted leading-snug">
                    {order.observacoes}
                  </p>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-0.5">
                  <button
                    type="button"
                    disabled={isUpdatingThis || !canChangeStatus}
                    onClick={() => void handleStatusChange(order, 'pendente')}
                    className="h-11 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-xs sm:text-sm font-extrabold inline-flex items-center justify-center gap-2 shadow-xs transition-colors cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 shrink-0" />
                    <span>{isUpdatingThis ? 'Aprovando...' : 'Aprovar pedido'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isUpdatingThis || !canChangeStatus}
                    onClick={() => setRejectingOrder(order)}
                    className="h-11 px-4 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-600 hover:text-white disabled:opacity-50 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>Recusar / Cancelar</span>
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      ) : queueFilter === 'pendente' ? (
        <div className="space-y-2.5 pb-20">
          {(() => {
            let runningIndex = 0;
            const totalVisible = visibleOrders.length;

            return pendingDateGroups.map((group) => {
              const headerToneClass =
                group.tone === 'overdue'
                  ? 'bg-rose-500/10 border border-rose-500/25 text-rose-700 dark:text-rose-300'
                  : group.tone === 'today'
                    ? 'bg-primary/10 dark:bg-violet-500/15 border border-primary/25 text-primary dark:text-violet-300'
                    : 'bg-surface-2/80 dark:bg-white/5 border border-border/60 text-muted';
              const cityGroups = groupOrdersByCity(group.orders);
              const allCollapsed =
                cityGroups.length > 1 &&
                cityGroups.every((cg) => Boolean(collapsedCities[cg.key]));

              return (
                <section key={group.key} className="space-y-1.5">
                  <div
                    className={`text-[11px] font-semibold uppercase tracking-wide py-1 px-2 rounded flex items-center justify-between gap-2 ${headerToneClass}`}
                  >
                    <span className="truncate">{group.label}</span>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="font-mono-num opacity-90">
                        {group.countSummary}
                      </span>
                      {cityGroups.length > 1 && (
                        <button
                          type="button"
                          onClick={() => {
                            setCollapsedCities((prev) => {
                              const next = { ...prev };
                              for (const cg of cityGroups) {
                                next[cg.key] = !allCollapsed;
                              }
                              return next;
                            });
                          }}
                          className="text-[10px] font-bold normal-case underline hover:opacity-80 cursor-pointer"
                        >
                          {allCollapsed ? 'Expandir' : 'Recolher'}
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="space-y-2">
                    {cityGroups.map((cityGroup) => {
                      const isCityCollapsed = Boolean(collapsedCities[cityGroup.key]);
                      return (
                        <div key={`${group.key}-${cityGroup.key}`} className="space-y-1.5">
                          <button
                            type="button"
                            aria-expanded={!isCityCollapsed}
                            onClick={() => toggleCityCollapsed(cityGroup.key)}
                            className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface border border-border hover:border-primary/40 text-left transition-colors cursor-pointer"
                          >
                            <span className="inline-flex items-center gap-1.5 min-w-0 text-xs font-bold text-ink">
                              {isCityCollapsed ? (
                                <ChevronRight className="w-3.5 h-3.5 text-muted shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 text-primary shrink-0" />
                              )}
                              <MapPin className="w-3.5 h-3.5 text-primary/80 shrink-0" />
                              <span className="truncate">{cityGroup.label}</span>
                            </span>
                            <span className="text-[11px] font-semibold font-mono-num text-muted shrink-0">
                              {cityGroup.countSummary}
                            </span>
                          </button>

                          {!isCityCollapsed ? (
                            <div className="space-y-1.5">
                              {cityGroup.orders.map((order) => {
                                const idx = runningIndex++;
                                const groupIdx = group.orders.findIndex((o) => o.id === order.id);
                                const allowOrderEdit =
                                  canEditOrders &&
                                  (!isSeller || order.vendedor_id === currentUser?.id);
                                const allowOrderDelete =
                                  canDeleteOrders &&
                                  (!isSeller || order.vendedor_id === currentUser?.id);
                                const allowOrderCancel =
                                  !isDriver &&
                                  (isAdmin ||
                                    (isSeller
                                      ? order.vendedor_id === currentUser?.id
                                      : canChangeStatus));
                                const openUpward = totalVisible >= 4 && idx >= totalVisible - 2;

                                return (
                                  <OrderQueueCard
                                    key={order.id}
                                    order={order}
                                    driverMode={driverMode}
                                    isAdmin={isAdmin}
                                    isDriver={isDriver}
                                    isSeller={isSeller}
                                    canChangeStatus={canChangeStatus}
                                    canAdjust={!isDriver && (isAdmin || allowOrderEdit || allowOrderDelete)}
                                    canEdit={allowOrderEdit}
                                    canDelete={allowOrderDelete}
                                    canCancel={allowOrderCancel}
                                    canReorder={canReorderNow}
                                    positionNumber={idx + 1}
                                    canMoveUp={groupIdx > 0}
                                    canMoveDown={groupIdx < group.orders.length - 1}
                                    updating={updatingId === order.id}
                                    softCompleted={false}
                                    isExpanded={expandedOrderId === order.id}
                                    isMenuOpen={openMenuOrderId === order.id}
                                    openMenuUpward={openUpward}
                                    driverName={
                                      order.entregador_id
                                        ? driverNameMap.get(order.entregador_id) || 'Entregador'
                                        : null
                                    }
                                    deliveryResult={deliveryResultsMap[order.id]}
                                    productUnitsById={productUnitsById}
                                    onMoveUp={(id) => void handleMoveOrder(id, 'up')}
                                    onMoveDown={(id) => void handleMoveOrder(id, 'down')}
                                    onToggleExpand={handleToggleExpandCard}
                                    onAdvanceStatus={handleStatusChange}
                                    onToggleProxima={(ord) => void handleToggleProxima(ord)}
                                    onRequestReschedule={(ord) => {
                                      setRescheduleError(null);
                                      setReschedulingOrder(ord);
                                    }}
                                    onRequestCancel={(ord) => {
                                      setCancelError(null);
                                      setCancelingOrder(ord);
                                    }}
                                    onOpenDetails={(ord) => {
                                      setPaymentError(null);
                                      setDetailOrder(ord);
                                    }}
                                    onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
                                    onOpenAdjust={(ord) => {
                                      setPaymentError(null);
                                      setAdjustingOrder(ord);
                                    }}
                                    onEditOrder={onEditOrder}
                                    onChangeDeliveryDate={(ord) => {
                                      setDateError(null);
                                      setEditingDateOrder(ord);
                                    }}
                                    onRequestDelete={(ord) => setDeletingOrder(ord)}
                                    onToggleMenu={(id) =>
                                      setOpenMenuOrderId((prev) => (prev === id ? null : id))
                                    }
                                    onCloseMenu={() => setOpenMenuOrderId(null)}
                                  />
                                );
                              })}
                            </div>
                          ) : (
                            (() => {
                              runningIndex += cityGroup.orders.length;
                              return null;
                            })()
                          )}
                        </div>
                      );
                    })}
                  </div>
                </section>
              );
            });
          })()}
        </div>
      ) : (
        <div className="space-y-2 pb-20">
          {(() => {
            const cityGroups = groupOrdersByCity(visibleOrders);
            const allCollapsed =
              cityGroups.length > 1 &&
              cityGroups.every((cg) => Boolean(collapsedCities[cg.key]));

            return (
              <>
                {cityGroups.length > 1 && (
                  <div className="flex items-center justify-end px-0.5">
                    <button
                      type="button"
                      onClick={() => {
                        setCollapsedCities((prev) => {
                          const next = { ...prev };
                          for (const cg of cityGroups) {
                            next[cg.key] = !allCollapsed;
                          }
                          return next;
                        });
                      }}
                      className="text-[11px] font-bold text-primary hover:opacity-80 cursor-pointer"
                    >
                      {allCollapsed ? 'Expandir todas as cidades' : 'Recolher todas as cidades'}
                    </button>
                  </div>
                )}

                {cityGroups.map((cityGroup) => {
                  const isCityCollapsed = Boolean(collapsedCities[cityGroup.key]);
                  return (
                    <section key={cityGroup.key} className="space-y-1.5">
                      <button
                        type="button"
                        aria-expanded={!isCityCollapsed}
                        onClick={() => toggleCityCollapsed(cityGroup.key)}
                        className="w-full flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-surface border border-border hover:border-primary/40 text-left transition-colors cursor-pointer"
                      >
                        <span className="inline-flex items-center gap-1.5 min-w-0 text-xs font-bold text-ink">
                          {isCityCollapsed ? (
                            <ChevronRight className="w-3.5 h-3.5 text-muted shrink-0" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5 text-primary shrink-0" />
                          )}
                          <MapPin className="w-3.5 h-3.5 text-primary/80 shrink-0" />
                          <span className="truncate">{cityGroup.label}</span>
                        </span>
                        <span className="text-[11px] font-semibold font-mono-num text-muted shrink-0">
                          {cityGroup.countSummary}
                        </span>
                      </button>

                      {!isCityCollapsed && (
                        <div className="space-y-1.5">
                          {cityGroup.orders.map((order) => {
                            const idx = visibleOrders.findIndex((o) => o.id === order.id);
                            const allowOrderEdit =
                              canEditOrders &&
                              (!isSeller || order.vendedor_id === currentUser?.id);
                            const allowOrderDelete =
                              canDeleteOrders &&
                              (!isSeller || order.vendedor_id === currentUser?.id);
                            const allowOrderCancel =
                              !isDriver &&
                              (isAdmin ||
                                (isSeller
                                  ? order.vendedor_id === currentUser?.id
                                  : canChangeStatus));
                            const openUpward =
                              visibleOrders.length >= 4 && idx >= visibleOrders.length - 2;

                            return (
                              <OrderQueueCard
                                key={order.id}
                                order={order}
                                driverMode={driverMode}
                                isAdmin={isAdmin}
                                isDriver={isDriver}
                                isSeller={isSeller}
                                canChangeStatus={canChangeStatus}
                                canAdjust={!isDriver && (isAdmin || allowOrderEdit || allowOrderDelete)}
                                canEdit={allowOrderEdit}
                                canDelete={allowOrderDelete}
                                canCancel={allowOrderCancel}
                                canReorder={
                                  canReorderNow &&
                                  (order.status === 'em_rota' || order.status === 'proxima')
                                }
                                positionNumber={queueFilter === 'em_rota' ? idx + 1 : undefined}
                                canMoveUp={
                                  queueFilter === 'em_rota' &&
                                  idx > 0 &&
                                  order.status !== 'proxima' &&
                                  visibleOrders[idx - 1]?.status !== 'proxima'
                                }
                                canMoveDown={
                                  queueFilter === 'em_rota' &&
                                  idx < visibleOrders.length - 1 &&
                                  order.status !== 'proxima'
                                }
                                updating={updatingId === order.id}
                                softCompleted={order.status === 'entregue'}
                                isExpanded={expandedOrderId === order.id}
                                isMenuOpen={openMenuOrderId === order.id}
                                openMenuUpward={openUpward}
                                driverName={
                                  order.entregador_id
                                    ? driverNameMap.get(order.entregador_id) || 'Entregador'
                                    : null
                                }
                                deliveryResult={deliveryResultsMap[order.id]}
                                productUnitsById={productUnitsById}
                                onMoveUp={(id) => void handleMoveOrder(id, 'up')}
                                onMoveDown={(id) => void handleMoveOrder(id, 'down')}
                                onToggleExpand={handleToggleExpandCard}
                                onAdvanceStatus={handleStatusChange}
                                onToggleProxima={(ord) => void handleToggleProxima(ord)}
                                onRequestReschedule={(ord) => {
                                  setRescheduleError(null);
                                  setReschedulingOrder(ord);
                                }}
                                onRequestCancel={(ord) => {
                                  setCancelError(null);
                                  setCancelingOrder(ord);
                                }}
                                onOpenDetails={(ord) => {
                                  setPaymentError(null);
                                  setDetailOrder(ord);
                                }}
                                onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
                                onOpenAdjust={(ord) => {
                                  setPaymentError(null);
                                  setAdjustingOrder(ord);
                                }}
                                onEditOrder={onEditOrder}
                                onChangeDeliveryDate={(ord) => {
                                  setDateError(null);
                                  setEditingDateOrder(ord);
                                }}
                                onRequestDelete={(ord) => setDeletingOrder(ord)}
                                onToggleMenu={(id) =>
                                  setOpenMenuOrderId((prev) => (prev === id ? null : id))
                                }
                                onCloseMenu={() => setOpenMenuOrderId(null)}
                              />
                            );
                          })}
                        </div>
                      )}
                    </section>
                  );
                })}
              </>
            );
          })()}
        </div>
      )}

      {/* Clean Details Modal on Row Tap or "Ver Detalhes Completos" */}
      <OrderDetailModal
        order={detailOrder}
        isAdmin={isAdmin}
        isDriver={isDriver}
        canEdit={
          canEditOrders &&
          (!isSeller || detailOrder?.vendedor_id === currentUser?.id)
        }
        canAdjust={
          !isDriver &&
          (isAdmin ||
            (canEditOrders && (!isSeller || detailOrder?.vendedor_id === currentUser?.id)) ||
            (canDeleteOrders && (!isSeller || detailOrder?.vendedor_id === currentUser?.id)))
        }
        canChangeStatus={canChangeStatus}
        canCancel={
          !isDriver &&
          (isAdmin ||
            (isSeller
              ? detailOrder?.vendedor_id === currentUser?.id
              : canChangeStatus))
        }
        canManagePayment={
          isAdmin ||
          Boolean(currentUser?.lancar_despesas) ||
          (canEditOrders && (!isSeller || detailOrder?.vendedor_id === currentUser?.id))
        }
        driverName={
          detailOrder?.entregador_id
            ? driverNameMap.get(detailOrder.entregador_id) || 'Entregador'
            : null
        }
        deliveryResult={detailOrder ? deliveryResultsMap[detailOrder.id] : undefined}
        updating={updatingId === detailOrder?.id}
        paymentSaving={paymentSaving}
        paymentError={paymentError}
        onDismissPaymentError={() => setPaymentError(null)}
        onSavePaymentAdjustment={handleSavePaymentAdjustment}
        onClose={() => {
          setPaymentError(null);
          setDetailOrder(null);
        }}
        onEditOrder={onEditOrder}
        onOpenAdjust={(ord) => {
          setPaymentError(null);
          setAdjustingOrder(ord);
        }}
        onChangeDeliveryDate={(ord) => {
          setDateError(null);
          setEditingDateOrder(ord);
        }}
        onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
        onAdvanceStatus={handleStatusChange}
        onToggleProxima={(ord) => void handleToggleProxima(ord)}
        onRequestReschedule={(ord) => {
          setRescheduleError(null);
          setReschedulingOrder(ord);
        }}
        onRequestCancel={(ord) => {
          setCancelError(null);
          setCancelingOrder(ord);
        }}
      />

      <OrderAdjustSheet
        order={adjustingOrder}
        drivers={drivers}
        isAdmin={isAdmin}
        canManagePayment={
          isAdmin ||
          Boolean(currentUser?.lancar_despesas) ||
          (canEditOrders && (!isSeller || adjustingOrder?.vendedor_id === currentUser?.id))
        }
        canEdit={
          canEditOrders &&
          (!isSeller || adjustingOrder?.vendedor_id === currentUser?.id)
        }
        canDelete={
          canDeleteOrders &&
          (!isSeller || adjustingOrder?.vendedor_id === currentUser?.id)
        }
        canChangeStatus={canChangeStatus}
        canCancel={
          !isDriver &&
          (isAdmin ||
            (isSeller
              ? adjustingOrder?.vendedor_id === currentUser?.id
              : canChangeStatus))
        }
        saving={adjustSaving || updatingId === adjustingOrder?.id}
        paymentSaving={paymentSaving}
        paymentError={paymentError}
        onDismissPaymentError={() => setPaymentError(null)}
        onClose={() => {
          setPaymentError(null);
          setAdjustingOrder(null);
        }}
        onSaveDeliveryConfig={handleSaveDeliveryConfig}
        onSavePaymentAdjustment={handleSavePaymentAdjustment}
        onEditOrder={onEditOrder}
        onChangeDeliveryDate={(ord) => {
          setDateError(null);
          setEditingDateOrder(ord);
        }}
        onChangeStatus={handleStatusChange}
        onRequestCancel={(ord) => {
          setCancelError(null);
          setCancelingOrder(ord);
        }}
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

      <ChangeDeliveryDateModal
        order={editingDateOrder}
        saving={dateSaving}
        error={dateError}
        onDismissError={() => setDateError(null)}
        onCancel={() => {
          if (dateSaving) return;
          setEditingDateOrder(null);
          setDateError(null);
        }}
        onConfirm={handleConfirmChangeDeliveryDate}
      />

      <OrderDispatchModal
        open={dispatchModalOpen}
        onClose={() => setDispatchModalOpen(false)}
        orders={roleScopedOrders}
        products={products}
      />



      <WhatsAppTemplateModal
        open={Boolean(waModalState)}
        order={waModalState?.order || null}
        initialTemplateKey={waModalState?.templateKey || 'confirmacao'}
        templates={waTemplates}
        onClose={() => setWaModalState(null)}
        onTemplatesUpdated={(next) => setWaTemplates(next)}
      />

      {/* Modal obrigatório de Cancelamento / Recusa com motivo */}
      <CancelOrderModal
        order={cancelingOrder || rejectingOrder}
        submitting={cancelSaving}
        error={cancelError}
        title={rejectingOrder && !cancelingOrder ? 'Recusar e Cancelar Pedido' : 'Cancelar Pedido'}
        confirmLabel={
          rejectingOrder && !cancelingOrder ? 'Confirmar Recusa' : 'Confirmar Cancelamento'
        }
        onDismissError={() => setCancelError(null)}
        onCancel={() => {
          if (cancelSaving) return;
          setCancelingOrder(null);
          setRejectingOrder(null);
          setCancelError(null);
        }}
        onConfirm={handleConfirmCancel}
      />

      {/* Modal de Remarcação de Entrega */}
      <RescheduleOrderModal
        order={reschedulingOrder}
        submitting={rescheduleSaving}
        error={rescheduleError}
        onDismissError={() => setRescheduleError(null)}
        onCancel={() => {
          if (rescheduleSaving) return;
          setReschedulingOrder(null);
          setRescheduleError(null);
        }}
        onConfirm={handleConfirmReschedule}
      />
    </div>
  );
};
