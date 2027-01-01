import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Calendar,
  CheckCircle2,
  Clock,
  CreditCard,
  MapPin,
  MessageCircle,
  Minus,
  Phone,
  Plus,
  RefreshCw,
  Search,
  Send,
  ShoppingCart,
  Sparkles,
  Truck,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { getActiveEmpresaId } from '../lib/empresaTenant';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  buildWhatsAppUrl,
  cleanPhoneDigits,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  getHojeLocalISO,
  resolveRootProductSpec,
} from '../lib/format';
import {
  calcularTaxaEntregaRPC,
  fetchTaxasEntregaBairros,
  TaxaEntregaBairro,
} from '../lib/publicChatApi';
import { getAgoraServidor, getHojeServidorISO, SERVER_TIME_TIMEZONE } from '../lib/serverTime';
import { PaymentMethod, Produto, UsuarioEquipe } from '../types/gema';
import { FullScreenDetailOverlay } from '../components/ui/FullScreenDetailOverlay';
import { Button } from '../components/ui/Button';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';

export type CrmEtapa = 'pendente' | 'contatado' | 'pedido_feito';

export interface RemarketingLead {
  clienteId: string;
  nome: string;
  telefone: string | null;
  endereco: string | null;
  numero: string | null;
  bairro: string | null;
  cidade: string | null;
  ultimaEntregaISO: string | null;
  diasSemCompra: number;
  etapa: CrmEtapa;
  dataContatoISO: string | null;
  dataContatoRaw: string | null;
  pedidoFeitoDataISO: string | null;
  ultimoPedidoId: string | null;
  observacoes: string | null;
}

interface RemarketingCrmViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onOrderCreated?: () => void;
}

function normalizeEtapa(raw: unknown): CrmEtapa {
  const s = String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
  if (s === 'pedido_feito' || s === 'pedidofeito' || s === 'convertido' || s === 'fechado') {
    return 'pedido_feito';
  }
  if (s === 'contatado' || s === 'enviado' || s === 'aguardando') {
    return 'contatado';
  }
  return 'pendente';
}

