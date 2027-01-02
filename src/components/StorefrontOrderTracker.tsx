import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  MapPin,
  MessageCircle,
  Package,
  Pencil,
  Phone,
  RefreshCw,
  Truck,
  User,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  COMMON_CITIES,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  formatOrderMacroAddress,
} from '../lib/format';
import type { CustomerOrder } from '../lib/customerAccountApi';
import {
  demoOrderToTrackedOrder,
  getDemoOrders,
} from '../lib/portalDemoData';
import { portalListarPedidosParceiroReal } from '../lib/portalApi';
import { portalIdentificarClientePorTelefone } from '../lib/globalCustomerSso';
import { useBodyScrollLock } from '../lib/scrollLock';
import { lookupCustomerOrder } from '../lib/orderLookupApi';
import {
  atualizarEnderecoClienteLoja,
  BRAZIL_UFS,
  formatBrazilianWhatsAppMask,
  formatClientFullAddress,
  formatSaoPauloTime,
  getTrackedOrderStatusMeta,
  IdentifiedStorefrontClient,
  inferUfFromCity,
  normalizeBrazilianWhatsApp,
  parseConcatenatedAddress,
  rastrearPedidoPorCodigoETelefone,
  rastrearPedidoPorToken,
  rastrearPedidosPorTelefone,
  TrackedOrder,
  TrackingTokenInvalidReason,
} from '../lib/storefrontTracking';
import { LiveDeliveryMap } from './LiveDeliveryMap';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

const PAYMENT_METHOD_LABELS: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  cartao_credito: 'Cartão de Crédito',
  cartao_debito: 'Cartão de Débito',
  debito: 'Débito',
  credito: 'Crédito',
  fiado: 'Fiado / A prazo',
  crediario: 'Crediário',
  nao_informado: 'A definir',
};

function formatPaymentMethodLabel(raw?: string | null): string {
  const key = String(raw || '').trim().toLowerCase();
  if (!key) return 'A definir';
  if (PAYMENT_METHOD_LABELS[key]) return PAYMENT_METHOD_LABELS[key];
  return key.replace(/_/g, ' ').replace(/^\w/, (c) => c.toUpperCase());
}

