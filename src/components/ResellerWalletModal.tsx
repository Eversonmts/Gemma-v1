import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, MessageCircle, Wallet } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildWhatsAppUrl, formatBRL, formatShortDate, todayISO } from '../lib/format';
import {
  fetchFinanceiroSaldoFiadoByCliente,
  fetchPedidosFiadoCliente,
  fetchRevendaPagamentosCliente,
  registrarPagamentoFiado,
} from '../lib/financeApi';
import {
  Cliente,
  FinanceiroSaldoFiado,
  Pedido,
  RevendaPagamento,
  UsuarioEquipe,
} from '../types/gema';
import { FullScreenDetailOverlay } from './ui/FullScreenDetailOverlay';
import { Button } from './ui/Button';
import { SkeletonBlock } from './ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface ResellerWalletModalProps {
  client: Cliente | null;
  currentUser?: UsuarioEquipe | null;
  onClose: () => void;
  onWalletUpdated: () => void;
}

export const ResellerWalletModal: React.FC<ResellerWalletModalProps> = ({
  client,
  currentUser = null,
  onClose,
  onWalletUpdated,
}) => {
  const [freshClient, setFreshClient] = useState<Cliente | null>(client);
  const [fiadoSummary, setFiadoSummary] = useState<FinanceiroSaldoFiado | null>(null);
  const [fiadoOrders, setFiadoOrders] = useState<Pedido[]>([]);
  const [ledgerMovements, setLedgerMovements] = useState<RevendaPagamento[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  const [showPayForm, setShowPayForm] = useState(false);
  const [selectedPedidoId, setSelectedPedidoId] = useState('');
  const [payValue, setPayValue] = useState('');
  const [payDate, setPayDate] = useState(todayISO());
  const [payNote, setPayNote] = useState('');
  const [saving, setSaving] = useState(false);

  const loadWallet = useCallback(async (targetId: string) => {
    setLoading(true);
    setModalError(null);
    try {
      const [cliRes, summaryRes, ordersRes, ledgerRes] = await Promise.all([
        supabase
          .from('clientes')
          .select('*')
          .eq('id', targetId)
          .limit(1)
          .maybeSingle(),
        fetchFinanceiroSaldoFiadoByCliente(targetId),
        fetchPedidosFiadoCliente(targetId),
        fetchRevendaPagamentosCliente(targetId),
      ]);

      if (cliRes.error) {
        setModalError(extractSupabaseError(cliRes.error));
        return;
      }
      if (!summaryRes.ok && summaryRes.error) {
        setModalError(summaryRes.error);
        return;
      }
      if (!ordersRes.ok && ordersRes.error) {
        setModalError(ordersRes.error);
        return;
      }
      if (!ledgerRes.ok && ledgerRes.error) {
        setModalError(ledgerRes.error);
        return;
      }

      if (cliRes.data) setFreshClient(cliRes.data as Cliente);
      setFiadoSummary(summaryRes.data || null);
      setFiadoOrders(ordersRes.data || []);
      setLedgerMovements(ledgerRes.data || []);
    } catch (err: any) {
      setModalError(extractSupabaseError(err, 'Erro ao carregar carteira de fiado'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!client) return;
    setFreshClient(client);
    setShowPayForm(false);
    setSelectedPedidoId('');
    setPayValue('');
    setPayDate(todayISO());
    setPayNote('');
    loadWallet(client.id);
  }, [client, loadWallet]);

  if (!client) return null;

  const activeClient = freshClient || client;
  const currentBalance = Math.max(
    0,
    fiadoSummary
      ? Number(fiadoSummary.saldo_aberto) || 0
      : Number(activeClient.saldo_devedor) || 0
  );
  const mercadoriasAberto = Number(fiadoSummary?.mercadorias_aberto) || 0;
  const entregasAberto = Number(fiadoSummary?.entregas_aberto) || 0;

  const waUrl = buildWhatsAppUrl(
    activeClient.telefone,
    `Olá ${activeClient.nome}, segue atualização do seu saldo em aberto: ${formatBRL(currentBalance)}.`
  );

  const handleOpenPayment = () => {
    setSelectedPedidoId('');
    setPayValue(currentBalance > 0 ? String(currentBalance.toFixed(2)) : '');
    setPayDate(todayISO());
    setPayNote('');
    setModalError(null);
    setShowPayForm(true);
  };

  const handleRegisterPayment = async (e: React.FormEvent) => {
    e.preventDefault();
    const numericVal = Number(String(payValue).replace(',', '.'));
    if (!numericVal || numericVal <= 0) {
      toast.error('Informe um valor de pagamento maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      const res = await registrarPagamentoFiado(
        {
          clienteId: activeClient.id,
          pedidoId: selectedPedidoId || null,
          valor: Number(numericVal.toFixed(2)),
          data: payDate || todayISO(),
          observacao: payNote.trim() || null,
        },
        currentUser
      );

      if (!res.ok) {
        if (res.error) setModalError(res.error);
        return;
      }

      toast.success(
        `Recebimento de ${formatBRL(numericVal)} registrado na conta Mercadorias`
      );
      setShowPayForm(false);
      setSelectedPedidoId('');
      setPayValue('');
      setPayNote('');
      await loadWallet(activeClient.id);
      onWalletUpdated();
    } catch (err: any) {
      setModalError(extractSupabaseError(err, 'Erro ao registrar pagamento'));
    } finally {
      setSaving(false);
    }
  };

  const paymentReceipts = ledgerMovements.filter(
    (m) => m.tipo_lancamento === 'pagamento'
  );

  return (
    <FullScreenDetailOverlay
      open={Boolean(client)}
      onClose={onClose}
      backLabel="Voltar"
      maxWidthClass="max-w-3xl"
      headerTone="gradient"
      icon={<Wallet className="w-4 h-4" />}
      title="Carteira de Fiado"
      subtitle={activeClient.nome}
    >
      <div className="space-y-5 overflow-x-hidden min-w-0">
        <SupabaseErrorAlert
          error={modalError}
          onDismiss={() => setModalError(null)}
        />

        {/* Summary Balance Block */}
        <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3">
          <div className="flex items-start justify-between gap-3">
            <div>
              <p className="text-xs font-medium text-muted">Saldo Devedor Atual</p>
              <p
                className={`font-mono-num text-2xl sm:text-3xl font-extrabold mt-1 ${
                  currentBalance > 0
                    ? 'text-rose-600 dark:text-rose-400'
                    : 'text-emerald-700 dark:text-emerald-400'
                }`}
              >
                {formatBRL(currentBalance)}
              </p>
              {currentBalance > 0 && (
                <p className="mt-1.5 text-[11px] text-muted tabular-nums">
                  Mercadorias: {formatBRL(mercadoriasAberto)} · Taxa Entrega:{' '}
                  {formatBRL(entregasAberto)}
                </p>
              )}
            </div>
            <div className="text-right">
              <p className="text-xs font-medium text-muted">Última Entrega</p>
              <p className="text-sm font-semibold text-ink tabular-nums mt-1">
                {activeClient.data_ultima_entrega
                  ? formatShortDate(activeClient.data_ultima_entrega)
                  : 'Nenhuma'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-border">
            <Button
              type="button"
              variant="gradient"
              leftIcon={<CheckCircle2 className="w-4 h-4" />}
              onClick={handleOpenPayment}
            >
              Registrar Pagamento / Abater Fiado
            </Button>

            {waUrl && (
              <a
                href={waUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="min-h-[40px] px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
              >
                <MessageCircle className="w-4 h-4" />
                Cobrar
              </a>
            )}
          </div>
        </div>

        {/* Payment Form */}
        {showPayForm && (
          <form
            onSubmit={handleRegisterPayment}
            className="p-4 rounded-2xl bg-surface border border-primary/40 space-y-3"
          >
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <h3 className="font-display text-sm font-bold text-ink">
                Registrar Recebimento de Fiado
              </h3>
              {currentBalance > 0 && (
                <button
                  type="button"
                  onClick={() => setPayValue(String(currentBalance.toFixed(2)))}
                  className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                >
                  Quitar total ({formatBRL(currentBalance)})
                </button>
              )}
            </div>

            <p className="text-[11px] text-muted">
              Abate do saldo devedor do cliente e registra entrada automática na conta
              Mercadorias do financeiro.
            </p>

            {fiadoOrders.some((o) => o.status_pagamento !== 'pago') && (
              <div className="space-y-1">
                <label className="block text-xs font-semibold text-muted">
                  Vincular ao Pedido (opcional)
                </label>
                <select
                  value={selectedPedidoId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setSelectedPedidoId(pid);
                    if (pid) {
                      const ord = fiadoOrders.find((o) => o.id === pid);
                      if (ord && Number(ord.valor_total) > 0) {
                        setPayValue(String(Number(ord.valor_total).toFixed(2)));
                      }
                    } else if (currentBalance > 0) {
                      setPayValue(String(currentBalance.toFixed(2)));
                    }
                  }}
                  className="w-full min-h-[44px] px-3 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                >
                  <option value="">Baixa automática (mais antigo primeiro)</option>
                  {fiadoOrders
                    .filter((o) => o.status_pagamento !== 'pago')
                    .map((ord) => (
                      <option key={ord.id} value={ord.id}>
                        #{ord.id.slice(0, 8)} ·{' '}
                        {formatShortDate(ord.data_entrega || ord.created_at)} ·{' '}
                        {formatBRL(ord.valor_total)}
                        {ord.status_pagamento === 'parcial' ? ' (Parcial)' : ''}
                      </option>
                    ))}
                </select>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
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
                  placeholder="0,00"
                  value={payValue}
                  onChange={(e) => setPayValue(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="block text-xs font-semibold text-muted">Data</label>
                <input
                  type="date"
                  value={payDate}
                  onChange={(e) => setPayDate(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1">
              <label className="block text-xs font-semibold text-muted">
                Forma / Observação (opcional)
              </label>
              <input
                type="text"
                placeholder="Ex: PIX, Dinheiro, Transferência..."
                value={payNote}
                onChange={(e) => setPayNote(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2 bg-surface-2 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="flex gap-2 pt-1">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowPayForm(false)}
                className="flex-1"
              >
                Cancelar
              </Button>
              <Button
                type="submit"
                variant="gradient"
                loading={saving}
                className="flex-[2]"
              >
                {saving ? 'Processando...' : 'Confirmar Recebimento'}
              </Button>
            </div>
          </form>
        )}

        {/* Fiado Orders */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-ink">
              Pedidos no Fiado
            </h3>
            <span className="text-xs text-muted tabular-nums">
              {fiadoOrders.length}{' '}
              {fiadoOrders.length === 1 ? 'pedido' : 'pedidos'}
            </span>
          </div>

          {loading ? (
            <div className="space-y-2">
              {[1, 2].map((i) => (
                <SkeletonBlock key={i} className="h-14 w-full rounded-xl" />
              ))}
            </div>
          ) : fiadoOrders.length === 0 ? (
            <div className="p-5 rounded-2xl border border-border bg-surface-2/50 text-center">
              <p className="text-xs text-muted">
                Nenhum pedido fiado registrado para este revendedor.
              </p>
            </div>
          ) : (
            <ul className="border border-border rounded-2xl divide-y divide-border overflow-hidden">
              {fiadoOrders.map((ord) => (
                <li
                  key={ord.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 bg-surface"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-rose-50 dark:bg-rose-950/50 text-rose-600 dark:text-rose-300">
                      <ArrowUpRight className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">
                        Pedido #{ord.id.slice(0, 8)}
                      </p>
                      <p className="text-[11px] text-muted tabular-nums">
                        {formatShortDate(ord.data_entrega || ord.created_at)} · Merc:{' '}
                        {formatBRL(ord.valor_produtos)} · Ent:{' '}
                        {formatBRL(ord.taxa_entrega)}
                      </p>
                    </div>
                  </div>

                  <div className="text-right shrink-0">
                    <p className="font-mono-num text-sm font-bold text-ink">
                      {formatBRL(ord.valor_total)}
                    </p>
                    <p className="text-[10px] uppercase font-semibold text-muted">
                      {ord.status}
                      {ord.status_pagamento ? ` · ${ord.status_pagamento}` : ''}
                    </p>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </div>

        {/* Payment Receipts History */}
        <div className="space-y-2">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-sm font-bold text-ink">
              Histórico de Recebimentos
            </h3>
            <span className="text-xs text-muted tabular-nums">
              {paymentReceipts.length}{' '}
              {paymentReceipts.length === 1 ? 'recebimento' : 'recebimentos'}
            </span>
          </div>

          {!loading && paymentReceipts.length === 0 ? (
            <div className="p-5 rounded-2xl border border-border bg-surface-2/50 text-center">
              <p className="text-xs text-muted">
                Nenhum recebimento registrado para este revendedor.
              </p>
            </div>
          ) : (
            <ul className="border border-border rounded-2xl divide-y divide-border overflow-hidden">
              {paymentReceipts.map((rec) => (
                <li
                  key={rec.id}
                  className="px-4 py-3 flex items-center justify-between gap-3 bg-surface"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="w-9 h-9 rounded-xl flex items-center justify-center shrink-0 bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300">
                      <ArrowDownLeft className="w-4 h-4" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink truncate">
                        Pagamento Recebido
                        {rec.observacoes ? ` · ${rec.observacoes}` : ''}
                      </p>
                      <p className="text-[11px] text-muted tabular-nums">
                        {formatShortDate(rec.data_pagamento || rec.created_at)} ·
                        Lançado em Mercadorias
                      </p>
                    </div>
                  </div>

                  <span className="font-mono-num text-sm font-bold text-emerald-700 dark:text-emerald-400 shrink-0">
                    - {formatBRL(rec.valor)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
    </FullScreenDetailOverlay>
  );
};
