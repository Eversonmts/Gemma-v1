import React, { useEffect, useState } from 'react';
import { Banknote, Gift, RotateCcw, Wallet } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  criarLancamentoFinanceiroVendedor,
  SELLER_LEDGER_TYPE_META,
  SELLER_PAYMENT_METHODS,
  SellerLedgerType,
} from '../lib/sellerFinanceApi';
import { formatBRL, todayISO } from '../lib/format';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { Button } from './ui/Button';
import { ModalShell } from './ui/Modal';

interface AdminSellerLedgerModalProps {
  open: boolean;
  sellers: Array<{ id: string; nome: string }>;
  defaultSellerId?: string;
  defaultType?: SellerLedgerType;
  defaultValor?: string;
  onClose: () => void;
  onSaved: () => void;
}

const TYPE_OPTIONS: Array<{
  id: SellerLedgerType;
  label: string;
  icon: React.ReactNode;
  activeClass: string;
}> = [
  {
    id: 'comissao',
    label: 'Comissão',
    icon: <Wallet className="w-3.5 h-3.5" />,
    activeClass: 'bg-emerald-600 text-white border-emerald-600',
  },
  {
    id: 'adiantamento',
    label: 'Adiantamento',
    icon: <Banknote className="w-3.5 h-3.5" />,
    activeClass: 'bg-amber-600 text-white border-amber-600',
  },
  {
    id: 'bonus',
    label: 'Bônus',
    icon: <Gift className="w-3.5 h-3.5" />,
    activeClass: 'bg-indigo-600 text-white border-indigo-600',
  },
  {
    id: 'estorno',
    label: 'Estorno',
    icon: <RotateCcw className="w-3.5 h-3.5" />,
    activeClass: 'bg-rose-600 text-white border-rose-600',
  },
];

export const AdminSellerLedgerModal: React.FC<AdminSellerLedgerModalProps> = ({
  open,
  sellers,
  defaultSellerId = '',
  defaultType = 'adiantamento',
  defaultValor = '',
  onClose,
  onSaved,
}) => {
  const [vendedorId, setVendedorId] = useState(defaultSellerId);
  const [tipo, setTipo] = useState<SellerLedgerType>(defaultType);
  const [descricao, setDescricao] = useState(
    SELLER_LEDGER_TYPE_META[defaultType].defaultDescription
  );
  const [valor, setValor] = useState(defaultValor);
  const [dataLancamento, setDataLancamento] = useState(() => todayISO());
  const [formaPagamento, setFormaPagamento] = useState<string>('Pix');
  const [observacao, setObservacao] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    if (!open) return;
    setVendedorId(defaultSellerId || sellers[0]?.id || '');
    setTipo(defaultType);
    setDescricao(SELLER_LEDGER_TYPE_META[defaultType].defaultDescription);
    setValor(defaultValor);
    setDataLancamento(todayISO());
    setFormaPagamento('Pix');
    setObservacao('');
    setError(null);
  }, [open, defaultSellerId, defaultType, defaultValor, sellers]);

  const handleSelectType = (next: SellerLedgerType) => {
    const prevDefault = SELLER_LEDGER_TYPE_META[tipo].defaultDescription;
    setTipo(next);
    if (!descricao.trim() || descricao.trim() === prevDefault) {
      setDescricao(SELLER_LEDGER_TYPE_META[next].defaultDescription);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving) return;

    const numeric = Number(String(valor).replace(',', '.'));
    if (!vendedorId) {
      toast.error('Selecione um vendedor.');
      return;
    }
    if (Number.isNaN(numeric) || numeric <= 0) {
      toast.error('Informe um valor válido maior que zero.');
      return;
    }

    setSaving(true);
    setError(null);
    const res = await criarLancamentoFinanceiroVendedor({
      vendedorId,
      tipo,
      descricao:
        descricao.trim() || SELLER_LEDGER_TYPE_META[tipo].defaultDescription,
      valor: numeric,
      dataLancamento,
      formaPagamento,
      observacao: observacao.trim() || null,
    });
    setSaving(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }

    const sellerName =
      sellers.find((s) => s.id === vendedorId)?.nome || 'Vendedor';
    toast.success(
      `${SELLER_LEDGER_TYPE_META[tipo].label} de ${formatBRL(numeric)} lançado para ${sellerName}!`
    );
    onSaved();
    onClose();
  };

  return (
    <ModalShell
      open={open}
      onClose={() => !saving && onClose()}
      title="Lançamento Financeiro do Vendedor"
      subtitle="Sincronizado instantaneamente com a aba Finanças do vendedor"
      icon={<Wallet className="w-5 h-5" />}
      headerTone="gradient"
      maxWidth="md"
    >
      <form onSubmit={handleSubmit} className="p-4 space-y-3">
        <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

        {/* Tipo selector */}
        <div className="space-y-1">
          <label className="block text-[11px] font-bold uppercase text-muted">
            Tipo de Lançamento *
          </label>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-1.5">
            {TYPE_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => handleSelectType(opt.id)}
                className={`h-9 px-2 rounded-xl border text-xs font-bold inline-flex items-center justify-center gap-1 cursor-pointer transition-all ${
                  tipo === opt.id
                    ? opt.activeClass
                    : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                }`}
              >
                {opt.icon}
                <span>{opt.label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Vendedor */}
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-muted">
            Vendedor *
          </label>
          <select
            required
            value={vendedorId}
            onChange={(e) => setVendedorId(e.target.value)}
            className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
          >
            <option value="">Selecione...</option>
            {sellers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nome}
              </option>
            ))}
          </select>
        </div>

        {/* Valor + Data */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Valor (R$) *
            </label>
            <input
              required
              type="number"
              step="0.01"
              min="0.01"
              inputMode="decimal"
              placeholder="0,00"
              value={valor}
              onChange={(e) => setValor(e.target.value)}
              className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm font-mono-num text-ink outline-none focus:border-primary"
            />
          </div>

          <div className="space-y-1">
            <label className="block text-[11px] font-semibold text-muted">
              Data *
            </label>
            <input
              required
              type="date"
              value={dataLancamento}
              onChange={(e) => setDataLancamento(e.target.value)}
              className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        {/* Forma de Pagamento + Descrição */}
        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-muted">
            Forma de Pagamento
          </label>
          <div className="grid grid-cols-4 gap-1.5">
            {SELLER_PAYMENT_METHODS.map((pm) => (
              <button
                key={pm}
                type="button"
                onClick={() => setFormaPagamento(pm)}
                className={`h-8 rounded-lg border text-[11px] font-bold cursor-pointer transition-colors ${
                  formaPagamento === pm
                    ? 'bg-primary text-white border-primary'
                    : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                }`}
              >
                {pm}
              </button>
            ))}
          </div>
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-muted">
            Descrição *
          </label>
          <input
            required
            type="text"
            placeholder="Ex: Adiantamento solicitado via WhatsApp"
            value={descricao}
            onChange={(e) => setDescricao(e.target.value)}
            className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
          />
        </div>

        <div className="space-y-1">
          <label className="block text-[11px] font-semibold text-muted">
            Observação (opcional)
          </label>
          <input
            type="text"
            placeholder="Detalhes extras ou referência do comprovante..."
            value={observacao}
            onChange={(e) => setObservacao(e.target.value)}
            className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm text-ink outline-none focus:border-primary"
          />
        </div>

        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={onClose}
            className="flex-1 h-10 rounded-xl"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="gradient"
            loading={saving}
            className="flex-[2] h-10 rounded-xl"
          >
            {saving ? 'Salvando...' : 'Registrar Lançamento'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
