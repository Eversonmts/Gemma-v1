import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Banknote,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  CreditCard,
  MessageCircle,
  Search,
  Wallet,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { useEmpresaAtiva } from '../contexts/EmpresaContext';
import {
  buildWhatsAppUrl,
  formatBRL,
  formatarDataBR,
  getHojeLocalISO,
} from '../lib/format';
import {
  baixarCrediarioFifo,
  buildCrediarioCarneMessage,
  buildCrediarioComprovanteMessage,
  ClienteCrediarioAgrupado,
  CrediarioDashboardData,
  fetchCrediarioDashboard,
} from '../lib/crediarioApi';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';
import { Button } from './ui/Button';
import { EmptyState } from './ui/EmptyState';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { ModalShell } from './ui/Modal';
import { SkeletonBlock } from './ui/Skeleton';

interface CrediarioTabProps {
  refreshTrigger: number;
  onDataChanged: () => void;
}

export const CrediarioTab: React.FC<CrediarioTabProps> = ({
  refreshTrigger,
  onDataChanged,
}) => {
  const { empresaId, empresa } = useEmpresaAtiva();
  const lojaNome = empresa?.nome || 'Sabor Caipira';

  const [data, setData] = useState<CrediarioDashboardData>({
    clientes: [],
    totalEmCrediario: 0,
    totalVencidos: 0,
    totalVenceHoje: 0,
    recebidoNoMes: 0,
    schemaMissing: false,
  });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [search, setSearch] = useState('');
  const [filterMode, setFilterMode] = useState<'todos' | 'vencidos' | 'hoje'>('todos');

  // Cliente aberto em tela cheia (regra global de cards clicáveis)
  const [selectedClienteId, setSelectedClienteId] = useState<string | null>(null);
  const [expandedContratos, setExpandedContratos] = useState<Record<string, boolean>>({});

  // Modal Receber / Abater (FIFO)
  const [payingCliente, setPayingCliente] = useState<ClienteCrediarioAgrupado | null>(null);
  const [valorAbater, setValorAbater] = useState('');
  const [formaPgtoBaixa, setFormaPgtoBaixa] = useState<'pix' | 'dinheiro' | 'cartao' | 'transferencia'>('pix');
  const [dataPgtoBaixa, setDataPgtoBaixa] = useState(getHojeLocalISO());
  const [obsBaixa, setObsBaixa] = useState('');
  const [submittingBaixa, setSubmittingBaixa] = useState(false);

  // Tela pós-pagamento com Enviar Comprovante no WhatsApp
  const [receiptInfo, setReceiptInfo] = useState<{
    clienteNome: string;
    telefone: string | null;
    valorPago: number;
    formaPagamento: string;
    dataPagamento: string;
    saldoRestante: number;
  } | null>(null);

  const loadData = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetchCrediarioDashboard(empresaId);
      if (res.error) {
        setError(extractSupabaseError(res.error, 'Erro ao carregar Crediário'));
        return;
      }
      setError(null);
      setData(res.data);
    } catch (err: any) {
      setError(extractSupabaseError(err, 'Erro ao carregar Crediário'));
    } finally {
      setLoading(false);
    }
  }, [empresaId]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  const filteredClientes = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.clientes.filter((item) => {
      if (filterMode === 'vencidos' && item.resumo.valor_vencido <= 0) return false;
      if (filterMode === 'hoje' && item.resumo.valor_vence_hoje <= 0) return false;
      if (!q) return true;
      return (
        item.resumo.cliente_nome.toLowerCase().includes(q) ||
        (item.resumo.telefone || '').toLowerCase().includes(q) ||
        (item.resumo.cpf || '').toLowerCase().includes(q)
      );
    });
  }, [data.clientes, search, filterMode]);

  const selectedCliente = useMemo(() => {
    if (!selectedClienteId) return null;
    return data.clientes.find((c) => c.resumo.cliente_id === selectedClienteId) || null;
  }, [data.clientes, selectedClienteId]);

  const openBaixaModal = (cli: ClienteCrediarioAgrupado) => {
    const proximaParcela = cli.porVencimento[0]?.total_aberto || cli.resumo.saldo_aberto;
    setPayingCliente(cli);
    setValorAbater(proximaParcela > 0 ? proximaParcela.toFixed(2) : '');
    setFormaPgtoBaixa('pix');
    setDataPgtoBaixa(getHojeLocalISO());
    setObsBaixa('');
  };

  const handleConfirmBaixa = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payingCliente || submittingBaixa) return;

    const numericVal = Number(String(valorAbater).replace(',', '.'));
    if (Number.isNaN(numericVal) || numericVal <= 0) {
      toast.error('Informe um valor válido maior que zero.');
      return;
    }

    setSubmittingBaixa(true);
    try {
      const res = await baixarCrediarioFifo({
        empresaId,
        clienteId: payingCliente.resumo.cliente_id,
        valorPago: numericVal,
        formaPagamento: formaPgtoBaixa,
        dataPagamento: dataPgtoBaixa || getHojeLocalISO(),
        observacao: obsBaixa,
      });

      if (!res.ok) {
        const parsed = extractSupabaseError(
          res.error,
          'Não foi possível registrar o pagamento (verifique a RPC rpc_baixar_crediario_fifo).'
        );
        toast.error(parsed.message);
        setError(parsed);
        return;
      }

      const saldoRestante = Math.max(
        0,
        Number((payingCliente.resumo.saldo_aberto - numericVal).toFixed(2))
      );

      setReceiptInfo({
        clienteNome: payingCliente.resumo.cliente_nome,
        telefone: payingCliente.resumo.telefone || null,
        valorPago: numericVal,
        formaPagamento: formaPgtoBaixa,
        dataPagamento: dataPgtoBaixa || getHojeLocalISO(),
        saldoRestante,
      });

      setPayingCliente(null);
      toast.success('Pagamento baixado com sucesso!');
      await loadData();
      onDataChanged(); // Refresh global: Crediário, Caixa & Extrato e Dashboard
    } finally {
      setSubmittingBaixa(false);
    }
  };

  const handleSendCarneWhatsApp = (cli: ClienteCrediarioAgrupado) => {
    const message = buildCrediarioCarneMessage({
      lojaNome,
      cliente: cli,
      chavePix: empresa?.chave_pix || null,
    });
    const url = buildWhatsAppUrl(cli.resumo.telefone, message);
    if (!url) {
      toast.error('Cliente sem telefone válido para WhatsApp.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const handleSendReceiptWhatsApp = () => {
    if (!receiptInfo) return;
    const message = buildCrediarioComprovanteMessage({
      lojaNome,
      clienteNome: receiptInfo.clienteNome,
      valorPago: receiptInfo.valorPago,
      formaPagamento: receiptInfo.formaPagamento,
      dataPagamento: receiptInfo.dataPagamento,
      saldoRestante: receiptInfo.saldoRestante,
    });
    const url = buildWhatsAppUrl(receiptInfo.telefone, message);
    if (!url) {
      toast.error('Cliente sem telefone válido para WhatsApp.');
      return;
    }
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.target = '_blank';
    anchor.rel = 'noopener noreferrer';
    anchor.click();
  };

  const toggleContrato = (id: string) => {
    setExpandedContratos((prev) => ({ ...prev, [id]: !prev[id] }));
  };

  return (
    <div className="space-y-4">
      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* 4 KPIs no topo */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5">
        <button
          type="button"
          onClick={() => setFilterMode('todos')}
          className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            filterMode === 'todos'
              ? 'bg-primary-soft/60 border-primary'
              : 'bg-surface border-border hover:border-primary/40'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-muted uppercase tracking-wide">
              Total em Crediário
            </span>
            <CreditCard className="w-4 h-4 text-primary shrink-0" />
          </div>
          <p className="mt-1.5 text-lg sm:text-xl font-black font-mono-num text-ink">
            {formatBRL(data.totalEmCrediario)}
          </p>
          <p className="text-[10px] text-muted mt-0.5">
            {data.clientes.filter((c) => c.resumo.saldo_aberto > 0).length} cliente(s) ativo(s)
          </p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'vencidos' ? 'todos' : 'vencidos')}
          className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            filterMode === 'vencidos'
              ? 'bg-rose-50 dark:bg-rose-950/50 border-rose-500'
              : 'bg-surface border-border hover:border-rose-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-rose-600 dark:text-rose-400 uppercase tracking-wide">
              Vencidos
            </span>
            <AlertTriangle className="w-4 h-4 text-rose-600 dark:text-rose-400 shrink-0" />
          </div>
          <p className="mt-1.5 text-lg sm:text-xl font-black font-mono-num text-rose-600 dark:text-rose-400">
            {formatBRL(data.totalVencidos)}
          </p>
          <p className="text-[10px] text-muted mt-0.5">Parcelas em atraso</p>
        </button>

        <button
          type="button"
          onClick={() => setFilterMode(filterMode === 'hoje' ? 'todos' : 'hoje')}
          className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer ${
            filterMode === 'hoje'
              ? 'bg-amber-50 dark:bg-amber-950/50 border-amber-500'
              : 'bg-surface border-border hover:border-amber-400'
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-amber-600 dark:text-amber-400 uppercase tracking-wide">
              Vence Hoje
            </span>
            <Calendar className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
          </div>
          <p className="mt-1.5 text-lg sm:text-xl font-black font-mono-num text-amber-600 dark:text-amber-400">
            {formatBRL(data.totalVenceHoje)}
          </p>
          <p className="text-[10px] text-muted mt-0.5">{formatarDataBR(getHojeLocalISO())}</p>
        </button>

        <div className="p-3.5 rounded-2xl border border-emerald-200 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/35 text-left">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-emerald-700 dark:text-emerald-300 uppercase tracking-wide">
              Recebido no Mês
            </span>
            <Wallet className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
          </div>
          <p className="mt-1.5 text-lg sm:text-xl font-black font-mono-num text-emerald-700 dark:text-emerald-300">
            {formatBRL(data.recebidoNoMes)}
          </p>
          <p className="text-[10px] text-emerald-800/70 dark:text-emerald-200/70 mt-0.5">
            Entradas de crediário
          </p>
        </div>
      </div>

      {/* Busca */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar cliente por nome, CPF ou telefone..."
          className="w-full h-10 pl-9 pr-3 rounded-xl border border-border bg-surface text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {/* Lista agrupada por cliente */}
      {loading ? (
        <div className="space-y-2">
          {[1, 2, 3].map((i) => (
            <SkeletonBlock key={i} className="h-24 w-full rounded-2xl" />
          ))}
        </div>
      ) : data.schemaMissing ? (
        <EmptyState
          icon={<CreditCard className="w-5 h-5" />}
          title="Crediário ainda não ativado no banco"
          description="Execute a migração das tabelas crediario_contratos, crediario_parcelas, vw_crediario_resumo_vencimento e rpc_baixar_crediario_fifo no Supabase."
        />
      ) : filteredClientes.length === 0 ? (
        <EmptyState
          icon={<CreditCard className="w-5 h-5" />}
          title="Nenhum contrato de crediário encontrado"
          description="As vendas realizadas na forma Crediário Próprio aparecerão aqui agrupadas por cliente."
        />
      ) : (
        <div className="space-y-2.5 pb-12">
          {filteredClientes.map((cli) => {
            const { resumo, porVencimento } = cli;
            const hasVencido = resumo.valor_vencido > 0;
            const hasHoje = resumo.valor_vence_hoje > 0;
            return (
              <div
                key={resumo.cliente_id}
                role="button"
                tabIndex={0}
                onClick={() => setSelectedClienteId(resumo.cliente_id)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    setSelectedClienteId(resumo.cliente_id);
                  }
                }}
                className="p-3.5 rounded-2xl border border-border bg-surface hover:border-primary/50 transition-colors cursor-pointer space-y-2.5"
              >
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-sm font-bold text-ink truncate">
                        {resumo.cliente_nome}
                      </span>
                      {hasVencido && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 dark:bg-rose-950/60 text-rose-700 dark:text-rose-300">
                          Vencido {formatBRL(resumo.valor_vencido)}
                        </span>
                      )}
                      {!hasVencido && hasHoje && (
                        <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-amber-100 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300">
                          Vence hoje
                        </span>
                      )}
                    </div>
                    <p className="text-[11px] text-muted mt-0.5">
                      {resumo.qtd_contratos_ativos || 0} contrato(s) ·{' '}
                      {resumo.qtd_parcelas_abertas || 0} parcela(s) aberta(s)
                      {resumo.proximo_vencimento
                        ? ` · Próx. venc.: ${formatarDataBR(resumo.proximo_vencimento)}`
                        : ''}
                    </p>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="text-base font-black font-mono-num text-ink">
                      {formatBRL(resumo.saldo_aberto)}
                    </p>
                    {resumo.limite_crediario && Number(resumo.limite_crediario) > 0 && (
                      <p className="text-[10px] font-mono-num text-muted">
                        Limite: {formatBRL(resumo.limite_crediario)}
                      </p>
                    )}
                  </div>
                </div>

                {/* Agrupamento por data de vencimento */}
                {porVencimento.length > 0 && (
                  <div className="flex flex-wrap gap-1.5">
                    {porVencimento.slice(0, 4).map((dv) => (
                      <span
                        key={dv.data_vencimento}
                        className={`px-2 py-0.5 rounded-lg text-[10px] font-mono-num font-bold border ${
                          dv.status === 'vencida'
                            ? 'bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 border-rose-200 dark:border-rose-800/60'
                            : dv.status === 'hoje'
                            ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                            : 'bg-surface-2 text-ink border-border'
                        }`}
                      >
                        {formatarDataBR(dv.data_vencimento).slice(0, 5)}: {formatBRL(dv.total_aberto)}
                      </span>
                    ))}
                    {porVencimento.length > 4 && (
                      <span className="px-2 py-0.5 rounded-lg text-[10px] font-semibold text-muted bg-surface-2 border border-border">
                        +{porVencimento.length - 4} data(s)
                      </span>
                    )}
                  </div>
                )}

                <div
                  className="flex flex-wrap items-center gap-2 pt-1 border-t border-border/60"
                  onClick={(e) => e.stopPropagation()}
                >
                  <Button
                    type="button"
                    size="sm"
                    variant="gradient"
                    disabled={resumo.saldo_aberto <= 0}
                    onClick={() => openBaixaModal(cli)}
                    leftIcon={<Banknote className="w-3.5 h-3.5" />}
                    className="h-8 px-3 text-xs rounded-lg"
                  >
                    Receber / Abater
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => handleSendCarneWhatsApp(cli)}
                    leftIcon={<MessageCircle className="w-3.5 h-3.5 text-emerald-600" />}
                    className="h-8 px-3 text-xs rounded-lg"
                  >
                    Enviar Carnê / Resumo
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Visão em tela cheia do cliente / contratos e parcelas */}
      <FullScreenDetailOverlay
        open={Boolean(selectedCliente)}
        onClose={() => setSelectedClienteId(null)}
        backLabel="Voltar"
        maxWidthClass="max-w-3xl"
        headerTone="gradient"
        icon={<CreditCard className="w-4 h-4" />}
        title={selectedCliente?.resumo.cliente_nome || 'Crediário'}
        subtitle={
          selectedCliente
            ? `Saldo aberto: ${formatBRL(selectedCliente.resumo.saldo_aberto)}`
            : undefined
        }
      >
        {selectedCliente && (
          <div className="space-y-4">
            {/* Resumo por data de vencimento consolidada */}
            <div className="p-4 rounded-2xl bg-surface border border-border shadow-sm space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="text-sm font-bold text-ink">
                    Consolidado por Data de Vencimento
                  </h3>
                  <p className="text-[11px] text-muted">
                    Soma todas as parcelas em aberto de diferentes contratos que vencem no mesmo dia.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button
                    size="sm"
                    variant="gradient"
                    disabled={selectedCliente.resumo.saldo_aberto <= 0}
                    onClick={() => openBaixaModal(selectedCliente)}
                    leftIcon={<Banknote className="w-3.5 h-3.5" />}
                  >
                    Receber / Abater
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => handleSendCarneWhatsApp(selectedCliente)}
                    leftIcon={<MessageCircle className="w-3.5 h-3.5 text-emerald-600" />}
                  >
                    WhatsApp
                  </Button>
                </div>
              </div>

              {selectedCliente.porVencimento.length === 0 ? (
                <p className="text-xs text-muted">Nenhuma parcela em aberto.</p>
              ) : (
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {selectedCliente.porVencimento.map((dv) => (
                    <div
                      key={dv.data_vencimento}
                      className={`p-2.5 rounded-xl border ${
                        dv.status === 'vencida'
                          ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60'
                          : dv.status === 'hoje'
                          ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60'
                          : 'bg-surface-2 border-border'
                      }`}
                    >
                      <p className="text-[11px] font-bold text-muted">
                        {formatarDataBR(dv.data_vencimento)}
                        {dv.status === 'vencida' ? ' · VENCIDA' : dv.status === 'hoje' ? ' · HOJE' : ''}
                      </p>
                      <p className="text-sm font-black font-mono-num text-ink mt-0.5">
                        {formatBRL(dv.total_aberto)}
                      </p>
                      <p className="text-[10px] text-muted">{dv.qtd_parcelas} parcela(s)</p>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Contratos individuais expandíveis */}
            <div className="space-y-2.5">
              {selectedCliente.contratos.map((ct, idx) => {
                const isExpanded = expandedContratos[ct.id] ?? true;
                const pagas = ct.parcelas.filter((p) => p.status === 'pago').length;
                const totalP = ct.parcelas.length || ct.qtd_parcelas;
                const saldoCt = ct.parcelas
                  .filter((p) => p.status !== 'pago' && p.status !== 'cancelada')
                  .reduce(
                    (acc, p) =>
                      acc + Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0)),
                    0
                  );

                return (
                  <div
                    key={ct.id}
                    className="rounded-2xl bg-surface border border-border overflow-hidden"
                  >
                    <button
                      type="button"
                      onClick={() => toggleContrato(ct.id)}
                      className="w-full px-4 py-3 flex items-center justify-between gap-2 text-left hover:bg-surface-2/60 cursor-pointer"
                    >
                      <div>
                        <p className="text-xs font-bold text-ink">
                          Contrato #{idx + 1}
                          {ct.descricao ? ` · ${ct.descricao}` : ct.pedido_id ? ` · Pedido #${ct.pedido_id.slice(0, 6)}` : ''}
                        </p>
                        <p className="text-[11px] text-muted">
                          Total: {formatBRL(ct.valor_total)} · {pagas}/{totalP} paga(s) · Dia venc. {ct.dia_vencimento}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono-num text-sm font-black text-primary">
                          {formatBRL(saldoCt)}
                        </span>
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4 text-muted" />
                        ) : (
                          <ChevronDown className="w-4 h-4 text-muted" />
                        )}
                      </div>
                    </button>

                    {isExpanded && (
                      <div className="divide-y divide-border border-t border-border">
                        {ct.parcelas.map((p) => {
                          const restante = Math.max(
                            0,
                            (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0)
                          );
                          const isPaid = p.status === 'pago' || restante <= 0.009;
                          const dv = String(p.data_vencimento || '').slice(0, 10);
                          const isLate = !isPaid && dv && dv < getHojeLocalISO();
                          return (
                            <div
                              key={p.id}
                              className="px-4 py-2.5 flex items-center justify-between gap-2 text-xs"
                            >
                              <div>
                                <p className="font-semibold text-ink">
                                  Parcela {p.numero_parcela}/{totalP} · Venc. {formatarDataBR(dv)}
                                </p>
                                <p className="text-[10px] text-muted">
                                  Original: {formatBRL(p.valor_parcela)}
                                  {Number(p.valor_pago) > 0
                                    ? ` · Pago: ${formatBRL(p.valor_pago)}`
                                    : ''}
                                </p>
                              </div>
                              <div className="text-right shrink-0">
                                {isPaid ? (
                                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300">
                                    <CheckCircle2 className="w-3 h-3" />
                                    Paga
                                  </span>
                                ) : (
                                  <span
                                    className={`font-mono-num font-bold ${
                                      isLate
                                        ? 'text-rose-600 dark:text-rose-400'
                                        : 'text-ink'
                                    }`}
                                  >
                                    {formatBRL(restante)}
                                    {isLate ? ' (Vencida)' : ''}
                                  </span>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </FullScreenDetailOverlay>

      {/* Modal Receber / Abater (FIFO) */}
      <ModalShell
        open={Boolean(payingCliente)}
        onClose={() => !submittingBaixa && setPayingCliente(null)}
        title="Receber / Abater Crediário"
        subtitle={
          payingCliente
            ? `${payingCliente.resumo.cliente_nome} · Saldo: ${formatBRL(payingCliente.resumo.saldo_aberto)}`
            : undefined
        }
        icon={<Banknote className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="md"
      >
        {payingCliente && (
          <form onSubmit={handleConfirmBaixa} className="p-4 space-y-3">
            {/* Atalhos rápidos */}
            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Atalhos rápidos
              </label>
              <div className="grid grid-cols-3 gap-1.5">
                <button
                  type="button"
                  onClick={() => {
                    const firstDue =
                      payingCliente.porVencimento[0]?.total_aberto ||
                      payingCliente.resumo.saldo_aberto;
                    setValorAbater(firstDue.toFixed(2));
                  }}
                  className="h-8 px-2 rounded-lg border border-border bg-surface-2 text-[11px] font-bold text-ink hover:border-primary cursor-pointer"
                >
                  Parcela Atual
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setValorAbater((payingCliente.resumo.saldo_aberto * 0.5).toFixed(2))
                  }
                  className="h-8 px-2 rounded-lg border border-border bg-surface-2 text-[11px] font-bold text-ink hover:border-primary cursor-pointer"
                >
                  50%
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setValorAbater(payingCliente.resumo.saldo_aberto.toFixed(2))
                  }
                  className="h-8 px-2 rounded-lg border border-border bg-surface-2 text-[11px] font-bold text-ink hover:border-primary cursor-pointer"
                >
                  Total
                </button>
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Valor a Receber (R$) *
              </label>
              <input
                required
                type="number"
                step="0.01"
                min="0.01"
                inputMode="decimal"
                value={valorAbater}
                onChange={(e) => setValorAbater(e.target.value)}
                className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base font-mono-num font-bold text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Forma de Pagamento
                </label>
                <select
                  value={formaPgtoBaixa}
                  onChange={(e) => setFormaPgtoBaixa(e.target.value as any)}
                  className="w-full h-9 px-2.5 bg-surface-2 border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary"
                >
                  <option value="pix">PIX</option>
                  <option value="dinheiro">Dinheiro</option>
                  <option value="cartao">Cartão</option>
                  <option value="transferencia">Transferência</option>
                </select>
              </div>
              <div className="space-y-1">
                <label className="block text-[11px] font-semibold text-muted">
                  Data do Pagamento
                </label>
                <input
                  type="date"
                  value={dataPgtoBaixa}
                  onChange={(e) => setDataPgtoBaixa(e.target.value)}
                  className="w-full h-9 px-2.5 bg-surface-2 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-[11px] font-semibold text-muted">
                Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: Pago via Pix para a loja..."
                value={obsBaixa}
                onChange={(e) => setObsBaixa(e.target.value)}
                className="w-full h-9 px-3 bg-surface-2 border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                disabled={submittingBaixa}
                onClick={() => setPayingCliente(null)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={submittingBaixa}
                className="flex-[2]"
              >
                Confirmar Baixa (FIFO)
              </Button>
            </div>
          </form>
        )}
      </ModalShell>

      {/* Tela pós-pagamento com Enviar Comprovante no WhatsApp */}
      <ModalShell
        open={Boolean(receiptInfo)}
        onClose={() => setReceiptInfo(null)}
        title="Pagamento Registrado"
        subtitle={receiptInfo?.clienteNome}
        icon={<CheckCircle2 className="w-5 h-5" />}
        headerTone="success"
        maxWidth="md"
      >
        {receiptInfo && (
          <div className="p-4 space-y-4">
            <div className="p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 space-y-1.5 text-sm">
              <p className="flex justify-between">
                <span className="text-muted">Valor recebido:</span>
                <strong className="font-mono-num text-emerald-700 dark:text-emerald-300">
                  {formatBRL(receiptInfo.valorPago)}
                </strong>
              </p>
              <p className="flex justify-between">
                <span className="text-muted">Data:</span>
                <strong className="text-ink">{formatarDataBR(receiptInfo.dataPagamento)}</strong>
              </p>
              <p className="flex justify-between">
                <span className="text-muted">Saldo restante:</span>
                <strong className="font-mono-num text-ink">
                  {formatBRL(receiptInfo.saldoRestante)}
                </strong>
              </p>
            </div>

            <div className="flex flex-col sm:flex-row gap-2">
              <Button
                type="button"
                variant="gradient"
                onClick={handleSendReceiptWhatsApp}
                leftIcon={<MessageCircle className="w-4 h-4" />}
                className="flex-1"
              >
                Enviar Comprovante no WhatsApp
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setReceiptInfo(null)}
              >
                Fechar
              </Button>
            </div>
          </div>
        )}
      </ModalShell>
    </div>
  );
};
