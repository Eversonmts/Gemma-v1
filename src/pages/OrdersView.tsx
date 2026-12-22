import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Car,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  History,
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
import {
  compareOrdersByCityAndBairro,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  formatFullAddressForMaps,
  formatShortDate,
  getOrderAddressParts,
  getOrderEffectiveDateISO,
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
  transitionOrderStatus,
  updateOrderDeliveryDate,
} from '../lib/orderTransitions';
import {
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

const STATUS_TABS: { key: OrderStatus; label: string; shortLabel: string }[] = [
  { key: 'analise', label: 'Análise', shortLabel: 'Análise' },
  { key: 'pendente', label: 'Pendentes', shortLabel: 'Pendentes' },
  { key: 'em_rota', label: 'Em Rota', shortLabel: 'Em Rota' },
  { key: 'proxima', label: 'Próxima', shortLabel: 'Próxima' },
  { key: 'entregue', label: 'Finalizados', shortLabel: 'Finalizados' },
  { key: 'cancelado', label: 'Cancelados', shortLabel: 'Cancelados' },
];

const STATUS_LABEL: Record<OrderStatus, string> = {
  analise: 'Análise',
  pendente: 'Pendente',
  em_rota: 'Em Rota',
  proxima: 'Próxima',
  entregue: 'Entregue',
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
  const [queueFilter, setQueueFilter] = useState<OrderStatus>('pendente');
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
  const [sortByRegion, setSortByRegion] = useState<boolean>(true);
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
  const [detailOrder, setDetailOrder] = useState<Pedido | null>(null);

  const [updatingId, setUpdatingId] = useState<string | null>(null);
  const [adjustingOrder, setAdjustingOrder] = useState<Pedido | null>(null);
  const [adjustSaving, setAdjustSaving] = useState(false);
  const [deletingOrder, setDeletingOrder] = useState<Pedido | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [completingOrder, setCompletingOrder] = useState<Pedido | null>(null);
  const [completingSaving, setCompletingSaving] = useState(false);
  const [completionError, setCompletionError] = useState<SupabaseErrorState | null>(null);
  const [cancelingOrder, setCancelingOrder] = useState<Pedido | null>(null);
  const [cancelSaving, setCancelSaving] = useState(false);
  const [cancelError, setCancelError] = useState<SupabaseErrorState | null>(null);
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

  // Drag-and-drop state & refs
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const filterDrawerRef = useRef<HTMLDivElement | null>(null);
  const ordersSnapshotRef = useRef<Pedido[]>([]);
  const ordersRef = useRef<Pedido[]>([]);
  const hasLoadedOnceRef = useRef(false);
  ordersRef.current = orders;

  const registerCardRef = useCallback((id: string, el: HTMLDivElement | null) => {
    if (el) cardRefs.current.set(id, el);
    else cardRefs.current.delete(id);
  }, []);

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
      const [ordersRes, productsRes, deliveryRes, driversRes, sellersRes] = await Promise.all([
        fetchPedidosCompletos({
          entregadorId: isDriver && currentUser?.id ? currentUser.id : null,
          vendedorId:
            !isDriver && restrictBySeller && currentUser?.id ? currentUser.id : null,
          orderBy: 'queue',
          limit: 1500,
        }),
        supabase
          .from('produtos')
          .select('id, nome, tipo_produto, produto_raiz_id, quantidade_por_kit'),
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
      ]);

      if (ordersRes.error) {
        setSupabaseError(extractSupabaseError(ordersRes.error));
        return;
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
        (order.status === 'analise'
          ? 'aprovado'
          : order.status === 'proxima'
          ? 'proxima'
          : order.status === 'em_rota'
          ? 'em_rota'
          : order.status === 'entregue'
          ? 'entregue'
          : 'confirmacao');
      setWaModalState({ order, templateKey: key });
      void fetchWhatsappTemplates().then((res) => {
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
    setQueueFilter(statusFocus.status);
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
      if (o.status !== queueFilter) continue;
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

  const matchesDateForOrder = useCallback(
    (order: Pedido): boolean => {
      const isActiveStatus =
        order.status === 'analise' ||
        order.status === 'pendente' ||
        order.status === 'em_rota' ||
        order.status === 'proxima';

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
  const locSearchQuery = locationSearchFilter.trim().toLowerCase();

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
      if (searchQuery) {
        const itemsText = (o.pedido_itens || []).map((it) => it.produto_nome).join(' ');
        const parts = getOrderAddressParts(o);
        const matched =
          o.cliente_nome?.toLowerCase().includes(searchQuery) ||
          parts.cidade.toLowerCase().includes(searchQuery) ||
          parts.bairro.toLowerCase().includes(searchQuery) ||
          parts.endereco.toLowerCase().includes(searchQuery) ||
          parts.numero.toLowerCase().includes(searchQuery) ||
          o.vendedor_nome?.toLowerCase().includes(searchQuery) ||
          o.observacoes?.toLowerCase().includes(searchQuery) ||
          itemsText.toLowerCase().includes(searchQuery);
        if (!matched) return false;
      }
      return true;
    },
    [
      isAdmin,
      sellerFilter,
      driverFilter,
      cityFilter,
      locationFilter,
      locSearchQuery,
      searchQuery,
    ]
  );

  const filteredBaseOrders = useMemo(
    () =>
      roleScopedOrders.filter(
        (o) => matchesDateForOrder(o) && matchesSearchAndAdvancedFilters(o)
      ),
    [roleScopedOrders, matchesDateForOrder, matchesSearchAndAdvancedFilters]
  );

  // Live Status Tab Counters
  const counts = useMemo(() => {
    const map: Record<OrderStatus, number> = {
      analise: 0,
      pendente: 0,
      em_rota: 0,
      proxima: 0,
      entregue: 0,
      cancelado: 0,
    };
    for (const o of filteredBaseOrders) {
      map[o.status] = (map[o.status] || 0) + 1;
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
      sortByRegion ? [...items].sort(compareOrdersByCityAndBairro) : items;

    const groups: PendingDateGroup[] = [];

    if (overdue.length > 0) {
      const sortedOverdue = [...overdue].sort((a, b) => {
        const da = extractLocalISODate(a.data_entrega);
        const db = extractLocalISODate(b.data_entrega);
        const cmp = da.localeCompare(db);
        if (cmp !== 0) return cmp;
        return sortByRegion ? compareOrdersByCityAndBairro(a, b) : 0;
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
    if (queueFilter === 'pendente') {
      return pendingDateGroups.flatMap((g) => g.orders);
    }
    const list = filteredBaseOrders.filter((o) => o.status === queueFilter);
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
    if (queueFilter === 'analise') {
      return [...list].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
    }
    if (queueFilter === 'cancelado') {
      return [...list].sort((a, b) =>
        (b.created_at || '').localeCompare(a.created_at || '')
      );
    }
    return sortByRegion ? [...list].sort(compareOrdersByCityAndBairro) : list;
  }, [filteredBaseOrders, pendingDateGroups, queueFilter, sortByRegion]);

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

  // Drag-and-drop pointer handling
  const persistQueueOrder = useCallback(async (orderedAllOrders: Pedido[]) => {
    const activeIds = orderedAllOrders
      .filter(
        (o) => o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima'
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
    setOpenMenuOrderId(null);
    setDraggingId(orderId);
  }, []);

  useEffect(() => {
    if (!draggingId) return;

    const handlePointerMove = (e: PointerEvent) => {
      e.preventDefault();
      const visibleActiveIds = visibleOrders
        .filter(
          (o) => o.status === 'pendente' || o.status === 'em_rota' || o.status === 'proxima'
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
          const lastVisibleId = visibleActiveIds[visibleActiveIds.length - 1];
          if (!lastVisibleId || lastVisibleId === draggingId) return prev;
          nextList = [...prev];
          const [moved] = nextList.splice(dragIdx, 1);
          const lastIdx = nextList.findIndex((o) => o.id === lastVisibleId);
          nextList.splice(lastIdx + 1, 0, moved);
        }

        let seq = 1;
        return nextList.map((item) =>
          item.status === 'pendente' || item.status === 'em_rota' || item.status === 'proxima'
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
  }, [draggingId, visibleOrders, persistQueueOrder]);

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
      prevStatus === 'analise' && nextStatus === 'pendente'
        ? 'Pedido aprovado e movido para Pendentes!'
        : `Pedido atualizado para ${STATUS_LABEL[nextStatus]}`
    );

    if (prevStatus === 'analise' && nextStatus === 'pendente') {
      openWhatsAppPreview({ ...order, status: 'pendente' }, 'aprovado');
    } else if (nextStatus === 'proxima') {
      openWhatsAppPreview({ ...order, status: 'proxima' }, 'proxima');
    } else if (nextStatus === 'em_rota' && prevStatus !== 'proxima') {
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

    const completedSnapshot: Pedido = {
      ...targetOrder,
      status: 'entregue',
      data_entrega: submission.dataEntrega,
      forma_pagamento:
        submission.modoPagamento === 'fiado'
          ? 'fiado'
          : submission.formaPagamento || targetOrder.forma_pagamento,
      status_pagamento: submission.modoPagamento === 'fiado' ? 'fiado' : 'pago',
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

  const canReorderNow =
    !sortByRegion &&
    (canChangeStatus || isDriver) &&
    (queueFilter === 'pendente' || queueFilter === 'em_rota' || queueFilter === 'proxima');

  const selectedSellerName = sellerOptions.find((s) => s.id === sellerFilter)?.nome;
  const selectedCityLabel = allCityOptions.find((c) => c.key === cityFilter)?.label;

  return (
    <div className="w-full max-w-full space-y-2.5 overflow-x-clip">
      {/* Compact Header */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink truncate">
            {driverMode ? '🚗 Modo Entrega' : isDriver ? 'Minhas Entregas' : 'Pedidos'}
          </h1>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            aria-pressed={driverMode}
            onClick={() => setDriverMode((prev) => !prev)}
            title="Alternar Modo Entrega"
            className={`min-h-[38px] px-2.5 sm:px-3 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap border ${
              driverMode
                ? 'gema-gradient text-white border-transparent shadow-sm'
                : 'bg-surface text-ink border-border hover:border-primary/40'
            }`}
          >
            <Car className="w-4 h-4 shrink-0" />
            <span className="hidden xs:inline sm:inline">Modo Entrega</span>
          </button>

          {!driverMode && canViewHistory && (
            <button
              type="button"
              onClick={onOpenHistory}
              title="Histórico Geral"
              aria-label="Histórico Geral"
              className="min-h-[38px] px-2.5 rounded-xl bg-surface text-ink border border-border hover:border-primary/40 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
            >
              <History className="w-4 h-4 text-primary shrink-0" />
              <span className="hidden sm:inline">Histórico</span>
            </button>
          )}

          {!driverMode && canCreateOrder && (
            <Button
              variant="gradient"
              size="sm"
              onClick={onOpenNewOrder}
              leftIcon={<Plus className="w-4 h-4" />}
              className="min-h-[38px] px-3 rounded-xl"
            >
              <span>Novo</span>
            </Button>
          )}
        </div>
      </div>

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
          className="flex items-center gap-1 p-1 rounded-xl bg-surface border border-border gema-card-shadow overflow-x-auto whitespace-nowrap no-scrollbar sm:grid sm:grid-cols-6"
        >
          {STATUS_TABS.map((tab) => {
            const active = queueFilter === tab.key;
            const count = counts[tab.key];
            const isProxima = tab.key === 'proxima';
            const isAnalise = tab.key === 'analise';
            const tabClass = active
              ? isAnalise
                ? 'bg-rose-600 text-white shadow-xs'
                : isProxima
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'gema-gradient text-white shadow-xs'
              : isAnalise && count > 0
                ? 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border border-rose-500/35 hover:bg-rose-500/25'
                : isProxima && count > 0
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border border-amber-500/35 hover:bg-amber-500/25'
                  : 'text-muted hover:text-ink hover:bg-surface-2';
            const badgeClass = active
              ? 'bg-white/25 text-white'
              : isAnalise && count > 0
                ? 'bg-rose-600 text-white font-extrabold'
                : isProxima && count > 0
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
                placeholder="Buscar cliente, cidade, bairro ou item..."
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

        {/* Quick Cidade Filter Bar + Region/Manual Sort Toggle */}
        {(queueFilter === 'pendente' ||
          queueFilter === 'em_rota' ||
          queueFilter === 'proxima' ||
          cityOptions.length > 0) && (
          <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
            {(queueFilter === 'pendente' ||
              queueFilter === 'em_rota' ||
              queueFilter === 'proxima') && (
              <div
                role="group"
                aria-label="Ordenação da lista"
                className="inline-flex items-center p-0.5 rounded-lg bg-surface border border-border shrink-0"
              >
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
                <button
                  type="button"
                  onClick={() => setSortByRegion(false)}
                  title="Ordem manual da fila (permite arrastar)"
                  className={`h-6 px-2 rounded-md text-[10.5px] font-bold transition-colors cursor-pointer whitespace-nowrap ${
                    !sortByRegion
                      ? 'bg-primary text-white'
                      : 'text-muted hover:text-ink'
                  }`}
                >
                  Fila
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
            hasAnyFilter
              ? 'Nenhum pedido encontrado com os filtros atuais.'
              : queueFilter === 'entregue' || queueFilter === 'cancelado'
              ? 'Nenhum registro encontrado para hoje. Use Filtros para consultar datas anteriores.'
              : isDriver
              ? 'Você não possui entregas atribuídas nesta aba.'
              : 'Crie um novo pedido ou alterne entre as abas acima.'
          }
          action={
            hasAnyFilter ? (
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
            const fullAddr = formatFullAddressForMaps(getOrderAddressParts(order));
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
                      onClick={() => setDetailOrder(order)}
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
                    <span>{isUpdatingThis ? 'Aprovando...' : '✅ Aprovar Pedido'}</span>
                  </button>

                  <button
                    type="button"
                    disabled={isUpdatingThis || !canChangeStatus}
                    onClick={() => setRejectingOrder(order)}
                    className="h-11 px-4 rounded-xl border border-rose-500/40 bg-rose-500/10 hover:bg-rose-600 hover:text-white disabled:opacity-50 text-rose-700 dark:text-rose-300 text-xs sm:text-sm font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    <XCircle className="w-4 h-4 shrink-0" />
                    <span>❌ Recusar / Cancelar</span>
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

              return (
                <section key={group.key} className="space-y-1.5">
                  <div
                    className={`text-[11px] font-semibold uppercase tracking-wide py-1 px-2 rounded flex items-center justify-between gap-2 ${headerToneClass}`}
                  >
                    <span className="truncate">{group.label}</span>
                    <span className="font-mono-num shrink-0 opacity-90">
                      {group.countSummary}
                    </span>
                  </div>

                  <div className="space-y-1.5">
                    {group.orders.map((order) => {
                      const idx = runningIndex++;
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
                          isDragging={draggingId === order.id}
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
                          registerCardRef={registerCardRef}
                          onStartDrag={handleStartDrag}
                          onToggleExpand={handleToggleExpandCard}
                          onAdvanceStatus={handleStatusChange}
                          onRequestCancel={(ord) => {
                            setCancelError(null);
                            setCancelingOrder(ord);
                          }}
                          onOpenDetails={(ord) => setDetailOrder(ord)}
                          onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
                          onOpenAdjust={(ord) => setAdjustingOrder(ord)}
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
                </section>
              );
            });
          })()}
        </div>
      ) : (
        <div className="space-y-1.5 pb-20">
          {visibleOrders.map((order, idx) => {
            const allowOrderEdit =
              canEditOrders && (!isSeller || order.vendedor_id === currentUser?.id);
            const allowOrderDelete =
              canDeleteOrders && (!isSeller || order.vendedor_id === currentUser?.id);
            const allowOrderCancel =
              !isDriver &&
              (isAdmin ||
                (isSeller
                  ? order.vendedor_id === currentUser?.id
                  : canChangeStatus));
            const openUpward = visibleOrders.length >= 4 && idx >= visibleOrders.length - 2;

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
                  (order.status === 'pendente' ||
                    order.status === 'em_rota' ||
                    order.status === 'proxima')
                }
                isDragging={draggingId === order.id}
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
                registerCardRef={registerCardRef}
                onStartDrag={handleStartDrag}
                onToggleExpand={handleToggleExpandCard}
                onAdvanceStatus={handleStatusChange}
                onRequestCancel={(ord) => {
                  setCancelError(null);
                  setCancelingOrder(ord);
                }}
                onOpenDetails={(ord) => setDetailOrder(ord)}
                onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
                onOpenAdjust={(ord) => setAdjustingOrder(ord)}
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
        driverName={
          detailOrder?.entregador_id
            ? driverNameMap.get(detailOrder.entregador_id) || 'Entregador'
            : null
        }
        deliveryResult={detailOrder ? deliveryResultsMap[detailOrder.id] : undefined}
        updating={updatingId === detailOrder?.id}
        onClose={() => setDetailOrder(null)}
        onEditOrder={onEditOrder}
        onOpenAdjust={(ord) => setAdjustingOrder(ord)}
        onChangeDeliveryDate={(ord) => {
          setDateError(null);
          setEditingDateOrder(ord);
        }}
        onOpenWhatsApp={(ord) => openWhatsAppPreview(ord)}
        onAdvanceStatus={handleStatusChange}
        onRequestCancel={(ord) => {
          setCancelError(null);
          setCancelingOrder(ord);
        }}
      />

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
        canCancel={
          !isDriver &&
          (isAdmin ||
            (isSeller
              ? adjustingOrder?.vendedor_id === currentUser?.id
              : canChangeStatus))
        }
        saving={adjustSaving || updatingId === adjustingOrder?.id}
        onClose={() => setAdjustingOrder(null)}
        onSaveDeliveryConfig={handleSaveDeliveryConfig}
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
    </div>
  );
};
