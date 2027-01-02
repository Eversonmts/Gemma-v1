import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Mail,
  Send,
  ShieldCheck,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import {
  clearLastSupabaseFailedFetch,
  getLastSupabaseFailedFetch,
  isLiteralFailedToFetch,
  isSupabaseConfigured,
  supabase,
  supabaseConfigError,
  supabaseUrl,
} from '../lib/supabase';
import { EmpresaAtiva, UsuarioEquipe } from '../types/gema';
import { useTheme } from '../hooks/useTheme';
import { GemaLogo } from './ui/GemaLogo';
import { ThemeToggle } from './ui/ThemeToggle';
import { Button } from './ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';
import { Store } from 'lucide-react';
import {
  startDemoPartnerSession,
} from '../lib/portalDemoData';
import {
  authenticatePartnerBySimpleLogin,
  normalizePartnerLogin,
} from '../lib/portalApi';

function isSafeLogoUrl(raw?: string | null): boolean {
  if (!raw) return false;
  const trimmed = raw.trim();
  if (!trimmed) return false;
  return (
    trimmed.startsWith('/') ||
    /^https?:\/\//i.test(trimmed) ||
    /^data:image\/(png|jpe?g|webp|gif);base64,/i.test(trimmed)
  );
}

interface TeamLoginGateProps {
  tenantEmpresa?: EmpresaAtiva | null;
  isTenantSubdomain?: boolean;
  externalError?: string | null;
  externalSuccess?: string | null;
  externalSupabaseError?: SupabaseErrorState | null;
  onClearExternalError?: () => void;
  onClearExternalSuccess?: () => void;
  onSessionAuthenticated: (session: Session) => Promise<UsuarioEquipe | null>;
}