function matchesOrderRef(order: TrackedOrder, target?: string | null): boolean {
  const cleanTarget = String(target || '').trim().replace(/^#+/, '').toLowerCase();
  if (!cleanTarget) return false;
  const pid = String(order.pedido_id || '').trim().toLowerCase();
  const code = String(order.codigo_curto || '').trim().replace(/^#+/, '').toLowerCase();
  return (
    pid === cleanTarget ||
    (Boolean(code) && code === cleanTarget) ||
    (cleanTarget.length >= 8 && pid.startsWith(cleanTarget))
  );
}

function isActiveTrackingStatus(status?: string | null): boolean {
  const s = String(status || '').toLowerCase().trim();
  return (
    s === 'em_analise' ||
    s === 'analise' ||
    s === 'em_producao' ||
    s === 'na_cozinha' ||
    s === 'preparando' ||
    s === 'pronto' ||
    s === 'pendente' ||
    s === 'em_rota' ||
    s === 'proxima' ||
    s === 'remarcar' ||
    s === 'reagendar'
  );
}

function mapPartnerPedidoRowToTracked(
  row: any,
  fallbackStoreId?: string | null
): TrackedOrder {
  const rawItens = Array.isArray(row?.itens) ? row.itens : [];
  const itens = rawItens.map((it: any) => ({
    nome: String(it?.nome || 'Item'),
    quantidade: Math.max(1, Number(it?.quantidade || 1)),
    preco_unitario: Number(it?.preco_unitario || 0) || undefined,
    subtotal: Number(it?.subtotal || 0) || undefined,
  }));
  const codigo = String(
    row?.codigo_entrega || row?.codigo_curto || String(row?.id || '').slice(0, 6).toUpperCase()
  ).replace(/^#+/, '');
  const status = String(row?.status || 'em_analise').toLowerCase().trim();
  const total = Math.max(0, Number(row?.total ?? row?.valor_total ?? 0));
  const taxa = Math.max(0, Number(row?.taxa_entrega ?? 0));
  const subtotal = Math.max(0, Number(row?.subtotal ?? total - taxa));
  return {
    id: String(row?.id || codigo),
    pedido_id: String(row?.id || codigo),
    codigo_curto: codigo || null,
    cliente_nome: String(row?.cliente_nome || 'Cliente'),
    cliente_telefone: row?.cliente_telefone ? String(row.cliente_telefone) : undefined,
    endereco_resumo: row?.endereco_resumo ? String(row.endereco_resumo) : undefined,
    status,
    criado_em: row?.created_at || null,
    created_at: row?.created_at || null,
    data_entrega: null,
    taxa_entrega: taxa,
    valor_produtos: subtotal,
    subtotal_produtos: subtotal,
    valor_total: total,
    itens_resumo: itens.map((it) => `${it.quantidade}x ${it.nome}`).join(', ') || null,
    quantidade_total: itens.reduce((s, it) => s + it.quantidade, 0),
    itens,
    em_rota: status === 'em_rota',
    lat: null,
    lng: null,
    precisao_m: null,
    posicao_atualizada_em: null,
    servidor_agora: new Date().toISOString(),
    idade_segundos: null,
    empresa_id: String(row?.parceiro_id || fallbackStoreId || ''),
    forma_pagamento: row?.forma_pagamento ? String(row.forma_pagamento) : null,
    status_pagamento: null,
  };
}

function formatOrderDateTimeBR(raw?: string | null): string {
  if (!raw) return '';
  const d = new Date(raw);
  if (!Number.isNaN(d.getTime())) {
    const datePart = d.toLocaleDateString('pt-BR', { timeZone: 'America/Sao_Paulo' });
    const timePart = d.toLocaleTimeString('pt-BR', {
      timeZone: 'America/Sao_Paulo',
      hour: '2-digit',
      minute: '2-digit',
    });
    return `${datePart} · ${timePart}`;
  }
  return formatarDataBR(raw);
}

function getOrderTimestamp(order: TrackedOrder): number {
  const raw = order.criado_em || order.created_at || '';
  if (!raw) return 0;
  const ts = new Date(raw).getTime();
  return Number.isNaN(ts) ? 0 : ts;
}

function mapCustomerOrderToTracked(
  order: CustomerOrder,
  empresaId?: string | null,
  fallbackClient?: IdentifiedStorefrontClient | null
): TrackedOrder {
  return {
    id: order.id,
    pedido_id: order.id,
    codigo_curto: order.codigo || order.id.slice(0, 8).toUpperCase(),
    cliente_nome: fallbackClient?.nome || 'Cliente',
    cliente_telefone: fallbackClient?.telefone || null,
    logradouro: fallbackClient?.endereco || null,
    numero: fallbackClient?.numero || null,
    bairro: fallbackClient?.bairro || null,
    cidade: fallbackClient?.cidade || null,
    uf: fallbackClient?.estado || null,
    ponto_referencia: fallbackClient?.ponto_referencia || null,
    observacao_cliente: fallbackClient?.observacoes || null,
    status: String(order.status || 'em_analise').toLowerCase().trim(),
    criado_em: order.created_at || null,
    created_at: order.created_at || null,
    data_entrega: order.data_entrega || null,
    data_entrega_prevista: order.data_entrega || null,
    taxa_entrega: Math.max(0, Number(order.taxa_entrega || 0)),
    valor_produtos: Math.max(0, Number(order.valor_produtos || 0)),
    subtotal_produtos: Math.max(0, Number(order.valor_produtos || 0)),
    valor_total: Math.max(0, Number(order.valor_total || 0)),
    itens_resumo: null,
    quantidade_total: Array.isArray(order.itens)
      ? order.itens.reduce((sum, it) => sum + Math.max(1, Number(it.quantidade || 1)), 0)
      : null,
    itens: Array.isArray(order.itens)
      ? order.itens.map((it) => ({
          nome: it.produto_nome,
          quantidade: Math.max(1, Number(it.quantidade || 1)),
          preco_unitario: it.preco_unitario,
          subtotal: it.subtotal,
        }))
      : [],
    em_rota: String(order.status || '').toLowerCase().trim() === 'em_rota',
    lat: null,
    lng: null,
    precisao_m: null,
    posicao_atualizada_em: null,
    servidor_agora: null,
    idade_segundos: null,
    empresa_id: empresaId || null,
    forma_pagamento: order.forma_pagamento || null,
    status_pagamento: order.status_pagamento || null,
  };
}

function mergeTrackedOrders(
  primary: TrackedOrder[],
  secondary: TrackedOrder[]
): TrackedOrder[] {
  const map = new Map<string, TrackedOrder>();
  for (const ord of primary) {
    const key = String(ord.pedido_id || ord.id || '').trim().toLowerCase();
    if (!key) continue;
    map.set(key, ord);
  }
  for (const ord of secondary) {
    const key = String(ord.pedido_id || ord.id || '').trim().toLowerCase();
    if (!key) continue;
    if (!map.has(key)) {
      map.set(key, ord);
    }
  }
  return Array.from(map.values()).sort((a, b) => getOrderTimestamp(b) - getOrderTimestamp(a));
}

interface StorefrontOrderTrackerProps {
  open: boolean;
  onClose: () => void;
  empresaId?: string | null;
  empresaSlug: string;
  empresaNome: string;
  telefone: string;
  clienteNome?: string;
  isPartnerStore?: boolean;
  initialClient?: IdentifiedStorefrontClient | null;
  initialOrders?: CustomerOrder[] | null;
  justCreatedOrder?: TrackedOrder | null;
  highlightedOrderId?: string | null;
  trackingToken?: string | null;
  whatsappHref?: string | null;
  onClientUpdated?: (client: IdentifiedStorefrontClient) => void;
  onTokenSessionValidated?: (pedidoId: string, token: string) => void;
  onNewOrder?: () => void;
  sessionError?: SupabaseErrorState | null;
  onDismissSessionError?: () => void;
}

const PROGRESS_STEPS = ['Em análise', 'Em produção', 'Saiu para entrega', 'Entregue'] as const;

export const StorefrontOrderTracker: React.FC<StorefrontOrderTrackerProps> = ({
  open,
  onClose,
  empresaId = null,
  empresaSlug,
  empresaNome,
  telefone,
  clienteNome,
  isPartnerStore = false,
  initialClient = null,
  initialOrders = null,
  justCreatedOrder = null,
  highlightedOrderId = null,
  trackingToken = null,
  whatsappHref = null,
  onClientUpdated,
  onTokenSessionValidated,
  onNewOrder,
  sessionError = null,
  onDismissSessionError,
}) => {
  const [orders, setOrders] = useState<TrackedOrder[]>([]);
  const [statusFilterTab, setStatusFilterTab] = useState<'ativos' | 'todos'>('ativos');
  const [historyScope, setHistoryScope] = useState<'loja' | 'todos'>('loja');
  const [expandedOrderIds, setExpandedOrderIds] = useState<Record<string, boolean>>({});
  const [hasInitializedTab, setHasInitializedTab] = useState(false);
  const [clientData, setClientData] = useState<IdentifiedStorefrontClient | null>(
    initialClient
  );
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [servidorAgora, setServidorAgora] = useState<string | null>(null);
  const [errorState, setErrorState] = useState<SupabaseErrorState | null>(null);
  const [tokenInvalidReason, setTokenInvalidReason] =
    useState<TrackingTokenInvalidReason>(null);
  const [manualCode, setManualCode] = useState('');
  const [manualLastDigits, setManualLastDigits] = useState('');
  const [manualLoading, setManualLoading] = useState(false);
  const [manualNotFound, setManualNotFound] = useState(false);
  const [manualMatchedOrder, setManualMatchedOrder] = useState<TrackedOrder | null>(null);
  const manualMatchedOrderRef = useRef<TrackedOrder | null>(null);
  const onTokenSessionValidatedRef = useRef(onTokenSessionValidated);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    manualMatchedOrderRef.current = manualMatchedOrder;
  }, [manualMatchedOrder]);

  useEffect(() => {
    onTokenSessionValidatedRef.current = onTokenSessionValidated;
  }, [onTokenSessionValidated]);

  // Estado do modal "Editar endereço"
  const [isAddressModalOpen, setIsAddressModalOpen] = useState(false);
  const [editRua, setEditRua] = useState('');
  const [editNumero, setEditNumero] = useState('');
  const [editBairro, setEditBairro] = useState('');
  const [editCidade, setEditCidade] = useState('');
  const [editEstado, setEditEstado] = useState('PR');
  const [editReferencia, setEditReferencia] = useState('');
  const [editObservacao, setEditObservacao] = useState('');
  const [savingAddress, setSavingAddress] = useState(false);
  const [addressError, setAddressError] = useState<SupabaseErrorState | null>(null);

  useBodyScrollLock(open);

  const normalizedPhone = normalizeBrazilianWhatsApp(telefone);
  const cleanToken = String(trackingToken || '').trim();
  const isTokenMode = Boolean(highlightedOrderId && cleanToken);
  const isIsolatedOrderMode = isTokenMode || Boolean(manualMatchedOrder);

  useEffect(() => {
    if (isTokenMode) {
      setClientData(null);
      return;
    }
    if (initialClient) {
      setClientData((prev) => ({
        ...initialClient,
        ponto_referencia:
          initialClient.ponto_referencia ?? prev?.ponto_referencia ?? '',
        observacoes: initialClient.observacoes ?? prev?.observacoes ?? '',
      }));
    } else {
      setClientData(null);
    }
  }, [initialClient, isTokenMode]);

  const loadOrders = useCallback(
    async (isBackground = false) => {
      if (!open) return;

      // Se o usuário já consultou manualmente um pedido após token inválido, mantém atualização dele
      if (isTokenMode && manualMatchedOrderRef.current && isBackground) {
        return;
      }

      if (!isBackground) {
        setLoading(true);
        if (isTokenMode) {
          setOrders([]);
        }
      } else {
        setRefreshing(true);
      }

      try {
        // Modo direto por link individual com token (NÃO exige telefone, login ou senha)
        if (isTokenMode && highlightedOrderId) {
          const tokenRes = await rastrearPedidoPorToken(
            empresaSlug,
            highlightedOrderId,
            cleanToken
          );
          if (tokenRes.error) {
            if (!isBackground) {
              setErrorState(extractSupabaseError(tokenRes.error));
            }
            return;
          }
          setErrorState(null);
          if (!tokenRes.order) {
            setOrders([]);
            setTokenInvalidReason(tokenRes.invalidReason || 'TOKEN_INVALIDO');
            return;
          }
          setTokenInvalidReason(null);
          setOrders([tokenRes.order]);
          if (tokenRes.order.servidor_agora) {
            setServidorAgora(tokenRes.order.servidor_agora);
          }
          if (!isBackground) {
            onTokenSessionValidatedRef.current?.(
              tokenRes.order.pedido_id || highlightedOrderId,
              cleanToken
            );
          }
          return;
        }

        const seededFromAccount = Array.isArray(initialOrders)
          ? initialOrders.map((ord) =>
              mapCustomerOrderToTracked(ord, empresaId, clientData || initialClient)
            )
          : [];
        const extraLocal = [
          ...(justCreatedOrder ? [justCreatedOrder] : []),
          ...seededFromAccount,
        ];

        if (isPartnerStore || (empresaId && empresaId.startsWith('demo-'))) {
          const scopeFilters =
            historyScope === 'todos' && normalizedPhone.length >= 10
              ? { telefone: normalizedPhone }
              : {
                  empresaId: empresaId || undefined,
                  telefone: normalizedPhone || undefined,
                };
          const localPartnerOrders = getDemoOrders(scopeFilters).map(
            demoOrderToTrackedOrder
          );

          let remotePartnerOrders: TrackedOrder[] = [];
          if (
            isPartnerStore &&
            empresaId &&
            /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(
              empresaId
            )
          ) {
            const rpcRes = await portalListarPedidosParceiroReal(empresaId);
            if (rpcRes.ok && Array.isArray(rpcRes.data)) {
              remotePartnerOrders = rpcRes.data
                .filter((row: any) => {
                  const rowTel = normalizeBrazilianWhatsApp(
                    row?.cliente_telefone || ''
                  );
                  if (normalizedPhone.length >= 10 && rowTel) {
                    return rowTel === normalizedPhone;
                  }
                  return (
                    Boolean(highlightedOrderId) &&
                    (String(row?.id || '') === highlightedOrderId ||
                      String(row?.codigo_entrega || '') === highlightedOrderId)
                  );
                })
                .map((row: any) => mapPartnerPedidoRowToTracked(row, empresaId));
            }
          }

          const scopedJustCreated =
            justCreatedOrder &&
            (historyScope === 'todos' ||
              !empresaId ||
              !justCreatedOrder.empresa_id ||
              justCreatedOrder.empresa_id === empresaId)
              ? [justCreatedOrder]
              : [];

          const mergedPartner = mergeTrackedOrders(remotePartnerOrders, [
            ...scopedJustCreated,
            ...localPartnerOrders,
          ]);
          setOrders(mergedPartner);
          setServidorAgora(new Date().toISOString());
          setErrorState(null);
          setTokenInvalidReason(null);
          return;
        }

        if (normalizedPhone.length < 10) {
          if (extraLocal.length > 0) {
            setOrders(mergeTrackedOrders([], extraLocal));
          }
          return;
        }

        const res = await rastrearPedidosPorTelefone(empresaSlug, normalizedPhone);
        if (res.error) {
          if (!isBackground) {
            setErrorState(extractSupabaseError(res.error));
          }
          if (extraLocal.length > 0) {
            setOrders((prev) => mergeTrackedOrders(prev, extraLocal));
          }
          return;
        }
        setErrorState(null);
        setTokenInvalidReason(null);

        const scopedOrders =
          historyScope === 'todos'
            ? res.orders
            : res.orders.filter(
                (o) => !empresaId || !o.empresa_id || o.empresa_id === empresaId
              );

        const crossPartnerLocal =
          historyScope === 'todos'
            ? getDemoOrders({ telefone: normalizedPhone }).map(demoOrderToTrackedOrder)
            : [];

        let mergedOrders = mergeTrackedOrders(scopedOrders, [
          ...extraLocal,
          ...crossPartnerLocal,
        ]);

        // Fallback seguro via endpoint server-side quando o pedido recém-criado ainda não retornou na RPC
        if (
          highlightedOrderId &&
          !mergedOrders.some((o) => matchesOrderRef(o, highlightedOrderId))
        ) {
          const lookupRes = await lookupCustomerOrder({
            empresaSlug,
            telefone: normalizedPhone,
            numeroPedido: highlightedOrderId,
          });
          if (lookupRes.ok && lookupRes.encontrado && lookupRes.pedido) {
            const p = lookupRes.pedido;
            const fallbackOrder: TrackedOrder = {
              id: p.numero_pedido || highlightedOrderId,
              pedido_id: p.numero_pedido || highlightedOrderId,
              codigo_curto: p.numero_pedido || null,
              cliente_nome: clientData?.nome || clienteNome || 'Cliente',
              status: p.status || 'em_analise',
              criado_em: p.data_compra || null,
              created_at: p.data_compra || null,
              data_entrega: p.data_prevista_entrega || null,
              taxa_entrega: Math.max(0, Number(p.taxa_entrega || 0)),
              valor_produtos: Number(p.valor_produtos || 0),
              valor_total: Math.max(0, Number(p.valor_total || 0)),
              itens_resumo: null,
              quantidade_total: p.itens.reduce((sum, it) => sum + (it.quantidade || 1), 0),
              itens: p.itens.map((it) => ({
                nome: it.nome,
                quantidade: it.quantidade,
              })),
              em_rota: p.status_visual === 'em_rota',
              lat: null,
              lng: null,
              precisao_m: null,
              posicao_atualizada_em: null,
              servidor_agora: null,
              idade_segundos: null,
              empresa_id: empresaId || null,
              forma_pagamento: null,
              status_pagamento: null,
            };
            mergedOrders = mergeTrackedOrders([fallbackOrder], mergedOrders);
          }
        }

        setOrders(mergedOrders);
        const serverTs =
          mergedOrders.find((o) => Boolean(o.servidor_agora))?.servidor_agora || null;
        if (serverTs) {
          setServidorAgora(serverTs);
        }
      } catch (err: any) {
        if (!isBackground) {
          setErrorState(extractSupabaseError(err));
        }
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [
      open,
      isTokenMode,
      isPartnerStore,
      historyScope,
      cleanToken,
      empresaId,
      empresaSlug,
      normalizedPhone,
      highlightedOrderId,
      initialOrders,
      justCreatedOrder,
      initialClient,
      clientData,
      clienteNome,
    ]
  );

  const handleManualLookup = async (e: React.FormEvent) => {
    e.preventDefault();
    setManualNotFound(false);
    setErrorState(null);
    const cleanCode = manualCode.trim().replace(/^#+/, '');
    const cleanDigits = manualLastDigits.replace(/\D/g, '');
    if (cleanCode.length < 4 || cleanDigits.length < 4) {
      setErrorState({
        code: 'INVALID_MANUAL_LOOKUP',
        message: 'Informe o código do pedido e pelo menos os últimos 4 dígitos do WhatsApp.',
        details: null,
        hint: 'Exemplo: código A1B2C3D4 e últimos 4 dígitos 5829.',
      });
      return;
    }

    setManualLoading(true);
    try {
      const res = await rastrearPedidoPorCodigoETelefone(
        empresaSlug,
        cleanCode,
        cleanDigits
      );
      if (res.error) {
        setErrorState(extractSupabaseError(res.error));
        return;
      }
      if (!res.order) {
        setManualNotFound(true);
        return;
      }
      setManualMatchedOrder(res.order);
      setTokenInvalidReason(null);
      setOrders([res.order]);
      if (res.order.servidor_agora) {
        setServidorAgora(res.order.servidor_agora);
      }
    } catch (err: any) {
      setErrorState(extractSupabaseError(err));
    } finally {
      setManualLoading(false);
    }
  };

  // Reseta estado manual e filtro ao abrir ou trocar de pedido/token/loja
  useEffect(() => {
    if (!open) {
      setHasInitializedTab(false);
      return;
    }
    setManualMatchedOrder(null);
    manualMatchedOrderRef.current = null;
    setManualNotFound(false);
    setStatusFilterTab('ativos');
    setHasInitializedTab(false);
  }, [open, empresaSlug, highlightedOrderId, cleanToken]);

  // Se não houver pedidos em andamento ao carregar, exibe "Todos" automaticamente
  useEffect(() => {
    if (!open || loading || hasInitializedTab || orders.length === 0) return;
    const hasActive = orders.some((o) => isActiveTrackingStatus(o.status));
    if (!hasActive) {
      setStatusFilterTab('todos');
    }
    setHasInitializedTab(true);
  }, [open, loading, hasInitializedTab, orders]);

  // Carrega ao abrir e rola para o topo
  useEffect(() => {
    if (!open) return;
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    void loadOrders(false);
  }, [open, loadOrders]);

  // Atualização em tempo real + polling 15s (nunca assina public.pedidos para lojas parceiras)
  useEffect(() => {
    if (!open || (!isTokenMode && normalizedPhone.length < 10)) return;

    const interval = window.setInterval(() => {
      void loadOrders(true);
    }, 15000);

    if (isPartnerStore) {
      return () => {
        window.clearInterval(interval);
      };
    }

    const channelSuffix = isTokenMode
      ? cleanToken.slice(0, 8)
      : normalizedPhone.slice(-4);
    const channelName = `storefront-track-${empresaSlug}-${channelSuffix}-${Date.now()}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rota_localizacao_atual' },
        () => {
          void loadOrders(true);
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'pedidos' },
        () => {
          void loadOrders(true);
        }
      )
      .subscribe();

    return () => {
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [open, empresaSlug, isTokenMode, isPartnerStore, cleanToken, normalizedPhone, loadOrders]);

  const openEditAddressModal = (order?: TrackedOrder) => {
    if (isIsolatedOrderMode) return;
    const parsed = parseConcatenatedAddress({
      endereco: order?.logradouro || clientData?.endereco || '',
      numero: order?.numero || clientData?.numero || '',
      bairro: order?.bairro || clientData?.bairro || '',
      cidade: order?.cidade || clientData?.cidade || '',
      estado: order?.uf || clientData?.estado || '',
    });
    const refVal =
      order?.ponto_referencia ?? clientData?.ponto_referencia ?? '';
    const obsVal =
      order?.observacao_cliente ?? clientData?.observacoes ?? '';

    setEditRua(parsed.endereco);
    setEditNumero(parsed.numero);
    setEditBairro(parsed.bairro);
    setEditCidade(parsed.cidade);
    setEditEstado(parsed.estado || inferUfFromCity(parsed.cidade) || 'PR');
    setEditReferencia(refVal);
    setEditObservacao(obsVal);
    setAddressError(null);
    setIsAddressModalOpen(true);
  };

  const handleEditCidadeChange = (value: string) => {
    setEditCidade(value);
    const inferred = inferUfFromCity(value);
    if (inferred) {
      setEditEstado(inferred);
    }
  };

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isIsolatedOrderMode) return;
    setAddressError(null);

    if (!editRua.trim() || !editNumero.trim() || !editBairro.trim() || !editCidade.trim()) {
      setAddressError({
        message: 'Preencha Rua/Logradouro, Número, Bairro e Cidade.',
        details: null,
      });
      return;
    }

    setSavingAddress(true);
    try {
      const displayName =
        clientData?.nome || orders[0]?.cliente_nome || clienteNome || 'Cliente';
      const result = await atualizarEnderecoClienteLoja({
        empresaId,
        empresaSlug,
        clienteId: clientData?.id || null,
        clienteNome: displayName,
        telefone: normalizedPhone,
        endereco: editRua,
        numero: editNumero,
        bairro: editBairro,
        cidade: editCidade,
        estado: editEstado,
        ponto_referencia: editReferencia,
        observacoes: editObservacao,
      });

      if (!result.ok || !result.client) {
        const msg =
          result.error || 'Não foi possível salvar o novo endereço agora.';
        setAddressError(
          result.rawError
            ? extractSupabaseError(result.rawError)
            : { message: msg, details: null }
        );
        toast.error(msg);
        return;
      }

      setClientData(result.client);
      onClientUpdated?.(result.client);
      if (normalizedPhone.length >= 10 && !isIsolatedOrderMode) {
        void portalIdentificarClientePorTelefone({
          telefone: normalizedPhone,
          nome: result.client.nome || displayName,
          parceiro_id: null,
          preferRemoteName: false,
          endereco_salvo: {
            rua: editRua.trim() || undefined,
            endereco: editRua.trim() || undefined,
            numero: editNumero.trim() || 'S/N',
            bairro: editBairro.trim() || undefined,
            cidade: editCidade.trim() || undefined,
            estado: editEstado.trim() || undefined,
            ponto_referencia: editReferencia.trim() || undefined,
            observacoes: editObservacao.trim() || undefined,
          },
        });
      }
      setIsAddressModalOpen(false);
      toast.success('Endereço atualizado com sucesso!');
      await loadOrders(true);
    } catch (err: any) {
      const extracted = extractSupabaseError(err);
      setAddressError(extracted);
      toast.error(extracted.message || 'Erro de conexão ao salvar o endereço.');
    } finally {
      setSavingAddress(false);
    }
  };

  if (!open) return null;

  const formattedPhone = formatBrazilianWhatsAppMask(normalizedPhone);
  const activeOrdersList = orders.filter((o) => isActiveTrackingStatus(o.status));
  const displayedOrders = isIsolatedOrderMode
    ? orders
    : statusFilterTab === 'ativos'
      ? activeOrdersList
      : orders;

  const toggleOrderExpanded = (orderId: string) => {
    setExpandedOrderIds((prev) => ({ ...prev, [orderId]: !prev[orderId] }));
  };

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-[#F6F5F2] text-[#1C211E] overflow-y-auto"
      style={{ fontFamily: "'Plus Jakarta Sans', 'Inter', ui-sans-serif, system-ui, sans-serif" }}
      role="dialog"
      aria-modal="true"
      aria-label="Acompanhar Pedidos"
    >
      {/* Header fixo */}
      <header className="sticky top-0 z-20 bg-[#3B184B] text-white border-b border-white/10 shadow-sm">
        <div className="max-w-2xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar para a loja</span>
          </button>

          <div className="flex items-center gap-1.5 shrink-0">
            {onNewOrder && (
              <button
                type="button"
                onClick={onNewOrder}
                className="h-9 px-3 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
              >
                <Package className="w-3.5 h-3.5" />
                <span>Novo pedido</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void loadOrders(true)}
              disabled={loading || refreshing}
              title="Atualizar status"
              aria-label="Atualizar status dos pedidos"
              className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
              />
              <span className="hidden sm:inline">
                {refreshing ? 'Atualizando...' : 'Atualizar'}
              </span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-4 py-4 pb-16 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <h1 className="text-lg font-extrabold text-[#1C211E]">
              {isIsolatedOrderMode ? 'Acompanhar Pedido' : 'Acompanhar Pedidos'}
            </h1>
            <p className="text-xs text-[#5C645E]">
              {empresaNome}
              {!isIsolatedOrderMode && normalizedPhone.length >= 10 ? (
                <>
                  {' '}· WhatsApp{' '}
                  <strong className="font-mono text-[#1F2421]">
                    {formattedPhone}
                  </strong>
                </>
              ) : (
                <> · Link individual seguro</>
              )}
              {(clientData?.nome || clienteNome) && !isIsolatedOrderMode
                ? ` · ${clientData?.nome || clienteNome}`
                : ''}
            </p>
          </div>
          {servidorAgora && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#EAE5DC] text-[10px] font-mono font-semibold text-[#5C645E] shrink-0">
              <Clock className="w-3 h-3 text-[#6D28D9]" />
              Última verificação: {formatSaoPauloTime(servidorAgora)}
            </span>
          )}
        </div>

        {errorState && (
          <SupabaseErrorAlert
            error={errorState}
            onDismiss={() => setErrorState(null)}
          />
        )}

        {sessionError && (
          <SupabaseErrorAlert
            error={sessionError}
            onDismiss={onDismissSessionError}
          />
        )}

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <div className="w-8 h-8 border-2 border-[#166534] border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-semibold text-[#5C645E]">
              {isTokenMode ? 'Validando link do seu pedido...' : 'Buscando seus pedidos...'}
            </p>
          </div>
        ) : tokenInvalidReason && orders.length === 0 ? (
          <div className="bg-white border border-amber-300 rounded-3xl p-5 sm:p-6 space-y-4 shadow-xs">
            <div className="space-y-1.5 text-center">
              <div className="w-12 h-12 rounded-2xl bg-amber-100 text-amber-800 flex items-center justify-center mx-auto">
                <Package className="w-6 h-6" />
              </div>
              <h2 className="text-sm font-extrabold text-[#1F2421]">
                {tokenInvalidReason === 'TOKEN_EXPIRADO'
                  ? 'Este link de acompanhamento expirou'
                  : 'Link de acompanhamento inválido'}
              </h2>
              <p className="text-xs text-[#5C645E] max-w-sm mx-auto leading-relaxed">
                Por segurança, consulte seu pedido informando o código curto dele e os últimos 4 dígitos do seu WhatsApp cadastrado em <strong>{empresaNome}</strong>.
              </p>
            </div>

            <form onSubmit={handleManualLookup} className="space-y-2.5 max-w-sm mx-auto">
              <div className="grid grid-cols-2 gap-2">
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-[#1F2421]">
                    Código do pedido
                  </span>
                  <input
                    type="text"
                    required
                    value={manualCode}
                    onChange={(e) => {
                      setManualCode(e.target.value.toUpperCase());
                      setManualNotFound(false);
                    }}
                    placeholder="Ex.: A1B2C3D4"
                    className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm font-mono uppercase text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  />
                </label>
                <label className="space-y-1">
                  <span className="block text-[11px] font-bold text-[#1F2421]">
                    Últimos 4 dígitos
                  </span>
                  <input
                    type="tel"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={manualLastDigits}
                    onChange={(e) => {
                      setManualLastDigits(e.target.value.replace(/\D/g, ''));
                      setManualNotFound(false);
                    }}
                    placeholder="Ex.: 5829"
                    className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm font-mono text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  />
                </label>
              </div>

              {manualNotFound && (
                <p className="text-xs font-semibold text-rose-700 bg-rose-50 border border-rose-200 rounded-xl px-3 py-2 text-center">
                  Nenhum pedido encontrado com esse código e esses dígitos nesta loja.
                </p>
              )}

              <div className="flex items-center gap-2 pt-1">
                <button
                  type="submit"
                  disabled={manualLoading}
                  className="flex-1 h-10 rounded-xl bg-[#166534] hover:bg-[#15803D] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60"
                >
                  {manualLoading ? 'Consultando...' : 'Consultar pedido'}
                </button>
                <button
                  type="button"
                  onClick={onClose}
                  className="h-10 px-4 rounded-xl border border-[#DDD6C9] bg-white text-[#5C645E] text-xs font-bold cursor-pointer"
                >
                  Voltar
                </button>
              </div>
            </form>
          </div>
        ) : orders.length === 0 ? (
          <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-[#F3ECE0] text-[#8A6A3A] flex items-center justify-center mx-auto">
              <Package className="w-6 h-6" />
            </div>
            <h2 className="text-sm font-extrabold text-[#1F2421]">
              Nenhum pedido encontrado para este WhatsApp
            </h2>
            <p className="text-xs text-[#5C645E] max-w-xs mx-auto leading-relaxed">
              Assim que você finalizar um pedido na loja com este número, ele aparecerá aqui com atualização em tempo real.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-5 rounded-xl bg-[#166534] text-white text-xs font-bold cursor-pointer hover:opacity-95"
            >
              Voltar para a Loja
            </button>
          </div>
        ) : (
          <div className="space-y-3.5">
            {!isIsolatedOrderMode && orders.length > 0 && (
              <div className="space-y-2">
                <div className="flex items-center gap-2 overflow-x-auto pb-0.5">
                  <button
                    type="button"
                    onClick={() => setStatusFilterTab('ativos')}
                    className={`h-9 px-3.5 rounded-xl text-xs font-bold border transition-colors shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                      statusFilterTab === 'ativos'
                        ? 'bg-[#3B184B] text-white border-[#3B184B] shadow-xs'
                        : 'bg-white text-[#5C645E] border-[#EAE5DC] hover:bg-[#FAF8F5]'
                    }`}
                  >
                    <span>Em andamento</span>
                    <span
                      className={`tabular-nums px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                        statusFilterTab === 'ativos'
                          ? 'bg-white/20 text-white'
                          : 'bg-[#F3ECE0] text-[#5C645E]'
                      }`}
                    >
                      {activeOrdersList.length}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setStatusFilterTab('todos')}
                    className={`h-9 px-3.5 rounded-xl text-xs font-bold border transition-colors shrink-0 cursor-pointer inline-flex items-center gap-1.5 ${
                      statusFilterTab === 'todos'
                        ? 'bg-[#3B184B] text-white border-[#3B184B] shadow-xs'
                        : 'bg-white text-[#5C645E] border-[#EAE5DC] hover:bg-[#FAF8F5]'
                    }`}
                  >
                    <span>Histórico de pedidos</span>
                    <span
                      className={`tabular-nums px-1.5 py-0.5 rounded-md text-[10px] font-extrabold ${
                        statusFilterTab === 'todos'
                          ? 'bg-white/20 text-white'
                          : 'bg-[#F3ECE0] text-[#5C645E]'
                      }`}
                    >
                      {orders.length}
                    </span>
                  </button>
                </div>

                {normalizedPhone.length >= 10 && (
                  <div className="flex items-center gap-1.5 overflow-x-auto">
                    <span className="text-[10.5px] font-bold text-[#7A827C] mr-0.5 shrink-0">
                      Exibir:
                    </span>
                    <button
                      type="button"
                      onClick={() => setHistoryScope('loja')}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 transition-colors ${
                        historyScope === 'loja'
                          ? 'bg-[#E9F7EF] text-[#166534] border-[#86EFAC]'
                          : 'bg-white text-[#5C645E] border-[#EAE5DC] hover:bg-[#FAF8F5]'
                      }`}
                    >
                      Desta loja
                    </button>
                    <button
                      type="button"
                      onClick={() => setHistoryScope('todos')}
                      className={`h-7 px-2.5 rounded-lg text-[11px] font-bold border cursor-pointer shrink-0 transition-colors ${
                        historyScope === 'todos'
                          ? 'bg-[#E9F7EF] text-[#166534] border-[#86EFAC]'
                          : 'bg-white text-[#5C645E] border-[#EAE5DC] hover:bg-[#FAF8F5]'
                      }`}
                    >
                      Todos da conta Lojaky
                    </button>
                  </div>
                )}
              </div>
            )}

            {displayedOrders.length === 0 ? (
              <div className="bg-white border border-[#EAE5DC] rounded-3xl p-7 text-center space-y-3 shadow-xs">
                <div className="w-11 h-11 rounded-2xl bg-[#F3ECE0] text-[#8A6A3A] flex items-center justify-center mx-auto">
                  <Package className="w-5 h-5" />
                </div>
                <p className="text-sm font-extrabold text-[#1C211E]">
                  Nenhum pedido em andamento no momento
                </p>
                <p className="text-xs text-[#5C645E] max-w-xs mx-auto">
                  Você ainda pode consultar seu histórico completo na aba Todos.
                </p>
                <button
                  type="button"
                  onClick={() => setStatusFilterTab('todos')}
                  className="h-9 px-4 rounded-xl bg-[#3B184B] text-white text-xs font-bold cursor-pointer hover:opacity-95"
                >
                  Ver todos os pedidos ({orders.length})
                </button>
              </div>
            ) : (
              displayedOrders.map((order) => {
                const statusMeta = getTrackedOrderStatusMeta(order.status);
                const normalizedStatus = String(order.status || '').toLowerCase().trim();
                const isEmAnalise =
                  normalizedStatus === 'em_analise' || normalizedStatus === 'analise';
                const isCancelled = normalizedStatus === 'cancelado';
                const isDelivered = normalizedStatus === 'entregue';
                const isClosedForEdit = isDelivered || isCancelled;
                const hasCoords =
                  order.em_rota === true &&
                  order.lat != null &&
                  order.lng != null &&
                  Number.isFinite(order.lat) &&
                  Number.isFinite(order.lng);
                const displayCode = order.codigo_curto
                  ? order.codigo_curto.startsWith('#')
                    ? order.codigo_curto
                    : `#${order.codigo_curto}`
                  : `#${order.pedido_id.slice(0, 8).toUpperCase()}`;

                const sessionClient = isIsolatedOrderMode ? null : clientData;
                const sessionClientName = isIsolatedOrderMode ? '' : clienteNome || '';
                const displayClientName =
                  order.cliente_nome || sessionClient?.nome || sessionClientName || 'Cliente';
                const displayPhoneRaw = isIsolatedOrderMode
                  ? order.cliente_telefone || ''
                  : order.cliente_telefone || normalizedPhone || '';
                const displayPhoneFormatted = formatBrazilianWhatsAppMask(
                  normalizeBrazilianWhatsApp(displayPhoneRaw)
                );
                const orderLogradouro = order.logradouro || sessionClient?.endereco || '';
                const orderNumero = order.numero || sessionClient?.numero || '';
                const orderBairro = order.bairro || sessionClient?.bairro || '';
                const orderCidade = order.cidade || sessionClient?.cidade || '';
                const orderUf =
                  order.uf ||
                  sessionClient?.estado ||
                  inferUfFromCity(orderCidade) ||
                  '';
                const orderRef =
                  order.ponto_referencia ?? sessionClient?.ponto_referencia ?? '';
                const orderObsCliente =
                  order.observacao_cliente ?? sessionClient?.observacoes ?? '';
                const displayAddress =
                  formatClientFullAddress({
                    endereco: orderLogradouro,
                    numero: orderNumero,
                    bairro: orderBairro,
                    cidade: orderCidade,
                    estado: orderUf,
                  }) ||
                  order.endereco_resumo ||
                  '';
                const compactAddress =
                  formatOrderMacroAddress({
                    endereco: orderLogradouro,
                    numero: orderNumero,
                    bairro: orderBairro,
                    cidade: orderCidade,
                  }).full ||
                  order.endereco_resumo ||
                  'Endereço não informado';

                const itemsSubtotalSum = order.itens.reduce((sum, it) => {
                  const sub =
                    it.subtotal != null && it.subtotal > 0
                      ? it.subtotal
                      : it.preco_unitario != null && it.preco_unitario > 0
                        ? it.preco_unitario * it.quantidade
                        : 0;
                  return sum + sub;
                }, 0);
                const positiveItemsSum = Number(itemsSubtotalSum.toFixed(2));
                const derivedProductsFromTotal = Math.max(
                  0,
                  Number(((order.valor_total || 0) - (order.taxa_entrega || 0)).toFixed(2))
                );
                const rpcSubtotal = Number(order.subtotal_produtos ?? order.valor_produtos ?? 0);
                const subtotalProdutos =
                  Number.isFinite(rpcSubtotal) && rpcSubtotal > 0
                    ? Number(rpcSubtotal.toFixed(2))
                    : positiveItemsSum > 0
                      ? positiveItemsSum
                      : derivedProductsFromTotal;

                const itemsSummaryLine =
                  order.itens.length > 0
                    ? order.itens
                        .map((it) => `${it.quantidade}x ${it.nome}`)
                        .join(', ')
                    : order.itens_resumo || 'Itens conforme registrado no pedido';

                const scheduledDateRaw =
                  order.data_entrega_prevista ||
                  order.data_entrega ||
                  order.agendamento ||
                  null;
                const scheduledDateISO = extractLocalISODate(scheduledDateRaw);

                const isHighlighted = matchesOrderRef(order, highlightedOrderId);
                const defaultExpanded =
                  isIsolatedOrderMode ||
                  displayedOrders.length === 1 ||
                  isHighlighted ||
                  order.em_rota === true;
                const isExpanded =
                  expandedOrderIds[order.pedido_id] !== undefined
                    ? expandedOrderIds[order.pedido_id]
                    : defaultExpanded;

                const forecastLabel = scheduledDateISO
                  ? `Previsão de entrega: ${formatarDataBR(scheduledDateISO)}`
                  : isEmAnalise
                    ? 'Em análise para agendamento'
                    : isDelivered
                      ? 'Pedido entregue com sucesso'
                      : 'Previsão: a confirmar';

                const orderDateTimeText = formatOrderDateTimeBR(
                  order.criado_em || order.created_at
                );

                return (
                  <article
                    key={order.pedido_id}
                    className={`bg-white border rounded-2xl p-4 space-y-3 shadow-[0_2px_10px_rgba(31,36,33,0.04)] transition-colors ${
                      isHighlighted
                        ? 'border-amber-400 ring-2 ring-amber-200/70'
                        : 'border-[#EAE5DC]'
                    }`}
                  >
                    {/* Cabeçalho compacto do pedido */}
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="min-w-0 space-y-1">
                        <div className="flex items-center gap-2 flex-wrap">
                          <span className="text-xs font-extrabold text-[#3B184B] bg-[#F4EEF8] px-2 py-0.5 rounded-md tabular-nums">
                            {displayCode}
                          </span>
                          {isHighlighted && (
                            <span className="text-[10px] font-bold text-amber-900 bg-amber-100 border border-amber-200 px-2 py-0.5 rounded-md">
                              Novo
                            </span>
                          )}
                          {orderDateTimeText && (
                            <span className="text-[11px] font-medium text-[#5C645E] tabular-nums">
                              {orderDateTimeText}
                            </span>
                          )}
                        </div>
                        <p className="text-xs text-[#3F4741] font-medium truncate">
                          {itemsSummaryLine}
                        </p>
                      </div>

                      <div className="flex flex-col items-end gap-1 shrink-0">
                        <span
                          className={`px-2.5 py-0.5 rounded-md text-[11px] font-bold border whitespace-nowrap ${statusMeta.badgeClass}`}
                        >
                          {statusMeta.label}
                        </span>
                        <span className="text-sm font-extrabold text-[#15803D] tabular-nums">
                          {formatBRL(order.valor_total)}
                        </span>
                      </div>
                    </div>

                    {/* Mensagem explícita quando recém-criado em análise */}
                    {isHighlighted && isEmAnalise && (
                      <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-amber-50 border border-amber-200 text-xs font-semibold text-amber-900">
                        <Clock className="w-3.5 h-3.5 text-amber-600 shrink-0" />
                        <span>Pedido recebido! Ele está em análise pela loja.</span>
                      </div>
                    )}

                    {/* Linha compacta de previsão + endereço */}
                    <div className="flex flex-col gap-1.5 text-xs">
                      {!isCancelled && (
                        <div
                          className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border font-semibold ${
                            scheduledDateISO
                              ? 'bg-[#DCFCE7]/60 border-[#86EFAC] text-[#166534]'
                              : isEmAnalise
                                ? 'bg-amber-50/70 border-amber-200/80 text-amber-900'
                                : 'bg-[#FAF8F5] border-[#EAE5DC] text-[#3F4741]'
                          }`}
                        >
                          <Calendar className="w-3.5 h-3.5 shrink-0" />
                          <span>{forecastLabel}</span>
                        </div>
                      )}
                      <div className="flex items-center gap-1.5 text-[#5C645E] min-w-0">
                        <MapPin className="w-3.5 h-3.5 text-[#166534] shrink-0" />
                        <span className="truncate font-medium">{compactAddress}</span>
                      </div>
                    </div>

                    {/* Mapa ao vivo — exibido APENAS quando em_rota === true */}
                    {order.em_rota === true && (
                      <div className="space-y-2 pt-0.5">
                        <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#5B21B6]">
                          <Truck className="w-4 h-4 shrink-0" />
                          <span>Seu pedido está a caminho!</span>
                        </div>

                        {hasCoords ? (
                          <LiveDeliveryMap
                            lat={order.lat!}
                            lng={order.lng!}
                            accuracyMeters={order.precisao_m}
                            updatedAt={order.posicao_atualizada_em}
                            idadeSegundos={order.idade_segundos}
                          />
                        ) : (
                          <div className="p-3 rounded-xl bg-[#F4EEF8] border border-[#DFD2EA] text-xs text-[#3B184B] flex items-center gap-2">
                            <Clock className="w-4 h-4 shrink-0 text-[#6D28D9]" />
                            <span>
                              Aguardando o sinal de GPS do entregador. Esta tela atualiza automaticamente a cada 15 segundos.
                            </span>
                          </div>
                        )}
                      </div>
                    )}

                    {/* Botão para acompanhar / expandir rota e detalhes */}
                    {!isIsolatedOrderMode && (
                      <div className="pt-0.5 border-t border-[#F0ECE4] flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => toggleOrderExpanded(order.pedido_id)}
                          className="h-8 px-2.5 rounded-lg hover:bg-[#FAF8F5] text-xs font-bold text-[#3B184B] inline-flex items-center gap-1 cursor-pointer transition-colors"
                        >
                          <span>
                            {isExpanded
                              ? 'Ocultar detalhes'
                              : 'Acompanhar pedido / Ver rota'}
                          </span>
                          {isExpanded ? (
                            <ChevronUp className="w-3.5 h-3.5" />
                          ) : (
                            <ChevronDown className="w-3.5 h-3.5" />
                          )}
                        </button>

                        {!isExpanded && isDelivered && (
                          <span className="inline-flex items-center gap-1 text-[11px] font-bold text-[#166534]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Entregue</span>
                          </span>
                        )}
                      </div>
                    )}

                    {isExpanded && (
                      <>
                        {/* Barra simples de progresso */}
                        {!isCancelled && (
                          <div className="grid grid-cols-4 gap-1.5 pt-1">
                            {PROGRESS_STEPS.map((label, idx) => {
                              const reached = statusMeta.stepIndex >= idx;
                              return (
                                <div key={label} className="space-y-1 text-center">
                                  <div
                                    className={`h-1.5 rounded-full transition-colors ${
                                      reached ? 'bg-[#16A34A]' : 'bg-[#EAE5DC]'
                                    }`}
                                  />
                                  <span
                                    className={`block text-[9px] font-bold leading-tight ${
                                      reached ? 'text-[#166534]' : 'text-[#8C938E]'
                                    }`}
                                  >
                                    {label}
                                  </span>
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {/* Bloco de Dados do Cliente e Endereço de Entrega */}
                        <div className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C645E]">
                              Dados do Cliente e Endereço
                            </p>
                            {!isIsolatedOrderMode && normalizedPhone.length >= 10 && (
                              <button
                                type="button"
                                onClick={() => openEditAddressModal(order)}
                                disabled={isClosedForEdit}
                                title={
                                  isClosedForEdit
                                    ? 'Não é possível editar o endereço de um pedido entregue ou cancelado.'
                                    : 'Editar apenas o endereço de entrega'
                                }
                                className="h-7 px-2.5 rounded-lg border border-[#166534]/30 bg-white text-[#166534] hover:bg-[#DCFCE7]/50 disabled:opacity-45 disabled:cursor-not-allowed text-[11px] font-bold inline-flex items-center gap-1 cursor-pointer shrink-0 transition-colors"
                              >
                                <Pencil className="w-3 h-3" />
                                <span>Editar endereço</span>
                              </button>
                            )}
                          </div>

                          <div className="space-y-1.5 text-xs text-[#1F2421]">
                            <p className="flex items-center gap-2">
                              <User className="w-3.5 h-3.5 text-[#5C645E] shrink-0" />
                              <span className="font-bold">{displayClientName}</span>
                            </p>
                            {displayPhoneFormatted && (
                              <p className="flex items-center gap-2">
                                <Phone className="w-3.5 h-3.5 text-[#5C645E] shrink-0" />
                                <span className="tabular-nums font-semibold">{displayPhoneFormatted}</span>
                              </p>
                            )}
                            <div className="flex items-start gap-2">
                              <MapPin className="w-3.5 h-3.5 text-[#166534] shrink-0 mt-0.5" />
                              <div className="space-y-0.5 min-w-0">
                                <p className="font-semibold leading-snug">
                                  {displayAddress || 'Endereço não informado.'}
                                </p>
                                {orderRef && (
                                  <p className="text-[11px] text-[#5C645E]">
                                    <strong className="text-[#1F2421]">Ref.:</strong>{' '}
                                    {orderRef}
                                  </p>
                                )}
                                {orderObsCliente && (
                                  <p className="text-[11px] text-[#5C645E]">
                                    <strong className="text-[#1F2421]">Obs.:</strong>{' '}
                                    {orderObsCliente}
                                  </p>
                                )}
                              </div>
                            </div>
                          </div>

                          {isClosedForEdit && (
                            <p className="text-[11px] text-[#8A6A3A] bg-[#F3ECE0]/70 border border-[#EAE5DC] rounded-xl px-2.5 py-1.5">
                              Edição de endereço indisponível para pedidos com status{' '}
                              <strong>{statusMeta.label}</strong>.
                            </p>
                          )}
                        </div>

                        {order.em_rota !== true && !isDelivered && !isCancelled && (
                          <div className="p-3 rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] text-xs text-[#5C645E] flex items-center gap-2">
                            <Clock className="w-4 h-4 shrink-0 text-[#8A6A3A]" />
                            <span>
                              Pedido <strong className="text-[#1F2421]">{statusMeta.label}</strong> — o mapa ao vivo aparecerá assim que o entregador iniciar a rota.
                            </span>
                          </div>
                        )}

                        {/* Discriminação completa do pedido */}
                        <div className="rounded-xl bg-[#FAF8F5] border border-[#EAE5DC] p-3.5 space-y-2.5">
                          <div className="flex items-center justify-between gap-2">
                            <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C645E]">
                              Produtos / Itens do Pedido
                            </p>
                            {order.quantidade_total !== null && (
                              <span className="text-[10px] tabular-nums font-bold text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-md">
                                {order.quantidade_total}{' '}
                                {order.quantidade_total === 1 ? 'item' : 'itens'}
                              </span>
                            )}
                          </div>

                          {order.itens.length > 0 ? (
                            <ul className="divide-y divide-[#EAE5DC]/70">
                              {order.itens.map((item, idx) => {
                                const rawItemSubtotal =
                                  item.subtotal != null && item.subtotal > 0
                                    ? item.subtotal
                                    : item.preco_unitario != null && item.preco_unitario > 0
                                      ? item.preco_unitario * item.quantidade
                                      : null;
                                const itemSubtotal =
                                  rawItemSubtotal != null && rawItemSubtotal > 0
                                    ? rawItemSubtotal
                                    : order.itens.length === 1 && subtotalProdutos > 0
                                      ? subtotalProdutos
                                      : null;
                                return (
                                  <li
                                    key={`${order.pedido_id}-item-${idx}`}
                                    className="py-1.5 first:pt-0 last:pb-0 flex items-center justify-between gap-2 text-xs text-[#1F2421]"
                                  >
                                    <span className="min-w-0 leading-snug">
                                      <strong className="tabular-nums text-[#166534]">
                                        {item.quantidade}x
                                      </strong>{' '}
                                      {item.nome}
                                    </span>
                                    {itemSubtotal !== null && itemSubtotal > 0 && (
                                      <span className="tabular-nums font-semibold text-[#1F2421] shrink-0">
                                        {formatBRL(itemSubtotal)}
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                            </ul>
                          ) : (
                            <div className="space-y-1.5">
                              {order.itens_resumo ? (
                                <p className="text-xs font-medium text-[#1F2421] leading-relaxed whitespace-pre-line">
                                  {order.itens_resumo}
                                </p>
                              ) : (
                                <p className="text-xs text-[#5C645E]">
                                  Produtos conforme registrado no pedido.
                                </p>
                              )}
                              {order.observacoes && (
                                <p className="text-[11px] text-[#5C645E] leading-relaxed border-t border-[#EAE5DC]/70 pt-1.5">
                                  <strong className="text-[#1F2421]">Observações do pedido:</strong>{' '}
                                  {order.observacoes}
                                </p>
                              )}
                            </div>
                          )}

                          {/* Valores discriminados */}
                          <div className="pt-2.5 border-t border-[#EAE5DC] space-y-1.5 text-xs">
                            <div className="flex items-center justify-between gap-2 text-[#5C645E]">
                              <span>Subtotal dos produtos</span>
                              <span className="tabular-nums font-semibold text-[#1F2421]">
                                {formatBRL(subtotalProdutos)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[#5C645E]">
                              <span>Taxa de entrega</span>
                              <span className="tabular-nums font-semibold text-[#1F2421]">
                                {formatBRL(order.taxa_entrega)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 text-[#5C645E]">
                              <span>Forma de pagamento</span>
                              <span className="font-semibold text-[#1F2421]">
                                {formatPaymentMethodLabel(order.forma_pagamento)}
                              </span>
                            </div>
                            <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-dashed border-[#DFD8CC]">
                              <span className="font-extrabold text-[#1F2421]">
                                Total do pedido
                              </span>
                              <span className="tabular-nums text-base font-extrabold text-[#15803D]">
                                {formatBRL(order.valor_total)}
                              </span>
                            </div>
                          </div>
                        </div>

                        {isDelivered && (
                          <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#166534]">
                            <CheckCircle2 className="w-3.5 h-3.5" />
                            <span>Pedido entregue com sucesso!</span>
                          </div>
                        )}

                        {whatsappHref && isHighlighted && (
                          <a
                            href={whatsappHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="w-full h-10 px-3.5 rounded-xl border border-[#00A884]/40 bg-white hover:bg-emerald-50 text-[#075E54] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                          >
                            <MessageCircle className="w-4 h-4 text-[#00A884]" />
                            <span>Enviar no WhatsApp da Loja</span>
                          </a>
                        )}
                      </>
                    )}
                  </article>
                );
              })
            )}

            {whatsappHref &&
              !orders.some((o) => matchesOrderRef(o, highlightedOrderId)) && (
                <a
                  href={whatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-10 px-3.5 rounded-xl border border-[#00A884]/40 bg-white hover:bg-emerald-50 text-[#075E54] text-xs font-bold inline-flex items-center justify-center gap-1.5 transition-colors"
                >
                  <MessageCircle className="w-4 h-4 text-[#00A884]" />
                  <span>Enviar no WhatsApp da Loja</span>
                </a>
              )}
          </div>
        )}
      </main>

      {/* Modal: Editar endereço */}
      {isAddressModalOpen && (
        <div
          className="fixed inset-0 z-[60] bg-black/50 backdrop-blur-[1px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label="Editar endereço"
          onClick={(e) => {
            if (e.target === e.currentTarget && !savingAddress) {
              setIsAddressModalOpen(false);
            }
          }}
        >
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-3xl border border-[#EAE5DC] shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="px-5 py-4 border-b border-[#EAE5DC] flex items-center justify-between gap-3 bg-[#FAF8F5]">
              <div>
                <h2 className="text-base font-extrabold text-[#1F2421]">
                  Editar endereço
                </h2>
                <p className="text-[11px] text-[#5C645E]">
                  Atualiza apenas o endereço de entrega deste cadastro.
                </p>
              </div>
              <button
                type="button"
                onClick={() => !savingAddress && setIsAddressModalOpen(false)}
                aria-label="Fechar"
                className="w-8 h-8 rounded-full bg-white border border-[#EAE5DC] text-[#5C645E] hover:text-[#1F2421] inline-flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={handleSaveAddress}
              className="p-5 space-y-3.5 overflow-y-auto"
            >
              {addressError && (
                <SupabaseErrorAlert
                  error={addressError}
                  onDismiss={() => setAddressError(null)}
                />
              )}

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Rua / Logradouro *
                  </label>
                  <input
                    type="text"
                    required
                    value={editRua}
                    onChange={(e) => setEditRua(e.target.value)}
                    placeholder="Ex.: Rua das Flores"
                    className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  />
                </div>
                <div className="col-span-4 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Número *
                  </label>
                  <input
                    type="text"
                    required
                    value={editNumero}
                    onChange={(e) => setEditNumero(e.target.value)}
                    placeholder="Ex.: 123"
                    className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  />
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#1F2421]">
                  Bairro *
                </label>
                <input
                  type="text"
                  required
                  value={editBairro}
                  onChange={(e) => setEditBairro(e.target.value)}
                  placeholder="Ex.: Centro"
                  className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                />
              </div>

              <div className="grid grid-cols-12 gap-2.5">
                <div className="col-span-8 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Cidade *
                  </label>
                  <input
                    type="text"
                    required
                    list="tracker-edit-cities"
                    value={editCidade}
                    onChange={(e) => handleEditCidadeChange(e.target.value)}
                    placeholder="Ex.: Pinhais"
                    className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  />
                  <datalist id="tracker-edit-cities">
                    {COMMON_CITIES.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="col-span-4 space-y-1">
                  <label className="block text-[11px] font-bold text-[#1F2421]">
                    Estado (UF) *
                  </label>
                  <select
                    required
                    value={editEstado}
                    onChange={(e) => setEditEstado(e.target.value)}
                    className="w-full h-10 px-2.5 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm font-semibold text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                  >
                    {BRAZIL_UFS.map((uf) => (
                      <option key={uf} value={uf}>
                        {uf}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#1F2421]">
                  Ponto de referência <span className="font-normal text-[#5C645E]">(opcional)</span>
                </label>
                <input
                  type="text"
                  value={editReferencia}
                  onChange={(e) => setEditReferencia(e.target.value)}
                  placeholder="Ex.: Próximo ao mercado, portão verde"
                  className="w-full h-10 px-3 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold text-[#1F2421]">
                  Observação <span className="font-normal text-[#5C645E]">(opcional)</span>
                </label>
                <textarea
                  rows={2}
                  value={editObservacao}
                  onChange={(e) => setEditObservacao(e.target.value)}
                  placeholder="Ex.: Interfone não funciona, chamar no WhatsApp"
                  className="w-full px-3 py-2 rounded-xl border border-[#DDD6C9] bg-[#FAF8F5] text-sm text-[#1F2421] focus:outline-none focus:border-[#166534] focus:bg-white resize-none"
                />
              </div>

              <div className="flex items-center gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setIsAddressModalOpen(false)}
                  disabled={savingAddress}
                  className="h-11 px-4 rounded-xl border border-[#DDD6C9] bg-white text-[#5C645E] text-xs font-bold cursor-pointer hover:bg-[#FAF8F5] disabled:opacity-60"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={savingAddress}
                  className="flex-1 h-11 rounded-xl bg-[#166534] hover:bg-[#15803D] text-white text-xs font-extrabold cursor-pointer disabled:opacity-60 transition-colors"
                >
                  {savingAddress ? 'Salvando...' : 'Salvar endereço'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
