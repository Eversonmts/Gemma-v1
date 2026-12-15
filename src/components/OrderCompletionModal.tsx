import React, { useEffect, useMemo, useState } from 'react';
import { CheckCircle2, Truck, Wallet } from 'lucide-react';
import { formatBRL } from '../lib/format';
import {
  OrderCompletionMode,
  PaymentMethod,
  Pedido,
  UsuarioEquipe,
} from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';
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
    <ModalShell
      open={Boolean(order)}
      onClose={() => {
        if (!submitting) onCancel();
      }}
      maxWidth="lg"
      headerTone="gradient"
      icon={<CheckCircle2 className="w-5 h-5" />}
      title={canManageOrderFinance ? 'Concluir Entrega e Integrar Financeiro' : 'Confirmar Entrega'}
      subtitle={`${order.cliente_nome} · ${isReseller ? 'Cliente Revenda' : 'Cliente Final'}`}
    >
      <form onSubmit={handleSubmit} className="p-4 sm:p-6 space-y-5 overflow-x-hidden min-w-0">
        <SupabaseErrorAlert error={error} onDismiss={onDismissError} />

        {localValidationError && (
          <div className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-300">
            {localValidationError}
          </div>
        )}

        {/* Resumo dos Valores do Pedido */}
        <div className="p-4 rounded-2xl bg-surface-2 border border-border grid grid-cols-3 gap-2 text-center">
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
            <strong className="font-mono-num text-sm text-primary font-extrabold">
              {formatBRL(valorTotal)}
            </strong>
          </div>
        </div>

        {/* Modo de Pagamento na Conclusão */}
        <div className="space-y-2">
          <label className="block text-xs font-semibold text-muted">
            Como o pagamento foi realizado na entrega?
          </label>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleSelectMode('total')}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-colors cursor-pointer ${
                modoPagamento === 'total'
                  ? 'border-primary bg-primary-soft text-ink'
                  : 'border-border bg-surface text-muted hover:text-ink hover:bg-surface-2'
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
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-colors ${
                !isReseller
                  ? 'border-border bg-surface-2 text-muted opacity-50 cursor-not-allowed'
                  : modoPagamento === 'fiado'
                  ? 'border-amber-500 bg-amber-50/80 dark:bg-amber-950/40 text-ink cursor-pointer'
                  : 'border-border bg-surface text-muted hover:text-ink hover:bg-surface-2 cursor-pointer'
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
                      ? 'bg-primary text-white border-primary shadow-sm'
                      : 'bg-surface text-muted border-border hover:text-ink hover:bg-surface-2'
                  }`}
                >
                  {pm.label}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Prévia Contábil Transparente (somente gestão financeira) */}
        {canManageOrderFinance && modoPagamento === 'total' && (
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-2.5">
            <Wallet className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-950 dark:text-emerald-200 space-y-0.5">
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
          <div className="p-3.5 rounded-2xl bg-amber-50/80 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 flex items-start gap-2.5">
            <Wallet className="w-4 h-4 text-amber-700 dark:text-amber-300 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-950 dark:text-amber-200 space-y-0.5">
              <p className="font-bold">Sem entrada imediata no caixa</p>
              <p>
                Mantém o pedido no saldo devedor do revendedor até o recebimento na carteira.
              </p>
            </div>
          </div>
        )}

        {/* Custo real da entrega (somente gestão financeira autorizada) */}
        {canManageOrderFinance && (
          <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3">
            <div className="flex items-center gap-2">
              <Truck className="w-4 h-4 text-primary shrink-0" />
              <div>
                <p className="text-xs font-bold text-ink">
                  Valor pago ao motoboy / entrega (Opcional)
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
                  className="w-full min-w-0 min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                />
              </div>
              <div className="space-y-1 min-w-0">
                <label className="block text-[11px] font-semibold text-muted">
                  Categoria
                </label>
                <select
                  value={custoCategoria}
                  onChange={(e) => setCustoCategoria(e.target.value)}
                  className="w-full min-w-0 max-w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-xs font-medium text-ink outline-none focus:border-primary"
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
          <Button
            type="button"
            variant="outline"
            disabled={submitting}
            onClick={onCancel}
            className="flex-1"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="gradient"
            loading={submitting}
            className="flex-[2]"
          >
            {submitting
              ? 'Confirmando entrega...'
              : canManageOrderFinance
              ? 'Confirmar Entrega'
              : 'Confirmar Entrega'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
