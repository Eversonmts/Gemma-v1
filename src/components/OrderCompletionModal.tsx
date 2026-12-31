import React, { useEffect, useMemo, useState } from 'react';
import { Bike, Calendar, Car, CheckCircle2, Truck, Wallet } from 'lucide-react';
import {
  extractLocalISODate,
  formatarDataBR,
  formatBRL,
  getHojeLocalISO,
  getOntemLocalISO,
} from '../lib/format';
import {
  DeliveryOwnerType,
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
  tipoEntregador: DeliveryOwnerType;
  custoEntrega: number;
  custoCategoria: string;
  entregadorId: string | null;
  dataEntrega: string;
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

const PAYMENT_OPTIONS: Array<{
  id: 'pix' | 'dinheiro' | 'cartao' | 'fiado';
  label: string;
}> = [
  { id: 'pix', label: 'Pix' },
  { id: 'dinheiro', label: 'Dinheiro' },
  { id: 'cartao', label: 'Cartão' },
  { id: 'fiado', label: 'Fiado' },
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
  const [tipoEntregador, setTipoEntregador] = useState<DeliveryOwnerType>('proprio');
  const [custoEntregaInput, setCustoEntregaInput] = useState('');
  const [custoCategoria, setCustoCategoria] = useState('MotoUber');
  const [dataEntrega, setDataEntrega] = useState<string>(() => getHojeLocalISO());
  const [localValidationError, setLocalValidationError] = useState<string | null>(null);

  const canManageOrderFinance =
    !currentUser ||
    currentUser.perfil === 'admin' ||
    (Boolean(currentUser.lancar_despesas) &&
      currentUser.perfil !== 'vendedor' &&
      currentUser.perfil !== 'entregador');

  useEffect(() => {
    if (!order) return;

    const isResellerOrder = order.clientes?.tipo_cliente === 'revenda';
    const isFiado =
      order.status_pagamento === 'fiado' || order.forma_pagamento === 'fiado';

    if (isResellerOrder || isFiado) {
      setModoPagamento('fiado');
      setFormaPagamento('fiado');
    } else {
      setModoPagamento('total');
      setFormaPagamento(
        order.forma_pagamento &&
          order.forma_pagamento !== 'fiado' &&
          order.forma_pagamento !== 'nao_informado'
          ? order.forma_pagamento
          : 'pix'
      );
    }

    const savedCost = Number(order.custo_entrega) || 0;
    const initialMode: DeliveryOwnerType =
      order.tipo_entregador === 'motouber' || savedCost > 0 ? 'motouber' : 'proprio';
    setTipoEntregador(initialMode);
    setCustoEntregaInput(
      initialMode === 'motouber' && savedCost > 0 ? savedCost.toFixed(2) : ''
    );
    setCustoCategoria(initialMode === 'motouber' ? 'MotoUber' : 'Uber / Frete');
    setDataEntrega(getHojeLocalISO());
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

  const effectiveCusto = tipoEntregador === 'motouber' ? custoParsed : 0;
  const saldoEntregaSimulado = Number((taxaEntrega - effectiveCusto).toFixed(2));
  const saldoEntregaPositivo = saldoEntregaSimulado >= 0;

  const isOrderFiado =
    order?.forma_pagamento === 'fiado' || order?.status_pagamento === 'fiado';
  const canKeepFiado = isReseller || isOrderFiado;

  const handleSelectPaymentOption = (
    method: 'pix' | 'dinheiro' | 'cartao' | 'fiado'
  ) => {
    setLocalValidationError(null);
    if (method === 'fiado') {
      if (!canKeepFiado) return;
      setModoPagamento('fiado');
      setFormaPagamento('fiado');
    } else {
      setModoPagamento('total');
      setFormaPagamento(method);
    }
  };

  const handleSelectDeliveryMode = (mode: DeliveryOwnerType) => {
    setTipoEntregador(mode);
    if (mode === 'proprio') {
      setCustoEntregaInput('');
    } else {
      setCustoCategoria('MotoUber');
      if (custoParsed === 0 && (Number(order.custo_entrega) || 0) > 0) {
        setCustoEntregaInput(Number(order.custo_entrega).toFixed(2));
      }
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;

    setLocalValidationError(null);

    if (modoPagamento === 'fiado' && !canKeepFiado) {
      setLocalValidationError('Pagamento em Fiado é exclusivo para clientes Revenda ou pedidos já marcados como Fiado.');
      return;
    }

    const cleanDeliveryDate = extractLocalISODate(dataEntrega);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(cleanDeliveryDate)) {
      setLocalValidationError('Informe uma data de entrega válida.');
      return;
    }

    const effectiveMethod: PaymentMethod =
      modoPagamento === 'fiado'
        ? 'fiado'
        : formaPagamento === 'fiado' || !formaPagamento || formaPagamento === 'nao_informado'
        ? 'pix'
        : formaPagamento;

    const resolvedEntregadorId =
      order.entregador_id ||
      (tipoEntregador === 'proprio' && currentUser?.perfil === 'entregador'
        ? currentUser.id
        : null);

    onConfirm({
      modoPagamento,
      formaPagamento: effectiveMethod,
      tipoEntregador,
      custoEntrega: effectiveCusto,
      custoCategoria: custoCategoria || 'MotoUber',
      entregadorId: resolvedEntregadorId,
      dataEntrega: cleanDeliveryDate,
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
      title="Concluir Entrega"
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

        {/* Data da Entrega (compacta com Hoje / Ontem) */}
        <div className="p-3 rounded-2xl bg-surface-2 border border-border space-y-2">
          <div className="flex items-center justify-between gap-2">
            <label
              htmlFor="completion-delivery-date"
              className="flex items-center gap-1.5 text-xs font-bold text-ink"
            >
              <Calendar className="w-3.5 h-3.5 text-primary shrink-0" />
              <span>Data da Entrega</span>
            </label>
            <span className="text-[11px] font-semibold text-primary tabular-nums">
              {formatarDataBR(dataEntrega)}
            </span>
          </div>

          <input
            id="completion-delivery-date"
            type="date"
            value={dataEntrega}
            disabled={submitting}
            onChange={(e) => {
              setLocalValidationError(null);
              setDataEntrega(e.target.value);
            }}
            className="w-full min-w-0 max-w-full min-h-[40px] px-3 py-1.5 bg-surface border border-border rounded-xl text-base sm:text-sm font-medium text-ink outline-none focus:border-primary"
          />

          <div className="grid grid-cols-2 gap-2">
            {(() => {
              const hojeISO = getHojeLocalISO();
              const ontemISO = getOntemLocalISO();
              const isHoje = dataEntrega === hojeISO;
              const isOntem = dataEntrega === ontemISO;
              return (
                <>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setLocalValidationError(null);
                      setDataEntrega(hojeISO);
                    }}
                    className={`min-h-[34px] px-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      isHoje
                        ? 'bg-primary text-white border-primary shadow-xs'
                        : 'bg-surface text-muted border-border hover:text-ink'
                    }`}
                  >
                    Hoje ({formatarDataBR(hojeISO).slice(0, 5)})
                  </button>
                  <button
                    type="button"
                    disabled={submitting}
                    onClick={() => {
                      setLocalValidationError(null);
                      setDataEntrega(ontemISO);
                    }}
                    className={`min-h-[34px] px-2.5 rounded-xl border text-xs font-semibold transition-colors cursor-pointer ${
                      isOntem
                        ? 'bg-primary text-white border-primary shadow-xs'
                        : 'bg-surface text-muted border-border hover:text-ink'
                    }`}
                  >
                    Ontem ({formatarDataBR(ontemISO).slice(0, 5)})
                  </button>
                </>
              );
            })()}
          </div>
        </div>

        {/* 1. Forma de Pagamento Recebida */}
        <div className="space-y-2">
          <label className="block text-xs font-bold text-ink">
            1. Forma de Pagamento Recebida
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
            {PAYMENT_OPTIONS.map((pm) => {
              const isFiadoBtn = pm.id === 'fiado';
              const disabled = isFiadoBtn && !canKeepFiado;
              const selected =
                (isFiadoBtn && modoPagamento === 'fiado') ||
                (!isFiadoBtn && modoPagamento !== 'fiado' && formaPagamento === pm.id);

              return (
                <button
                  key={pm.id}
                  type="button"
                  disabled={disabled}
                  onClick={() => handleSelectPaymentOption(pm.id)}
                  className={`min-h-[48px] px-3 py-2 rounded-xl border text-center transition-colors ${
                    disabled
                      ? 'border-border bg-surface-2 text-muted opacity-50 cursor-not-allowed'
                      : selected && isFiadoBtn
                      ? 'border-amber-500 bg-amber-50/90 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200 font-bold shadow-xs cursor-pointer'
                      : selected
                      ? 'bg-primary text-white border-primary font-bold shadow-sm cursor-pointer'
                      : 'bg-surface text-muted border-border hover:text-ink hover:bg-surface-2 font-semibold cursor-pointer'
                  }`}
                >
                  <span className="block text-xs">{pm.label}</span>
                  {isFiadoBtn && (
                    <span className="block text-[10px] opacity-80 font-normal">
                      {canKeepFiado ? (isReseller ? 'Revenda' : 'Manter Fiado') : 'Só Revenda'}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
        </div>

        {/* Prévia Contábil Transparente (somente gestão financeira) */}
        {canManageOrderFinance && modoPagamento === 'total' && (
          <div className="p-3.5 rounded-2xl bg-emerald-50/80 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 flex items-start gap-2.5">
            <Wallet className="w-4 h-4 text-emerald-700 dark:text-emerald-300 shrink-0 mt-0.5" />
            <div className="text-xs text-emerald-950 dark:text-emerald-200 space-y-0.5">
              <p className="font-bold">Quitação automática idempotente na entrega:</p>
              <p className="tabular-nums">
                Status: <strong>Pago</strong> · Saldo pendente: <strong>R$ 0,00</strong> · Mercadorias: +{formatBRL(valorProdutos)}
                {taxaEntrega > 0 && (
                  <>
                    {' · '}Entregas: +{formatBRL(taxaEntrega)}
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
              <p className="font-bold">Mantém status Fiado (sem quitação automática)</p>
              <p>
                Preserva o saldo pendente de <strong>{formatBRL(valorTotal)}</strong> na carteira até o recebimento.
              </p>
            </div>
          </div>
        )}

        {/* 2. Responsável pela Entrega */}
        <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3">
          <div className="flex items-center gap-2 min-w-0">
            <Truck className="w-4 h-4 text-primary shrink-0" />
            <div>
              <p className="text-xs font-bold text-ink">
                2. Responsável pela Entrega
              </p>
              <p className="text-[11px] text-muted">
                Informe se foi entrega própria ou corrida de aplicativo.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <button
              type="button"
              onClick={() => handleSelectDeliveryMode('proprio')}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                tipoEntregador === 'proprio'
                  ? 'border-primary bg-primary-soft text-ink shadow-xs'
                  : 'border-border bg-surface text-muted hover:text-ink'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Car className="w-4 h-4 text-primary shrink-0" />
                <span>🚗 Eu mesmo (Próprio)</span>
              </span>
              <span className="block text-[11px] text-muted mt-0.5">
                Custo R$ 0,00 · Sem saída no caixa
              </span>
            </button>

            <button
              type="button"
              onClick={() => handleSelectDeliveryMode('motouber')}
              className={`min-h-[54px] px-3.5 py-2.5 rounded-2xl border text-left transition-all cursor-pointer ${
                tipoEntregador === 'motouber'
                  ? 'border-primary bg-primary-soft text-ink shadow-xs'
                  : 'border-border bg-surface text-muted hover:text-ink'
              }`}
            >
              <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                <Bike className="w-4 h-4 text-primary shrink-0" />
                <span>🏍️ MotoUber (Aplicativo)</span>
              </span>
              <span className="block text-[11px] text-muted mt-0.5">
                Informar valor da corrida
              </span>
            </button>
          </div>

          {tipoEntregador === 'motouber' && (
            <div className="space-y-3 pt-1">
              <div className="p-3 rounded-xl bg-amber-50/80 dark:bg-amber-950/35 border border-amber-300/80 dark:border-amber-700/60 space-y-1 min-w-0">
                <label
                  htmlFor="completion-motouber-cost"
                  className="block text-xs font-bold text-amber-950 dark:text-amber-200"
                >
                  Valor da Corrida MotoUber (R$)
                </label>
                <input
                  id="completion-motouber-cost"
                  type="number"
                  step="0.01"
                  min="0"
                  inputMode="decimal"
                  placeholder="Ex: 10,00"
                  value={custoEntregaInput}
                  onChange={(e) => setCustoEntregaInput(e.target.value)}
                  className="w-full min-w-0 min-h-[44px] px-3 py-2 bg-surface border border-amber-400/70 dark:border-amber-600 rounded-xl text-base font-mono-num font-bold text-ink outline-none focus:border-primary"
                />
              </div>

              {/* Instant Delivery Result Simulator */}
              <div className="p-3 rounded-xl bg-surface border border-border space-y-1.5">
                <p className="text-[11px] font-bold uppercase tracking-wider text-muted">
                  Simulador Instantâneo da Entrega
                </p>
                <div className="grid grid-cols-3 gap-2 text-center">
                  <div className="min-w-0">
                    <span className="block text-[10px] text-muted">Taxa cobrada</span>
                    <strong className="font-mono-num text-xs font-bold text-ink block truncate">
                      {formatBRL(taxaEntrega)}
                    </strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] text-muted">Custo MotoUber</span>
                    <strong className="font-mono-num text-xs font-bold text-rose-600 dark:text-rose-400 block truncate">
                      {formatBRL(effectiveCusto)}
                    </strong>
                  </div>
                  <div className="min-w-0">
                    <span className="block text-[10px] text-muted">Saldo da Entrega</span>
                    <strong
                      className={`font-mono-num text-xs font-extrabold block truncate ${
                        saldoEntregaPositivo
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      }`}
                    >
                      {formatBRL(saldoEntregaSimulado)}
                    </strong>
                  </div>
                </div>
              </div>
            </div>
          )}
        </div>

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
            {submitting ? 'Confirmando entrega...' : 'Confirmar Entrega'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
