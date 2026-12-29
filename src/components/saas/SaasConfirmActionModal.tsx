import React, { useEffect, useState } from 'react';
import { AlertTriangle, ShieldAlert } from 'lucide-react';
import { ModalShell } from '../ui/Modal';
import { Button } from '../ui/Button';

export interface SaasConfirmActionConfig {
  title: string;
  subtitle?: string;
  description: string;
  confirmLabel: string;
  tone?: 'danger' | 'warning' | 'primary';
  requireJustification?: boolean;
  minJustificationLength?: number;
  justificationPlaceholder?: string;
  requireSlugConfirm?: string;
}

interface SaasConfirmActionModalProps {
  config: SaasConfirmActionConfig | null;
  loading?: boolean;
  onClose: () => void;
  onConfirm: (justification: string) => void | Promise<void>;
}

export const SaasConfirmActionModal: React.FC<SaasConfirmActionModalProps> = ({
  config,
  loading = false,
  onClose,
  onConfirm,
}) => {
  const [justification, setJustification] = useState('');
  const [typedSlug, setTypedSlug] = useState('');

  useEffect(() => {
    if (config) {
      setJustification('');
      setTypedSlug('');
    }
  }, [config]);

  if (!config) return null;

  const minLen = config.minJustificationLength ?? (config.requireJustification ? 5 : 0);
  const justOk = !config.requireJustification || justification.trim().length >= minLen;
  const slugOk =
    !config.requireSlugConfirm ||
    typedSlug.trim().toLowerCase() === config.requireSlugConfirm.trim().toLowerCase();
  const canConfirm = justOk && slugOk && !loading;

  const isDanger = config.tone === 'danger';
  const isWarning = config.tone === 'warning';

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canConfirm) return;
    await onConfirm(justification.trim());
  };

  return (
    <ModalShell
      open={Boolean(config)}
      onClose={() => !loading && onClose()}
      title={config.title}
      subtitle={config.subtitle}
      icon={
        isDanger ? (
          <ShieldAlert className="w-5 h-5" />
        ) : (
          <AlertTriangle className="w-5 h-5" />
        )
      }
      headerTone={isDanger ? 'danger' : 'gradient'}
      maxWidth="md"
    >
      <form onSubmit={(e) => void handleSubmit(e)} className="p-4 space-y-3">
        <div
          className={`p-3 rounded-xl border text-xs leading-relaxed ${
            isDanger
              ? 'bg-rose-50 dark:bg-rose-950/40 border-rose-200 dark:border-rose-800/60 text-rose-800 dark:text-rose-200'
              : isWarning
                ? 'bg-amber-50 dark:bg-amber-950/40 border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200'
                : 'bg-surface-2 border-border text-ink'
          }`}
        >
          {config.description}
        </div>

        {config.requireSlugConfirm && (
          <div className="space-y-1">
            <label className="text-[11px] font-semibold text-muted">
              Digite o slug <strong className="font-mono text-ink">{config.requireSlugConfirm}</strong>{' '}
              para confirmar *
            </label>
            <input
              type="text"
              value={typedSlug}
              onChange={(e) => setTypedSlug(e.target.value)}
              placeholder={config.requireSlugConfirm}
              className="w-full h-9 px-3 bg-surface-2 border border-border rounded-lg text-sm font-mono text-ink outline-none focus:border-rose-500"
            />
          </div>
        )}

        <div className="space-y-1">
          <label className="text-[11px] font-semibold text-muted">
            Justificativa / Motivo {config.requireJustification ? '*' : '(opcional)'}
          </label>
          <textarea
            rows={3}
            required={config.requireJustification}
            value={justification}
            onChange={(e) => setJustification(e.target.value)}
            placeholder={
              config.justificationPlaceholder ||
              'Descreva o motivo desta operação (registrado no histórico de auditoria).'
            }
            className="w-full p-2.5 bg-surface-2 border border-border rounded-lg text-sm text-ink outline-none focus:border-primary resize-none"
          />
          {config.requireJustification && !justOk && (
            <p className="text-[10px] text-amber-700 dark:text-amber-300">
              Informe pelo menos {minLen} caracteres.
            </p>
          )}
        </div>

        <div className="flex gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            disabled={loading}
            onClick={onClose}
            className="flex-1"
          >
            Cancelar
          </Button>
          <Button
            type="submit"
            variant={isDanger ? 'danger' : 'gradient'}
            loading={loading}
            disabled={!canConfirm}
            className="flex-[1.6]"
          >
            {config.confirmLabel}
          </Button>
        </div>
      </form>
    </ModalShell>
  );
};
