import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  ChevronDown,
  Clock,
  Copy,
  CreditCard,
  DollarSign,
  MessageCircle,
  Receipt,
  Search,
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
import { EmptyState } from './ui/EmptyState';
import { SkeletonBlock } from './ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

type FiadoFilterTab = 'aberto' | 'vencido' | 'vence_hoje' | 'no_prazo' | 'quitado';
type PaymentOption = 'Pix' | 'Dinheiro' | 'Cartão';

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

function buildChargeMessage(group: FiadoClientGroup): string {
  const lines: string[] = [
    `Olá, ${group.clienteNome}! Tudo bem? 😊`,
    '',
    'Segue o resumo dos seus pedidos em aberto (fiado):',
  ];

  for (const ord of group.openOrders) {
    const dt = ord.dataReferencia ? formatarDataBR(ord.dataReferencia) : 'Sem data';
    const shortId = ord.id ? `#${ord.id.slice(0, 6)}` : '';
    const paidPart = ord.totalPago > 0 ? ` | Pago: R$ ${formatMoneyNumber(ord.totalPago)}` : '';
    lines.push(
      `• ${shortId} (${dt}) — Total: R$ ${formatMoneyNumber(ord.valorTotal)}${paidPart} | *Resta: R$ ${formatMoneyNumber(ord.saldoDevedor)}*`
    );
  }

  if (group.nearestDueDate) {
    lines.push('');
    lines.push(`📅 *Vencimento combinado:* ${formatarDataBR(group.nearestDueDate)}`);
  }

  if (group.primaryObs) {
    lines.push(`📝 *Observação:* ${group.primaryObs}`);
  }

  lines.push('');
  lines.push(`*TOTAL EM ABERTO: R$ ${formatMoneyNumber(group.saldoDevedor)}*`);
  lines.push('');
  lines.push('Lembrando que aceitamos *Pix, dinheiro ou cartão*. Qualquer dúvida estou à disposição! 🙏');

  return lines.join('\n');
}

function buildReceiptMessage(receipt: ReceiptState): string {
  const lines: string[] = [
    `Olá, ${receipt.clienteNome}! ✅`,
    '',
    '*COMPROVANTE DE PAGAMENTO — FIADO*',
    `🕒 Data/Hora: ${receipt.dataHoraLabel}`,
    `💳 Forma: ${receipt.formaPagamento}`,
    `💵 Valor pago agora: *R$ ${formatMoneyNumber(receipt.valorPago)}*`,
    '',
    `Saldo anterior: R$ ${formatMoneyNumber(receipt.saldoAnterior)}`,
    `Valor abatido: R$ ${formatMoneyNumber(receipt.valorAbatido)}`,
  ];

  if (receipt.novoSaldo <= 0.009) {
    lines.push('*Novo saldo restante: R$ 0,00*');
    lines.push('');
    lines.push('🎉 *Saldo 100% quitado! Obrigado pela preferência!*');
  } else {
    lines.push(`*Novo saldo restante: R$ ${formatMoneyNumber(receipt.novoSaldo)}*`);
    lines.push('');
    lines.push('Obrigado pelo pagamento! Seguimos à disposição. 😊');
  }

  return lines.join('\n');
}

function buildClientGroupReceiptMessage(group: FiadoClientGroup): string {
  return buildReceiptMessage({
    clienteNome: group.clienteNome,
    telefone: group.telefone,
    valorPago: group.totalPago,
    formaPagamento: 'Pagamento(s) registrado(s)',
    saldoAnterior: group.valorTotal,
    valorAbatido: group.totalPago,
    novoSaldo: group.saldoDevedor,
    dataHoraLabel: formatNowBR(),
    pedidosQuitadosCount: 0,
    pedidosParciaisCount: 0,
  });
}

