import React, { useEffect, useState } from 'react';
import { CheckCircle2, PenLine, ShieldCheck } from 'lucide-react';
import toast from 'react-hot-toast';
import { aprovarAssinarFechamento, formatPeriodoCurto } from '../lib/fechamentosApi';
import { formatBRL } from '../lib/format';
import { FechamentoSemanalVendedor, UsuarioEquipe } from '../types/gema';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';
import { Button } from './ui/Button';
import { ModalShell } from './ui/Modal';

interface FechamentoSignatureModalProps {
  open: boolean;
  fechamento: FechamentoSemanalVendedor | null;
  currentUser: UsuarioEquipe;
  onClose: () => void;
  onSigned: (updated: FechamentoSemanalVendedor) => void;
}

export const FechamentoSignatureModal: React.FC<FechamentoSignatureModalProps> = ({
  open,
  fechamento,
  currentUser,
  onClose,
  onSigned,
}) => {
  const [nomeAssinatura, setNomeAssinatura] = useState(currentUser.nome || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    if (open) {
      setNomeAssinatura(currentUser.nome || '');
      setError(null);
    }
  }, [open, currentUser.nome]);

  if (!fechamento) return null;

  const periodo = formatPeriodoCurto(fechamento.semana_inicio, fechamento.semana_fim);

  const handleConfirm = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = nomeAssinatura.trim();
    if (clean.length < 3) {
      toast.error('Digite seu nome completo para registrar o visto digital.');
      return;
    }

    setSaving(true);
    setError(null);
    const res = await aprovarAssinarFechamento({
      fechamentoId: fechamento.id,
      assinadoPorNome: clean,
    });
    setSaving(false);

    if (!res.ok || !res.data) {
      if (res.error) setError(res.error);
      return;
    }

    toast.success(`Fechamento ${periodo} validado e assinado!`);
    onSigned(res.data);
  };

  return (
    <ModalShell
      open={open}
      onClose={() => !saving && onClose()}
      title="Confirmar e Assinar Fechamento"
      subtitle={`Período ${periodo} · Visto Digital`}
      icon={<ShieldCheck className="w-5 h-5" />}
      headerTone="gradient"
      maxWidth="md"
    >
      <form onSubmit={handleConfirm} className="p-4 space-y-3">
        <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

        <div className="p-3 rounded-xl bg-surface-2 border border-border space-y-1.5">
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Período fechado</span>
            <strong className="font-bold text-ink">{periodo}</strong>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Pedidos / Mercadorias</span>
            <strong className="font-mono-num text-ink">
              {fechamento.qtd_pedidos} ped · {fechamento.qtd_mercadorias} un
            </strong>
          </div>
          <div className="flex items-center justify-between text-xs">
            <span className="text-muted">Valor total cobrado</span>
            <strong className="font-mono-num text-ink">
              {formatBRL(fechamento.valor_total_cobrado)}
            </strong>
          </div>
          <div className="flex items-center justify-between text-xs pt-1 border-t border-border/70">
            <span className="font-semibold text-ink">Comissão do período</span>
            <strong className="font-mono-num text-sm font-extrabold text-emerald-600 dark:text-emerald-400">
              {formatBRL(fechamento.valor_comissao)}
            </strong>
          </div>
        </div>

        <div className="space-y-1">
          <label className="flex items-center gap-1.5 text-[11px] font-semibold text-muted">
            <PenLine className="w-3.5 h-3.5 text-primary" />
            <span>Confirme seu Nome Completo (Visto Digital) *</span>
          </label>
          <input
            required
            type="text"
            autoFocus
            placeholder="Ex: Yesmin Silva"
            value={nomeAssinatura}
            onChange={(e) => setNomeAssinatura(e.target.value)}
            className="w-full h-10 px-3 bg-surface-2 border border-border rounded-xl text-base sm:text-sm font-semibold text-ink outline-none focus:border-primary"
          />
          <p className="text-[11px] text-muted">
            Ao confirmar, o administrador será notificado de que os números estão corretos.
          </p>
        </div>

        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            variant="secondary"
            disabled={saving}
            onClick={onClose}
            className="flex-1 h-9"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variant="gradient"
            loading={saving}
            leftIcon={<CheckCircle2 className="w-4 h-4" />}
            className="flex-[2] h-9"
          >
            {saving ? 'Assinando...' : 'Confirmar e Assinar'}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