export const TeamLoginGate: React.FC<TeamLoginGateProps> = ({
  tenantEmpresa = null,
  isTenantSubdomain = false,
  externalError = null,
  externalSuccess = null,
  externalSupabaseError = null,
  onClearExternalError,
  onClearExternalSuccess,
  onSessionAuthenticated,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotForm, setShowForgotForm] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);
  const [resetErrorMsg, setResetErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [logoError, setLogoError] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [showPartnerSimple, setShowPartnerSimple] = useState(false);
  const [partnerLogin, setPartnerLogin] = useState('');
  const [partnerSenha, setPartnerSenha] = useState('');
  const [partnerLoading, setPartnerLoading] = useState(false);
  const [partnerError, setPartnerError] = useState<string | null>(null);

  const tenantLogoUrl =
    isTenantSubdomain && isSafeLogoUrl(tenantEmpresa?.logo_url)
      ? tenantEmpresa!.logo_url!.trim()
      : '';
  const tenantMonogram = (tenantEmpresa?.nome || 'LJ')
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() || '')
    .join('') || 'LJ';

  const displayedError = errorMsg || externalError;
  const displayedSupabaseError =
    supabaseError ||
    externalSupabaseError ||
    (!isSupabaseConfigured && supabaseConfigError
      ? { message: supabaseConfigError }
      : null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setErrorMsg('Informe seu e-mail e sua senha.');
      return;
    }

    if (!isSupabaseConfigured) {
      setErrorMsg(
        supabaseConfigError ||
          'Conexão com o Supabase não configurada nas variáveis de ambiente.'
      );
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setSupabaseError(null);
    onClearExternalError?.();
    onClearExternalSuccess?.();

    clearLastSupabaseFailedFetch();

    const formatAuthError = (err: any): SupabaseErrorState => {
      const extracted = extractSupabaseError(err, String(err || 'Erro ao autenticar'));
      const literalFetchFail = isLiteralFailedToFetch(err);
      if (literalFetchFail) {
        const lastFetch = getLastSupabaseFailedFetch();
        const requestLabel = lastFetch
          ? `${lastFetch.method} ${lastFetch.url}`
          : `POST ${supabaseUrl}/auth/v1/token?grant_type=password`;
        return {
          status: extracted.status,
          name: extracted.name || 'TypeError',
          code: extracted.code,
          message: extracted.message,
          details: `Falha de rede/CORS ao chamar ${requestLabel}. Verifique conexão, CORS e VITE_SUPABASE_URL.`,
        };
      }
      return extracted;
    };

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) {
        const formatted = formatAuthError(error);
        setSupabaseError(formatted);
        setErrorMsg(null);
        return;
      }

      if (!data.session || !data.user) {
        setErrorMsg('Não foi possível iniciar a sessão. Tente novamente.');
        return;
      }

      await onSessionAuthenticated(data.session);
    } catch (err: any) {
      setSupabaseError(formatAuthError(err));
      setErrorMsg(null);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleForgot = () => {
    setShowForgotForm((prev) => {
      const next = !prev;
      if (next && !resetEmail && email.trim()) {
        setResetEmail(email.trim());
      }
      setResetErrorMsg(null);
      setResetSuccessMsg(null);
      return next;
    });
  };

  const handleSendPasswordReset = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setResetErrorMsg(
        supabaseConfigError ||
          'Conexão com o Supabase não configurada nas variáveis de ambiente.'
      );
      return;
    }

    const normalizedEmail = resetEmail.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setResetErrorMsg('Informe um e-mail válido para receber o link de redefinição.');
      return;
    }

    setSendingReset(true);
    setResetErrorMsg(null);
    setResetSuccessMsg(null);
    setSupabaseError(null);

    try {
      const redirectTo = isTenantSubdomain
        ? `${window.location.origin}/painel`
        : `${window.location.origin}/`;
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });

      if (error) {
        const msgLower = (error.message || '').toLowerCase();
        if (msgLower.includes('rate limit') || error.status === 429) {
          setResetErrorMsg(
            'Muitas solicitações seguidas. Aguarde alguns instantes e tente novamente.'
          );
        } else {
          setSupabaseError(
            extractSupabaseError(error, 'Não foi possível enviar o e-mail de recuperação.')
          );
        }
        return;
      }

      setResetSuccessMsg(
        'Se o e-mail estiver cadastrado, enviaremos um link de recuperação. Verifique sua caixa de entrada e a pasta de spam.'
      );
    } catch (err: any) {
      setSupabaseError(
        extractSupabaseError(err, 'Erro ao enviar solicitação de recuperação.')
      );
    } finally {
      setSendingReset(false);
    }
  };

  return (
    <div className="min-h-screen bg-canvas text-ink relative flex items-center justify-center p-4 overflow-hidden">
      {/* Subtle purple ambient backdrop */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 -left-24 w-96 h-96 rounded-full bg-[#4B0BDB]/12 dark:bg-[#6B32F5]/20 blur-3xl" />
        <div className="absolute -bottom-32 -right-24 w-96 h-96 rounded-full bg-[#7A44FF]/12 dark:bg-[#4B0BDB]/20 blur-3xl" />
      </div>

      {/* Top-right Theme Toggle */}
      <div className="fixed top-4 right-4 z-20">
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </div>

      <div className="relative z-10 w-full max-w-md bg-surface rounded-3xl border border-border gema-elevated-shadow p-6 sm:p-8 space-y-6">
        <div className="flex flex-col items-center text-center space-y-3">
          {isTenantSubdomain && tenantEmpresa ? (
            tenantLogoUrl && !logoError ? (
              <div className="w-16 h-16 rounded-2xl border border-border bg-surface-2 overflow-hidden shadow-sm">
                <img
                  src={tenantLogoUrl}
                  alt={tenantEmpresa.nome}
                  onError={() => setLogoError(true)}
                  className="w-full h-full object-cover"
                />
              </div>
            ) : (
              <div className="w-16 h-16 rounded-2xl border border-border bg-primary-soft text-primary flex items-center justify-center font-display text-xl font-extrabold shadow-sm">
                {tenantMonogram}
              </div>
            )
          ) : (
            <GemaLogo variant="auto" size="lg" />
          )}
          <div className="space-y-1">
            <h1 className="font-display text-xl sm:text-2xl font-extrabold text-ink tracking-tight">
              {isTenantSubdomain && tenantEmpresa
                ? `Painel · ${tenantEmpresa.nome}`
                : 'Entrar no Sistema'}
            </h1>
            <p className="text-xs text-muted leading-relaxed">
              {isTenantSubdomain && tenantEmpresa
                ? 'Acesso exclusivo da equipe desta loja.'
                : 'Gestão comercial e financeira segura para sua equipe.'}
            </p>
          </div>
        </div>

        <SupabaseErrorAlert
          error={displayedSupabaseError}
          onDismiss={() => {
            setSupabaseError(null);
            onClearExternalError?.();
          }}
        />

        {externalSuccess && (
          <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs font-semibold text-emerald-900 dark:text-emerald-200 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" />
            <span>{externalSuccess}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">E-mail</label>
            <div className="relative">
              <Mail className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="email"
                required
                autoComplete="email"
                autoFocus
                placeholder="seuemail@empresa.com"
                value={email}
                onChange={(e) => {
                  setEmail(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                  onClearExternalError?.();
                }}
                className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-surface-2 border border-border rounded-2xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all"
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">Senha</label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type={showPassword ? 'text' : 'password'}
                required
                autoComplete="current-password"
                placeholder="Digite sua senha"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value);
                  if (errorMsg) setErrorMsg(null);
                  onClearExternalError?.();
                }}
                className="w-full min-h-[46px] pl-10 pr-11 py-2.5 bg-surface-2 border border-border rounded-2xl text-sm text-ink placeholder:text-muted/70 outline-none focus:border-primary focus:ring-4 focus:ring-primary/10 transition-all"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                aria-label={showPassword ? 'Ocultar senha' : 'Mostrar senha'}
              >
                {showPassword ? (
                  <EyeOff className="w-4 h-4" />
                ) : (
                  <Eye className="w-4 h-4" />
                )}
              </button>
            </div>
          </div>

          {displayedError && (
            <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-2xl px-3.5 py-2.5">
              {displayedError}
            </p>
          )}

          <Button
            type="submit"
            variant="gradient"
            size="lg"
            loading={loading}
            disabled={!isSupabaseConfigured}
            className="w-full"
          >
            {loading ? 'Entrando...' : 'Entrar no Painel'}
          </Button>
        </form>

        <div className="space-y-3 pt-1">
          <button
            type="button"
            onClick={handleToggleForgot}
            className="w-full min-h-[36px] text-xs font-semibold text-primary hover:underline inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Esqueci minha senha
          </button>

          {showForgotForm && (
            <form
              onSubmit={handleSendPasswordReset}
              className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3"
            >
              <div className="space-y-1">
                <p className="text-xs font-bold text-ink">Recuperar acesso por e-mail</p>
                <p className="text-[11px] text-muted leading-relaxed">
                  Informe seu e-mail cadastrado para receber o link de redefinição de senha.
                </p>
              </div>

              <div className="relative">
                <Mail className="w-4 h-4 text-muted absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="email"
                  required
                  autoComplete="email"
                  placeholder="seuemail@empresa.com"
                  value={resetEmail}
                  onChange={(e) => {
                    setResetEmail(e.target.value);
                    if (resetErrorMsg) setResetErrorMsg(null);
                    if (resetSuccessMsg) setResetSuccessMsg(null);
                  }}
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-surface border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                />
              </div>

              {resetErrorMsg && (
                <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-xl px-3 py-2">
                  {resetErrorMsg}
                </p>
              )}

              {resetSuccessMsg && (
                <p className="text-[11px] font-semibold text-emerald-800 dark:text-emerald-200 bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 rounded-xl px-3 py-2 leading-relaxed">
                  {resetSuccessMsg}
                </p>
              )}

              <Button
                type="submit"
                variant="outline"
                size="sm"
                loading={sendingReset}
                disabled={!isSupabaseConfigured}
                leftIcon={<Send className="w-3.5 h-3.5 text-primary" />}
                className="w-full"
              >
                {sendingReset ? 'Enviando link...' : 'Enviar link de recuperação'}
              </Button>
            </form>
          )}
        </div>

        <div className="pt-2 border-t border-border/70 flex flex-col items-center gap-2 text-[11px] text-muted">
          <button
            type="button"
            onClick={() => {
              setShowPartnerSimple((v) => !v);
              setPartnerError(null);
            }}
            className="text-xs font-bold text-primary hover:underline inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Store className="w-3.5 h-3.5" />
            <span>Acesso rápido de parceiro (Login + senha 4–6 dígitos)</span>
          </button>

          {showPartnerSimple && (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                setPartnerError(null);
                setPartnerLoading(true);
                try {
                  const res = await authenticatePartnerBySimpleLogin(partnerLogin, partnerSenha);
                  if (!res.ok || !res.data) {
                    setPartnerError(res.error || 'Login ou senha inválidos.');
                    return;
                  }
                  startDemoPartnerSession({
                    id: res.data.parceiro_id,
                    slug: res.data.slug,
                    nome: res.data.nome,
                    login: res.data.login,
                    modoEspelhadoAdmin: false,
                  });
                  window.location.href = '/';
                } finally {
                  setPartnerLoading(false);
                }
              }}
              className="w-full p-3.5 rounded-2xl bg-surface-2 border border-border space-y-2.5 text-left"
            >
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <input
                  type="text"
                  required
                  value={partnerLogin}
                  onChange={(e) => setPartnerLogin(normalizePartnerLogin(e.target.value))}
                  placeholder="Login (ex: pinhais)"
                  className="w-full h-10 px-3 rounded-xl bg-surface border border-border text-xs font-mono text-ink outline-none focus:border-primary"
                />
                <input
                  type="password"
                  inputMode="numeric"
                  maxLength={6}
                  required
                  value={partnerSenha}
                  onChange={(e) => setPartnerSenha(e.target.value.replace(/\s/g, '').slice(0, 6))}
                  placeholder="Senha (4–6 dígitos)"
                  className="w-full h-10 px-3 rounded-xl bg-surface border border-border text-xs font-mono text-ink outline-none focus:border-primary"
                />
              </div>
              {partnerError && (
                <p className="text-[11px] font-semibold text-rose-700 dark:text-rose-300">
                  {partnerError}
                </p>
              )}
              <Button
                type="submit"
                variant="outline"
                size="sm"
                loading={partnerLoading}
                className="w-full"
              >
                {partnerLoading ? 'Entrando...' : 'Entrar no painel do parceiro'}
              </Button>
            </form>
          )}

          {isTenantSubdomain && (
            <a
              href="/"
              className="text-xs font-semibold text-primary hover:underline"
            >
              Voltar para a loja pública
            </a>
          )}
          <div className="flex items-center justify-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-primary" />
            <span>Autenticação protegida via Supabase Auth</span>
          </div>
        </div>
      </div>
    </div>
  );
};