export const FinanceFiadoTab: React.FC<FinanceFiadoTabProps> = ({
  refreshTrigger,
  currentUser,
  canOperate,
  canOpenResellers,
  onOpenResellers,
  onDataChanged,
}) => {
  const [rows, setRows] = useState<ResumoFiadoRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  const [search, setSearch] = useState('');
  const [filterTab, setFilterTab] = useState<FiadoFilterTab>('aberto');
  const [expandedKeys, setExpandedKeys] = useState<Set<string>>(new Set());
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
    setError(null);
    const res = await fetchVwResumoFiadoAll();
    if (!res.ok) {
      setError(res.error || { message: 'Erro ao carregar vw_resumo_fiado.', details: null });
      setLoading(false);
      return;
    }
    setRows(res.data || []);
    setLoading(false);
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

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

  const toggleExpand = (key: string) => {
    setExpandedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) {
        next.delete(key);
      } else {
        next.add(key);
        window.setTimeout(() => {
          cardRefs.current.get(key)?.scrollIntoView({
            behavior: 'smooth',
            block: 'nearest',
          });
        }, 80);
      }
      return next;
    });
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
            Gestão e Cobrança de Fiado
          </h2>
          <p className="text-xs text-muted">
            Saldo real atualizado automaticamente · Baixa FIFO e comprovantes via WhatsApp
          </p>
        </div>
        {canOpenResellers && (
          <Button
            size="sm"
            variant="outline"
            onClick={onOpenResellers}
            className="shrink-0"
          >
            Carteiras Revenda →
          </Button>
        )}
      </div>

      {/* 4 KPI Cards */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
        <button
          type="button"
          onClick={() => setFilterTab('aberto')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-indigo-200/80 dark:border-indigo-900/60 hover:border-indigo-400 shadow-sm transition-colors cursor-pointer space-y-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-indigo-700 dark:text-indigo-300 truncate">
              Total em Aberto
            </span>
            <Wallet className="w-4 h-4 text-indigo-600 dark:text-indigo-400 shrink-0" />
          </div>
          <p className="font-mono-num text-lg sm:text-xl font-extrabold text-indigo-700 dark:text-indigo-300 truncate">
            {formatBRL(kpis.totalAberto)}
          </p>
          <p className="text-[11px] text-muted truncate">
            {kpis.clientesAberto} {kpis.clientesAberto === 1 ? 'cliente' : 'clientes'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterTab('vencido')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-rose-200/80 dark:border-rose-900/60 hover:border-rose-400 shadow-sm transition-colors cursor-pointer space-y-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 truncate">
              Vencidos
            </span>
            <AlertCircle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          </div>
          <p className="font-mono-num text-lg sm:text-xl font-extrabold text-rose-600 dark:text-rose-400 truncate">
            {formatBRL(kpis.vencidosValor)}
          </p>
          <p className="text-[11px] text-muted truncate">
            {kpis.vencidosQtd} {kpis.vencidosQtd === 1 ? 'pedido' : 'pedidos'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterTab('vence_hoje')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-amber-200/80 dark:border-amber-900/60 hover:border-amber-400 shadow-sm transition-colors cursor-pointer space-y-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-amber-700 dark:text-amber-300 truncate">
              Vencem Hoje
            </span>
            <Clock className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <p className="font-mono-num text-lg sm:text-xl font-extrabold text-amber-600 dark:text-amber-400 truncate">
            {formatBRL(kpis.venceHojeValor)}
          </p>
          <p className="text-[11px] text-muted truncate">
            {kpis.venceHojeQtd} {kpis.venceHojeQtd === 1 ? 'pedido' : 'pedidos'}
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterTab('no_prazo')}
          className="text-left p-3.5 rounded-2xl bg-surface border border-emerald-200/80 dark:border-emerald-900/60 hover:border-emerald-400 shadow-sm transition-colors cursor-pointer space-y-1 min-w-0"
        >
          <div className="flex items-center justify-between gap-1.5">
            <span className="text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 truncate">
              No Prazo / Sem Data
            </span>
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="font-mono-num text-lg sm:text-xl font-extrabold text-emerald-600 dark:text-emerald-400 truncate">
            {formatBRL(kpis.noPrazoValor)}
          </p>
          <p className="text-[11px] text-muted truncate">
            {kpis.noPrazoQtd} {kpis.noPrazoQtd === 1 ? 'pedido' : 'pedidos'}
          </p>
        </button>
      </div>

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
                  ? 'Nenhum fiado quitado registrado'
                  : filterTab === 'vencido'
                    ? 'Nenhum fiado vencido! Tudo em dia'
                    : filterTab === 'vence_hoje'
                      ? 'Nenhum fiado vencendo hoje'
                      : 'Nenhum saldo de fiado neste filtro'
            }
          />
        </div>
      ) : (
        <div className="space-y-3">
          {filteredGroups.map((group) => {
            const isExpanded = expandedKeys.has(group.key);
            const hasDebt = group.saldoDevedor > 0.009;
            const waChargeUrl = hasDebt
              ? buildWhatsAppUrl(group.telefone, buildChargeMessage(group))
              : null;
            const waReceiptUrl =
              group.totalPago > 0
                ? buildWhatsAppUrl(group.telefone, buildClientGroupReceiptMessage(group))
                : null;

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

            const progressTone =
              !hasDebt
                ? 'bg-emerald-500'
                : group.worstSituacao === 'vencido'
                  ? 'bg-rose-500'
                  : group.worstSituacao === 'vence_hoje'
                    ? 'bg-amber-500'
                    : 'bg-indigo-600 dark:bg-indigo-500';

            return (
              <div
                key={group.key}
                ref={(el) => {
                  if (el) cardRefs.current.set(group.key, el);
                  else cardRefs.current.delete(group.key);
                }}
                className={`rounded-2xl bg-surface border ${cardBorder} shadow-sm transition-all`}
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
                            <span className="tabular-nums">
                              {formatPhoneBR(group.telefone)}
                            </span>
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

                  {/* Financial Summary + Progress Bar */}
                  <div className="space-y-1.5">
                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] tabular-nums">
                      <span className="text-muted">
                        Total: <strong className="text-ink font-mono-num">{formatBRL(group.valorTotal)}</strong>
                        <span className="mx-1.5" aria-hidden="true">·</span>
                        Pago: <strong className="text-emerald-600 dark:text-emerald-400 font-mono-num">{formatBRL(group.totalPago)}</strong>
                      </span>
                      <span className="font-mono-num font-bold text-ink">
                        {group.pctPaid}% pago
                      </span>
                    </div>
                    <div className="w-full h-2 rounded-full bg-surface-2 overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-300 ${progressTone}`}
                        style={{ width: `${group.pctPaid}%` }}
                      />
                    </div>
                    {group.primaryObs && (
                      <p className="text-[11px] text-muted italic truncate">
                        Obs: {group.primaryObs}
                      </p>
                    )}
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 pt-1">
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
                        className="h-10 px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-xs transition-colors flex-1 sm:flex-none min-w-[120px]"
                      >
                        <MessageCircle className="w-4 h-4 shrink-0" />
                        <span>Cobrar / Resumo</span>
                      </a>
                    ) : hasDebt ? (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(buildChargeMessage(group));
                          toast.success('Mensagem de cobrança copiada (cliente sem telefone)');
                        }}
                        className="h-10 px-3.5 rounded-xl bg-emerald-600/15 text-emerald-700 dark:text-emerald-300 border border-emerald-500/30 text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer flex-1 sm:flex-none"
                      >
                        <Copy className="w-3.5 h-3.5 shrink-0" />
                        <span>Copiar Resumo</span>
                      </button>
                    ) : null}

                    {hasDebt && canOperate && (
                      <button
                        type="button"
                        onClick={() => openDueModalForGroup(group)}
                        className="h-10 px-3 rounded-xl bg-surface-2 hover:bg-border/60 border border-border text-ink text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                      >
                        <Calendar className="w-3.5 h-3.5 text-indigo-600 dark:text-indigo-400 shrink-0" />
                        <span>Prazo</span>
                      </button>
                    )}

                    {waReceiptUrl ? (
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
                    ) : group.totalPago > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          void navigator.clipboard?.writeText(
                            buildClientGroupReceiptMessage(group)
                          );
                          toast.success('Comprovante copiado!');
                        }}
                        className="h-10 px-3 rounded-xl bg-surface-2 border border-border text-muted hover:text-ink text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Receipt className="w-3.5 h-3.5 shrink-0" />
                        <span>Comprovante</span>
                      </button>
                    ) : null}

                    <button
                      type="button"
                      onClick={() => toggleExpand(group.key)}
                      aria-expanded={isExpanded}
                      className="h-10 px-3 rounded-xl text-xs font-semibold text-primary hover:bg-primary-soft inline-flex items-center gap-1 cursor-pointer ml-auto transition-colors"
                    >
                      <span>
                        {isExpanded ? 'Ocultar' : 'Ver pedidos'} ({group.orders.length})
                      </span>
                      <ChevronDown
                        className={`w-4 h-4 transition-transform duration-200 ${
                          isExpanded ? 'rotate-180' : ''
                        }`}
                      />
                    </button>
                  </div>
                </div>

                {/* Expandable Orders Detail */}
                {isExpanded && (
                  <div className="border-t border-border bg-surface-2/40 rounded-b-2xl divide-y divide-border/80">
                    {group.orders.map((ord) => (
                      <div
                        key={ord.id}
                        className="px-4 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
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

                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] tabular-nums text-muted">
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
                          <div className="flex items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => openDueModalForGroup(group, ord)}
                              className="h-8 px-2.5 rounded-lg bg-surface border border-border text-[11px] font-semibold text-ink hover:border-primary/40 cursor-pointer"
                            >
                              Prazo
                            </button>
                            <button
                              type="button"
                              onClick={() => openPayModal(group, ord)}
                              className="h-8 px-2.5 rounded-lg gema-gradient text-white text-[11px] font-bold cursor-pointer"
                            >
                              Receber
                            </button>
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            );
          })}
        </div>
      )}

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

            <div className="space-y-2">
              {buildWhatsAppUrl(receipt.telefone, buildReceiptMessage(receipt)) ? (
                <a
                  href={buildWhatsAppUrl(receipt.telefone, buildReceiptMessage(receipt))!}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full h-12 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm transition-colors"
                >
                  <MessageCircle className="w-5 h-5 shrink-0" />
                  <span>Enviar Comprovante no WhatsApp</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    void navigator.clipboard?.writeText(buildReceiptMessage(receipt));
                    toast.success('Comprovante copiado (cliente sem telefone cadastrado)');
                  }}
                  className="w-full h-12 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-bold inline-flex items-center justify-center gap-2 shadow-sm cursor-pointer"
                >
                  <Copy className="w-4 h-4 shrink-0" />
                  <span>Copiar Comprovante</span>
                </button>
              )}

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
