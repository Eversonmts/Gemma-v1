import React, { useCallback, useEffect, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Server,
  ShieldCheck,
  Sparkles,
  Trash2,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { UsuarioEquipe } from '../../types/gema';
import { useEmpresaAtiva } from '../../contexts/EmpresaContext';
import {
  fetchGeminiIntegrationStatus,
  GeminiIntegrationStatus,
  removeGeminiIntegrationKey,
  saveGeminiIntegrationKey,
  testGeminiIntegrationKey,
} from '../../lib/teamRbacApi';
import { formatarDataBR } from '../../lib/format';
import { GemaCard } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';

interface IntegrationsSettingsTabProps {
  currentUser?: UsuarioEquipe | null;
}

type ProviderSubTab = 'gemini';

export const IntegrationsSettingsTab: React.FC<IntegrationsSettingsTabProps> = ({
  currentUser = null,
}) => {
  const { empresa: activeEmpresa } = useEmpresaAtiva();
  const empresaId = activeEmpresa?.id || currentUser?.empresa_id || null;

  const [subTab] = useState<ProviderSubTab>('gemini');
  const [statusData, setStatusData] = useState<GeminiIntegrationStatus | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [removing, setRemoving] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKeyInput, setShowKeyInput] = useState(false);
  const [feedback, setFeedback] = useState<{
    tone: 'ok' | 'error' | 'warn';
    message: string;
  } | null>(null);

  const loadStatus = useCallback(async () => {
    setLoading(true);
    setFeedback(null);
    const res = await fetchGeminiIntegrationStatus(empresaId);
    if (!res.ok || !res.data) {
      const msg = res.error || 'Não foi possível consultar o status da integração Gemini.';
      console.error('[Integrations] Erro ao consultar status:', msg);
      setFeedback({
        tone: res.missingMigration ? 'warn' : 'error',
        message: msg,
      });
    } else {
      setStatusData(res.data);
      if (res.data.missingMigration) {
        console.warn('[Integrations] Tabela empresa_integracoes_seguras ausente no banco.');
        setFeedback({
          tone: 'warn',
          message:
            'A tabela dedicada empresa_integracoes_seguras ainda não existe neste banco. Para salvar chaves por empresa, execute supabase_migracao_fase3_integracoes_equipe_rbac.sql no Supabase SQL Editor.',
        });
      } else if (res.data.tableError) {
        console.warn('[Integrations] Erro ao ler empresa_integracoes_seguras:', res.data.tableError);
        setFeedback({
          tone: 'warn',
          message: `Erro ao consultar empresa_integracoes_seguras: ${res.data.tableError}`,
        });
      }
    }
    setLoading(false);
  }, [empresaId]);

  useEffect(() => {
    void loadStatus();
  }, [loadStatus]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    const clean = apiKeyInput.trim();
    if (!clean || clean.length < 20) {
      setFeedback({
        tone: 'error',
        message: 'Informe uma chave de API Google Gemini válida (mínimo de 20 caracteres).',
      });
      return;
    }

    setSaving(true);
    setFeedback(null);
    try {
      const res = await saveGeminiIntegrationKey(clean, empresaId);
      if (!res.ok || !res.data) {
        const msg = res.error || 'Não foi possível salvar a chave no servidor.';
        console.error('[Integrations] Erro ao salvar chave:', msg);
        setFeedback({
          tone: res.missingMigration ? 'warn' : 'error',
          message: msg,
        });
        return;
      }
      setStatusData(res.data);
      setApiKeyInput('');
      setShowKeyInput(false);
      setFeedback({
        tone: 'ok',
        message: 'Chave salva de forma criptografada (AES-256-GCM) no servidor. Execute um teste para validar.',
      });
      toast.success('Configuração Gemini salva com segurança!');
    } finally {
      setSaving(false);
    }
  };

  const handleTest = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await testGeminiIntegrationKey(empresaId);
      if (!res.ok || !res.data) {
        const msg = res.error || 'Falha ao testar a conexão com o Google Gemini.';
        console.error('[Integrations] Erro ao testar chave:', msg);
        setFeedback({
          tone: res.missingMigration ? 'warn' : 'error',
          message: msg,
        });
        return;
      }
      setStatusData(res.data.status);
      setFeedback({
        tone: res.data.working ? 'ok' : 'error',
        message: res.data.message,
      });
      if (res.data.working) {
        toast.success('Conexão com Google Gemini funcionando!');
      } else {
        toast.error(res.data.message);
      }
    } finally {
      setTesting(false);
    }
  };

  const handleRemove = async () => {
    setRemoving(true);
    setFeedback(null);
    try {
      const res = await removeGeminiIntegrationKey(empresaId);
      if (!res.ok || !res.data) {
        const msg = res.error || 'Não foi possível remover a configuração.';
        console.error('[Integrations] Erro ao remover chave:', msg);
        setFeedback({
          tone: res.missingMigration ? 'warn' : 'error',
          message: msg,
        });
        return;
      }
      setStatusData(res.data);
      setApiKeyInput('');
      setFeedback({
        tone: 'warn',
        message: 'Chave removida do cofre da empresa.',
      });
      toast.success('Configuração removida do cofre.');
    } finally {
      setRemoving(false);
    }
  };

  const renderStatusBadge = () => {
    if (!statusData) return null;
    if (statusData.status === 'funcionando') {
      return (
        <Badge tone="success" className="inline-flex items-center gap-1.5">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Funcionando
        </Badge>
      );
    }
    if (statusData.status === 'configurada') {
      return (
        <Badge tone="info" className="inline-flex items-center gap-1.5">
          <KeyRound className="w-3.5 h-3.5" />
          Configurada
        </Badge>
      );
    }
    if (statusData.status === 'erro') {
      return (
        <Badge tone="danger" className="inline-flex items-center gap-1.5">
          <AlertTriangle className="w-3.5 h-3.5" />
          Com erro
        </Badge>
      );
    }
    return <Badge tone="neutral">Não configurada</Badge>;
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-ink">Integrações e APIs</h2>
          <p className="text-xs text-muted">
            Gerencie credenciais externas com execução exclusiva no servidor e criptografia por empresa.
          </p>
        </div>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => void loadStatus()}
          disabled={loading}
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          Atualizar status
        </Button>
      </div>

      {/* Sub-aba Google Gemini */}
      <div className="flex items-center gap-2 border-b border-border pb-2">
        <button
          type="button"
          className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
            subTab === 'gemini'
              ? 'bg-primary text-white shadow-sm'
              : 'bg-surface-2 text-muted hover:text-ink'
          }`}
        >
          <Sparkles className="w-3.5 h-3.5" />
          Google Gemini
        </button>
      </div>

      {feedback && (
        <div
          className={`p-3.5 rounded-2xl border text-xs flex items-start gap-2.5 leading-relaxed ${
            feedback.tone === 'ok'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900 dark:bg-emerald-950/40 dark:border-emerald-800 dark:text-emerald-200'
              : feedback.tone === 'warn'
                ? 'bg-amber-50 border-amber-200 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200'
                : 'bg-rose-50 border-rose-200 text-rose-900 dark:bg-rose-950/40 dark:border-rose-800 dark:text-rose-200'
          }`}
        >
          {feedback.tone === 'ok' ? (
            <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
          ) : (
            <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          )}
          <span>{feedback.message}</span>
        </div>
      )}

      <GemaCard className="p-5 space-y-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex items-start gap-3">
            <div className="w-10 h-10 rounded-xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
              <Sparkles className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-extrabold text-ink">Google Gemini (IA Comercial)</h3>
              <p className="text-xs text-muted mt-0.5">
                Utilizada exclusivamente pelo servidor na rota preservada <code>/api/gemini/chat</code>.
              </p>
            </div>
          </div>
          {renderStatusBadge()}
        </div>

        {/* Estado atual */}
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="p-3.5 rounded-xl bg-surface-2 border border-border">
            <p className="text-[11px] font-semibold text-muted">Origem ativa</p>
            <p className="text-sm font-bold text-ink mt-0.5">
              {statusData?.source === 'vault'
                ? 'Cofre da empresa'
                : statusData?.source === 'env'
                  ? 'Variável do servidor'
                  : 'Nenhuma'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-surface-2 border border-border">
            <p className="text-[11px] font-semibold text-muted">Chave mascarada</p>
            <p className="text-sm font-mono font-bold text-ink mt-0.5">
              {statusData?.hint || 'Não definida'}
            </p>
          </div>
          <div className="p-3.5 rounded-xl bg-surface-2 border border-border">
            <p className="text-[11px] font-semibold text-muted">Último teste</p>
            <p className="text-xs font-semibold text-ink mt-1">
              {statusData?.lastTestedAt
                ? formatarDataBR(statusData.lastTestedAt)
                : 'Ainda não testada'}
            </p>
          </div>
        </div>

        {statusData?.lastTestMessage && (
          <p className="text-xs text-muted bg-surface-2 px-3.5 py-2.5 rounded-xl border border-border">
            <strong>Resultado:</strong> {statusData.lastTestMessage}
          </p>
        )}

        {/* Orientação de hospedagem / Vercel */}
        <div className="p-3.5 rounded-xl border border-border bg-surface-2/60 flex items-start gap-2.5 text-xs text-muted leading-relaxed">
          <Server className="w-4 h-4 text-primary shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="font-bold text-ink">Armazenamento seguro no servidor</p>
            <p>
              A chave nunca é salva em <code>localStorage</code>, <code>sessionStorage</code> ou
              tabelas abertas ao navegador. Para gravar chaves por empresa aqui, o servidor precisa
              ter <code>INTEGRATIONS_ENCRYPTION_KEY</code> e <code>SUPABASE_SERVICE_ROLE_KEY</code>{' '}
              configuradas (criptografia AES-256-GCM). Em hospedagens como <strong>Vercel</strong>,
              você também pode configurar <code>GEMINI_API_KEY</code> diretamente nas variáveis de
              ambiente do projeto.
            </p>
          </div>
        </div>

        {statusData?.hostingNote && (
          <div className="p-3 rounded-xl border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 text-xs">
            {statusData.hostingNote}
          </div>
        )}

        <form onSubmit={handleSave} className="space-y-3 pt-1">
          <div className="space-y-1.5">
            <label htmlFor="gemini-api-key-input" className="block text-xs font-bold text-ink">
              {statusData?.vaultConfigured
                ? 'Substituir GEMINI_API_KEY da empresa'
                : 'Configurar GEMINI_API_KEY da empresa'}
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                id="gemini-api-key-input"
                type={showKeyInput ? 'text' : 'password'}
                autoComplete="off"
                spellCheck={false}
                value={apiKeyInput}
                onChange={(e) => setApiKeyInput(e.target.value)}
                placeholder="Cole a chave AIza... (nunca será exibida completa)"
                className="w-full h-11 pl-10 pr-11 rounded-xl bg-surface border border-border text-sm font-mono text-ink outline-none focus:border-primary"
              />
              <button
                type="button"
                onClick={() => setShowKeyInput((v) => !v)}
                aria-label={showKeyInput ? 'Ocultar chave' : 'Mostrar chave'}
                className="w-9 h-9 rounded-lg text-muted hover:text-ink inline-flex items-center justify-center absolute right-1.5 top-1/2 -translate-y-1/2 cursor-pointer"
              >
                {showKeyInput ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <Button type="submit" disabled={saving || !apiKeyInput.trim()}>
              <ShieldCheck className="w-4 h-4" />
              {saving
                ? 'Salvando...'
                : statusData?.vaultConfigured
                  ? 'Substituir configuração'
                  : 'Salvar configuração'}
            </Button>

            <Button
              type="button"
              variant="secondary"
              disabled={testing || loading || statusData?.source === 'none'}
              onClick={() => void handleTest()}
            >
              <RefreshCw className={`w-4 h-4 ${testing ? 'animate-spin' : ''}`} />
              {testing ? 'Testando...' : 'Testar conexão'}
            </Button>

            {statusData?.vaultConfigured && (
              <Button
                type="button"
                variant="danger"
                disabled={removing}
                onClick={() => void handleRemove()}
              >
                <Trash2 className="w-4 h-4" />
                {removing ? 'Removendo...' : 'Remover configuração'}
              </Button>
            )}
          </div>
        </form>
      </GemaCard>
    </div>
  );
};
