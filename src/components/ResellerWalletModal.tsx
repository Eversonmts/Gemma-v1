import React, { useCallback, useEffect, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, CheckCircle2, MessageCircle, Wallet, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildWhatsAppUrl, formatBRL, formatShortDate, todayISO } from '../lib/format';
import { Cliente, RevendaPagamento } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface ResellerWalletModalProps {
  client: Cliente | null;
  onClose: () => void;
  onWalletUpdated: () => void;
}

export const ResellerWalletModal: React.FC<ResellerWalletModalProps> = ({
  client,
  onClose,
  onWalletUpdated,
}) => {
  const [freshClient, setFreshClient] = useState<Cliente | null>(client);
  const [ledger, setLedger] = useState<RevendaPagamento[]>([]);
  const [loading, setLoading] = useState(false);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  const [showPayForm, setShowPayForm] = useState(false);
  const [payValue, setPayValue] = useState('');
  const [payDate, setPayDate] = useState(todayISO());
  const [payNote, setPayNote] = useState('');
  const [saving, setSaving] = useState(false);

  const loadWallet = useCallback(async (targetId: string) => {
    setLoading(true);
    setModalError(null);
    try {
      const [cliRes, ledRes] = await Promise.all([
        supabase.from('clientes').select('*').eq('id', targetId).single(),
        supabase
          .from('revenda_pagamentos')
          .select('*')
          .eq('cliente_id', targetId)
          .order('created_at', { ascending: false }),
      ]);

      if (cliRes.error) {
        setModalError(extractSupabaseError(cliRes.error));
        return;
      }
      if (ledRes.error) {
        setModalError(extractSupabaseError(ledRes.error));
        return;
      }

      setFreshClient(cliRes.data as Cliente);
      setLedger((ledRes.data || []) as RevendaPagamento[]);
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
    setPayValue('');
    setPayDate(todayISO());
    setPayNote('');
    loadWallet(client.id);
  }, [client, loadWallet]);

  if (!client) return null;

  const activeClient = freshClient || client;
  const currentBalance = Math.max(0, Number(activeClient.saldo_devedor) || 0);
  const waUrl = buildWhatsAppUrl(
    activeClient.telefone,
    `Olá ${activeClient.nome}, segue atualização do seu saldo em aberto: ${formatBRL(currentBalance)}.`
  );

  const handleOpenPayment = () => {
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
      // 1. Insert payment record in revenda_pagamentos
      const { error: ledErr } = await supabase.from('revenda_pagamentos').insert([
        {
          cliente_id: activeClient.id,
          tipo_lancamento: 'pagamento',
          valor: numericVal,
        },
      ]);

      if (ledErr) {
        setModalError(extractSupabaseError(ledErr));
        return;
      }

      // 2. Subtract from client's saldo_devedor
      const nextBalance = Math.max(0, Number((currentBalance - numericVal).toFixed(2)));
      const { error: cliErr } = await supabase
        .from('clientes')
        .update({ saldo_devedor: nextBalance })
        .eq('id', activeClient.id);

      if (cliErr) {
        setModalError(extractSupabaseError(cliErr));
        return;
      }

      // 3. Record realized cash inflow in movimentacoes_financeiras
      const obsSuffix = payNote.trim() ? ` (${payNote.trim()})` : '';
      const { error: movErr } = await supabase.from('movimentacoes_financeiras').insert([
        {
          tipo: 'entrada',
          categoria: 'Recebimento Fiado',
          descricao: `Abatimento Fiado - ${activeClient.nome}${obsSuffix}`,
          valor: numericVal,
          data_movimentacao: payDate || todayISO(),
        },
      ]);

      if (movErr) {
        setModalError(extractSupabaseError(movErr));
        return;
      }

      toast.success('Pagamento registrado e saldo atualizado');
      setShowPayForm(false);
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

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
        <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2 min-w-0">
            <Wallet className="w-5 h-5 text-primary shrink-0" />
            <div className="min-w-0">
              <h2 className="font-display text-lg font-bold text-ink truncate">
                Carteira de Fiado
              </h2>
              <p className="text-xs text-muted truncate">{activeClient.nome}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-6 space-y-5">
          <SupabaseErrorAlert
            error={modalError}
            onDismiss={() => setModalError(null)}
          />

          {/* Summary Balance Block */}
          <div className="p-4 rounded-2xl bg-slate-50 border border-border space-y-3">
            <div className="flex items-start justify-between gap-3">
              <div>
                <p className="text-xs font-medium text-muted">Saldo Devedor Atual</p>
                <p
                  className={`font-mono-num text-2xl sm:text-3xl font-bold mt-1 ${
                    currentBalance > 0 ? 'text-red-600' : 'text-emerald-700'
                  }`}
                >
                  {formatBRL(currentBalance)}
                </p>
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
              <button
                type="button"
                onClick={handleOpenPayment}
                className="min-h-[44px] px-4 py-2 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
              >
                <CheckCircle2 className="w-4 h-4" />
                Registrar Pagamento / Abater Fiado
              </button>

              {waUrl && (
                <a
                  href={waUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[44px] px-3.5 py-2 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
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
              className="p-4 rounded-2xl bg-white border border-primary/40 space-y-3"
            >
              <div className="flex items-center justify-between">
                <h3 className="font-display text-sm font-bold text-ink">
                  Lançar Abatimento / Pagamento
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

              <div className="grid grid-cols-2 gap-3">
                <div className="space-y-1">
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
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-xs font-semibold text-muted">Data</label>
                  <input
                    type="date"
                    value={payDate}
                    onChange={(e) => setPayDate(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
                  className="w-full min-h-[44px] px-3.5 py-2 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="flex gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setShowPayForm(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Confirmar Recebimento'}
                </button>
              </div>
            </form>
          )}

          {/* Ledger History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <h3 className="font-display text-sm font-bold text-ink">
                Extrato de Entregas e Pagamentos
              </h3>
              <span className="text-xs text-muted tabular-nums">
                {ledger.length} {ledger.length === 1 ? 'lançamento' : 'lançamentos'}
              </span>
            </div>

            {loading ? (
              <div className="space-y-2">
                {[1, 2].map((i) => (
                  <div key={i} className="h-14 rounded-xl bg-slate-100 animate-pulse" />
                ))}
              </div>
            ) : ledger.length === 0 ? (
              <div className="p-6 rounded-2xl border border-border text-center">
                <p className="text-sm font-medium text-ink">Nenhum lançamento nesta carteira</p>
                <p className="text-xs text-muted mt-1">
                  Entregas concluídas em fiado e pagamentos recebidos aparecerão aqui.
                </p>
              </div>
            ) : (
              <ul className="border border-border rounded-2xl divide-y divide-border overflow-hidden">
                {ledger.map((row) => {
                  const isPayment = row.tipo_lancamento === 'pagamento';
                  const rowDate = row.data_pagamento || row.created_at;
                  return (
                    <li
                      key={row.id}
                      className="px-4 py-3 flex items-center justify-between gap-3 bg-white"
                    >
                      <div className="flex items-center gap-3 min-w-0">
                        <span
                          className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 ${
                            isPayment
                              ? 'bg-emerald-50 text-emerald-700'
                              : 'bg-red-50 text-red-600'
                          }`}
                        >
                          {isPayment ? (
                            <ArrowDownLeft className="w-4 h-4" />
                          ) : (
                            <ArrowUpRight className="w-4 h-4" />
                          )}
                        </span>
                        <div className="min-w-0">
                          <p className="text-sm font-semibold text-ink truncate">
                            {isPayment ? 'Pagamento Recebido' : 'Entrega no Fiado'}
                          </p>
                          <p className="text-xs text-muted tabular-nums">
                            {formatShortDate(rowDate)}
                            {row.pedido_id ? ` · Pedido` : ''}
                          </p>
                        </div>
                      </div>

                      <span
                        className={`font-mono-num text-sm font-bold shrink-0 ${
                          isPayment ? 'text-emerald-700' : 'text-red-600'
                        }`}
                      >
                        {isPayment ? '- ' : '+ '}
                        {formatBRL(row.valor)}
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