function formatPhoneBR(phone: string | null | undefined): string {
  const digits = cleanPhoneDigits(phone);
  if (!digits) return '';
  const local = digits.startsWith('55') && digits.length >= 12 ? digits.slice(2) : digits;
  if (local.length === 11) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 7)}-${local.slice(7)}`;
  }
  if (local.length === 10) {
    return `(${local.slice(0, 2)}) ${local.slice(2, 6)}-${local.slice(6)}`;
  }
  return phone || '';
}

function formatDayMonth(iso: string | null | undefined): string {
  const clean = extractLocalISODate(iso);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return '';
  const [, mm, dd] = clean.split('-');
  return `${dd}/${mm}`;
}

function getInitials(name: string): string {
  const parts = String(name || 'CL')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'CL';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function computeDaysSince(isoDate: string | null, todayISO: string): number {
  if (!isoDate || !/^\d{4}-\d{2}-\d{2}$/.test(isoDate)) return 25;
  const [ty, tm, td] = todayISO.split('-').map(Number);
  const [dy, dm, dd] = isoDate.split('-').map(Number);
  const tMs = Date.UTC(ty, tm - 1, td);
  const dMs = Date.UTC(dy, dm - 1, dd);
  return Math.max(0, Math.round((tMs - dMs) / 86_400_000));
}

function getFirstName(fullName: string): string {
  const trimmed = String(fullName || '').trim();
  if (!trimmed) return 'cliente';
  return trimmed.split(/\s+/)[0];
}

function buildRemarketingMessage(lead: RemarketingLead, storeName?: string | null): string {
  const nome = getFirstName(lead.nome);
  const dias = Math.max(1, Math.round(lead.diasSemCompra || 25));
  const lojaLabel = String(storeName || '').trim() || 'nossa loja';
  return `Olá, ${nome}! Tudo bem? Faz cerca de ${dias} dias desde a sua última entrega da ${lojaLabel} e passei para avisar que temos novidades e opções disponíveis essa semana! Quer que eu já separe o seu pedido? 😊`;
}

function mapViewRowToLead(
  row: Record<string, any>,
  todayISO: string
): RemarketingLead | null {
  const clienteId = String(row.cliente_id ?? row.id ?? '').trim();
  if (!clienteId) return null;

  const nome = String(row.cliente_nome ?? row.nome ?? 'Cliente').trim() || 'Cliente';
  const telefone = row.telefone ?? row.cliente_telefone ?? null;
  const endereco = row.endereco ?? null;
  const numero = row.numero ?? null;
  const bairro = row.bairro ?? null;
  const cidade = row.cidade ?? null;

  const ultimaRaw =
    row.ultima_entrega ??
    row.data_ultima_entrega ??
    row.ultima_compra ??
    row.last_delivery_date ??
    null;
  const ultimaEntregaISO = extractLocalISODate(ultimaRaw) || null;

  const diasRaw =
    row.dias_sem_compra ??
    row.dias_desde_ultima_entrega ??
    row.dias_inativo ??
    row.dias ??
    null;
  const diasSemCompra =
    diasRaw !== null && diasRaw !== undefined && Number.isFinite(Number(diasRaw))
      ? Math.max(0, Math.round(Number(diasRaw)))
      : computeDaysSince(ultimaEntregaISO, todayISO);

  const dataContatoRaw = row.data_contato ?? row.contatado_em ?? null;
  const dataContatoISO = extractLocalISODate(dataContatoRaw) || null;

  const pedidoFeitoRaw =
    row.data_pedido_feito ?? row.pedido_feito_em ?? row.updated_at ?? null;
  const pedidoFeitoDataISO = extractLocalISODate(pedidoFeitoRaw) || null;

  return {
    clienteId,
    nome,
    telefone: telefone ? String(telefone).trim() : null,
    endereco: endereco ? String(endereco).trim() : null,
    numero: numero ? String(numero).trim() : null,
    bairro: bairro ? String(bairro).trim() : null,
    cidade: cidade ? String(cidade).trim() : null,
    ultimaEntregaISO,
    diasSemCompra,
    etapa: normalizeEtapa(row.etapa ?? row.status ?? row.crm_etapa),
    dataContatoISO,
    dataContatoRaw: dataContatoRaw ? String(dataContatoRaw) : null,
    pedidoFeitoDataISO,
    ultimoPedidoId: row.pedido_id ? String(row.pedido_id) : null,
    observacoes: row.observacoes ? String(row.observacoes).trim() : null,
  };
}

function roundMoney(v: number): number {
  return Number((Number(v) || 0).toFixed(2));
}

function formatNowShortBR(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: SERVER_TIME_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  }).format(getAgoraServidor());
}

const PAYMENT_OPTIONS: Array<{ id: PaymentMethod; label: string }> = [
  { id: 'pix', label: 'Pix' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'cartao', label: 'Cartão' },
  { id: 'fiado', label: 'Fiado' },
];

export const RemarketingCrmView: React.FC<RemarketingCrmViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onOrderCreated,
}) => {
  const { empresa, empresaId } = useEmpresaAtiva();
  const [leads, setLeads] = useState<RemarketingLead[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const [activeTab, setActiveTab] = useState<CrmEtapa>('pendente');
  const [search, setSearch] = useState('');

  // Cached catalog & fees for 1-click quick order
  const [products, setProducts] = useState<Produto[]>([]);
  const [cachedFees, setCachedFees] = useState<TaxaEntregaBairro[]>([]);
  const [defaultFeeFallback, setDefaultFeeFallback] = useState<number>(15);

  // Quick Order Full-Screen State
  const [orderLead, setOrderLead] = useState<RemarketingLead | null>(null);
  const [orderNome, setOrderNome] = useState('');
  const [orderTelefone, setOrderTelefone] = useState('');
  const [orderEndereco, setOrderEndereco] = useState('');
  const [orderNumero, setOrderNumero] = useState('');
  const [orderBairro, setOrderBairro] = useState('');
  const [orderCidade, setOrderCidade] = useState('');
  const [orderPayment, setOrderPayment] = useState<PaymentMethod>('pix');
  const [orderDate, setOrderDate] = useState(getHojeServidorISO());
  const [orderObs, setOrderObs] = useState('');
  const [orderFee, setOrderFee] = useState('15.00');
  const [orderFeeLabel, setOrderFeeLabel] = useState('taxa padrão');
  const [calculatingFee, setCalculatingFee] = useState(false);
  const [orderCart, setOrderCart] = useState<Record<string, number>>({});
  const [savingOrder, setSavingOrder] = useState(false);
  const [orderError, setOrderError] = useState<SupabaseErrorState | null>(null);
  const feeRequestSeqRef = useRef(0);

  const todayISO = getHojeServidorISO();

  const loadLeads = useCallback(
    async (silent = false) => {
      if (silent) setRefreshing(true);
      else setLoading(true);
      try {
        const { data, error: viewErr } = await supabase
          .from('vw_remarketing_crm')
          .select('*');

        if (viewErr) {
          setError(
            extractSupabaseError(
              viewErr,
              'Não foi possível carregar os dados de vw_remarketing_crm.'
            )
          );
          return;
        }

        const mapped: RemarketingLead[] = [];
        const seen = new Set<string>();
        for (const row of (data || []) as Array<Record<string, any>>) {
          const item = mapViewRowToLead(row, todayISO);
          if (!item || seen.has(item.clienteId)) continue;
          seen.add(item.clienteId);
          mapped.push(item);
        }

        setLeads(mapped);
        setError(null);
      } catch (err: any) {
        setError(
          extractSupabaseError(err, 'Erro inesperado ao carregar o CRM de Remarketing.')
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [todayISO]
  );

  const loadOrderResources = useCallback(async () => {
    try {
      const activeEmpId = empresaId || getActiveEmpresaId();
      const cfgQuery = activeEmpId
        ? supabase
            .from('configuracao_atendimento_ia')
            .select('taxa_entrega_padrao')
            .eq('empresa_id', activeEmpId)
            .limit(1)
            .maybeSingle()
        : Promise.resolve({ data: null, error: null } as const);

      const [prodRes, feesRes, cfgRes] = await Promise.all([
        supabase
          .from('produtos')
          .select('*')
          .order('nome', { ascending: true }),
        fetchTaxasEntregaBairros(),
        cfgQuery,
      ]);

      if (!prodRes.error && prodRes.data) {
        const activeProducts = (prodRes.data as Produto[]).filter(
          (p) => p.ativo !== false
        );
        // Sort kits first for fast selection in CRM
        activeProducts.sort((a, b) => {
          const aKit = a.tipo_produto === 'kit' ? 0 : 1;
          const bKit = b.tipo_produto === 'kit' ? 0 : 1;
          if (aKit !== bKit) return aKit - bKit;
          return a.nome.localeCompare(b.nome, 'pt-BR');
        });
        setProducts(activeProducts);
      }

      if (feesRes.ok && Array.isArray(feesRes.data)) {
        setCachedFees(feesRes.data);
      }

      const rawDefault = Number(
        (cfgRes.data as Record<string, any> | null)?.taxa_entrega_padrao
      );
      if (Number.isFinite(rawDefault) && rawDefault >= 0) {
        setDefaultFeeFallback(roundMoney(rawDefault));
      } else {
        setDefaultFeeFallback(15);
      }
    } catch {
      // Non-blocking: quick order modal still lets user adjust fee manually
    }
  }, [empresaId]);

  useEffect(() => {
    void loadLeads(false);
  }, [loadLeads, refreshTrigger]);

  useEffect(() => {
    void loadOrderResources();
  }, [loadOrderResources]);

  // Real-time subscription on remarketing_crm & pedidos
  useEffect(() => {
    const channel = supabase
      .channel('gema-remarketing-crm-live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'remarketing_crm' },
        () => {
          void loadLeads(true);
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedidos' },
        () => {
          void loadLeads(true);
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadLeads]);

  const recalcFee = useCallback(
    async (cidade: string, bairro: string) => {
      const seq = ++feeRequestSeqRef.current;
      setCalculatingFee(true);
      try {
        const res = await calcularTaxaEntregaRPC({
          p_cidade: cidade,
          p_bairro: bairro,
          fallbackFee: defaultFeeFallback,
          cachedFees,
        });
        if (seq !== feeRequestSeqRef.current) return;
        setOrderFee(roundMoney(res.valor).toFixed(2));
        setOrderFeeLabel(res.label || 'taxa padrão');
      } catch {
        if (seq !== feeRequestSeqRef.current) return;
        setOrderFee(roundMoney(defaultFeeFallback).toFixed(2));
        setOrderFeeLabel('taxa padrão');
      } finally {
        if (seq === feeRequestSeqRef.current) {
          setCalculatingFee(false);
        }
      }
    },
    [defaultFeeFallback, cachedFees]
  );

  // Move client to 'contatado' via UPSERT in remarketing_crm
  const handleMarkContacted = useCallback(
    async (lead: RemarketingLead, copiedOnly = false) => {
      const nowISO = new Date().toISOString();
      const todayLocal = getHojeServidorISO();

      // Optimistic move without duplication
      setLeads((prev) =>
        prev.map((item) =>
          item.clienteId === lead.clienteId
            ? {
                ...item,
                etapa: 'contatado',
                dataContatoISO: todayLocal,
                dataContatoRaw: nowISO,
              }
            : item
        )
      );

      if (copiedOnly) {
        toast.success('Mensagem copiada e cliente movido para Contatados!');
      } else {
        toast.success(`${getFirstName(lead.nome)} movido(a) para Contatados!`);
      }

      try {
        const empId = getActiveEmpresaId();
        const { error: upsertErr } = await supabase
          .from('remarketing_crm')
          .upsert(
            {
              ...(empId ? { empresa_id: empId } : {}),
              cliente_id: lead.clienteId,
              etapa: 'contatado',
              data_contato: nowISO,
            },
            { onConflict: 'cliente_id' }
          );

        if (upsertErr) {
          // Fallback: attempt update then insert if table has custom constraint
          const { data: existing } = await supabase
            .from('remarketing_crm')
            .select('cliente_id')
            .eq('cliente_id', lead.clienteId)
            .maybeSingle();

          if (existing) {
            await supabase
              .from('remarketing_crm')
              .update({ etapa: 'contatado', data_contato: nowISO })
              .eq('cliente_id', lead.clienteId);
          } else {
            const { error: insErr } = await supabase
              .from('remarketing_crm')
              .insert({
                ...(empId ? { empresa_id: empId } : {}),
                cliente_id: lead.clienteId,
                etapa: 'contatado',
                data_contato: nowISO,
              });
            if (insErr) throw insErr;
          }
        }
      } catch (err: any) {
        setError(
          extractSupabaseError(
            err,
            'Não foi possível registrar o contato em remarketing_crm.'
          )
        );
        void loadLeads(true);
      }
    },
    [loadLeads]
  );

  // Open Quick Order Full-Screen Overlay 100% pre-filled
  const openQuickOrder = useCallback(
    async (lead: RemarketingLead) => {
      setOrderError(null);
      setOrderLead(lead);
      setOrderNome(lead.nome);
      setOrderTelefone(lead.telefone || '');
      setOrderEndereco(lead.endereco || '');
      setOrderNumero(lead.numero || '');
      setOrderBairro(lead.bairro || '');
      setOrderCidade(lead.cidade || '');
      setOrderPayment('pix');
      setOrderDate(getHojeServidorISO());
      setOrderObs('');
      setOrderFee(roundMoney(defaultFeeFallback).toFixed(2));
      setOrderFeeLabel('taxa padrão');

      // Pre-select the first available kit (or product) with qty 0 so user picks cleanly
      setOrderCart({});

      let finalCidade = lead.cidade || '';
      let finalBairro = lead.bairro || '';

      // Enrich missing address info from `clientes` table if view doesn't carry all columns
      if (!lead.endereco || !lead.bairro || !lead.cidade || !lead.telefone) {
        try {
          const { data: cliData } = await supabase
            .from('clientes')
            .select('nome, telefone, endereco, numero, bairro, cidade')
            .eq('id', lead.clienteId)
            .maybeSingle();

          if (cliData) {
            if (!lead.telefone && cliData.telefone) {
              setOrderTelefone(String(cliData.telefone));
            }
            if (!lead.endereco && cliData.endereco) {
              setOrderEndereco(String(cliData.endereco));
            }
            if (!lead.numero && cliData.numero) {
              setOrderNumero(String(cliData.numero));
            }
            if (!lead.bairro && cliData.bairro) {
              finalBairro = String(cliData.bairro);
              setOrderBairro(finalBairro);
            }
            if (!lead.cidade && cliData.cidade) {
              finalCidade = String(cliData.cidade);
              setOrderCidade(finalCidade);
            }
          }
        } catch {
          // Ignore enrichment errors
        }
      }

      if (products.length === 0) {
        void loadOrderResources();
      }

      void recalcFee(finalCidade, finalBairro);
    },
    [defaultFeeFallback, products.length, loadOrderResources, recalcFee]
  );

  // Cart computations
  const selectedCartLines = useMemo(() => {
    const lines: Array<{ product: Produto; qty: number; subtotal: number }> = [];
    for (const prod of products) {
      const qty = Math.max(0, Number(orderCart[prod.id] || 0));
      if (qty <= 0) continue;
      lines.push({
        product: prod,
        qty,
        subtotal: roundMoney((Number(prod.preco_venda) || 0) * qty),
      });
    }
    return lines;
  }, [products, orderCart]);

  const orderSubtotal = useMemo(
    () => roundMoney(selectedCartLines.reduce((sum, l) => sum + l.subtotal, 0)),
    [selectedCartLines]
  );
  const parsedOrderFee = useMemo(() => {
    const n = Number(String(orderFee).replace(',', '.'));
    return Number.isFinite(n) && n >= 0 ? roundMoney(n) : 0;
  }, [orderFee]);
  const orderTotal = useMemo(
    () => roundMoney(orderSubtotal + parsedOrderFee),
    [orderSubtotal, parsedOrderFee]
  );

  const changeQty = (productId: string, delta: number) => {
    setOrderCart((prev) => {
      const next = Math.max(0, (prev[productId] || 0) + delta);
      if (next === 0) {
        const copy = { ...prev };
        delete copy[productId];
        return copy;
      }
      return { ...prev, [productId]: next };
    });
  };

  const handleConfirmQuickOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!orderLead) return;

    if (selectedCartLines.length === 0) {
      setOrderError({
        message: 'Selecione pelo menos 1 produto / kit antes de confirmar.',
        details: null,
      });
      return;
    }

    setSavingOrder(true);
    setOrderError(null);

    try {
      const resolvedItems = selectedCartLines.map(({ product, qty }) => {
        let unitCost = Number(product.preco_custo) || 0;
        if (unitCost <= 0 && product.tipo_produto === 'kit') {
          const spec = resolveRootProductSpec(product, products);
          if (spec) {
            unitCost = (Number(spec.rootProduct.preco_custo) || 0) * spec.multiplier;
          }
        }
        return {
          produtoId: product.id,
          produtoNome: product.nome,
          quantidade: qty,
          precoUnitario: roundMoney(Number(product.preco_venda) || 0),
          precoCusto: roundMoney(unitCost),
        };
      });

      const custoTotalProdutos = roundMoney(
        resolvedItems.reduce((sum, it) => sum + it.precoCusto * it.quantidade, 0)
      );
      const lucroEstimado = roundMoney(
        resolvedItems.reduce(
          (sum, it) => sum + (it.precoUnitario - it.precoCusto) * it.quantidade,
          0
        )
      );
      const statusPagamento = orderPayment === 'fiado' ? 'fiado' : 'pago';
      const scheduledDate = orderDate.trim()
        ? extractLocalISODate(orderDate) || getHojeLocalISO()
        : getHojeLocalISO();

      // 1. Insert pedido (status = 'pendente') — triggers auto-move in Supabase
      const { data: orderData, error: orderErr } = await supabase
        .from('pedidos')
        .insert([
          {
            cliente_id: orderLead.clienteId,
            cliente_nome: orderNome.trim() || orderLead.nome,
            vendedor_id: currentUser?.id || null,
            vendedor_nome: currentUser?.nome || null,
            status: 'pendente',
            forma_pagamento: orderPayment,
            status_pagamento: statusPagamento,
            valor_produtos: orderSubtotal,
            taxa_entrega: parsedOrderFee,
            valor_total: orderTotal,
            custo_total_produtos: custoTotalProdutos,
            lucro_estimado: lucroEstimado,
            data_entrega: scheduledDate,
            observacoes: orderObs.trim() || 'Pedido gerado via CRM de Remarketing',
          },
        ])
        .select()
        .single();

      if (orderErr) {
        setOrderError(extractSupabaseError(orderErr, 'Erro ao criar o pedido.'));
        return;
      }

      // 2. Insert pedido_itens
      if (orderData?.id) {
        const itemsPayload = resolvedItems.map((it) => ({
          pedido_id: orderData.id,
          produto_id: it.produtoId,
          produto_nome: it.produtoNome,
          quantidade: it.quantidade,
          preco_unitario_venda: it.precoUnitario,
          preco_unitario_custo: it.precoCusto,
        }));

        const { error: itemsErr } = await supabase
          .from('pedido_itens')
          .insert(itemsPayload);
        if (itemsErr) {
          setOrderError(
            extractSupabaseError(itemsErr, 'Pedido criado, mas houve erro ao salvar os itens.')
          );
          return;
        }
      }

      // 3. Optimistic UI transition to 'pedido_feito' while refreshing from vw_remarketing_crm
      setLeads((prev) =>
        prev.map((item) =>
          item.clienteId === orderLead.clienteId
            ? {
                ...item,
                etapa: 'pedido_feito',
                pedidoFeitoDataISO: getHojeServidorISO(),
                ultimoPedidoId: orderData?.id ? String(orderData.id) : item.ultimoPedidoId,
              }
            : item
        )
      );

      // Refresh from Supabase view so trigger state is authoritative
      setOrderLead(null);
      toast.success('Pedido efetuado e cliente movido para Pedido Feito!');
      await loadLeads(true);
      onOrderCreated?.();
    } catch (err: any) {
      setOrderError(
        extractSupabaseError(err, 'Erro inesperado ao confirmar pedido.')
      );
    } finally {
      setSavingOrder(false);
    }
  };

  // Tab counts & filtered list
  const counts = useMemo(() => {
    let pendente = 0;
    let contatado = 0;
    let pedido_feito = 0;
    for (const l of leads) {
      if (l.etapa === 'pedido_feito') pedido_feito += 1;
      else if (l.etapa === 'contatado') contatado += 1;
      else pendente += 1;
    }
    return { pendente, contatado, pedido_feito };
  }, [leads]);

  const filteredLeads = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = cleanPhoneDigits(search);

    const list = leads.filter((l) => {
      if (l.etapa !== activeTab) return false;
      if (!q) return true;
      const nameMatch = l.nome.toLowerCase().includes(q);
      const locMatch = `${l.bairro || ''} ${l.cidade || ''}`.toLowerCase().includes(q);
      const phoneDigits = cleanPhoneDigits(l.telefone);
      const phoneMatch = qDigits.length > 0 && phoneDigits.includes(qDigits);
      return nameMatch || locMatch || phoneMatch;
    });

    if (activeTab === 'pendente') {
      return [...list].sort((a, b) => b.diasSemCompra - a.diasSemCompra);
    }
    if (activeTab === 'contatado') {
      return [...list].sort((a, b) =>
        (b.dataContatoRaw || b.dataContatoISO || '').localeCompare(
          a.dataContatoRaw || a.dataContatoISO || ''
        )
      );
    }
    return [...list].sort((a, b) =>
      (b.pedidoFeitoDataISO || '').localeCompare(a.pedidoFeitoDataISO || '')
    );
  }, [leads, activeTab, search]);

  const tabs: Array<{
    id: CrmEtapa;
    label: string;
    shortLabel: string;
    count: number;
    icon: React.FC<{ className?: string }>;
    activeClass: string;
  }> = [
    {
      id: 'pendente',
      label: 'Pendentes (Enviar Msg)',
      shortLabel: 'Pendentes',
      count: counts.pendente,
      icon: Send,
      activeClass: 'bg-amber-500 text-white border-amber-500 shadow-xs',
    },
    {
      id: 'contatado',
      label: 'Contatados (Aguardando)',
      shortLabel: 'Contatados',
      count: counts.contatado,
      icon: Clock,
      activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs',
    },
    {
      id: 'pedido_feito',
      label: 'Pedido Feito',
      shortLabel: 'Pedido Feito',
      count: counts.pedido_feito,
      icon: CheckCircle2,
      activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
    },
  ];

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-4 pb-20">
      {/* Clean Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-xl gema-gradient text-white flex items-center justify-center shrink-0 shadow-xs">
              <Sparkles className="w-4 h-4" />
            </div>
            <h1 className="font-display text-base sm:text-lg font-extrabold text-ink truncate">
              CRM de Remarketing · Ciclo de 25 dias
            </h1>
          </div>
          <p className="text-xs text-muted pl-10">
            Reative clientes inativos com 1 clique no WhatsApp e lance pedidos sem redigitar nada
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadLeads(true)}
          disabled={refreshing}
          title="Atualizar lista"
          aria-label="Atualizar lista de remarketing"
          className="h-9 px-3 rounded-xl bg-surface border border-border text-xs font-semibold text-ink hover:border-primary/40 inline-flex items-center gap-1.5 shrink-0 cursor-pointer transition-colors disabled:opacity-60"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`} />
          <span className="hidden sm:inline">Atualizar</span>
        </button>
      </div>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 3 Funnel Tabs with Counters */}
      <div className="grid grid-cols-3 gap-2">
        {tabs.map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id)}
              className={`min-h-[52px] px-2.5 sm:px-3.5 py-2 rounded-2xl border text-left sm:flex sm:items-center sm:justify-between gap-2 transition-all cursor-pointer ${
                isActive
                  ? tab.activeClass
                  : 'bg-surface border-border text-ink hover:border-primary/40'
              }`}
            >
              <div className="flex items-center gap-1.5 min-w-0">
                <Icon className="w-3.5 h-3.5 sm:w-4 sm:h-4 shrink-0" />
                <span className="text-[11px] sm:text-xs font-bold truncate">
                  <span className="hidden md:inline">{tab.label}</span>
                  <span className="md:hidden">{tab.shortLabel}</span>
                </span>
              </div>
              <span
                className={`mt-1 sm:mt-0 inline-flex items-center justify-center min-w-[24px] h-5 px-1.5 rounded-lg text-[11px] font-mono-num font-extrabold shrink-0 ${
                  isActive
                    ? 'bg-white/25 text-white'
                    : 'bg-surface-2 text-ink'
                }`}
              >
                {tab.count}
              </span>
            </button>
          );
        })}
      </div>

      {/* Quick Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar cliente por nome, telefone ou bairro..."
          className="w-full h-11 pl-10 pr-9 rounded-2xl bg-surface border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
        />
        {search && (
          <button
            type="button"
            onClick={() => setSearch('')}
            aria-label="Limpar busca"
            className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted hover:text-ink cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>

      {/* Client Cards List */}
      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
      ) : filteredLeads.length === 0 ? (
        <div className="p-6 rounded-2xl bg-surface border border-border">
          <EmptyState
            icon={
              activeTab === 'pendente' ? (
                <Send className="w-5 h-5" />
              ) : activeTab === 'contatado' ? (
                <Clock className="w-5 h-5" />
              ) : (
                <CheckCircle2 className="w-5 h-5" />
              )
            }
            title={
              search
                ? 'Nenhum cliente encontrado para essa busca'
                : activeTab === 'pendente'
                  ? 'Nenhum cliente pendente no ciclo de 25 dias!'
                  : activeTab === 'contatado'
                    ? 'Nenhum cliente aguardando resposta'
                    : 'Nenhum pedido fechado neste ciclo ainda'
            }
            description={
              search
                ? 'Tente buscar por outro nome ou telefone.'
                : activeTab === 'pendente'
                  ? 'Quando um cliente completar 25 dias sem nova entrega, ele aparecerá aqui automaticamente.'
                  : activeTab === 'contatado'
                    ? 'Ao clicar em "Enviar WhatsApp" em um cliente pendente, ele é movido automaticamente para cá.'
                    : 'Pedidos lançados pelo botão "Efetuar Pedido" ou em qualquer outra tela do Gema aparecem aqui automaticamente.'
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          {filteredLeads.map((lead) => {
            const waMsg = buildRemarketingMessage(lead, empresa?.nome);
            const waUrl = buildWhatsAppUrl(lead.telefone, waMsg);
            const locationLabel = [lead.bairro, lead.cidade].filter(Boolean).join(' · ');
            const ultimaDayMonth = formatDayMonth(lead.ultimaEntregaISO);
            const contatoDayMonth = formatDayMonth(lead.dataContatoISO);

            const avatarTone =
              lead.etapa === 'pedido_feito'
                ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
                : lead.etapa === 'contatado'
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                  : 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300';

            const cardBorder =
              lead.etapa === 'pedido_feito'
                ? 'border-emerald-200/80 dark:border-emerald-900/60'
                : lead.etapa === 'contatado'
                  ? 'border-indigo-200/80 dark:border-indigo-900/60'
                  : 'border-amber-200/80 dark:border-amber-900/60';

            return (
              <div
                key={lead.clienteId}
                className={`rounded-2xl bg-surface border ${cardBorder} shadow-sm p-4 space-y-3 transition-colors`}
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div
                      className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0 ${avatarTone}`}
                    >
                      {getInitials(lead.nome)}
                    </div>
                    <div className="min-w-0 space-y-0.5">
                      <p className="font-display text-sm font-bold text-ink truncate">
                        {lead.nome}
                      </p>
                      <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-muted">
                        {lead.telefone ? (
                          <span className="inline-flex items-center gap-1 tabular-nums">
                            <Phone className="w-3 h-3 shrink-0" />
                            {formatPhoneBR(lead.telefone)}
                          </span>
                        ) : (
                          <span className="text-[11px] italic">Sem telefone</span>
                        )}
                        {locationLabel && (
                          <span className="inline-flex items-center gap-1 truncate max-w-[220px]">
                            <MapPin className="w-3 h-3 shrink-0 text-primary/70" />
                            <span className="truncate">{locationLabel}</span>
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                </div>

                {/* Time Badges */}
                <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold">
                  <span
                    className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border ${
                      lead.etapa === 'pedido_feito'
                        ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/60'
                        : lead.diasSemCompra >= 35
                          ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                          : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                    }`}
                  >
                    <Calendar className="w-3 h-3 shrink-0" />
                    <span>
                      Última entrega há {lead.diasSemCompra}{' '}
                      {lead.diasSemCompra === 1 ? 'dia' : 'dias'}
                      {ultimaDayMonth ? ` (${ultimaDayMonth})` : ''}
                    </span>
                  </span>

                  {lead.etapa === 'contatado' && contatoDayMonth && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60">
                      <MessageCircle className="w-3 h-3 shrink-0" />
                      <span>Contatado em {contatoDayMonth}</span>
                    </span>
                  )}

                  {lead.etapa === 'pedido_feito' && (
                    <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-emerald-600 text-white">
                      <CheckCircle2 className="w-3 h-3 shrink-0" />
                      <span>
                        Pedido Feito
                        {lead.pedidoFeitoDataISO
                          ? ` (${formatDayMonth(lead.pedidoFeitoDataISO)})`
                          : ''}
                      </span>
                    </span>
                  )}
                </div>

                {/* Actions */}
                {lead.etapa !== 'pedido_feito' && (
                  <div className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/70">
                    {waUrl ? (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        onClick={() => void handleMarkContacted(lead, false)}
                        className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors flex-1 sm:flex-none min-w-[165px]"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        <span>📲 Enviar WhatsApp</span>
                      </a>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(waMsg);
                          void handleMarkContacted(lead, true);
                        }}
                        className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs cursor-pointer flex-1 sm:flex-none min-w-[165px]"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        <span>Copiar Msg e Marcar</span>
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => void openQuickOrder(lead)}
                      className="h-10 px-4 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs hover:opacity-95 active:scale-[0.99] cursor-pointer flex-1 sm:flex-none min-w-[155px]"
                    >
                      <ShoppingCart className="w-4 h-4 shrink-0" />
                      <span>🛒 Efetuar Pedido</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

      {/* FULL-SCREEN QUICK ORDER MODAL (100% pre-filled) */}
      <FullScreenDetailOverlay
        open={Boolean(orderLead)}
        onClose={() => {
          if (savingOrder) return;
          setOrderLead(null);
        }}
        backLabel="Voltar"
        maxWidthClass="max-w-2xl"
        headerTone="gradient"
        icon={<ShoppingCart className="w-4 h-4" />}
        title="Efetuar Pedido Rápido"
        subtitle={
          orderLead
            ? `${orderLead.nome} · Ciclo de Remarketing (${formatNowShortBR()})`
            : undefined
        }
      >
        {orderLead && (
          <form onSubmit={handleConfirmQuickOrder} className="space-y-4">
            <SupabaseErrorAlert
              error={orderError}
              onDismiss={() => setOrderError(null)}
            />

            {/* Client Data (100% pre-filled) */}
            <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-3">
              <h3 className="font-display text-sm font-bold text-ink">
                Dados do Cliente e Entrega
              </h3>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Nome *</label>
                  <input
                    required
                    type="text"
                    value={orderNome}
                    onChange={(e) => setOrderNome(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Telefone</label>
                  <input
                    type="text"
                    value={orderTelefone}
                    onChange={(e) => setOrderTelefone(e.target.value)}
                    placeholder="(00) 00000-0000"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="space-y-1 sm:col-span-2">
                  <label className="text-[11px] font-semibold text-muted">Endereço</label>
                  <input
                    type="text"
                    value={orderEndereco}
                    onChange={(e) => setOrderEndereco(e.target.value)}
                    placeholder="Rua / Avenida"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Número</label>
                  <input
                    type="text"
                    value={orderNumero}
                    onChange={(e) => setOrderNumero(e.target.value)}
                    placeholder="S/N"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Bairro</label>
                  <input
                    type="text"
                    value={orderBairro}
                    onChange={(e) => setOrderBairro(e.target.value)}
                    onBlur={() => void recalcFee(orderCidade, orderBairro)}
                    placeholder="Bairro"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted">Cidade</label>
                  <input
                    type="text"
                    value={orderCidade}
                    onChange={(e) => setOrderCidade(e.target.value)}
                    onBlur={() => void recalcFee(orderCidade, orderBairro)}
                    placeholder="Cidade"
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>
            </div>

            {/* Quick Products / Kits Selection */}
            <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-3">
              <div className="flex items-center justify-between gap-2">
                <h3 className="font-display text-sm font-bold text-ink">
                  Produtos / Kits
                </h3>
                <span className="text-xs font-mono-num font-bold text-primary">
                  {selectedCartLines.reduce((s, l) => s + l.qty, 0)} item(ns)
                </span>
              </div>

              {products.length === 0 ? (
                <p className="text-xs text-muted py-3 text-center">
                  Carregando produtos ativos...
                </p>
              ) : (
                <div className="divide-y divide-border/80 max-h-72 overflow-y-auto pr-1">
                  {products.map((prod) => {
                    const qty = orderCart[prod.id] || 0;
                    const isKit = prod.tipo_produto === 'kit';
                    return (
                      <div
                        key={prod.id}
                        className={`py-2.5 flex items-center justify-between gap-3 ${
                          qty > 0 ? 'bg-primary-soft/35 -mx-2 px-2 rounded-xl' : ''
                        }`}
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="text-xs sm:text-sm font-semibold text-ink truncate">
                              {prod.nome}
                            </span>
                            {isKit && (
                              <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-primary-soft text-primary">
                                Kit
                              </span>
                            )}
                          </div>
                          <span className="text-xs font-mono-num font-bold text-emerald-600 dark:text-emerald-400">
                            {formatBRL(prod.preco_venda)}
                          </span>
                        </div>

                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            onClick={() => changeQty(prod.id, -1)}
                            disabled={qty === 0}
                            aria-label={`Remover ${prod.nome}`}
                            className="w-8 h-8 rounded-lg bg-surface-2 border border-border inline-flex items-center justify-center text-ink hover:border-primary/40 disabled:opacity-40 cursor-pointer"
                          >
                            <Minus className="w-3.5 h-3.5" />
                          </button>
                          <span className="w-7 text-center font-mono-num text-sm font-extrabold text-ink">
                            {qty}
                          </span>
                          <button
                            type="button"
                            onClick={() => changeQty(prod.id, 1)}
                            aria-label={`Adicionar ${prod.nome}`}
                            className="w-8 h-8 rounded-lg gema-gradient text-white inline-flex items-center justify-center shadow-xs cursor-pointer"
                          >
                            <Plus className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Delivery Fee, Date & Payment Method */}
            <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                      <Truck className="w-3.5 h-3.5 text-primary" />
                      Taxa de Entrega (R$)
                    </label>
                    <button
                      type="button"
                      onClick={() => void recalcFee(orderCidade, orderBairro)}
                      className="text-[10px] font-bold text-primary hover:underline cursor-pointer"
                    >
                      {calculatingFee ? 'Calculando...' : 'Recalcular'}
                    </button>
                  </div>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    value={orderFee}
                    onChange={(e) => setOrderFee(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                  <p className="text-[10px] text-muted">
                    Origem: <strong className="text-ink">{orderFeeLabel}</strong>
                  </p>
                </div>

                <div className="space-y-1">
                  <label className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-primary" />
                    Data de Entrega
                  </label>
                  <input
                    type="date"
                    value={orderDate}
                    onChange={(e) => setOrderDate(e.target.value)}
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>

              <div className="space-y-1.5">
                <p className="text-[11px] font-semibold text-muted inline-flex items-center gap-1">
                  <CreditCard className="w-3.5 h-3.5 text-primary" />
                  Forma de Pagamento
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {PAYMENT_OPTIONS.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setOrderPayment(opt.id)}
                      className={`h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        orderPayment === opt.id
                          ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                          : 'bg-surface-2 border-border text-ink hover:border-emerald-400'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              <div className="space-y-1">
                <label className="text-[11px] font-semibold text-muted">
                  Observações (opcional)
                </label>
                <input
                  type="text"
                  value={orderObs}
                  onChange={(e) => setOrderObs(e.target.value)}
                  placeholder="Ex: Horário preferencial, troco, referência..."
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            {/* Summary Total */}
            <div className="p-4 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/35 border border-emerald-200 dark:border-emerald-800/60 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-emerald-900 dark:text-emerald-200">
                  Subtotal dos Produtos
                </span>
                <strong className="font-mono-num text-ink">
                  {formatBRL(orderSubtotal)}
                </strong>
              </div>
              <div className="flex justify-between">
                <span className="text-emerald-900 dark:text-emerald-200">
                  Taxa de Entrega ({orderFeeLabel})
                </span>
                <strong className="font-mono-num text-ink">
                  {formatBRL(parsedOrderFee)}
                </strong>
              </div>
              <div className="pt-2 border-t border-emerald-200/80 dark:border-emerald-800/60 flex justify-between items-center">
                <span className="font-display text-sm font-extrabold text-emerald-900 dark:text-emerald-100">
                  Total do Pedido
                </span>
                <strong className="font-mono-num text-xl font-extrabold text-emerald-700 dark:text-emerald-300">
                  {formatBRL(orderTotal)}
                </strong>
              </div>
            </div>

            {/* Submit Buttons */}
            <div className="flex gap-2.5 pt-1 pb-6">
              <Button
                type="button"
                variant="secondary"
                disabled={savingOrder}
                onClick={() => setOrderLead(null)}
                className="flex-1 h-12"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={savingOrder}
                disabled={savingOrder || selectedCartLines.length === 0}
                leftIcon={<CheckCircle2 className="w-4 h-4" />}
                className="flex-[2] h-12 text-sm"
              >
                {savingOrder ? 'Confirmando...' : 'Confirmar Pedido'}
              </Button>
            </div>
          </form>
        )}
      </FullScreenDetailOverlay>
    </div>
  );
};
