import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  MessageCircle,
  QrCode,
  Save,
  ShieldCheck,
  Wifi,
  XCircle,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  DEFAULT_GATEWAY_CONFIG,
  fetchSaasGatewayConfig,
  SaasGatewayAmbiente,
  SaasGatewayConfig,
  SaasGatewayProvider,
  SaasGatewayTestResult,
  saveSaasGatewayConfig,
  testSaasGatewayServer,
} from '../../lib/saasBillingApi';
import { Button } from '../ui/Button';

export const SaasGatewayConfigPanel: React.FC = () => {
  const [config, setConfig] = useState<SaasGatewayConfig>({
    ...DEFAULT_GATEWAY_CONFIG,
  });
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [tableMissing, setTableMissing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [testingKey, setTestingKey] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, SaasGatewayTestResult>>(
    {}
  );

  const loadConfig = useCallback(async () => {
    setLoading(true);
    setErrorMsg(null);
    const res = await fetchSaasGatewayConfig();
    setLoading(false);
    setTableMissing(res.tableMissing);
    if (res.error && !res.tableMissing) {
      setErrorMsg(res.error.message || 'Erro ao carregar configuração de gateways.');
    } else if (res.tableMissing) {
      setErrorMsg(
        'A tabela public.saas_gateway_config ainda não foi criada no Supabase. Aplique o SQL da especificação entregue.'
      );
    }
    setConfig(res.data);
  }, []);

  useEffect(() => {
    void loadConfig();
  }, [loadConfig]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    const res = await saveSaasGatewayConfig(config);
    setSaving(false);
    if (res.error) {
      toast.error(res.error.message || 'Erro ao salvar configurações de pagamento.');
      return;
    }
    if (res.data) setConfig(res.data);
    toast.success('Métodos de pagamento salvos!');
  };

  const handleTestGateway = async (
    provider: 'mercadopago' | 'asaas' | 'infinitepay' | 'stripe' | 'supabase'
  ) => {
    setTestingKey(provider);
    const result = await testSaasGatewayServer(provider);
    setTestingKey(null);
    setTestResults((prev) => ({ ...prev, [provider]: result }));
    if (result.ok) {
      toast.success(result.message || 'Conexão validada!');
    } else {
      toast.error(result.message || 'Gateway não configurado.');
    }
  };

  const renderTestBadge = (key: string) => {
    const res = testResults[key];
    if (!res) return null;
    return (
      <div
        className={`mt-2 p-2.5 rounded-xl border text-xs flex items-start gap-2 ${
          res.ok
            ? 'border-emerald-300 dark:border-emerald-800/60 bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-900 dark:text-emerald-200'
            : 'border-rose-300 dark:border-rose-800/60 bg-rose-50/70 dark:bg-rose-950/30 text-rose-900 dark:text-rose-200'
        }`}
      >
        {res.ok ? (
          <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
        ) : (
          <XCircle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
        )}
        <div className="min-w-0">
          <p className="font-semibold leading-snug">{res.message}</p>
          {res.accountInfo && (
            <p className="text-[11px] opacity-80 mt-0.5">Conta: {res.accountInfo}</p>
          )}
          {res.missingSecrets.length > 0 && (
            <p className="text-[11px] font-mono mt-0.5">
              Secrets pendentes: {res.missingSecrets.join(', ')}
            </p>
          )}
        </div>
      </div>
    );
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center py-10 text-muted text-xs gap-2">
        <Loader2 className="w-4 h-4 animate-spin" />
        Carregando métodos de pagamento...
      </div>
    );
  }

  return (
    <form onSubmit={(e) => void handleSave(e)} className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 className="font-display text-sm sm:text-base font-bold text-ink">
            Métodos de Pagamento & Gateways
          </h2>
          <p className="text-[11px] text-muted">
            Configure como os lojistas pagam suas assinaturas. Chaves privadas ficam
            exclusivamente nos Secrets do servidor.
          </p>
        </div>
        <Button
          type="submit"
          variant="gradient"
          size="sm"
          loading={saving}
          disabled={tableMissing}
          leftIcon={<Save className="w-3.5 h-3.5" />}
        >
          Salvar configurações
        </Button>
      </div>

      {errorMsg && (
        <div className="p-3 rounded-xl border border-amber-300 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-xs text-amber-900 dark:text-amber-200">
          {errorMsg}
        </div>
      )}

      {/* Aviso de segurança */}
      <div className="p-3 rounded-xl border border-primary/25 bg-primary/5 flex items-start gap-2.5 text-xs text-ink">
        <ShieldCheck className="w-4 h-4 text-primary shrink-0 mt-0.5" />
        <p className="leading-relaxed">
          Nenhuma chave privada (Access Token, API Key ou Webhook Secret) é salva no banco
          ou exposta ao navegador. Configure-as nas variáveis de ambiente do servidor e use{' '}
          <strong>Testar conexão</strong> para confirmar.
        </p>
      </div>

      {/* 1. PIX MANUAL */}
      <div className="rounded-2xl border border-border bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <QrCode className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-bold text-ink">Pix Manual / Chave Pix</h3>
              <p className="text-[11px] text-muted">
                O lojista copia a chave ou BR Code, paga e envia o comprovante para aprovação.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={config.pix_manual_ativo}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, pix_manual_ativo: e.target.checked }))
              }
            />
            Ativo
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Tipo da chave</label>
            <select
              value={config.pix_tipo_chave}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  pix_tipo_chave: e.target.value as SaasGatewayConfig['pix_tipo_chave'],
                }))
              }
              className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            >
              <option value="cnpj">CNPJ</option>
              <option value="cpf">CPF</option>
              <option value="email">E-mail</option>
              <option value="telefone">Telefone</option>
              <option value="aleatoria">Chave aleatória</option>
            </select>
          </div>

          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-semibold text-muted">Chave Pix</label>
            <input
              type="text"
              value={config.pix_chave || ''}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, pix_chave: e.target.value }))
              }
              placeholder="00.000.000/0001-00 ou email@dominio.com"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Nome do titular</label>
            <input
              type="text"
              value={config.pix_titular || ''}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, pix_titular: e.target.value }))
              }
              placeholder="Razão social ou nome completo"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Banco / Instituição</label>
            <input
              type="text"
              value={config.pix_banco || ''}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, pix_banco: e.target.value }))
              }
              placeholder="Ex.: Nubank, Inter, Cora"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        <div className="space-y-1">
          <label className="text-xs font-semibold text-muted">Instruções ao lojista</label>
          <textarea
            rows={2}
            value={config.pix_instrucoes || ''}
            onChange={(e) =>
              setConfig((prev) => ({ ...prev, pix_instrucoes: e.target.value }))
            }
            className="w-full p-3 rounded-xl bg-surface-2 border border-border text-xs text-ink outline-none focus:border-primary"
          />
        </div>

        <label className="inline-flex items-center gap-2 text-xs font-semibold text-ink cursor-pointer">
          <input
            type="checkbox"
            checked={config.pix_exigir_comprovante}
            onChange={(e) =>
              setConfig((prev) => ({
                ...prev,
                pix_exigir_comprovante: e.target.checked,
              }))
            }
          />
          Exigir comprovante (upload de imagem ou link) ao enviar para aprovação
        </label>
      </div>

      {/* 2. MERCADO PAGO */}
      <div className="rounded-2xl border border-border bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CreditCard className="w-4 h-4 text-sky-600" />
            <div>
              <h3 className="text-sm font-bold text-ink">Mercado Pago</h3>
              <p className="text-[11px] text-muted">
                Checkout Pro (Pix e Cartão) com confirmação automática via webhook.
              </p>
            </div>
          </div>
          <div className="flex items-center gap-3">
            <Button
              type="button"
              variant="outline"
              size="sm"
              loading={testingKey === 'mercadopago'}
              leftIcon={<Wifi className="w-3.5 h-3.5" />}
              onClick={() => void handleTestGateway('mercadopago')}
            >
              Testar conexão
            </Button>
            <label className="inline-flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
              <input
                type="checkbox"
                checked={config.mp_ativo}
                onChange={(e) =>
                  setConfig((prev) => ({ ...prev, mp_ativo: e.target.checked }))
                }
              />
              Ativo
            </label>
          </div>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Ambiente</label>
            <select
              value={config.mp_ambiente}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  mp_ambiente: e.target.value as SaasGatewayAmbiente,
                }))
              }
              className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            >
              <option value="sandbox">Sandbox (testes)</option>
              <option value="producao">Produção</option>
            </select>
          </div>
          <div className="space-y-1 sm:col-span-2">
            <label className="text-xs font-semibold text-muted">
              Public Key (pública)
            </label>
            <input
              type="text"
              value={config.mp_public_key || ''}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, mp_public_key: e.target.value }))
              }
              placeholder="APP_USR-... ou TEST-..."
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
            />
          </div>
        </div>

        <p className="text-[11px] text-muted bg-surface-2 border border-border/70 rounded-xl px-3 py-2">
          Secrets obrigatórios no servidor:{' '}
          <code className="font-mono text-ink font-semibold">MP_ACCESS_TOKEN</code> e{' '}
          <code className="font-mono text-ink font-semibold">MP_WEBHOOK_SECRET</code>.
          URL do webhook:{' '}
          <code className="font-mono text-ink">/api/saas/webhook/mercadopago</code>
        </p>
        {renderTestBadge('mercadopago')}
      </div>

      {/* 3. OUTROS GATEWAYS: ASAAS / INFINITEPAY / STRIPE */}
      <div className="rounded-2xl border border-border bg-surface p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-sm font-bold text-ink">
              Asaas / InfinitePay / Stripe
            </h3>
            <p className="text-[11px] text-muted">
              Selecione um gateway adicional automático e valide os Secrets no servidor.
            </p>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={config.gateway_auto_ativo}
              onChange={(e) =>
                setConfig((prev) => ({ ...prev, gateway_auto_ativo: e.target.checked }))
              }
            />
            Ativo
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Provedor ativo</label>
            <select
              value={config.gateway_auto_provedor}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  gateway_auto_provedor: e.target.value as SaasGatewayProvider,
                }))
              }
              className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            >
              <option value="nenhum">Nenhum</option>
              <option value="stripe">Stripe</option>
              <option value="asaas">Asaas</option>
              <option value="infinitepay">InfinitePay</option>
            </select>
          </div>

          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Ambiente</label>
            <select
              value={config.gateway_auto_ambiente}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  gateway_auto_ambiente: e.target.value as SaasGatewayAmbiente,
                }))
              }
              className="w-full h-10 px-2.5 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            >
              <option value="sandbox">Sandbox (testes)</option>
              <option value="producao">Produção</option>
            </select>
          </div>

          <div className="flex items-end">
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="w-full h-10"
              disabled={config.gateway_auto_provedor === 'nenhum'}
              loading={testingKey === config.gateway_auto_provedor}
              leftIcon={<Wifi className="w-3.5 h-3.5" />}
              onClick={() => {
                if (config.gateway_auto_provedor !== 'nenhum') {
                  void handleTestGateway(
                    config.gateway_auto_provedor as
                      | 'mercadopago'
                      | 'asaas'
                      | 'infinitepay'
                      | 'stripe'
                  );
                }
              }}
            >
              Testar conexão
            </Button>
          </div>
        </div>

        <div className="text-[11px] text-muted bg-surface-2 border border-border/70 rounded-xl px-3 py-2 space-y-1">
          <p>
            <strong>Stripe:</strong>{' '}
            <code className="font-mono text-ink">STRIPE_SECRET_KEY</code>,{' '}
            <code className="font-mono text-ink">STRIPE_WEBHOOK_SECRET</code> →{' '}
            <code className="font-mono">/api/saas/webhook/stripe</code>
          </p>
          <p>
            <strong>Asaas:</strong>{' '}
            <code className="font-mono text-ink">ASAAS_API_KEY</code>,{' '}
            <code className="font-mono text-ink">ASAAS_WEBHOOK_TOKEN</code> →{' '}
            <code className="font-mono">/api/saas/webhook/asaas</code>
          </p>
          <p>
            <strong>InfinitePay:</strong>{' '}
            <code className="font-mono text-ink">INFINITEPAY_HANDLE</code>,{' '}
            <code className="font-mono text-ink">INFINITEPAY_API_KEY</code>,{' '}
            <code className="font-mono text-ink">INFINITEPAY_WEBHOOK_SECRET</code> →{' '}
            <code className="font-mono">/api/saas/webhook/infinitepay</code>
          </p>
        </div>

        {config.gateway_auto_provedor !== 'nenhum' &&
          renderTestBadge(config.gateway_auto_provedor)}
      </div>

      {/* 4. WHATSAPP SUPORTE / COMERCIAL */}
      <div className="rounded-2xl border border-border bg-surface p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MessageCircle className="w-4 h-4 text-emerald-600" />
            <div>
              <h3 className="text-sm font-bold text-ink">
                WhatsApp Comercial / Fechamento Assistido
              </h3>
              <p className="text-[11px] text-muted">
                Exibe botão secundário na página de assinatura para contato direto com você.
              </p>
            </div>
          </div>
          <label className="inline-flex items-center gap-2 text-xs font-bold text-ink cursor-pointer">
            <input
              type="checkbox"
              checked={config.whatsapp_suporte_ativo}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  whatsapp_suporte_ativo: e.target.checked,
                }))
              }
            />
            Ativo
          </label>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">
              Número WhatsApp (com DDD)
            </label>
            <input
              type="text"
              value={config.whatsapp_suporte_numero || ''}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  whatsapp_suporte_numero: e.target.value,
                }))
              }
              placeholder="5541999999999"
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm font-mono text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-semibold text-muted">Mensagem padrão</label>
            <input
              type="text"
              value={config.whatsapp_suporte_mensagem || ''}
              onChange={(e) =>
                setConfig((prev) => ({
                  ...prev,
                  whatsapp_suporte_mensagem: e.target.value,
                }))
              }
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
        </div>
      </div>

      {/* Verificação rápida do Service Role */}
      <div className="rounded-2xl border border-border bg-surface-2/60 p-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-xs text-muted">
          Verificar variáveis do Supabase Service Role no servidor (necessárias para checkout e webhooks).
        </span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          loading={testingKey === 'supabase'}
          onClick={() => void handleTestGateway('supabase')}
        >
          Testar servidor
        </Button>
        <div className="w-full">{renderTestBadge('supabase')}</div>
      </div>
    </form>
  );
};
