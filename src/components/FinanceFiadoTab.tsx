import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowDownLeft,
  Calendar,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  MessageCircle,
  Receipt,
  RotateCcw,
  Search,
  Users,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  buildWhatsAppUrl,
  cleanPhoneDigits,
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  formatMoneyNumber,
  shiftISO,
} from '../lib/format';
import { getAgoraServidor, getHojeServidorISO, SERVER_TIME_TIMEZONE } from '../lib/serverTime';
import { getPeriodRangeSP } from '../lib/sellerFinanceApi';
import { ensureAuthenticatedSession, supabase } from '../lib/supabase';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  fetchVwResumoFiadoAll,
  registrarPagamentoFiado,
  ResumoFiadoRow,
  roundMoney,
  updateFiadoDueDateAndNote,
} from '../lib/financeApi';
import { UsuarioEquipe } from '../types/gema';
import { Button } from './ui/Button';
import { ModalShell } from './ui/Modal';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

type FiadoFilterTab = 'aberto' | 'vencido' | 'vence_hoje' | 'no_prazo' | 'quitado';
type RevendaSubTab = 'pendentes' | 'recebimentos';
type KpiScreenId = 'recebidos' | 'aberto' | 'vencidos' | 'vence_hoje' | 'no_prazo';
type ReceivedPeriod = 'dia' | 'semana' | 'mes';
type ReceiptsTablePeriod = 'dia' | 'semana' | 'mes' | 'tudo';
type PaymentOption = 'Pix' | 'Dinheiro' | 'Cartão';

interface RevendaMovementView {
  id: string;
  dataISO: string;
  tipo: 'entrada' | 'estorno';
  clienteNome: string;
  telefone: string | null;
  pedidoId: string | null;
  formaPagamento: string;
  descricao: string;
  valor: number;
  createdAt: string;
}

interface ResellerClientLite {
  id: string;
  nome: string;
  telefone: string | null;
  saldoDevedor: number;
}

interface FiadoOrderView {
  id: string;
  clienteId: string;
  clienteNome: string;
  telefone: string | null;
  dataReferencia: string | null;
  valorTotal: number;
  totalPago: number;
  saldoDevedor: number;
  dataVencimento: string | null;
  obsCobranca: string | null;
  situacao: 'vencido' | 'vence_hoje' | 'no_prazo' | 'sem_data' | 'quitado';
  statusPagamento: string | null;
}

interface FiadoClientGroup {
  key: string;
  clienteId: string | null;
  clienteNome: string;
  telefone: string | null;
  orders: FiadoOrderView[];
  openOrders: FiadoOrderView[];
  valorTotal: number;
  totalPago: number;
  saldoDevedor: number;
  pctPaid: number;
  worstSituacao: 'vencido' | 'vence_hoje' | 'no_prazo' | 'sem_data' | 'quitado';
  nearestDueDate: string | null;
  primaryObs: string | null;
}

interface ReceiptState {
  clientKey?: string;
  clienteNome: string;
  telefone: string | null;
  valorPago: number;
  formaPagamento: string;
  saldoAnterior: number;
  valorAbatido: number;
  novoSaldo: number;
  dataHoraLabel: string;
  pedidosQuitadosCount: number;
  pedidosParciaisCount: number;
}

interface FinanceFiadoTabProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  canOperate: boolean;
  canOpenResellers: boolean;
  onOpenResellers: () => void;
  onDataChanged: () => void;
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

