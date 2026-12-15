import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Truck, Wallet, X } from 'lucide-react';
import { formatBRL } from '../lib/format';
import {
  OrderCompletionMode,
  PaymentMethod,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

export interface OrderCompletionSubmission {
  modoPagamento: OrderCompletionMode;
  formaPagamento: PaymentMethod;
  custoEntrega: number;
  custoCategoria: string;
}

interface OrderCompletionModalProps {
  order: Pedido | null;
  currentUser?: UsuarioEquipe | null;
  submitting: boolean;
  error: SupabaseErrorState | null;
  onDismissError: () => void;
  onCancel: () => void;
  onConfirm: (submission: OrderCompletionSubmission) => void;
}

const CASH_PAYMENT_METHODS: Array<{ id: Exclude<PaymentMethod, 'fiado'>; label: string }> = [
  { id: 'pix', label: 'PIX' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'cartao', label: 'Cartão' },
];

export const OrderCompletionModal: React.FC<OrderCompletionModalProps> = ({
  order,
  currentUser = null,
  submitting,
  error,
  onDismissError,
  onCancel,
  onConfirm,
}) => {
  const [modoPagamento, setModoPagamento] = useState<OrderCompletionMode>('total');
  const [formaPagamento, setFormaPagamento] = useState<PaymentMethod>('pix');
  const [custoEntregaInput, setCustoEntregaInput] = useState('0');
  const [custoCategoria, setCustoCategoria] = useState('Uber / Frete');
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  const canManageOrderFinance =
    !currentUser ||
    currentUser.perfil === 'admin' ||
    (Boolean(currentUser.lancar_despesas) &&
      currentUser.perfil !== 'vendedor' &&
      currentUser.perfil !== 'entregador');

  useEffect(() => {
    if (!order) return;

    const isFiado =
      order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';

    if (isFiado && order.clientes?.tipo_cliente === 'revenda') {
      setModoPagamento('fiado');
      setFormaPagamento('fiado');
    } else {
      setModoPagamento('total');
      setFormaPagamento(
        order.forma_pagamento && order.forma_pagamento !== 'fiado'
          ? order.forma_pagamento
          : 'pix'
      );
    }

    setCustoEntregaInput('0');
    setCustoCategoria('Uber / Frete');
    setLocalValidationError(null);
  }, [order]);

  const valorProdutos = Number(order?.valor_produtos) || 0;
  const taxaEntrega = Number(order?.taxa_entrega) || 0;
  const valorTotal = Number(order?.valor_total) || 0;
  const isReseller = order?.clientes?.tipo_cliente === 'revenda';

  const custoParsed = useMemo(() => {
    const num = Number(String(custoEntregaInput).replace(',', '.'));
    return Number.isFinite(num) && num > 0 ? Number(num.toFixed(2)) : 0;
  }, [custoEntregaInput]);

  if (!order) return null;

  const handleSelectMode = (nextMode: OrderCompletionMode) => {
    setLocalValidationError(null);
    setModoPagamento(nextMode);
    if (nextMode === 'fiado') {
      setFormaPagamento('fiado');
    } else if (formaPagamento === 'fiado') {
      setFormaPagamento('pix');
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setLocalValidationError(null);

    if (modoPagamento === 'fiado' && !isReseller) {
      setLocalValidationError('Pagamento em Fiado é exclusivo para clientes Revenda.');
      return;
    }

    const effectiveMethod: PaymentMethod =
      modoPagamento === 'fiado'
        ? 'fiado'
        : formaPagamento === 'fiado'
        ? 'pix'
        : formaPagamento;

    onConfirm({
      modoPagamento,
      formaPagamento: effectiveMethod,
      custoEntrega: canManageOrderFinance ? custoParsed : 0,
      custoCategoria: custoCategoria || 'Uber / Frete',
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full max-w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />

        <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-50 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-ink truncate">
                Concluir Entrega e Integrar Financeiro
              </h2>
              <p className="text-xs text-muted truncate">
                {order.cliente_nome} ·{' '}
                {isReseller ? 'Cliente Revenda' : 'Cliente Final'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={submitting}
            onClick={onCancel}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0 disabled:opacity-50"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 sm:p-6 space-y-5">
          <SupabaseErrorAlert error={error} onDismiss={onDismissError} />

          {localValidationError && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-medium text-red-700">
              {localValidationError}
            </div>
          )}

          {/* Resumo dos Valores do Pedido */}
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-border grid grid-cols-3 gap-2 text-center">
            <div>
              <span className="text-[11px] text-muted block">Mercadorias</span>
              <strong className="font-mono-num text-sm text-ink">
                {formatBRL(valorProdutos)}
              </strong>
            </div>
            <div>
              <span className="text-[11px] text-muted block">Taxa Entrega</span>
              <strong className="font-mono-num text-sm text-ink">
                {formatBRL(taxaEntrega)}
              </strong>
            </div>
            <div>
              <span className="text-[11px] text-muted block">Total Pedido</span>
              <strong className="font-mono-num text-sm text-primary">
                {formatBRL(valorTotal)}
              </strong>
            </div>
          </div>

          {/* Modo de Pagamento na Conclusão */}
          <div className="space-y-2">
            <label className="block text-xs font-semibold text-muted">
              Como o pagamento foi realizado na entrega?
            </label>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => handleSelectMode('total')}
                className={`min-h-[52px] px-3 py-2 rounded-xl border text-left transition-colors cursor-pointer ${
                  modoPagamento === 'total'
                    ? 'border-primary bg-teal-50/70 text-ink'
                    : 'border-border bg-white text-muted hover:text-ink'
                }`}
              >
                <span className="block text-xs font-bold text-ink">
                  Totalmente Pago
                </span>
                <span className="block text-[11px] text-muted">
                  Lança em Mercadorias e Entregas
                </span>
              </button>

              <button
                type="button"
                disabled={!isReseller}
                onClick={() => handleSelectMode('fiado')}
                className={`min-h-[52px] px-3 py-2 rounded-xl border text-left transition-colors ${
                  !isReseller
                    ? 'border-border bg-slate-50 text-muted opacity-50 cursor-not-allowed'
                    : modoPagamento === 'fiado'
                    ? 'border-amber-500 bg-amber-50/70 text-ink cursor-pointer'
                    : 'border-border bg-white text-muted hover:text-ink cursor-pointer'
                }`}
              >
                <span className="block text-xs font-bold text-ink">
                  Fiado (Revenda)
                </span>
                <span className="block text-[11px] text-muted">
                  {isReseller ? 'Vai para carteira de fiado' : 'Exclusivo revenda'}
                </span>
              </button>
            </div>
          </div>

          {/* Forma de Pagamento (quando pago) */}
          {modoPagamento !== 'fiado' && (
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Forma do Pagamento Recebido
              </label>
              <div className="grid grid-cols-3 gap-2">
                {CASH_PAYMENT_METHODS.map((pm) => (
                  <button
                    key={pm.id}
                    type="button"
                    onClick={() => setFormaPagamento(pm.id)}
                    className={`min-h-[42px] px-3 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      formaPagamento === pm.id
                        ? 'bg-ink text-white border-ink'
                        : 'bg-white text-muted border-border hover:text-ink'
                    }`}
                  >
                    {pm.label}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Prévia Contábil Transparente */}
          {modoPagamento === 'total' && (
            <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200 flex items-start gap-2.5">
              <Wallet className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <div className="text-xs text-emerald-950 space-y-0.5">
                <p className="font-bold">Lançamento separado em financeiro_extrato:</p>
                <p className="tabular-nums">
                  • Conta <strong>Mercadorias</strong>: +{formatBRL(valorProdutos)}
                  {taxaEntrega > 0 && (
                    <>
                      {' · '}Conta <strong>Entregas</strong>: +{formatBRL(taxaEntrega)}
                    </>
                  )}
                </p>
              </div>
            </div>
          )}

          {modoPagamento === 'fiado' && (
            <div className="p-3.5 rounded-2xl bg-amber-50/80 border border-amber-200 flex items-start gap-2.5">
              <Wallet className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
              <div className="text-xs text-amber-950 space-y-0.5">
                <p className="font-bold">Sem entrada imediata no caixa</p>
                <p>
                  Mantém o pedido no saldo devedor do revendedor até o recebimento na carteira.
                </p>
              </div>
            </div>
          )}

          {/* Custo real da entrega (somente gestão financeira autorizada) */}
          {canManageOrderFinance && (
            <div className="p-3.5 rounded-2xl bg-slate-50 border border-border space-y-2.5">
              <div className="flex items-center gap-2">
                <Truck className="w-4 h-4 text-muted shrink-0" />
                <div>
                  <p className="text-xs font-bold text-ink">
                    Custo Real da Entrega (Opcional)
                  </p>
                  <p className="text-[11px] text-muted">
                    Lança saída na conta Entregas junto com a conclusão do pedido.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Valor do custo (R$)
                  </label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    inputMode="decimal"
                    placeholder="0,00"
                    value={custoEntregaInput}
                    onChange={(e) => setCustoEntregaInput(e.target.value)}
                    className="w-full min-w-0 min-h-[42px] px-3 py-2 bg-white border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1 min-w-0">
                  <label className="block text-[11px] font-semibold text-muted">
                    Categoria
                  </label>
                  <select
                    value={custoCategoria}
                    onChange={(e) => setCustoCategoria(e.target.value)}
                    className="w-full min-w-0 max-w-full min-h-[42px] px-3 py-2 bg-white border border-border rounded-xl text-xs font-medium text-ink outline-none focus:border-primary"
                  >
                    <option value="Uber / Frete">Uber / Frete</option>
                    <option value="Motoboy">Motoboy</option>
                    <option value="Combustível">Combustível</option>
                    <option value="Manutenção">Manutenção</option>
                    <option value="Outros">Outros</option>
                  </select>
                </div>
              </div>
            </div>
          )}

          <div className="flex gap-2.5 pt-1">
            <button
              type="button"
              disabled={submitting}
              onClick={onCancel}
              className="flex-1 min-h-[44px] rounded-xl border border-border text-xs font-semibold text-muted hover:bg-slate-50 cursor-pointer disabled:opacity-50"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-xs font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
            >
              {submitting ? 'Confirmando entrega...' : 'Confirmar Entrega e Financeiro'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
