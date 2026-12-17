import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BellRing, MessageCircle, RotateCcw, Save } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  DEFAULT_WHATSAPP_TEMPLATES,
  fetchWhatsAppTemplates,
  saveWhatsAppTemplates,
  WHATSAPP_TEMPLATE_VARIABLES,
  WhatsAppTemplatesConfig,
} from '../lib/whatsappTemplates';
import { Button } from './ui/Button';
import { SkeletonBlock } from './ui/Skeleton';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

type TemplateFieldKey = keyof WhatsAppTemplatesConfig;

interface TemplateFieldMeta {
  key: TemplateFieldKey;
  title: string;
  subtitle: string;
  highlight?: boolean;
}

const TEMPLATE_FIELDS: TemplateFieldMeta[] = [
  {
    key: 'msg_whatsapp_criado',
    title: 'Pedido Confirmado',
    subtitle: 'Enviada quando um novo pedido é criado',
  },
  {
    key: 'msg_whatsapp_em_rota',
    title: 'Pedido Em Rota',
    subtitle: 'Enviada quando o pedido sai para entrega',
  },
  {
    key: 'msg_whatsapp_proxima',
    title: 'Próxima Entrega (Sua é a próxima!)',
    subtitle: 'Enviada ao marcar o pedido como "Próxima" na fila de entregas',
    highlight: true,
  },
  {
    key: 'msg_whatsapp_entregue',
    title: 'Pedido Entregue',
    subtitle: 'Enviada após a conclusão da entrega',
  },
];

interface AtendimentoIALinksTabProps {
  onTemplatesSaved?: () => void;
}

export const AtendimentoIALinksTab: React.FC<AtendimentoIALinksTabProps> = ({
  onTemplatesSaved,
}) => {
  const [templates, setTemplates] = useState<WhatsAppTemplatesConfig>({
    ...DEFAULT_WHATSAPP_TEMPLATES,
  });
  const [activeField, setActiveField] = useState<TemplateFieldKey>('msg_whatsapp_proxima');
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const textareaRefs = useRef<Partial<Record<TemplateFieldKey, HTMLTextAreaElement | null>>>({});

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    const res = await fetchWhatsAppTemplates();
    setTemplates(res.data);
    if (!res.ok && res.error) {
      setError(res.error);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const handleInsertVariable = (fieldKey: TemplateFieldKey, variable: string) => {
    const el = textareaRefs.current[fieldKey];
    const current = templates[fieldKey] || '';

    if (el && typeof el.selectionStart === 'number' && typeof el.selectionEnd === 'number') {
      const start = el.selectionStart;
      const end = el.selectionEnd;
      const nextValue = current.slice(0, start) + variable + current.slice(end);
      setTemplates((prev) => ({ ...prev, [fieldKey]: nextValue }));
      window.requestAnimationFrame(() => {
        el.focus();
        const cursor = start + variable.length;
        el.setSelectionRange(cursor, cursor);
      });
      return;
    }

    const spacer = current && !current.endsWith(' ') && !current.endsWith('\n') ? ' ' : '';
    setTemplates((prev) => ({
      ...prev,
      [fieldKey]: `${current}${spacer}${variable}`,
    }));
  };

  const handleResetField = (fieldKey: TemplateFieldKey) => {
    setTemplates((prev) => ({
      ...prev,
      [fieldKey]: DEFAULT_WHATSAPP_TEMPLATES[fieldKey],
    }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setError(null);

    const res = await saveWhatsAppTemplates(templates);
    setSaving(false);

    if (!res.ok) {
      if (res.error) setError(res.error);
      return;
    }

    toast.success('Mensagens automáticas do WhatsApp salvas!');
    onTemplatesSaved?.();
  };

  return (
    <form onSubmit={handleSave} className="space-y-4 min-w-0 overflow-x-hidden">
      <div className="p-3.5 rounded-2xl bg-primary-soft/60 border border-primary/20 flex items-start gap-2.5">
        <MessageCircle className="w-5 h-5 text-primary shrink-0 mt-0.5" />
        <div className="min-w-0 space-y-1">
          <h3 className="text-sm font-bold text-ink">
            💬 Mensagens Automáticas do WhatsApp
          </h3>
          <p className="text-xs text-muted leading-relaxed">
            Personalize os textos pré-definidos por status. Toque em uma variável abaixo de cada campo para inseri-la no texto.
          </p>
        </div>
      </div>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {loading ? (
        <div className="space-y-3">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
      ) : (
        <div className="space-y-3.5">
          {TEMPLATE_FIELDS.map((field) => (
            <div
              key={field.key}
              className={`p-3.5 rounded-2xl border space-y-2.5 min-w-0 ${
                field.highlight
                  ? 'bg-amber-50/70 dark:bg-amber-950/25 border-amber-300/80 dark:border-amber-700/60'
                  : 'bg-surface-2/80 border-border'
              }`}
            >
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    {field.highlight && (
                      <BellRing className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                    )}
                    <label
                      htmlFor={`wa-template-${field.key}`}
                      className="text-xs sm:text-sm font-bold text-ink"
                    >
                      {field.title}
                    </label>
                  </div>
                  <p className="text-[11px] text-muted mt-0.5">{field.subtitle}</p>
                </div>

                <button
                  type="button"
                  onClick={() => handleResetField(field.key)}
                  className="min-h-[32px] px-2.5 rounded-xl border border-border bg-surface text-[11px] font-semibold text-muted hover:text-ink inline-flex items-center gap-1 cursor-pointer shrink-0"
                >
                  <RotateCcw className="w-3 h-3" />
                  <span>Padrão</span>
                </button>
              </div>

              <textarea
                id={`wa-template-${field.key}`}
                ref={(el) => {
                  textareaRefs.current[field.key] = el;
                }}
                rows={4}
                value={templates[field.key]}
                onFocus={() => setActiveField(field.key)}
                onChange={(e) =>
                  setTemplates((prev) => ({
                    ...prev,
                    [field.key]: e.target.value,
                  }))
                }
                className={`w-full min-w-0 px-3.5 py-2.5 bg-surface border rounded-xl text-base text-ink outline-none focus:border-primary resize-y leading-relaxed ${
                  activeField === field.key ? 'border-primary/60' : 'border-border'
                }`}
              />

              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-[11px] font-semibold text-muted mr-1">
                  Variáveis:
                </span>
                {WHATSAPP_TEMPLATE_VARIABLES.map((token) => (
                  <button
                    key={`${field.key}-${token}`}
                    type="button"
                    onClick={() => handleInsertVariable(field.key, token)}
                    className="min-h-[30px] px-2 py-0.5 rounded-lg border border-border bg-surface text-[11px] font-mono-num font-semibold text-primary hover:bg-primary-soft transition-colors cursor-pointer"
                  >
                    {token}
                  </button>
                ))}
              </div>
            </div>
          ))}
        </div>
      )}

      <div className="pt-2 flex justify-end">
        <Button
          type="submit"
          variant="gradient"
          size="lg"
          loading={saving}
          disabled={loading}
          leftIcon={<Save className="w-4 h-4" />}
          className="w-full sm:w-auto"
        >
          {saving ? 'Salvando Mensagens...' : 'Salvar Mensagens do WhatsApp'}
        </Button>
      </div>
    </form>
  );
};