function formatNowBR(): string {
  return new Intl.DateTimeFormat('pt-BR', {
    timeZone: SERVER_TIME_TIMEZONE,
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(getAgoraServidor());
}

function normalizeSituacao(
  raw: string | null | undefined,
  saldoDevedor: number,
  dueDate: string | null,
  todayISO: string
): FiadoOrderView['situacao'] {
  if (saldoDevedor <= 0.009) return 'quitado';
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'vencido' || s === 'atrasado') return 'vencido';
  if (s === 'vence_hoje' || s === 'hoje') return 'vence_hoje';
  if (s === 'no_prazo' || s === 'a_vencer') return 'no_prazo';
  if (s === 'sem_data' || s === 'sem_prazo') return 'sem_data';
  if (!dueDate) return 'sem_data';
  if (dueDate < todayISO) return 'vencido';
  if (dueDate === todayISO) return 'vence_hoje';
  return 'no_prazo';
}

function normalizeSimpleName(v: unknown): string {
  return String(v || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toLowerCase();
}

function getOrderStatusLabelPT(ord: FiadoOrderView): string {
  if (ord.saldoDevedor <= 0.009) return 'Quitado';
  if (ord.totalPago > 0.009) return 'Pago parcial';
  return 'Em aberto';
}

function formatOrdersLinesForWhatsApp(orders: FiadoOrderView[]): string[] {
  const lines: string[] = [];
  for (const ord of orders) {
    const dt = ord.dataReferencia ? formatarDataBR(ord.dataReferencia) : 'Sem data';
    const shortId = ord.id ? `#${ord.id.slice(0, 6)}` : '';
    const statusLabel = getOrderStatusLabelPT(ord);
    const extraParts: string[] = [`Status: *${statusLabel}*`];
    if (ord.totalPago > 0.009 && ord.saldoDevedor > 0.009) {
      extraParts.push(`Pago: R$ ${formatMoneyNumber(ord.totalPago)}`);
      extraParts.push(`Resta: R$ ${formatMoneyNumber(ord.saldoDevedor)}`);
    }
    lines.push(
      `• ${shortId ? `${shortId} · ` : ''}Entrega: ${dt} — Total: R$ ${formatMoneyNumber(ord.valorTotal)} (${extraParts.join(' | ')})`
    );
  }
  return lines;
}

function formatPaymentHistoryLinesForWhatsApp(payments: RevendaMovementView[]): string[] {
  if (payments.length === 0) return [];
  const sorted = [...payments].sort((a, b) => {
    if (a.dataISO !== b.dataISO) return a.dataISO.localeCompare(b.dataISO);
    return a.createdAt.localeCompare(b.createdAt);
  });
  const lines: string[] = ['', '*Histórico de Pagamentos:*'];
  for (const p of sorted) {
    const dt = p.dataISO ? formatarDataBR(p.dataISO) : '—';
    const forma = p.formaPagamento && p.formaPagamento !== '—' ? ` · ${p.formaPagamento}` : '';
    if (p.tipo === 'estorno') {
      lines.push(`• ${dt} — -R$ ${formatMoneyNumber(p.valor)} (Estorno${forma})`);
    } else {
      lines.push(`• ${dt} — R$ ${formatMoneyNumber(p.valor)}${forma}`);
    }
  }
  return lines;
}

function buildChargeMessage(
  group: FiadoClientGroup,
  payments: RevendaMovementView[] = []
): string {
  const lines: string[] = [
    `Olá, ${group.clienteNome}! Tudo bem? 😊`,
    '',
    'Segue o resumo detalhado da sua conta de revenda / saldo pendente:',
  ];

  const ordersToList = group.orders.length > 0 ? group.orders : group.openOrders;
  if (ordersToList.length > 0) {
    lines.push('');
    lines.push('*Pedidos:*');
    lines.push(...formatOrdersLinesForWhatsApp(ordersToList));
  }

  lines.push(...formatPaymentHistoryLinesForWhatsApp(payments));

  lines.push('');
  lines.push('*RESUMO FINAL:*');
  lines.push(`• Saldo Total / Inicial: R$ ${formatMoneyNumber(group.valorTotal)}`);
  lines.push(`• Total Já Pago: R$ ${formatMoneyNumber(group.totalPago)}`);
  lines.push(`• *Valor Pendente (Resta Pagar): R$ ${formatMoneyNumber(group.saldoDevedor)}*`);

  if (group.nearestDueDate) {
    lines.push(`• *Prazo / Vencimento:* ${formatarDataBR(group.nearestDueDate)}`);
  }

  if (group.primaryObs) {
    lines.push(`• Observação: ${group.primaryObs}`);
  }

  lines.push('');
  lines.push('Você pode realizar o pagamento via *Pix, dinheiro ou cartão*. Qualquer dúvida estou à disposição! 🙏');

  return lines.join('\n');
}

function buildReceiptMessage(
  receipt: ReceiptState,
  group?: FiadoClientGroup | null,
  payments: RevendaMovementView[] = []
): string {
  const saldoInicial = group ? group.valorTotal : Math.max(receipt.saldoAnterior, receipt.valorAbatido);
  const totalPagoAtual = group ? group.totalPago : receipt.valorAbatido;
  const saldoRestante = group ? group.saldoDevedor : receipt.novoSaldo;

  const lines: string[] = [
    `Olá, ${receipt.clienteNome}! ✅`,
    '',
    '*COMPROVANTE DE PAGAMENTO — REVENDA*',
    `• Data do pagamento: ${receipt.dataHoraLabel}`,
    `• Forma de pagamento: ${receipt.formaPagamento}`,
    `• *Valor recebido agora: R$ ${formatMoneyNumber(receipt.valorPago)}*`,
  ];

  if (group && group.orders.length > 0) {
    lines.push('');
    lines.push('*Pedidos:*');
    lines.push(...formatOrdersLinesForWhatsApp(group.orders));
  }

  lines.push(...formatPaymentHistoryLinesForWhatsApp(payments));

  lines.push('');
  lines.push('*RESUMO FINAL ATUALIZADO:*');
  lines.push(`• Saldo Total / Inicial: R$ ${formatMoneyNumber(saldoInicial)}`);
  lines.push(`• Total Já Pago: R$ ${formatMoneyNumber(totalPagoAtual)}`);
  lines.push(`• *Valor Pendente (Resta Pagar): R$ ${formatMoneyNumber(saldoRestante)}*`);

  if (saldoRestante > 0.009 && group?.nearestDueDate) {
    lines.push(`• *Prazo / Vencimento:* ${formatarDataBR(group.nearestDueDate)}`);
  }

  lines.push('');
  if (saldoRestante <= 0.009) {
    lines.push('🎉 *Saldo 100% quitado! Muito obrigado pela preferência!*');
  } else {
    lines.push('Obrigado pelo pagamento! O restante pode ser pago via *Pix, dinheiro ou cartão*. Seguimos à disposição! 😊');
  }

  return lines.join('\n');
}

function buildClientGroupReceiptMessage(
  group: FiadoClientGroup,
  payments: RevendaMovementView[] = []
): string {
  const lastIncome = [...payments]
    .filter((p) => p.tipo === 'entrada')
    .sort((a, b) => {
      if (a.dataISO !== b.dataISO) return b.dataISO.localeCompare(a.dataISO);
      return b.createdAt.localeCompare(a.createdAt);
    })[0];

  return buildReceiptMessage(
    {
      clientKey: group.key,
      clienteNome: group.clienteNome,
      telefone: group.telefone,
      valorPago: lastIncome ? lastIncome.valor : group.totalPago,
      formaPagamento: lastIncome?.formaPagamento && lastIncome.formaPagamento !== '—'
        ? lastIncome.formaPagamento
        : 'Pagamento(s) registrado(s)',
      saldoAnterior: group.valorTotal,
      valorAbatido: group.totalPago,
      novoSaldo: group.saldoDevedor,
      dataHoraLabel: lastIncome ? formatarDataBR(lastIncome.dataISO) : formatNowBR(),
      pedidosQuitadosCount: 0,
      pedidosParciaisCount: 0,
    },
    group,
    payments
  );
}

function buildMovementReceiptMessage(
  mov: RevendaMovementView,
  group: FiadoClientGroup | null,
  payments: RevendaMovementView[] = []
): string {
  if (mov.tipo === 'estorno') {
    const lines: string[] = [
      `Olá, ${mov.clienteNome}!`,
      '',
      '*AVISO DE ESTORNO — REVENDA*',
      `• Data: ${formatarDataBR(mov.dataISO)}`,
      `• Valor estornado: *R$ ${formatMoneyNumber(mov.valor)}*`,
      `• Referência: ${mov.descricao}`,
    ];
    if (group) {
      if (group.orders.length > 0) {
        lines.push('');
        lines.push('*Pedidos:*');
        lines.push(...formatOrdersLinesForWhatsApp(group.orders));
      }
      lines.push('');
      lines.push('*RESUMO FINAL ATUALIZADO:*');
      lines.push(`• Saldo Total / Inicial: R$ ${formatMoneyNumber(group.valorTotal)}`);
      lines.push(`• Total Já Pago: R$ ${formatMoneyNumber(group.totalPago)}`);
      lines.push(`• *Valor Pendente (Resta Pagar): R$ ${formatMoneyNumber(group.saldoDevedor)}*`);
      if (group.nearestDueDate && group.saldoDevedor > 0.009) {
        lines.push(`• *Prazo / Vencimento:* ${formatarDataBR(group.nearestDueDate)}`);
      }
    }
    lines.push('');
    lines.push('Qualquer dúvida estou à disposição. O pagamento pode ser feito via *Pix, dinheiro ou cartão*.');
    return lines.join('\n');
  }

  return buildReceiptMessage(
    {
      clientKey: group?.key,
      clienteNome: mov.clienteNome,
      telefone: mov.telefone || group?.telefone || null,
      valorPago: mov.valor,
      formaPagamento: mov.formaPagamento && mov.formaPagamento !== '—' ? mov.formaPagamento : 'Não informado',
      saldoAnterior: group ? roundMoney(group.saldoDevedor + mov.valor) : mov.valor,
      valorAbatido: mov.valor,
      novoSaldo: group ? group.saldoDevedor : 0,
      dataHoraLabel: formatarDataBR(mov.dataISO),
      pedidosQuitadosCount: 0,
      pedidosParciaisCount: 0,
    },
    group,
    payments
  );
}

export const FinanceFiadoTab: React.FC<FinanceFiadoTabProps> = ({
  refreshTrigger,
  currentUser,
  canOperate,
  canOpenResellers,
  onOpenResellers,
  onDataChanged,
}) => {
  const { empresaId } = useEmpresaAtiva();
  const [rows, setRows] = useState<ResumoFiadoRow[]>([]);
  const [rawMovements, setRawMovements] = useState<Array<Record<string, any>>>([]);
  const [resellerClients, setResellerClients] = useState<ResellerClientLite[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const [subTab, setSubTab] = useState<RevendaSubTab>('pendentes');
  const [receivedPeriod, setReceivedPeriod] = useState<ReceivedPeriod>('mes');
  const [receiptsPeriod, setReceiptsPeriod] = useState<ReceiptsTablePeriod>('mes');
  const [receiptsSearch, setReceiptsSearch] = useState('');

  // Dedicated Full-Screen KPI View state
  const [activeKpiScreen, setActiveKpiScreen] = useState<KpiScreenId | null>(null);
  const [kpiSearch, setKpiSearch] = useState('');
  const [kpiReceiptsPeriod, setKpiReceiptsPeriod] = useState<ReceiptsTablePeriod>('mes');

  const [walletsModalOpen, setWalletsModalOpen] = useState(false);
  const [walletsSearch, setWalletsSearch] = useState('');

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<FiadoFilterTab>('aberto');
  const [detailClientKey, setDetailClientKey] = useState<string | null>(null);
  const cardRefs = useRef<Map<string, HTMLDivElement>>(new Map());

  // Modal: Prazo de Cobrança
  const [dueModalTarget, setDueModalTarget] = useState<{
    clienteNome: string;
    pedidoIds: string[];
    orderLabel: string;
    currentDate: string;
    currentObs: string;
  } | null>(null);
  const [dueDateInput, setDueDateInput] = useState('');
  const [dueObsInput, setDueObsInput] = useState('');
  const [savingDue, setSavingDue] = useState(false);
  const [dueError, setDueError] = useState<SupabaseErrorState | null>(null);

  // Modal: Receber Pagamento (FIFO + Comprovante)
  const [payTarget, setPayTarget] = useState<{
    group: FiadoClientGroup;
    specificOrder: FiadoOrderView | null;
  } | null>(null);
  const [payAmount, setPayAmount] = useState('');
  const [payMethod, setPayMethod] = useState<PaymentOption>('Pix');
  const [payDate, setPayDate] = useState(getHojeServidorISO());
  const [payObs, setPayObs] = useState('');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const [payError, setPayError] = useState<SupabaseErrorState | null>(null);
  const [receipt, setReceipt] = useState<ReceiptState | null>(null);

  const todayISO = getHojeServidorISO();

  const loadData = useCallback(async () => {
    if (!empresaId) {
      setRows([]);
      setRawMovements([]);
      setResellerClients([]);
      setError(null);
      setLoading(false);
      return;
    }

    const validSession = await ensureAuthenticatedSession({ notifyOnExpire: true });
    if (!validSession) {
      setRows([]);
      setRawMovements([]);
      setResellerClients([]);
      setError(null);
      setLoading(false);
      return;
    }

    setError(null);
    const [fiadoRes, movRes, cliRes] = await Promise.all([
      fetchVwResumoFiadoAll(empresaId),
      supabase
        .from('movimentacoes_financeiras')
        .select('*')
        .eq('empresa_id', empresaId)
        .order('data_movimentacao', { ascending: false })
        .order('created_at', { ascending: false })
        .limit(1500),
      supabase
        .from('clientes')
        .select('id, nome, telefone, saldo_devedor, eh_revenda, tipo_cliente')
        .eq('empresa_id', empresaId)
        .limit(1000),
    ]);

    if (!fiadoRes.ok) {
      setError(fiadoRes.error || { message: 'Erro ao carregar vw_resumo_fiado.', details: null });
      setLoading(false);
      return;
    }

    setRows(fiadoRes.data || []);

    if (!movRes.error && movRes.data) {
      setRawMovements(movRes.data as Array<Record<string, any>>);
    } else {
      setRawMovements([]);
    }

    if (!cliRes.error && cliRes.data) {
      const onlyResellers: ResellerClientLite[] = [];
      for (const c of cliRes.data as Array<Record<string, any>>) {
        const isRevenda =
          c.eh_revenda === true ||
          String(c.tipo_cliente || '')
            .trim()
            .toLowerCase() === 'revenda';
        if (isRevenda) {
          onlyResellers.push({
            id: String(c.id || ''),
            nome: String(c.nome || 'Cliente'),
            telefone: c.telefone ? String(c.telefone) : null,
            saldoDevedor: roundMoney(Math.max(0, Number(c.saldo_devedor) || 0)),
          });
        }
      }
      setResellerClients(onlyResellers);
    } else {
      setResellerClients([]);
    }

    setLoading(false);
  }, [empresaId]);

  useEffect(() => {
    setRows([]);
    setRawMovements([]);
    setResellerClients([]);
    void loadData();
  }, [loadData, refreshTrigger]);

  // Realtime sync on movimentacoes_financeiras and pedidos
  useEffect(() => {
    const channel = supabase
      .channel('revenda-saldo-pendente-realtime')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'movimentacoes_financeiras' },
        () => {
          void loadData();
        }
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'pedidos' },
        () => {
          void loadData();
        }
      )
      .subscribe();

    return () => {
      void supabase.removeChannel(channel);
    };
  }, [loadData]);

  // Parse orders & KPIs directly from vw_resumo_fiado
  const parsedOrders: FiadoOrderView[] = useMemo(() => {
    return rows.map((r, idx) => {
      const saldoDevedor = roundMoney(Math.max(0, Number(r.saldo_devedor) || 0));
      const valorTotal = roundMoney(
        Math.max(saldoDevedor, Number(r.valor_total) || 0)
      );
      const totalPago = roundMoney(
        Math.max(0, r.total_pago !== undefined && r.total_pago !== null ? Number(r.total_pago) || 0 : valorTotal - saldoDevedor)
      );
      const dueDate = extractLocalISODate(
        typeof r.data_vencimento_fiado === 'string' ? r.data_vencimento_fiado : null
      ) || null;
      const dataRef =
        extractLocalISODate(
          (typeof r.data_entrega === 'string' && r.data_entrega) ||
            (typeof r.data_pedido === 'string' && r.data_pedido) ||
            (typeof r.created_at === 'string' && r.created_at) ||
            null
        ) || null;

      return {
        id: r.pedido_id ? String(r.pedido_id) : r.id ? String(r.id) : `fiado-${idx}`,
        clienteId: r.cliente_id ? String(r.cliente_id) : '',
        clienteNome: typeof r.cliente_nome === 'string' && r.cliente_nome.trim() ? r.cliente_nome.trim() : 'Cliente',
        telefone: typeof r.telefone === 'string' && r.telefone.trim() ? r.telefone.trim() : null,
        dataReferencia: dataRef,
        valorTotal,
        totalPago,
        saldoDevedor,
        dataVencimento: dueDate,
        obsCobranca: typeof r.obs_cobranca_fiado === 'string' && r.obs_cobranca_fiado.trim() ? r.obs_cobranca_fiado.trim() : null,
        situacao: normalizeSituacao(r.situacao_vencimento, saldoDevedor, dueDate, todayISO),
        statusPagamento: typeof r.status_pagamento === 'string' ? r.status_pagamento : null,
      };
    });
  }, [rows, todayISO]);

  // Group by cliente_id
  const clientGroups: FiadoClientGroup[] = useMemo(() => {
    const map = new Map<string, FiadoClientGroup>();

    for (const ord of parsedOrders) {
      const key = ord.clienteId || `nome:${ord.clienteNome.toLowerCase()}`;
      let group = map.get(key);
      if (!group) {
        group = {
          key,
          clienteId: ord.clienteId || null,
          clienteNome: ord.clienteNome,
          telefone: ord.telefone,
          orders: [],
          openOrders: [],
          valorTotal: 0,
          totalPago: 0,
          saldoDevedor: 0,
          pctPaid: 0,
          worstSituacao: 'quitado',
          nearestDueDate: null,
          primaryObs: null,
        };
        map.set(key, group);
      }
      if (!group.telefone && ord.telefone) group.telefone = ord.telefone;
      group.orders.push(ord);
      if (ord.saldoDevedor > 0.009) {
        group.openOrders.push(ord);
      }
      group.valorTotal = roundMoney(group.valorTotal + ord.valorTotal);
      group.totalPago = roundMoney(group.totalPago + ord.totalPago);
      group.saldoDevedor = roundMoney(group.saldoDevedor + ord.saldoDevedor);
    }

    const priority: Record<FiadoOrderView['situacao'], number> = {
      vencido: 1,
      vence_hoje: 2,
      no_prazo: 3,
      sem_data: 4,
      quitado: 5,
    };

    return Array.from(map.values())
      .map((g) => {
        g.orders.sort((a, b) => (a.dataReferencia || '').localeCompare(b.dataReferencia || ''));
        g.openOrders.sort((a, b) => (a.dataReferencia || '').localeCompare(b.dataReferencia || ''));
        g.pctPaid =
          g.valorTotal > 0
            ? Math.min(100, Math.round((g.totalPago / g.valorTotal) * 100))
            : g.saldoDevedor <= 0.009
              ? 100
              : 0;

        if (g.openOrders.length === 0) {
          g.worstSituacao = 'quitado';
        } else {
          let best = g.openOrders[0].situacao;
          let nearestDue: string | null = null;
          let obs: string | null = null;

          for (const o of g.openOrders) {
            if (priority[o.situacao] < priority[best]) {
              best = o.situacao;
            }
            if (o.dataVencimento && (!nearestDue || o.dataVencimento < nearestDue)) {
              nearestDue = o.dataVencimento;
            }
            if (!obs && o.obsCobranca) {
              obs = o.obsCobranca;
            }
          }

          g.worstSituacao = best;
          g.nearestDueDate = nearestDue;
          g.primaryObs = obs;
        }

        return g;
      })
      .sort((a, b) => {
        if (priority[a.worstSituacao] !== priority[b.worstSituacao]) {
          return priority[a.worstSituacao] - priority[b.worstSituacao];
        }
        if (b.saldoDevedor !== a.saldoDevedor) {
          return b.saldoDevedor - a.saldoDevedor;
        }
        return a.clienteNome.localeCompare(b.clienteNome, 'pt-BR');
      });
  }, [parsedOrders]);

  // KPI aggregations directly from vw_resumo_fiado
  const kpis = useMemo(() => {
    const openOrders = parsedOrders.filter((o) => o.saldoDevedor > 0.009);
    const totalAberto = roundMoney(openOrders.reduce((s, o) => s + o.saldoDevedor, 0));
    const clientesAberto = clientGroups.filter((g) => g.saldoDevedor > 0.009).length;

    const vencidosOrders = openOrders.filter((o) => o.situacao === 'vencido');
    const vencidosValor = roundMoney(vencidosOrders.reduce((s, o) => s + o.saldoDevedor, 0));

    const venceHojeOrders = openOrders.filter((o) => o.situacao === 'vence_hoje');
    const venceHojeValor = roundMoney(venceHojeOrders.reduce((s, o) => s + o.saldoDevedor, 0));

    const noPrazoOrders = openOrders.filter(
      (o) => o.situacao === 'no_prazo' || o.situacao === 'sem_data'
    );
    const noPrazoValor = roundMoney(noPrazoOrders.reduce((s, o) => s + o.saldoDevedor, 0));

    return {
      totalAberto,
      clientesAberto,
      vencidosValor,
      vencidosQtd: vencidosOrders.length,
      venceHojeValor,
      venceHojeQtd: venceHojeOrders.length,
      noPrazoValor,
      noPrazoQtd: noPrazoOrders.length,
    };
  }, [parsedOrders, clientGroups]);

  // Filter pill counts (clients)
  const filterCounts = useMemo(() => {
    let aberto = 0;
    let vencido = 0;
    let vence_hoje = 0;
    let no_prazo = 0;
    let quitado = 0;

    for (const g of clientGroups) {
      if (g.saldoDevedor > 0.009) {
        aberto += 1;
        if (g.openOrders.some((o) => o.situacao === 'vencido')) vencido += 1;
        if (g.openOrders.some((o) => o.situacao === 'vence_hoje')) vence_hoje += 1;
        if (
          g.openOrders.every(
            (o) => o.situacao === 'no_prazo' || o.situacao === 'sem_data'
          )
        ) {
          no_prazo += 1;
        }
      } else {
        quitado += 1;
      }
    }

    return { aberto, vencido, vence_hoje, no_prazo, quitado };
  }, [clientGroups]);

  const filteredGroups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = cleanPhoneDigits(search);

    return clientGroups.filter((g) => {
      if (filterTab === 'aberto' && g.saldoDevedor <= 0.009) return false;
      if (
        filterTab === 'vencido' &&
        (g.saldoDevedor <= 0.009 || !g.openOrders.some((o) => o.situacao === 'vencido'))
      ) {
        return false;
      }
      if (
        filterTab === 'vence_hoje' &&
        (g.saldoDevedor <= 0.009 || !g.openOrders.some((o) => o.situacao === 'vence_hoje'))
      ) {
        return false;
      }
      if (
        filterTab === 'no_prazo' &&
        (g.saldoDevedor <= 0.009 ||
          !g.openOrders.every(
            (o) => o.situacao === 'no_prazo' || o.situacao === 'sem_data'
          ))
      ) {
        return false;
      }
      if (filterTab === 'quitado' && g.saldoDevedor > 0.009) return false;

      if (q) {
        const nameMatch = g.clienteNome.toLowerCase().includes(q);
        const phoneDigits = cleanPhoneDigits(g.telefone);
        const phoneMatch = qDigits.length > 0 && phoneDigits.includes(qDigits);
        if (!nameMatch && !phoneMatch) return false;
      }

      return true;
    });
  }, [clientGroups, filterTab, search]);

  const activeDetailGroup = useMemo(() => {
    if (!detailClientKey) return null;
    return clientGroups.find((g) => g.key === detailClientKey) || null;
  }, [clientGroups, detailClientKey]);

  const openClientDetail = (key: string) => {
    setDetailClientKey(key);
  };

  // Prazo modal handlers
  const openDueModalForGroup = (group: FiadoClientGroup, singleOrder?: FiadoOrderView) => {
    const targetOrders = singleOrder ? [singleOrder] : group.openOrders;
    const pedidoIds = targetOrders.map((o) => o.id).filter((id) => !id.startsWith('fiado-'));
    if (pedidoIds.length === 0) {
      toast.error('Nenhum pedido aberto vinculado para definir prazo.');
      return;
    }

    setDueModalTarget({
      clienteNome: group.clienteNome,
      pedidoIds,
      orderLabel: singleOrder
        ? `Pedido #${singleOrder.id.slice(0, 8)}`
        : `${pedidoIds.length} ${pedidoIds.length === 1 ? 'pedido em aberto' : 'pedidos em aberto'}`,
      currentDate: singleOrder?.dataVencimento || group.nearestDueDate || '',
      currentObs: singleOrder?.obsCobranca || group.primaryObs || '',
    });
    setDueDateInput(singleOrder?.dataVencimento || group.nearestDueDate || '');
    setDueObsInput(singleOrder?.obsCobranca || group.primaryObs || '');
    setDueError(null);
  };

  const handleSaveDueDate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dueModalTarget) return;

    setSavingDue(true);
    setDueError(null);
    const res = await updateFiadoDueDateAndNote({
      pedidoIds: dueModalTarget.pedidoIds,
      dataVencimentoFiado: dueDateInput || null,
      obsCobrancaFiado: dueObsInput.trim() || null,
    });
    setSavingDue(false);

    if (!res.ok) {
      if (res.error) setDueError(res.error);
      return;
    }

    toast.success(
      dueDateInput
        ? `Prazo definido para ${formatarDataBR(dueDateInput)}`
        : 'Prazo de cobrança atualizado'
    );
    setDueModalTarget(null);
    await loadData();
    onDataChanged();
  };

  // Receber modal handlers
  const openPayModal = (group: FiadoClientGroup, specificOrder: FiadoOrderView | null = null) => {
    const baseBalance = specificOrder ? specificOrder.saldoDevedor : group.saldoDevedor;
    setPayTarget({ group, specificOrder });
    setPayAmount(baseBalance > 0 ? baseBalance.toFixed(2) : '');
    setPayMethod('Pix');
    setPayDate(getHojeServidorISO());
    setPayObs('');
    setPayError(null);
    setReceipt(null);
    submittingRef.current = false;
  };

  const handleConfirmPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payTarget || submittingRef.current) return;

    const { group, specificOrder } = payTarget;
    if (!group.clienteId) {
      toast.error('Cliente sem identificador válido para baixa.');
      return;
    }

    const numericVal = roundMoney(Number(String(payAmount).replace(',', '.')));
    if (!numericVal || numericVal <= 0) {
      toast.error('Informe um valor recebido maior que zero.');
      return;
    }

    submittingRef.current = true;
    setIsSubmitting(true);
    setPayError(null);

    try {
      const saldoAnteriorReal = specificOrder
        ? specificOrder.saldoDevedor
        : group.saldoDevedor;

      const res = await registrarPagamentoFiado(
        {
          clienteId: group.clienteId,
          pedidoId: specificOrder ? specificOrder.id : null,
          valor: numericVal,
          data: payDate || getHojeServidorISO(),
          formaPagamentoLabel: payMethod,
          observacao: payObs.trim() || null,
        },
        currentUser
      );

      if (!res.ok) {
        if (res.error) setPayError(res.error);
        return;
      }

      const valorAbatido = roundMoney(Math.min(saldoAnteriorReal, numericVal));
      const novoSaldo = Math.max(0, roundMoney(saldoAnteriorReal - numericVal));
      const quitados = res.data?.pedidosQuitados.length || 0;
      const parciais = res.data?.pedidosParciais.length || 0;

      setReceipt({
        clientKey: group.key,
        clienteNome: group.clienteNome,
        telefone: group.telefone,
        valorPago: numericVal,
        formaPagamento: payMethod,
        saldoAnterior: saldoAnteriorReal,
        valorAbatido,
        novoSaldo,
        dataHoraLabel: formatNowBR(),
        pedidosQuitadosCount: quitados,
        pedidosParciaisCount: parciais,
      });

      toast.success(`Pagamento de ${formatBRL(numericVal)} registrado (${payMethod})!`);
      await loadData();
      onDataChanged();
    } catch (err: any) {
      setPayError(extractSupabaseError(err, 'Erro ao registrar pagamento de fiado.'));
    } finally {
      submittingRef.current = false;
      setIsSubmitting(false);
    }
  };

  const renderStatusLabel = (group: FiadoClientGroup) => {
    if (group.worstSituacao === 'quitado') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          Quitado
        </span>
      );
    }
    if (group.worstSituacao === 'vencido') {
      const dm = formatDayMonth(group.nearestDueDate);
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-rose-600 dark:text-rose-400">
          <span className="w-1.5 h-1.5 rounded-full bg-rose-500" />
          {dm ? `Vencido em ${dm}` : 'Vencido'}
        </span>
      );
    }
    if (group.worstSituacao === 'vence_hoje') {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-amber-600 dark:text-amber-400">
          <span className="w-1.5 h-1.5 rounded-full bg-amber-500" />
          Vence Hoje
        </span>
      );
    }
    if (group.worstSituacao === 'no_prazo' && group.nearestDueDate) {
      return (
        <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
          <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
          Vence em {formatDayMonth(group.nearestDueDate)}
        </span>
      );
    }
    return (
      <span className="inline-flex items-center gap-1 text-[11px] font-medium text-muted">
        <span className="w-1.5 h-1.5 rounded-full bg-slate-400 dark:bg-slate-500" />
        Sem prazo definido
      </span>
    );
  };

  const renderOrderSituacaoText = (ord: FiadoOrderView) => {
    if (ord.situacao === 'quitado') {
      return <span className="text-emerald-600 dark:text-emerald-400 font-semibold">Quitado</span>;
    }
    if (ord.situacao === 'vencido') {
      return (
        <span className="text-rose-600 dark:text-rose-400 font-semibold">
          Vencido{ord.dataVencimento ? ` (${formatDayMonth(ord.dataVencimento)})` : ''}
        </span>
      );
    }
    if (ord.situacao === 'vence_hoje') {
      return <span className="text-amber-600 dark:text-amber-400 font-semibold">Vence hoje</span>;
    }
    if (ord.situacao === 'no_prazo' && ord.dataVencimento) {
      return (
        <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
          Vence {formatDayMonth(ord.dataVencimento)}
        </span>
      );
    }
    return <span className="text-muted">Sem prazo</span>;
  };

  const filterButtons: Array<{
    id: FiadoFilterTab;
    label: string;
    count: number;
    activeClass: string;
  }> = [
    {
      id: 'aberto',
      label: 'Todos em Aberto',
      count: filterCounts.aberto,
      activeClass: 'bg-indigo-600 text-white border-indigo-600 shadow-xs',
    },
    {
      id: 'vencido',
      label: 'Vencidos',
      count: filterCounts.vencido,
      activeClass: 'bg-rose-600 text-white border-rose-600 shadow-xs',
    },
    {
      id: 'vence_hoje',
      label: 'Vence Hoje',
      count: filterCounts.vence_hoje,
      activeClass: 'bg-amber-500 text-white border-amber-500 shadow-xs',
    },
    {
      id: 'no_prazo',
      label: 'No Prazo',
      count: filterCounts.no_prazo,
      activeClass: 'bg-emerald-600 text-white border-emerald-600 shadow-xs',
    },
    {
      id: 'quitado',
      label: 'Quitados',
      count: filterCounts.quitado,
      activeClass: 'bg-slate-700 dark:bg-slate-200 text-white dark:text-slate-900 border-slate-700 dark:border-slate-200 shadow-xs',
    },
  ];

  // Parse & filter Revenda / Fiado receipts and estornos from movimentacoes_financeiras
  const revendaReceipts: RevendaMovementView[] = useMemo(() => {
    const orderClientMap = new Map<string, string>();
    const orderPhoneMap = new Map<string, string>();
    const resellerPhoneByName = new Map<string, string>();
    const fiadoOrderIds = new Set<string>();

    for (const rc of resellerClients) {
      if (rc.telefone && rc.nome) {
        resellerPhoneByName.set(normalizeSimpleName(rc.nome), rc.telefone);
      }
    }

    for (const r of rows) {
      const pid = String(r.pedido_id || r.id || '').trim();
      if (pid) {
        fiadoOrderIds.add(pid);
        if (typeof r.cliente_nome === 'string' && r.cliente_nome.trim()) {
          orderClientMap.set(pid, r.cliente_nome.trim());
        }
        const rawPhone = r.cliente_telefone || r.telefone || null;
        if (rawPhone) {
          orderPhoneMap.set(pid, String(rawPhone).trim());
        }
      }
    }

    const normalizeText = (v: unknown) =>
      String(v || '')
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase();

    const looksLikeRevendaText = (row: Record<string, any>) => {
      const hay = `${normalizeText(row.descricao)} ${normalizeText(row.categoria)} ${normalizeText(row.observacao)}`;
      return (
        hay.includes('recebimento fiado') ||
        hay.includes('baixa fiado') ||
        hay.includes('fiado') ||
        hay.includes('revenda')
      );
    };

    const parsePaymentMethod = (row: Record<string, any>): string => {
      if (typeof row.forma_pagamento === 'string' && row.forma_pagamento.trim()) {
        return row.forma_pagamento.trim();
      }
      const hay = `${normalizeText(row.descricao)} ${normalizeText(row.observacao)}`;
      if (hay.includes('pix')) return 'Pix';
      if (hay.includes('dinheiro')) return 'Dinheiro';
      if (hay.includes('cartao') || hay.includes('credito') || hay.includes('debito')) {
        return 'Cartão';
      }
      if (hay.includes('transferencia')) return 'Transferência';
      return '—';
    };

    const parseClientName = (row: Record<string, any>, pedidoId: string | null): string => {
      if (pedidoId && orderClientMap.has(pedidoId)) {
        return orderClientMap.get(pedidoId)!;
      }
      if (typeof row.cliente_nome === 'string' && row.cliente_nome.trim()) {
        return row.cliente_nome.trim();
      }
      const desc = String(row.descricao || '');
      const match = desc.match(/(?:fiado|revenda)\s*[-:·•]\s*([^|(\n]+)/i);
      if (match?.[1]?.trim()) return match[1].trim();
      return 'Cliente';
    };

    // Pass 1: collect qualifying entrada/receita IDs
    const qualifyingIncomeIds = new Set<string>();
    for (const row of rawMovements) {
      const tipoRaw = normalizeText(row.tipo);
      if (tipoRaw !== 'entrada' && tipoRaw !== 'receita') continue;
      const pid = row.pedido_id ? String(row.pedido_id).trim() : null;
      if ((pid && fiadoOrderIds.has(pid)) || looksLikeRevendaText(row)) {
        if (row.id) qualifyingIncomeIds.add(String(row.id));
      }
    }

    // Pass 2: build normalized list including estornos
    const list: RevendaMovementView[] = [];
    for (const row of rawMovements) {
      const id = String(row.id || '');
      const tipoRaw = normalizeText(row.tipo);
      const isIncome = tipoRaw === 'entrada' || tipoRaw === 'receita';
      const isEstorno = tipoRaw === 'estorno';
      if (!isIncome && !isEstorno) continue;

      const pid = row.pedido_id ? String(row.pedido_id).trim() : null;
      const estornadoDeId = row.estornado_de_id ? String(row.estornado_de_id).trim() : null;

      const matches = isIncome
        ? qualifyingIncomeIds.has(id)
        : (estornadoDeId && qualifyingIncomeIds.has(estornadoDeId)) ||
          (pid && fiadoOrderIds.has(pid)) ||
          looksLikeRevendaText(row);

      if (!matches) continue;

      const dataISO =
        extractLocalISODate(row.data_movimentacao) ||
        extractLocalISODate(row.created_at) ||
        todayISO;

      const clienteNome = parseClientName(row, pid);
      const telefone =
        (pid && orderPhoneMap.get(pid)) ||
        (typeof row.cliente_telefone === 'string' && row.cliente_telefone.trim()) ||
        resellerPhoneByName.get(normalizeSimpleName(clienteNome)) ||
        null;

      list.push({
        id,
        dataISO,
        tipo: isEstorno ? 'estorno' : 'entrada',
        clienteNome,
        telefone,
        pedidoId: pid,
        formaPagamento: parsePaymentMethod(row),
        descricao:
          String(row.descricao || '').trim() ||
          (isEstorno ? 'Estorno de recebimento' : 'Recebimento Revenda / Fiado'),
        valor: roundMoney(Math.abs(Number(row.valor) || 0)),
        createdAt: String(row.created_at || ''),
      });
    }

    return list.sort((a, b) => {
      if (a.dataISO !== b.dataISO) return b.dataISO.localeCompare(a.dataISO);
      return b.createdAt.localeCompare(a.createdAt);
    });
  }, [rawMovements, rows, resellerClients, todayISO]);

  // Index client groups by orderId and normalized name for instant lookup
  const groupLookup = useMemo(() => {
    const byOrderId = new Map<string, FiadoClientGroup>();
    const byName = new Map<string, FiadoClientGroup>();
    for (const g of clientGroups) {
      byName.set(normalizeSimpleName(g.clienteNome), g);
      for (const ord of g.orders) {
        if (ord.id) byOrderId.set(ord.id, g);
      }
    }
    return { byOrderId, byName };
  }, [clientGroups]);

  const findGroupForMovement = useCallback(
    (m: RevendaMovementView): FiadoClientGroup | null => {
      if (m.pedidoId && groupLookup.byOrderId.has(m.pedidoId)) {
        return groupLookup.byOrderId.get(m.pedidoId)!;
      }
      const normName = normalizeSimpleName(m.clienteNome);
      if (normName && groupLookup.byName.has(normName)) {
        return groupLookup.byName.get(normName)!;
      }
      return null;
    },
    [groupLookup]
  );

  // Payment history mapped per client group key
  const groupPaymentsMap = useMemo(() => {
    const map = new Map<string, RevendaMovementView[]>();
    for (const m of revendaReceipts) {
      const grp = findGroupForMovement(m);
      if (!grp) continue;
      const arr = map.get(grp.key) || [];
      arr.push(m);
      map.set(grp.key, arr);
    }
    return map;
  }, [revendaReceipts, findGroupForMovement]);

  const getPaymentsForGroup = useCallback(
    (group: FiadoClientGroup): RevendaMovementView[] => {
      return groupPaymentsMap.get(group.key) || [];
    },
    [groupPaymentsMap]
  );

  // Valores Recebidos KPI card (Dia | Semana | Mês in America/Sao_Paulo)
  const receivedKpi = useMemo(() => {
    const range = getPeriodRangeSP(receivedPeriod);
    let totalEntradas = 0;
    let totalEstornos = 0;
    let qtdPagamentos = 0;
    let qtdEstornos = 0;

    for (const m of revendaReceipts) {
      if (m.dataISO < range.start || m.dataISO > range.end) continue;
      if (m.tipo === 'entrada') {
        totalEntradas += m.valor;
        qtdPagamentos += 1;
      } else {
        totalEstornos += m.valor;
        qtdEstornos += 1;
      }
    }

    return {
      totalLiquido: roundMoney(totalEntradas - totalEstornos),
      totalEntradas: roundMoney(totalEntradas),
      totalEstornos: roundMoney(totalEstornos),
      qtdPagamentos,
      qtdEstornos,
      label: range.label,
    };
  }, [revendaReceipts, receivedPeriod]);

  // Filtered rows for sub-tab 2: Tabela de Recebimentos
  const filteredReceipts = useMemo(() => {
    const q = receiptsSearch.trim().toLowerCase();
    const range =
      receiptsPeriod === 'tudo' ? null : getPeriodRangeSP(receiptsPeriod);

    return revendaReceipts.filter((m) => {
      if (range && (m.dataISO < range.start || m.dataISO > range.end)) {
        return false;
      }
      if (!q) return true;
      const hay = `${m.clienteNome} ${m.descricao} ${m.pedidoId || ''} ${m.formaPagamento}`.toLowerCase();
      return hay.includes(q);
    });
  }, [revendaReceipts, receiptsPeriod, receiptsSearch]);

  const filteredReceiptsTotals = useMemo(() => {
    let entradas = 0;
    let estornos = 0;
    let qtdPagamentos = 0;
    let qtdEstornos = 0;
    for (const m of filteredReceipts) {
      if (m.tipo === 'entrada') {
        entradas += m.valor;
        qtdPagamentos += 1;
      } else {
        estornos += m.valor;
        qtdEstornos += 1;
      }
    }
    return {
      liquido: roundMoney(entradas - estornos),
      entradas: roundMoney(entradas),
      estornos: roundMoney(estornos),
      qtdPagamentos,
      qtdEstornos,
    };
  }, [filteredReceipts]);

  // Dedicated Full-Screen KPI View data & handlers
  const openKpiScreen = (screen: KpiScreenId) => {
    setKpiSearch('');
    if (screen === 'recebidos') {
      setKpiReceiptsPeriod(receivedPeriod);
    }
    setActiveKpiScreen(screen);
  };

  const kpiFilteredReceipts = useMemo(() => {
    if (activeKpiScreen !== 'recebidos') return [];
    const q = kpiSearch.trim().toLowerCase();
    const range =
      kpiReceiptsPeriod === 'tudo' ? null : getPeriodRangeSP(kpiReceiptsPeriod);

    return revendaReceipts.filter((m) => {
      if (range && (m.dataISO < range.start || m.dataISO > range.end)) {
        return false;
      }
      if (!q) return true;
      const hay = `${m.clienteNome} ${m.descricao} ${m.pedidoId || ''} ${m.formaPagamento}`.toLowerCase();
      return hay.includes(q);
    });
  }, [activeKpiScreen, revendaReceipts, kpiReceiptsPeriod, kpiSearch]);

  const kpiReceiptsTotals = useMemo(() => {
    let entradas = 0;
    let estornos = 0;
    let qtdPagamentos = 0;
    let qtdEstornos = 0;
    for (const m of kpiFilteredReceipts) {
      if (m.tipo === 'entrada') {
        entradas += m.valor;
        qtdPagamentos += 1;
      } else {
        estornos += m.valor;
        qtdEstornos += 1;
      }
    }
    return {
      liquido: roundMoney(entradas - estornos),
      entradas: roundMoney(entradas),
      estornos: roundMoney(estornos),
      qtdPagamentos,
      qtdEstornos,
    };
  }, [kpiFilteredReceipts]);

  const kpiFilteredGroups = useMemo(() => {
    if (!activeKpiScreen || activeKpiScreen === 'recebidos') return [];
    const q = kpiSearch.trim().toLowerCase();
    const qDigits = cleanPhoneDigits(kpiSearch);

    return clientGroups.filter((g) => {
      if (g.saldoDevedor <= 0.009) return false;
      if (
        activeKpiScreen === 'vencidos' &&
        !g.openOrders.some((o) => o.situacao === 'vencido')
      ) {
        return false;
      }
      if (
        activeKpiScreen === 'vence_hoje' &&
        !g.openOrders.some((o) => o.situacao === 'vence_hoje')
      ) {
        return false;
      }
      if (
        activeKpiScreen === 'no_prazo' &&
        !g.openOrders.every(
          (o) => o.situacao === 'no_prazo' || o.situacao === 'sem_data'
        )
      ) {
        return false;
      }

      if (q) {
        const nameMatch = g.clienteNome.toLowerCase().includes(q);
        const phoneDigits = cleanPhoneDigits(g.telefone);
        const phoneMatch = qDigits.length > 0 && phoneDigits.includes(qDigits);
        if (!nameMatch && !phoneMatch) return false;
      }

      return true;
    });
  }, [activeKpiScreen, clientGroups, kpiSearch]);

  const renderClientCard = (group: FiadoClientGroup) => {
    const hasDebt = group.saldoDevedor > 0.009;
    const payments = getPaymentsForGroup(group);
    const chargeMessage = hasDebt ? buildChargeMessage(group, payments) : '';
    const waChargeUrl = hasDebt ? buildWhatsAppUrl(group.telefone, chargeMessage) : null;
    const receiptMessage =
      group.totalPago > 0 ? buildClientGroupReceiptMessage(group, payments) : '';
    const waReceiptUrl =
      group.totalPago > 0 ? buildWhatsAppUrl(group.telefone, receiptMessage) : null;
    const summaryTextToCopy = hasDebt ? chargeMessage : receiptMessage;

    const avatarTone =
      group.worstSituacao === 'vencido'
        ? 'bg-rose-100 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300'
        : group.worstSituacao === 'vence_hoje'
          ? 'bg-amber-100 text-amber-700 dark:bg-amber-950/60 dark:text-amber-300'
          : group.worstSituacao === 'quitado'
            ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300'
            : 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300';

    const cardBorder =
      group.worstSituacao === 'vencido'
        ? 'border-rose-300/80 dark:border-rose-900/70'
        : group.worstSituacao === 'vence_hoje'
          ? 'border-amber-300/80 dark:border-amber-900/70'
          : group.worstSituacao === 'quitado'
            ? 'border-emerald-200/80 dark:border-emerald-900/60'
            : 'border-border';

    return (
      <div
        key={group.key}
        ref={(el) => {
          if (el) cardRefs.current.set(group.key, el);
          else cardRefs.current.delete(group.key);
        }}
        onClick={() => openClientDetail(group.key)}
        className={`rounded-2xl bg-surface border ${cardBorder} hover:border-primary/50 shadow-sm transition-all cursor-pointer`}
      >
        <div className="p-4 space-y-3">
          {/* Card Header */}
          <div className="flex items-start justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div
                className={`w-10 h-10 rounded-full flex items-center justify-center text-xs font-extrabold shrink-0 ${avatarTone}`}
              >
                {getInitials(group.clienteNome)}
              </div>
              <div className="min-w-0">
                <p className="font-display text-sm font-bold text-ink truncate">
                  {group.clienteNome}
                </p>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted">
                  {group.telefone && (
                    <span className="tabular-nums">{formatPhoneBR(group.telefone)}</span>
                  )}
                  {group.telefone && <span aria-hidden="true">·</span>}
                  {renderStatusLabel(group)}
                </div>
              </div>
            </div>

            <div className="text-right shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-wide text-muted">
                {hasDebt ? 'Em Aberto' : 'Situação'}
              </p>
              <p
                className={`font-mono-num text-base font-extrabold ${
                  !hasDebt
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : group.worstSituacao === 'vencido'
                      ? 'text-rose-600 dark:text-rose-400'
                      : group.worstSituacao === 'vence_hoje'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-indigo-700 dark:text-indigo-300'
                }`}
              >
                {hasDebt ? formatBRL(group.saldoDevedor) : 'Quitado'}
              </p>
            </div>
          </div>

          {/* Simple Accumulated Financial Summary (No Percentages) */}
          <div className="rounded-xl bg-surface-2/70 border border-border/80 px-3 py-2.5 space-y-1.5 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted">Saldo Anterior / Inicial:</span>
              <strong className="font-mono-num text-ink font-semibold">
                {formatBRL(group.valorTotal)}
              </strong>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-muted">Total Já Pago:</span>
              <strong className="font-mono-num text-emerald-600 dark:text-emerald-400 font-semibold">
                {formatBRL(group.totalPago)}
              </strong>
            </div>
            <div className="pt-1.5 border-t border-border/80 flex items-center justify-between gap-2">
              <span className="font-bold text-ink">Resta Pagar (Saldo Atual):</span>
              <strong
                className={`font-mono-num text-sm font-extrabold ${
                  !hasDebt
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : group.worstSituacao === 'vencido'
                      ? 'text-rose-600 dark:text-rose-400'
                      : group.worstSituacao === 'vence_hoje'
                        ? 'text-amber-600 dark:text-amber-400'
                        : 'text-indigo-700 dark:text-indigo-300'
                }`}
              >
                {hasDebt ? formatBRL(group.saldoDevedor) : 'R$ 0,00'}
              </strong>
            </div>
            {group.primaryObs && (
              <p className="pt-1 text-[11px] text-muted italic truncate">
                Obs: {group.primaryObs}
              </p>
            )}
          </div>

          {/* Action Buttons */}
          <div
            className="flex flex-wrap items-center gap-2 pt-1"
            onClick={(e) => e.stopPropagation()}
          >
            {hasDebt && canOperate && (
              <button
                type="button"
                onClick={() => openPayModal(group, null)}
                className="h-10 px-3.5 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs hover:opacity-95 active:scale-[0.99] cursor-pointer flex-1 sm:flex-none min-w-[110px]"
              >
                <DollarSign className="w-4 h-4 shrink-0" />
                <span>Receber</span>
              </button>
            )}

            {hasDebt && waChargeUrl ? (
              <a
                href={waChargeUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors flex-1 sm:flex-none min-w-[155px]"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>📲 Enviar no WhatsApp</span>
              </a>
            ) : !hasDebt && waReceiptUrl ? (
              <a
                href={waReceiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors flex-1 sm:flex-none min-w-[155px]"
              >
                <MessageCircle className="w-4 h-4 shrink-0" />
                <span>📲 Enviar no WhatsApp</span>
              </a>
            ) : null}

            {summaryTextToCopy && (
              <button
                type="button"
                onClick={() => {
                  void navigator.clipboard?.writeText(summaryTextToCopy);
                  toast.success('Resumo detalhado copiado!');
                }}
                className="h-10 px-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
              >
                <Copy className="w-3.5 h-3.5 shrink-0" />
                <span>Copiar Resumo</span>
              </button>
            )}

            {hasDebt && canOperate && (
              <button
                type="button"
                onClick={() => openDueModalForGroup(group)}
                className={`h-10 px-3 rounded-xl border text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors ${
                  group.nearestDueDate
                    ? 'bg-surface-2 hover:bg-border/60 border-border text-ink'
                    : 'bg-indigo-50 dark:bg-indigo-950/40 hover:bg-indigo-100 dark:hover:bg-indigo-950/60 border-indigo-200 dark:border-indigo-800/60 text-indigo-700 dark:text-indigo-300'
                }`}
              >
                <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                <span>{group.nearestDueDate ? 'Prazo' : 'Definir Prazo'}</span>
              </button>
            )}

            {hasDebt && waReceiptUrl && (
              <a
                href={waReceiptUrl}
                target="_blank"
                rel="noopener noreferrer"
                title="Enviar comprovante no WhatsApp"
                className="h-10 px-3 rounded-xl bg-surface-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 border border-border text-muted hover:text-emerald-700 dark:hover:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                <Receipt className="w-3.5 h-3.5 shrink-0" />
                <span>Comprovante</span>
              </a>
            )}

            <button
              type="button"
              onClick={() => openClientDetail(group.key)}
              className="h-10 px-3 rounded-xl text-xs font-semibold text-primary hover:bg-primary-soft inline-flex items-center gap-1 cursor-pointer ml-auto transition-colors"
            >
              <span>Ver pedidos ({group.orders.length})</span>
              <ChevronRight className="w-4 h-4 shrink-0" />
            </button>
          </div>
        </div>
      </div>
    );
  };

  const renderReceiptsSection = (
    list: RevendaMovementView[],
    totals: {
      liquido: number;
      entradas: number;
      estornos: number;
      qtdPagamentos: number;
      qtdEstornos: number;
    },
    periodValue: ReceiptsTablePeriod,
    onPeriodChange: (p: ReceiptsTablePeriod) => void,
    searchValue: string,
    onSearchChange: (s: string) => void
  ) => (
    <div className="space-y-3">
      {/* Quick Filters + Search */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-2">
        <div className="relative flex-1 min-w-0">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchValue}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder="Buscar cliente, descrição ou #ID do pedido..."
            className="w-full h-10 pl-10 pr-9 rounded-xl bg-surface border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
          />
          {searchValue && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Limpar busca"
              className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted hover:text-ink cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          )}
        </div>

        <div className="inline-flex p-1 rounded-xl bg-surface-2 border border-border shrink-0 overflow-x-auto max-w-full">
          {(
            [
              { id: 'dia', label: 'Dia' },
              { id: 'semana', label: 'Semana' },
              { id: 'mes', label: 'Mês' },
              { id: 'tudo', label: 'Tudo' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onPeriodChange(opt.id)}
              className={`h-8 px-3 rounded-lg text-xs font-bold whitespace-nowrap cursor-pointer transition-colors ${
                periodValue === opt.id
                  ? 'gema-gradient text-white shadow-xs'
                  : 'text-muted hover:text-ink'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
        <div className="px-4 py-3 rounded-2xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60">
          <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-300 flex items-center gap-1.5">
            <ArrowDownLeft className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
            Total Líquido Recebido
          </p>
          <strong className="font-mono-num text-lg font-extrabold text-emerald-700 dark:text-emerald-300 block mt-0.5">
            {formatBRL(totals.liquido)}
          </strong>
        </div>
        <div className="px-4 py-3 rounded-2xl bg-surface border border-border">
          <p className="text-[11px] font-semibold text-muted">
            Entradas ({totals.qtdPagamentos})
          </p>
          <strong className="font-mono-num text-lg font-extrabold text-ink block mt-0.5">
            {formatBRL(totals.entradas)}
          </strong>
        </div>
        <div className="px-4 py-3 rounded-2xl bg-surface border border-border">
          <p className="text-[11px] font-semibold text-muted">
            Estornos ({totals.qtdEstornos})
          </p>
          <strong className={`font-mono-num text-lg font-extrabold block mt-0.5 ${totals.estornos > 0 ? 'text-rose-600 dark:text-rose-400' : 'text-muted'}`}>
            {totals.estornos > 0 ? `-${formatBRL(totals.estornos)}` : 'R$ 0,00'}
          </strong>
        </div>
      </div>

      {/* Table / Responsive List */}
      <div className="rounded-2xl bg-surface border border-border overflow-hidden shadow-xs">
        {loading ? (
          <div className="p-4 space-y-2">
            {[1, 2, 3].map((i) => (
              <SkeletonBlock key={i} className="h-12 w-full rounded-xl" />
            ))}
          </div>
        ) : list.length === 0 ? (
          <div className="p-6">
            <EmptyState
              icon={<Receipt className="w-5 h-5" />}
              title="Nenhum recebimento neste período"
              description="Pagamentos de revenda/fiado e estornos aparecem aqui automaticamente em tempo real."
            />
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-surface-2/80 border-b border-border text-[11px] font-bold uppercase tracking-wide text-muted">
                    <th className="py-2.5 px-4">Data</th>
                    <th className="py-2.5 px-3">Cliente</th>
                    <th className="py-2.5 px-3">Pedido</th>
                    <th className="py-2.5 px-3">Forma</th>
                    <th className="py-2.5 px-3">Descrição</th>
                    <th className="py-2.5 px-3 text-right">Valor</th>
                    <th className="py-2.5 px-4 text-right">WhatsApp</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border text-xs">
                  {list.map((m) => {
                    const isEstorno = m.tipo === 'estorno';
                    const matchedGroup = findGroupForMovement(m);
                    const grpPayments = matchedGroup ? getPaymentsForGroup(matchedGroup) : [m];
                    const msg = buildMovementReceiptMessage(m, matchedGroup, grpPayments);
                    const phone = m.telefone || matchedGroup?.telefone || null;
                    const waUrl = buildWhatsAppUrl(phone, msg);

                    return (
                      <tr
                        key={m.id}
                        className={`hover:bg-surface-2/40 transition-colors ${
                          isEstorno ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                        }`}
                      >
                        <td className="py-3 px-4 font-mono-num text-muted whitespace-nowrap">
                          {formatarDataBR(m.dataISO)}
                        </td>
                        <td className="py-3 px-3 font-bold text-ink whitespace-nowrap">
                          {matchedGroup ? (
                            <button
                              type="button"
                              onClick={() => openClientDetail(matchedGroup.key)}
                              className="hover:text-primary hover:underline cursor-pointer text-left"
                            >
                              {m.clienteNome}
                            </button>
                          ) : (
                            m.clienteNome
                          )}
                        </td>
                        <td className="py-3 px-3 font-mono-num text-muted whitespace-nowrap">
                          {m.pedidoId ? `#${m.pedidoId.slice(0, 8)}` : '—'}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="px-2 py-0.5 rounded-md bg-surface-2 border border-border text-[11px] font-semibold text-ink">
                            {m.formaPagamento}
                          </span>
                        </td>
                        <td className="py-3 px-3 text-muted max-w-[240px] truncate">
                          {isEstorno && (
                            <span className="inline-flex items-center gap-1 mr-1.5 px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                              <RotateCcw className="w-3 h-3" />
                              Estorno
                            </span>
                          )}
                          {m.descricao}
                        </td>
                        <td
                          className={`py-3 px-3 text-right font-mono-num text-sm font-extrabold whitespace-nowrap ${
                            isEstorno
                              ? 'text-rose-600 dark:text-rose-400'
                              : 'text-emerald-600 dark:text-emerald-400'
                          }`}
                        >
                          {isEstorno ? `-${formatBRL(m.valor)}` : `+${formatBRL(m.valor)}`}
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1.5">
                            {waUrl ? (
                              <a
                                href={waUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                                title="Enviar Comprovante no WhatsApp"
                              >
                                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                <span>Enviar Comprovante no WhatsApp</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(msg);
                                  toast.success('Comprovante copiado (cliente sem telefone)');
                                }}
                                className="h-8 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5 shrink-0" />
                                <span>Copiar Resumo</span>
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Stacked Cards */}
            <ul className="md:hidden divide-y divide-border">
              {list.map((m) => {
                const isEstorno = m.tipo === 'estorno';
                const matchedGroup = findGroupForMovement(m);
                const grpPayments = matchedGroup ? getPaymentsForGroup(matchedGroup) : [m];
                const msg = buildMovementReceiptMessage(m, matchedGroup, grpPayments);
                const phone = m.telefone || matchedGroup?.telefone || null;
                const waUrl = buildWhatsAppUrl(phone, msg);

                return (
                  <li
                    key={m.id}
                    className={`p-3.5 space-y-2 ${
                      isEstorno ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-ink truncate">
                          {matchedGroup ? (
                            <button
                              type="button"
                              onClick={() => openClientDetail(matchedGroup.key)}
                              className="hover:text-primary hover:underline cursor-pointer text-left"
                            >
                              {m.clienteNome}
                            </button>
                          ) : (
                            m.clienteNome
                          )}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-[11px] text-muted font-mono-num">
                          <span>{formatarDataBR(m.dataISO)}</span>
                          {m.pedidoId && (
                            <>
                              <span>·</span>
                              <span>#{m.pedidoId.slice(0, 8)}</span>
                            </>
                          )}
                          <span>·</span>
                          <span>{m.formaPagamento}</span>
                        </div>
                      </div>
                      <strong
                        className={`font-mono-num text-sm font-extrabold shrink-0 ${
                          isEstorno
                            ? 'text-rose-600 dark:text-rose-400'
                            : 'text-emerald-600 dark:text-emerald-400'
                        }`}
                      >
                        {isEstorno ? `-${formatBRL(m.valor)}` : `+${formatBRL(m.valor)}`}
                      </strong>
                    </div>
                    <p className="text-xs text-muted truncate">
                      {isEstorno && (
                        <span className="text-rose-600 dark:text-rose-400 font-bold mr-1">
                          [Estorno]
                        </span>
                      )}
                      {m.descricao}
                    </p>
                    <div className="flex flex-wrap items-center gap-2 pt-0.5">
                      {waUrl ? (
                        <a
                          href={waUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 flex-1 transition-colors"
                        >
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>Enviar Comprovante no WhatsApp</span>
                        </a>
                      ) : null}
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(msg);
                          toast.success('Resumo copiado!');
                        }}
                        className={`h-9 px-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                          waUrl ? '' : 'flex-1'
                        }`}
                      >
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>Copiar Resumo</span>
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>

            {/* Footer Total */}
            <div className="px-4 py-3 bg-surface-2/70 border-t border-border flex items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-muted">
                Total Recebido ({list.length} lançamentos)
              </span>
              <strong className="font-mono-num text-sm font-extrabold text-emerald-700 dark:text-emerald-300">
                {formatBRL(totals.liquido)}
              </strong>
            </div>
          </>
        )}
      </div>
    </div>
  );

  // Consolidated Wallets list for "Carteiras Revenda →" modal
  const walletClientsList = useMemo(() => {
    const map = new Map<
      string,
      {
        key: string;
        nome: string;
        telefone: string | null;
        totalComprado: number;
        totalPago: number;
        saldoAberto: number;
        ordersCount: number;
      }
    >();

    for (const g of clientGroups) {
      const k = g.clienteId || g.clienteNome.trim().toLowerCase();
      map.set(k, {
        key: k,
        nome: g.clienteNome,
        telefone: g.telefone,
        totalComprado: g.valorTotal,
        totalPago: g.totalPago,
        saldoAberto: g.saldoDevedor,
        ordersCount: g.orders.length,
      });
    }

    for (const rc of resellerClients) {
      const byId = map.get(rc.id);
      if (byId) {
        if (!byId.telefone && rc.telefone) byId.telefone = rc.telefone;
        continue;
      }
      const byName = map.get(rc.nome.trim().toLowerCase());
      if (byName) continue;
      map.set(rc.id, {
        key: rc.id,
        nome: rc.nome,
        telefone: rc.telefone,
        totalComprado: rc.saldoDevedor,
        totalPago: 0,
        saldoAberto: rc.saldoDevedor,
        ordersCount: 0,
      });
    }

    const q = walletsSearch.trim().toLowerCase();
    return Array.from(map.values())
      .filter((item) => {
        if (!q) return true;
        return (
          item.nome.toLowerCase().includes(q) ||
          (item.telefone || '').includes(q)
        );
      })
      .sort((a, b) => {
        if (b.saldoAberto !== a.saldoAberto) return b.saldoAberto - a.saldoAberto;
        return a.nome.localeCompare(b.nome, 'pt-BR');
      });
  }, [clientGroups, resellerClients, walletsSearch]);

  const payBaseAmount = payTarget
    ? payTarget.specificOrder
      ? payTarget.specificOrder.saldoDevedor
      : payTarget.group.saldoDevedor
    : 0;

  return (
    <div className="space-y-4">
      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* Top Header */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <h2 className="font-display text-base font-bold text-ink">
            Revenda &amp; Saldo Pendente
          </h2>
          <p className="text-xs text-muted">
            Valores recebidos, saldos em aberto e cobrança em tempo real
          </p>
        </div>
        <Button
          size="sm"
          variant="outline"
          onClick={() => setWalletsModalOpen(true)}
          className="shrink-0"
        >
          Carteiras Revenda →
        </Button>
      </div>

      {/* 5-Card Dashboard (Card 1: Valores Recebidos with inline Dia/Semana/Mês filter) */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-5 gap-2.5">
        {/* Card 1: Valores Recebidos (destaque verde + filtro próprio → abre tela cheia) */}
        <div
          role="button"
          tabIndex={0}
          onClick={() => openKpiScreen('recebidos')}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              openKpiScreen('recebidos');
            }
          }}
          className="sm:col-span-2 xl:col-span-1 p-3.5 rounded-2xl bg-emerald-600 dark:bg-emerald-700 hover:bg-emerald-700 dark:hover:bg-emerald-600 text-white shadow-sm flex flex-col justify-between gap-2 min-w-0 cursor-pointer transition-colors"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-bold uppercase tracking-wide text-white/90 truncate">
              Valores Recebidos
            </span>
            <div
              className="inline-flex p-0.5 rounded-lg bg-black/15 shrink-0"
              onClick={(e) => e.stopPropagation()}
            >
              {(
                [
                  { id: 'dia', label: 'Dia' },
                  { id: 'semana', label: 'Sem' },
                  { id: 'mes', label: 'Mês' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setReceivedPeriod(opt.id)}
                  className={`h-5 px-1.5 rounded text-[10px] font-bold cursor-pointer transition-colors ${
                    receivedPeriod === opt.id
                      ? 'bg-white text-emerald-700 shadow-xs'
                      : 'text-white/85 hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          </div>

          <div className="text-left min-w-0">
            <p className="font-mono-num text-xl font-extrabold tracking-tight truncate">
              {formatBRL(receivedKpi.totalLiquido)}
            </p>
            <p className="text-[10px] text-white/85 mt-0.5 truncate flex items-center justify-between gap-1">
              <span>
                {receivedKpi.qtdPagamentos}{' '}
                {receivedKpi.qtdPagamentos === 1 ? 'pagamento' : 'pagamentos'}
                {receivedKpi.qtdEstornos > 0
                  ? ` · ${receivedKpi.qtdEstornos} estorno(s)`
                  : ''}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-80" />
            </p>
          </div>
        </div>

        {/* Card 2: Total em Aberto → abre tela cheia */}
        <button
          type="button"
          onClick={() => openKpiScreen('aberto')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-indigo-200/80 dark:border-indigo-900/60 hover:border-indigo-400 shadow-sm transition-colors cursor-pointer flex flex-col justify-between gap-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 truncate">
              Total em Aberto
            </span>
            <Wallet className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          </div>
          <div>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-indigo-700 dark:text-indigo-300 truncate">
              {formatBRL(kpis.totalAberto)}
            </p>
            <p className="text-[11px] text-muted truncate flex items-center justify-between gap-1">
              <span>
                {kpis.clientesAberto} {kpis.clientesAberto === 1 ? 'cliente' : 'clientes'}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </p>
          </div>
        </button>

        {/* Card 3: Vencidos → abre tela cheia */}
        <button
          type="button"
          onClick={() => openKpiScreen('vencidos')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-rose-200/80 dark:border-rose-900/60 hover:border-rose-400 shadow-sm transition-colors cursor-pointer flex flex-col justify-between gap-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 truncate">
              Vencidos
            </span>
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          </div>
          <div>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-rose-600 dark:text-rose-400 truncate">
              {formatBRL(kpis.vencidosValor)}
            </p>
            <p className="text-[11px] text-muted truncate flex items-center justify-between gap-1">
              <span>
                {kpis.vencidosQtd} {kpis.vencidosQtd === 1 ? 'pedido' : 'pedidos'}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </p>
          </div>
        </button>

        {/* Card 4: Vencem Hoje → abre tela cheia */}
        <button
          type="button"
          onClick={() => openKpiScreen('vence_hoje')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-amber-200/80 dark:border-amber-900/60 hover:border-amber-400 shadow-sm transition-colors cursor-pointer flex flex-col justify-between gap-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate">
              Vencem Hoje
            </span>
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <div>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400 truncate">
              {formatBRL(kpis.venceHojeValor)}
            </p>
            <p className="text-[11px] text-muted truncate flex items-center justify-between gap-1">
              <span>
                {kpis.venceHojeQtd} {kpis.venceHojeQtd === 1 ? 'pedido' : 'pedidos'}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </p>
          </div>
        </button>

        {/* Card 5: No Prazo / Sem Data → abre tela cheia */}
        <button
          type="button"
          onClick={() => openKpiScreen('no_prazo')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-emerald-200/80 dark:border-emerald-900/60 hover:border-emerald-400 shadow-sm transition-colors cursor-pointer flex flex-col justify-between gap-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 truncate">
              No Prazo / Sem Data
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <div>
            <p className="font-mono-num text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400 truncate">
              {formatBRL(kpis.noPrazoValor)}
            </p>
            <p className="text-[11px] text-muted truncate flex items-center justify-between gap-1">
              <span>
                {kpis.noPrazoQtd} {kpis.noPrazoQtd === 1 ? 'pedido' : 'pedidos'}
              </span>
              <ChevronRight className="w-3.5 h-3.5 shrink-0 opacity-60" />
            </p>
          </div>
        </button>
      </div>

      {/* 2 Clean Sub-Tabs */}
      <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 no-scrollbar">
        <button
          type="button"
          onClick={() => setSubTab('pendentes')}
          className={`h-9 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
            subTab === 'pendentes'
              ? 'gema-gradient text-white border-transparent shadow-xs'
              : 'bg-surface border-border text-muted hover:text-ink'
          }`}
        >
          <Users className="w-3.5 h-3.5 shrink-0" />
          <span>Saldos Pendentes (Clientes)</span>
          <span
            className={`px-1.5 rounded text-[10px] font-mono-num ${
              subTab === 'pendentes'
                ? 'bg-white/20 text-white'
                : 'bg-surface-2 text-ink'
            }`}
          >
            {kpis.clientesAberto}
          </span>
        </button>

        <button
          type="button"
          onClick={() => setSubTab('recebimentos')}
          className={`h-9 px-3.5 rounded-xl border text-xs font-bold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer transition-all ${
            subTab === 'recebimentos'
              ? 'gema-gradient text-white border-transparent shadow-xs'
              : 'bg-surface border-border text-muted hover:text-ink'
          }`}
        >
          <Receipt className="w-3.5 h-3.5 shrink-0" />
          <span>Tabela de Recebimentos</span>
          <span
            className={`px-1.5 rounded text-[10px] font-mono-num ${
              subTab === 'recebimentos'
                ? 'bg-white/20 text-white'
                : 'bg-surface-2 text-ink'
            }`}
          >
            {revendaReceipts.length}
          </span>
        </button>
      </div>

      {/* SUB-TAB 1: SALDOS PENDENTES (CLIENTES) */}
      {subTab === 'pendentes' && (
        <div className="space-y-4">
          {/* Search + Quick Filters */}
          <div className="space-y-2.5">
            <div className="relative">
              <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Buscar cliente por nome ou telefone..."
                className="w-full h-11 pl-10 pr-9 rounded-2xl bg-surface border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary shadow-xs"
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

            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 -mx-1 px-1">
              {filterButtons.map((btn) => {
                const active = filterTab === btn.id;
                return (
                  <button
                    key={btn.id}
                    type="button"
                    onClick={() => setFilterTab(btn.id)}
                    className={`h-9 px-3 rounded-xl border text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                      active
                        ? btn.activeClass
                        : 'bg-surface border-border text-ink hover:border-primary/40'
                    }`}
                  >
                    <span>{btn.label}</span>
                    <span
                      className={`font-mono-num text-[11px] font-bold ${
                        active ? 'opacity-90' : 'text-muted'
                      }`}
                    >
                      {btn.count}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Client Cards List */}
          {loading ? (
            <div className="space-y-3">
              {[1, 2, 3].map((i) => (
                <SkeletonBlock key={i} className="h-36 w-full rounded-2xl" />
              ))}
            </div>
          ) : filteredGroups.length === 0 ? (
            <div className="p-6 rounded-2xl bg-surface border border-border">
              <EmptyState
                icon={<Wallet className="w-5 h-5" />}
                title={
                  search
                    ? 'Nenhum cliente encontrado para essa busca'
                    : filterTab === 'quitado'
                      ? 'Nenhum saldo quitado registrado'
                      : filterTab === 'vencido'
                        ? 'Nenhum saldo vencido! Tudo em dia'
                        : filterTab === 'vence_hoje'
                          ? 'Nenhum saldo vencendo hoje'
                          : 'Nenhum saldo pendente neste filtro'
                }
              />
            </div>
          ) : (
            <div className="space-y-3">
              {filteredGroups.map((group) => renderClientCard(group))}
            </div>
          )}
        </div>
      )}

      {/* SUB-TAB 2: TABELA DE RECEBIMENTOS */}
      {subTab === 'recebimentos' &&
        renderReceiptsSection(
          filteredReceipts,
          filteredReceiptsTotals,
          receiptsPeriod,
          setReceiptsPeriod,
          receiptsSearch,
          setReceiptsSearch
        )}

      {/* TELA CHEIA DEDICADA: KPI CARD CLICADO */}
      <FullScreenDetailOverlay
        open={Boolean(activeKpiScreen)}
        onClose={() => setActiveKpiScreen(null)}
        backLabel="Voltar"
        maxWidthClass="max-w-5xl"
        headerTone={
          activeKpiScreen === 'recebidos'
            ? 'emerald'
            : activeKpiScreen === 'vencidos'
              ? 'danger'
              : activeKpiScreen === 'no_prazo'
                ? 'emerald'
                : 'gradient'
        }
        icon={
          activeKpiScreen === 'recebidos' ? (
            <ArrowDownLeft className="w-4 h-4" />
          ) : activeKpiScreen === 'vencidos' ? (
            <AlertCircle className="w-4 h-4" />
          ) : activeKpiScreen === 'vence_hoje' ? (
            <Clock className="w-4 h-4" />
          ) : activeKpiScreen === 'no_prazo' ? (
            <CheckCircle2 className="w-4 h-4" />
          ) : (
            <Wallet className="w-4 h-4" />
          )
        }
        title={
          activeKpiScreen === 'recebidos'
            ? 'Valores Recebidos'
            : activeKpiScreen === 'aberto'
              ? 'Total em Aberto'
              : activeKpiScreen === 'vencidos'
                ? 'Saldos Vencidos'
                : activeKpiScreen === 'vence_hoje'
                  ? 'Vencem Hoje'
                  : 'No Prazo / Sem Data'
        }
        subtitle={
          activeKpiScreen === 'recebidos'
            ? `${formatBRL(kpiReceiptsTotals.liquido)} · ${kpiReceiptsTotals.qtdPagamentos} ${
                kpiReceiptsTotals.qtdPagamentos === 1 ? 'pagamento' : 'pagamentos'
              }${
                kpiReceiptsTotals.qtdEstornos > 0
                  ? ` · ${kpiReceiptsTotals.qtdEstornos} estorno(s)`
                  : ''
              }`
            : `${kpiFilteredGroups.length} ${
                kpiFilteredGroups.length === 1 ? 'cliente' : 'clientes'
              } · Total em aberto: ${formatBRL(
                kpiFilteredGroups.reduce((sum, g) => sum + g.saldoDevedor, 0)
              )}`
        }
      >
        {activeKpiScreen === 'recebidos' ? (
          renderReceiptsSection(
            kpiFilteredReceipts,
            kpiReceiptsTotals,
            kpiReceiptsPeriod,
            setKpiReceiptsPeriod,
            kpiSearch,
            setKpiSearch
          )
        ) : activeKpiScreen ? (
          <div className="space-y-4">
            {/* Search inside dedicated KPI view */}
            <div className="relative">
              <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={kpiSearch}
                onChange={(e) => setKpiSearch(e.target.value)}
                placeholder="Buscar cliente ou telefone..."
                className="w-full h-11 pl-10 pr-9 rounded-2xl bg-surface border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary"
              />
              {kpiSearch && (
                <button
                  type="button"
                  onClick={() => setKpiSearch('')}
                  aria-label="Limpar busca"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1 rounded-lg text-muted hover:text-ink cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              )}
            </div>

            {loading ? (
              <div className="space-y-3">
                {[1, 2, 3].map((i) => (
                  <SkeletonBlock key={i} className="h-32 w-full rounded-2xl" />
                ))}
              </div>
            ) : kpiFilteredGroups.length === 0 ? (
              <div className="p-6 rounded-2xl bg-surface border border-border">
                <EmptyState
                  icon={<Users className="w-5 h-5" />}
                  title={
                    activeKpiScreen === 'vencidos'
                      ? 'Nenhum saldo vencido! Tudo em dia'
                      : activeKpiScreen === 'vence_hoje'
                        ? 'Nenhum saldo vencendo hoje'
                        : 'Nenhum cliente neste grupo'
                  }
                />
              </div>
            ) : (
              <div className="space-y-3">
                {kpiFilteredGroups.map((group) => renderClientCard(group))}
              </div>
            )}
          </div>
        ) : null}
      </FullScreenDetailOverlay>

      {/* TELA CHEIA: DETALHE COMPLETO DO CLIENTE & PEDIDOS (REVENDA) */}
      <FullScreenDetailOverlay
        open={Boolean(activeDetailGroup)}
        onClose={() => setDetailClientKey(null)}
        backLabel="Voltar"
        headerTone="gradient"
        icon={<Users className="w-4 h-4" />}
        title={activeDetailGroup?.clienteNome || 'Cliente'}
        subtitle={
          activeDetailGroup
            ? `${activeDetailGroup.orders.length} ${
                activeDetailGroup.orders.length === 1 ? 'pedido' : 'pedidos'
              }${
                activeDetailGroup.telefone
                  ? ` · ${formatPhoneBR(activeDetailGroup.telefone)}`
                  : ''
              }`
            : undefined
        }
        maxWidthClass="max-w-3xl"
      >
        {activeDetailGroup && (() => {
          const group = activeDetailGroup;
          const payments = getPaymentsForGroup(group);
          const hasDebt = group.saldoDevedor > 0.009;
          const chargeMessage = hasDebt ? buildChargeMessage(group, payments) : '';
          const waChargeUrl = hasDebt
            ? buildWhatsAppUrl(group.telefone, chargeMessage)
            : null;
          const receiptMessage =
            group.totalPago > 0 ? buildClientGroupReceiptMessage(group, payments) : '';
          const waReceiptUrl =
            group.totalPago > 0
              ? buildWhatsAppUrl(group.telefone, receiptMessage)
              : null;
          const summaryToCopy = hasDebt ? chargeMessage : receiptMessage;

          return (
            <div className="space-y-4">
              {/* Summary Card */}
              <div className="p-4 sm:p-5 rounded-2xl bg-surface border border-border shadow-sm space-y-4">
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="space-y-1 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <h3 className="font-display text-lg font-extrabold text-ink">
                        {group.clienteNome}
                      </h3>
                      {renderStatusLabel(group)}
                    </div>
                    {group.telefone && (
                      <p className="text-xs text-muted font-mono-num">
                        {formatPhoneBR(group.telefone)}
                      </p>
                    )}
                  </div>

                  <div className="text-left sm:text-right">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted">
                      {hasDebt ? 'Saldo em Aberto' : 'Situação'}
                    </p>
                    <p
                      className={`font-mono-num text-2xl font-extrabold ${
                        !hasDebt
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : group.worstSituacao === 'vencido'
                            ? 'text-rose-600 dark:text-rose-400'
                            : group.worstSituacao === 'vence_hoje'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-indigo-700 dark:text-indigo-300'
                      }`}
                    >
                      {hasDebt ? formatBRL(group.saldoDevedor) : 'R$ 0,00'}
                    </p>
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 text-xs">
                  <div className="p-3 rounded-xl bg-surface-2 border border-border/80">
                    <span className="text-muted block">Saldo Anterior / Inicial</span>
                    <strong className="font-mono-num text-base font-extrabold text-ink block mt-0.5">
                      {formatBRL(group.valorTotal)}
                    </strong>
                  </div>
                  <div className="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/30 border border-emerald-200/80 dark:border-emerald-800/60">
                    <span className="text-emerald-800 dark:text-emerald-300 block">
                      Total Já Pago
                    </span>
                    <strong className="font-mono-num text-base font-extrabold text-emerald-700 dark:text-emerald-300 block mt-0.5">
                      {formatBRL(group.totalPago)}
                    </strong>
                  </div>
                  <div
                    className={`p-3 rounded-xl border ${
                      hasDebt
                        ? 'bg-rose-50/70 dark:bg-rose-950/30 border-rose-200/80 dark:border-rose-800/60'
                        : 'bg-surface-2 border-border/80'
                    }`}
                  >
                    <span
                      className={`block ${
                        hasDebt
                          ? 'text-rose-800 dark:text-rose-300 font-semibold'
                          : 'text-muted'
                      }`}
                    >
                      Resta Pagar
                    </span>
                    <strong
                      className={`font-mono-num text-base font-extrabold block mt-0.5 ${
                        hasDebt
                          ? 'text-rose-600 dark:text-rose-400'
                          : 'text-emerald-600 dark:text-emerald-400'
                      }`}
                    >
                      {hasDebt ? formatBRL(group.saldoDevedor) : 'R$ 0,00'}
                    </strong>
                  </div>
                </div>

                {group.primaryObs && (
                  <p className="text-xs text-muted italic bg-surface-2/60 border border-border/70 rounded-xl px-3 py-2">
                    Obs: {group.primaryObs}
                  </p>
                )}

                {/* Main Action Buttons */}
                <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border/80">
                  {hasDebt && canOperate && (
                    <button
                      type="button"
                      onClick={() => openPayModal(group, null)}
                      className="h-10 px-4 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm cursor-pointer flex-1 sm:flex-none min-w-[120px]"
                    >
                      <DollarSign className="w-4 h-4 shrink-0" />
                      <span>Receber</span>
                    </button>
                  )}

                  {hasDebt && waChargeUrl ? (
                    <a
                      href={waChargeUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors flex-1 sm:flex-none min-w-[165px]"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>📲 Enviar no WhatsApp</span>
                    </a>
                  ) : !hasDebt && waReceiptUrl ? (
                    <a
                      href={waReceiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm transition-colors flex-1 sm:flex-none min-w-[165px]"
                    >
                      <MessageCircle className="w-4 h-4 shrink-0" />
                      <span>📲 Enviar no WhatsApp</span>
                    </a>
                  ) : null}

                  {summaryToCopy && (
                    <button
                      type="button"
                      onClick={() => {
                        void navigator.clipboard?.writeText(summaryToCopy);
                        toast.success('Resumo detalhado copiado!');
                      }}
                      className="h-10 px-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 hover:bg-emerald-100 dark:hover:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Copy className="w-3.5 h-3.5 shrink-0" />
                      <span>Copiar Resumo</span>
                    </button>
                  )}

                  {hasDebt && canOperate && (
                    <button
                      type="button"
                      onClick={() => openDueModalForGroup(group)}
                      className="h-10 px-3.5 rounded-xl bg-surface-2 hover:bg-border/60 border border-border text-ink text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                      <span>{group.nearestDueDate ? 'Prazo' : 'Definir Prazo'}</span>
                    </button>
                  )}

                  {hasDebt && waReceiptUrl && (
                    <a
                      href={waReceiptUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-10 px-3.5 rounded-xl bg-surface-2 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 border border-border text-ink hover:text-emerald-700 dark:hover:text-emerald-300 text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
                    >
                      <Receipt className="w-3.5 h-3.5 shrink-0" />
                      <span>Comprovante</span>
                    </a>
                  )}
                </div>
              </div>

              {/* Orders List */}
              <div className="rounded-2xl bg-surface border border-border shadow-sm overflow-hidden">
                <div className="px-4 py-3 border-b border-border bg-surface-2/60 flex items-center justify-between gap-2">
                  <h4 className="font-display text-sm font-bold text-ink">
                    Pedidos Vinculados ({group.orders.length})
                  </h4>
                  <span className="text-[11px] font-semibold text-muted">
                    {group.openOrders.length} em aberto
                  </span>
                </div>

                <div className="divide-y divide-border/80">
                  {group.orders.map((ord) => (
                    <div
                      key={ord.id}
                      className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 hover:bg-surface-2/40 transition-colors"
                    >
                      <div className="space-y-1 min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="font-mono-num font-bold text-ink">
                            #{ord.id.slice(0, 8)}
                          </span>
                          {ord.dataReferencia && (
                            <>
                              <span className="text-muted" aria-hidden="true">·</span>
                              <span className="text-muted tabular-nums">
                                {formatarDataBR(ord.dataReferencia)}
                              </span>
                            </>
                          )}
                          <span className="text-muted" aria-hidden="true">·</span>
                          {renderOrderSituacaoText(ord)}
                        </div>

                        <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs tabular-nums text-muted">
                          <span>
                            Total: <strong className="text-ink font-mono-num">{formatBRL(ord.valorTotal)}</strong>
                          </span>
                          <span>
                            Pago: <strong className="text-emerald-600 dark:text-emerald-400 font-mono-num">{formatBRL(ord.totalPago)}</strong>
                          </span>
                          <span>
                            Saldo:{' '}
                            <strong
                              className={`font-mono-num ${
                                ord.saldoDevedor > 0.009
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {formatBRL(ord.saldoDevedor)}
                            </strong>
                          </span>
                        </div>

                        {(ord.dataVencimento || ord.obsCobranca) && (
                          <p className="text-[11px] text-muted">
                            {ord.dataVencimento
                              ? `Vencimento: ${formatarDataBR(ord.dataVencimento)}`
                              : ''}
                            {ord.dataVencimento && ord.obsCobranca ? ' · ' : ''}
                            {ord.obsCobranca ? `Obs: ${ord.obsCobranca}` : ''}
                          </p>
                        )}
                      </div>

                      {ord.saldoDevedor > 0.009 && canOperate && (
                        <div className="flex items-center gap-2 shrink-0">
                          <button
                            type="button"
                            onClick={() => openDueModalForGroup(group, ord)}
                            className="h-9 px-3 rounded-xl bg-surface-2 border border-border text-xs font-semibold text-ink hover:border-primary/40 cursor-pointer"
                          >
                            Prazo
                          </button>
                          <button
                            type="button"
                            onClick={() => openPayModal(group, ord)}
                            className="h-9 px-3.5 rounded-xl gema-gradient text-white text-xs font-bold cursor-pointer"
                          >
                            Receber
                          </button>
                        </div>
                      )}
                    </div>
                  ))}
                </div>
              </div>

              {/* Payment History */}
              {payments.length > 0 && (
                <div className="rounded-2xl bg-surface border border-border shadow-sm overflow-hidden">
                  <div className="px-4 py-3 border-b border-border bg-surface-2/60 flex items-center justify-between gap-2">
                    <h4 className="font-display text-sm font-bold text-ink">
                      Histórico de Pagamentos ({payments.length})
                    </h4>
                  </div>

                  <div className="divide-y divide-border/80">
                    {payments.map((pm) => {
                      const isEst = pm.tipo === 'estorno';
                      const pmMsg = buildMovementReceiptMessage(pm, group, payments);
                      const pmWaUrl = buildWhatsAppUrl(pm.telefone || group.telefone, pmMsg);
                      return (
                        <div
                          key={pm.id}
                          className={`px-4 py-3 flex flex-wrap items-center justify-between gap-2 ${
                            isEst ? 'bg-rose-50/40 dark:bg-rose-950/15' : ''
                          }`}
                        >
                          <div className="min-w-0 space-y-0.5">
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                              <span className="font-mono-num font-semibold text-ink">
                                {formatarDataBR(pm.dataISO)}
                              </span>
                              <span className="text-muted">·</span>
                              <span className="text-muted">{pm.formaPagamento}</span>
                              {isEst && (
                                <span className="px-1.5 py-0.5 rounded bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300 text-[10px] font-bold">
                                  Estorno
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-muted truncate max-w-md">
                              {pm.descricao}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 shrink-0">
                            <strong
                              className={`font-mono-num text-sm font-extrabold ${
                                isEst
                                  ? 'text-rose-600 dark:text-rose-400'
                                  : 'text-emerald-600 dark:text-emerald-400'
                              }`}
                            >
                              {isEst ? `-${formatBRL(pm.valor)}` : `+${formatBRL(pm.valor)}`}
                            </strong>
                            {pmWaUrl ? (
                              <a
                                href={pmWaUrl}
                                target="_blank"
                                rel="noopener noreferrer"
                                title="Enviar Comprovante no WhatsApp"
                                className="h-8 px-2.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-bold inline-flex items-center gap-1 transition-colors"
                              >
                                <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                                <span className="hidden sm:inline">WhatsApp</span>
                              </a>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  void navigator.clipboard?.writeText(pmMsg);
                                  toast.success('Comprovante copiado!');
                                }}
                                title="Copiar Resumo"
                                className="h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-muted hover:text-ink text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer"
                              >
                                <Copy className="w-3.5 h-3.5 shrink-0" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })()}
      </FullScreenDetailOverlay>

      {/* TELA CHEIA: CARTEIRAS REVENDA → (Simples e Clara) */}
      <FullScreenDetailOverlay
        open={walletsModalOpen}
        onClose={() => setWalletsModalOpen(false)}
        backLabel="Voltar"
        title="Carteiras Revenda"
        subtitle="Clique em um cliente para ver seus pedidos ou recebimentos"
        headerTone="gradient"
        icon={<Users className="w-4 h-4" />}
        maxWidthClass="max-w-3xl"
      >
        <div className="space-y-3">
          <div className="relative">
            <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={walletsSearch}
              onChange={(e) => setWalletsSearch(e.target.value)}
              placeholder="Buscar cliente de revenda..."
              className="w-full h-11 pl-9 pr-8 rounded-xl bg-surface border border-border text-base sm:text-sm text-ink outline-none focus:border-primary shadow-xs"
            />
            {walletsSearch && (
              <button
                type="button"
                onClick={() => setWalletsSearch('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted hover:text-ink cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            )}
          </div>

          {walletClientsList.length === 0 ? (
            <div className="py-8 text-center text-xs text-muted bg-surface rounded-2xl border border-border">
              Nenhum cliente de revenda encontrado.
            </div>
          ) : (
            <ul className="divide-y divide-border rounded-2xl border border-border overflow-hidden bg-surface shadow-sm">
              {walletClientsList.map((w) => {
                const owing = w.saldoAberto > 0.009;
                const matchedGroup = clientGroups.find(
                  (g) => g.clienteId === w.key || g.key === w.key || g.clienteNome.toLowerCase() === w.nome.toLowerCase()
                );
                return (
                  <li
                    key={w.key}
                    className="p-3.5 hover:bg-surface-2/60 transition-colors flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setWalletsModalOpen(false);
                        if (matchedGroup) {
                          openClientDetail(matchedGroup.key);
                        } else {
                          setSearch(w.nome);
                          setFilterTab(owing ? 'aberto' : 'quitado');
                          setSubTab('pendentes');
                        }
                      }}
                      className="text-left min-w-0 flex-1 cursor-pointer space-y-1"
                    >
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="font-display text-sm font-bold text-ink truncate">
                          {w.nome}
                        </span>
                        <ChevronRight className="w-3.5 h-3.5 text-muted shrink-0" />
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] font-mono-num text-muted">
                        <span>
                          Comprado: <strong className="text-ink">{formatBRL(w.totalComprado)}</strong>
                        </span>
                        <span>
                          Pago: <strong className="text-emerald-600 dark:text-emerald-400">{formatBRL(w.totalPago)}</strong>
                        </span>
                        <span>
                          Saldo:{' '}
                          <strong
                            className={
                              owing
                                ? 'text-rose-600 dark:text-rose-400 font-extrabold'
                                : 'text-emerald-600 dark:text-emerald-400 font-bold'
                            }
                          >
                            {owing ? formatBRL(w.saldoAberto) : 'R$ 0,00'}
                          </strong>
                        </span>
                      </div>
                    </button>

                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => {
                          setWalletsModalOpen(false);
                          if (matchedGroup) {
                            openClientDetail(matchedGroup.key);
                          } else {
                            setSearch(w.nome);
                            setFilterTab(owing ? 'aberto' : 'quitado');
                            setSubTab('pendentes');
                          }
                        }}
                        className="h-8 px-2.5 rounded-lg bg-surface-2 border border-border text-[11px] font-semibold text-ink hover:border-primary/40 cursor-pointer"
                      >
                        Pedidos
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setWalletsModalOpen(false);
                          setReceiptsSearch(w.nome);
                          setReceiptsPeriod('tudo');
                          setSubTab('recebimentos');
                        }}
                        className="h-8 px-2.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 cursor-pointer"
                      >
                        Recebimentos
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {canOpenResellers && (
            <div className="pt-1 flex justify-end">
              <button
                type="button"
                onClick={() => {
                  setWalletsModalOpen(false);
                  onOpenResellers();
                }}
                className="text-xs font-semibold text-primary hover:underline cursor-pointer"
              >
                Gerenciar cadastros em Clientes →
              </button>
            </div>
          )}
        </div>
      </FullScreenDetailOverlay>

      {/* MODAL: DEFINIR / EDITAR PRAZO DE COBRANÇA */}
      <ModalShell
        open={Boolean(dueModalTarget)}
        onClose={() => !savingDue && setDueModalTarget(null)}
        title="Definir Prazo de Cobrança"
        subtitle={
          dueModalTarget
            ? `${dueModalTarget.clienteNome} · ${dueModalTarget.orderLabel}`
            : undefined
        }
        maxWidth="md"
        headerTone="gradient"
        icon={<Calendar className="w-4 h-4" />}
      >
        {dueModalTarget && (
          <form onSubmit={handleSaveDueDate} className="p-4 sm:p-5 space-y-4">
            <SupabaseErrorAlert
              error={dueError}
              onDismiss={() => setDueError(null)}
            />

            <div className="space-y-2">
              <p className="text-xs font-semibold text-muted">Atalhos rápidos</p>
              <div className="grid grid-cols-4 gap-1.5">
                {[3, 7, 15, 30].map((days) => {
                  const targetISO = shiftISO(todayISO, days);
                  const active = dueDateInput === targetISO;
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setDueDateInput(targetISO)}
                      className={`h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                      }`}
                    >
                      +{days} dias
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <div className="flex items-center justify-between">
                <label className="text-xs font-semibold text-muted">
                  Data de vencimento
                </label>
                {dueDateInput && (
                  <button
                    type="button"
                    onClick={() => setDueDateInput('')}
                    className="text-[11px] font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer"
                  >
                    Remover prazo
                  </button>
                )}
              </div>
              <input
                type="date"
                value={dueDateInput}
                onChange={(e) => setDueDateInput(e.target.value)}
                className="w-full h-11 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="space-y-1">
              <label className="text-xs font-semibold text-muted">
                Observação de cobrança (opcional)
              </label>
              <textarea
                rows={3}
                value={dueObsInput}
                onChange={(e) => setDueObsInput(e.target.value)}
                placeholder="Ex: Combinou pagar após o dia 5 via Pix..."
                className="w-full p-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary resize-none"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setDueModalTarget(null)}
                disabled={savingDue}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={savingDue}
                className="flex-[2]"
              >
                {savingDue ? 'Salvando...' : 'Salvar Prazo'}
              </Button>
            </div>
          </form>
        )}
      </ModalShell>

      {/* MODAL: RECEBER PAGAMENTO (FIFO + COMPROVANTE WHATSAPP) */}
      <ModalShell
        open={Boolean(payTarget)}
        onClose={() => {
          if (isSubmitting) return;
          setPayTarget(null);
          setReceipt(null);
        }}
        title={receipt ? 'Pagamento registrado!' : 'Receber Fiado'}
        subtitle={
          payTarget
            ? payTarget.specificOrder
              ? `${payTarget.group.clienteNome} · Pedido #${payTarget.specificOrder.id.slice(0, 8)}`
              : `${payTarget.group.clienteNome} · Baixa FIFO automática`
            : undefined
        }
        maxWidth="md"
        headerTone={receipt ? 'emerald' : 'gradient'}
        icon={receipt ? <CheckCircle2 className="w-4 h-4" /> : <Wallet className="w-4 h-4" />}
      >
        {payTarget && receipt ? (
          <div className="p-4 sm:p-5 space-y-4">
            <div className="p-4 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-center space-y-1">
              <p className="text-sm font-bold text-emerald-800 dark:text-emerald-200">
                ✅ Pagamento registrado!
              </p>
              <p className="font-mono-num text-2xl font-extrabold text-emerald-700 dark:text-emerald-300">
                {formatBRL(receipt.valorPago)}
              </p>
              <p className="text-xs text-emerald-700/85 dark:text-emerald-300/85">
                {receipt.formaPagamento} · {receipt.dataHoraLabel}
              </p>
            </div>

            <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-1.5 text-xs tabular-nums">
              <div className="flex justify-between">
                <span className="text-muted">Saldo anterior</span>
                <span className="font-mono-num font-semibold text-ink">
                  {formatBRL(receipt.saldoAnterior)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-muted">Valor abatido</span>
                <span className="font-mono-num font-semibold text-emerald-600 dark:text-emerald-400">
                  − {formatBRL(receipt.valorAbatido)}
                </span>
              </div>
              <div className="flex justify-between pt-1.5 border-t border-border">
                <span className="font-bold text-ink">Novo saldo restante</span>
                <span
                  className={`font-mono-num font-extrabold ${
                    receipt.novoSaldo <= 0.009
                      ? 'text-emerald-600 dark:text-emerald-400'
                      : 'text-indigo-700 dark:text-indigo-300'
                  }`}
                >
                  {formatBRL(receipt.novoSaldo)}
                </span>
              </div>
              {receipt.novoSaldo <= 0.009 && (
                <p className="text-center text-[11px] font-bold text-emerald-600 dark:text-emerald-400 pt-1">
                  Saldo 100% quitado! Obrigado pela preferência!
                </p>
              )}
            </div>

            {(() => {
              const liveGroup = receipt.clientKey
                ? clientGroups.find((g) => g.key === receipt.clientKey) || payTarget.group
                : payTarget.group;
              const livePayments = getPaymentsForGroup(liveGroup);
              const detailedReceiptMsg = buildReceiptMessage(receipt, liveGroup, livePayments);
              const receiptWaUrl = buildWhatsAppUrl(
                receipt.telefone || liveGroup.telefone,
                detailedReceiptMsg
              );
              return (
                <div className="space-y-2">
                  {receiptWaUrl ? (
                    <a
                      href={receiptWaUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="w-full h-12 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                    >
                      <MessageCircle className="w-5 h-5 shrink-0" />
                      <span>📲 Enviar no WhatsApp</span>
                    </a>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => {
                      void navigator.clipboard?.writeText(detailedReceiptMsg);
                      toast.success('Comprovante detalhado copiado!');
                    }}
                    className={`w-full h-10 px-4 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-2 cursor-pointer transition-colors ${
                      receiptWaUrl
                        ? 'bg-emerald-50 dark:bg-emerald-950/30 border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300'
                        : 'bg-emerald-600 text-white border-transparent h-12 text-sm'
                    }`}
                  >
                    <Copy className="w-4 h-4 shrink-0" />
                    <span>Copiar Resumo</span>
                  </button>
                </div>
              );
            })()}

            <Button
              type="button"
              variant="secondary"
              onClick={() => {
                setPayTarget(null);
                setReceipt(null);
              }}
              className="w-full"
            >
              Concluir e Voltar
            </Button>
          </div>
        ) : payTarget ? (
          <form onSubmit={handleConfirmPayment} className="p-4 sm:p-5 space-y-4">
            <SupabaseErrorAlert
              error={payError}
              onDismiss={() => setPayError(null)}
            />

            <div className="p-3 rounded-2xl bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/60 flex items-center justify-between gap-2">
              <span className="text-xs font-semibold text-indigo-800 dark:text-indigo-200">
                Saldo em aberto
              </span>
              <strong className="font-mono-num text-lg font-extrabold text-indigo-700 dark:text-indigo-300">
                {formatBRL(payBaseAmount)}
              </strong>
            </div>

            {/* Quick percentage buttons */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-muted">Valor rápido</p>
              <div className="grid grid-cols-3 gap-2">
                {[
                  { label: '25%', factor: 0.25 },
                  { label: '50%', factor: 0.5 },
                  { label: 'Total', factor: 1 },
                ].map((opt) => {
                  const val = roundMoney(payBaseAmount * opt.factor);
                  const active = Math.abs(Number(payAmount) - val) < 0.01;
                  return (
                    <button
                      key={opt.label}
                      type="button"
                      onClick={() => setPayAmount(val.toFixed(2))}
                      className={`h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                        active
                          ? 'bg-indigo-600 text-white border-indigo-600'
                          : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1 min-w-0">
                <label className="block text-xs font-semibold text-muted">
                  Valor Recebido (R$) *
                </label>
                <input
                  required
                  type="number"
                  step="0.01"
                  min="0.01"
                  inputMode="decimal"
                  value={payAmount}
                  onChange={(e) => setPayAmount(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1 min-w-0">
                <label className="block text-xs font-semibold text-muted">
                  Data
                </label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full h-11 px-2.5 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            {/* Payment method */}
            <div className="space-y-1.5">
              <p className="text-xs font-semibold text-muted inline-flex items-center gap-1.5">
                <CreditCard className="w-3.5 h-3.5" />
                Forma de pagamento
              </p>
              <div className="grid grid-cols-3 gap-2">
                {(['Pix', 'Dinheiro', 'Cartão'] as PaymentOption[]).map((m) => (
                  <button
                    key={m}
                    type="button"
                    onClick={() => setPayMethod(m)}
                    className={`h-10 rounded-xl border text-xs font-bold transition-colors cursor-pointer ${
                      payMethod === m
                        ? 'bg-emerald-600 text-white border-emerald-600'
                        : 'bg-surface-2 border-border text-ink hover:border-emerald-400'
                    }`}
                  >
                    {m}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: Pago na entrega, comprovante enviado..."
                value={payObs}
                onChange={(e) => setPayObs(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-base sm:text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="secondary"
                onClick={() => setPayTarget(null)}
                disabled={isSubmitting}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={isSubmitting}
                disabled={isSubmitting}
                className="flex-[2]"
              >
                {isSubmitting ? 'Registrando...' : 'Confirmar Recebimento'}
              </Button>
            </div>
          </form>
        ) : null}
      </ModalShell>
    </div>
  );
};
