import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Mail,
  Send,
} from 'lucide-react';
import {
  isSupabaseConfigured,
  supabase,
  supabaseConfigError,
} from '../lib/supabase';
import { useTheme } from '../hooks/useTheme';
import { GemaLogo } from './ui/GemaLogo';
import { ThemeToggle } from './ui/ThemeToggle';
import { Button } from './ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

export type PasswordResetMode = 'form' | 'link_error';

interface PasswordResetViewProps {
  mode: PasswordResetMode;
  linkErrorMessage?: string | null;
  onBackToLogin: (successBanner?: string) => void;
}

function validateNewPassword(password: string, confirmPassword: string): string | null {
  if (password.length < 8) {
    return 'A nova senha deve ter pelo menos 8 caracteres.';
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return 'A nova senha deve conter pelo menos uma letra e um número.';
  }
  if (password !== confirmPassword) {
    return 'As senhas digitadas não coincidem.';
  }
  return null;
}

function mapUpdatePasswordError(error: { message?: string; code?: string }): string | null {
  const msg = (error.message || '').toLowerCase();
  const code = (error.code || '').toLowerCase();

  if (
    msg.includes('different from the old password') ||
    code.includes('same_password')
  ) {
    return 'A nova senha deve ser diferente da senha anterior.';
  }
  if (
    msg.includes('auth session missing') ||
    msg.includes('session_not_found') ||
    msg.includes('jwt expired') ||
    msg.includes('invalid token')
  ) {
    return 'A sessão deste link de recuperação expirou ou já foi utilizada. Solicite um novo e-mail de redefinição.';
  }
  if (msg.includes('password should be at least')) {
    return 'A senha não atende ao tamanho mínimo exigido pelo sistema de autenticação.';
  }
  return null;
}

export const PasswordResetView: React.FC<PasswordResetViewProps> = ({
  mode,
  linkErrorMessage = null,
  onBackToLogin,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [saving, setSaving] = useState(false);
  const [completed, setCompleted] = useState(false);
  const [sessionExpiredDuringReset, setSessionExpiredDuringReset] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  // Request a new recovery email when link is expired/invalid/already used
  const [recoveryEmail, setRecoveryEmail] = useState('');
  const [sendingRecovery, setSendingRecovery] = useState(false);
  const [recoverySent, setRecoverySent] = useState(false);
  const [recoveryRequestError, setRecoveryRequestError] = useState<string | null>(null);
  const [checkingSession, setCheckingSession] = useState(mode === 'form');
  const [hasValidSession, setHasValidSession] = useState(mode !== 'form');

  useEffect(() => {
    if (mode !== 'form') {
      setCheckingSession(false);
      setHasValidSession(false);
      return;
    }
    let active = true;
    const verifySession = async () => {
      if (!isSupabaseConfigured) {
        if (!active) return;
        setCheckingSession(false);
        setHasValidSession(false);
        onBackToLogin();
        return;
      }
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error || !data?.session?.access_token) {
          setCheckingSession(false);
          setHasValidSession(false);
          onBackToLogin();
          return;
        }
        setHasValidSession(true);
        setCheckingSession(false);
      } catch {
        if (!active) return;
        setCheckingSession(false);
        setHasValidSession(false);
        onBackToLogin();
      }
    };
    void verifySession();
    return () => {
      active = false;
    };
  }, [mode, onBackToLogin]);

  const isLinkErrorView = mode === 'link_error' || sessionExpiredDuringReset;

  const hasMinLen = newPassword.length >= 8;
  const hasLetterAndNumber = /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const passwordsMatch =
    confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setFormError(
        supabaseConfigError ||
          'Conexão com o Supabase não configurada nas variáveis de ambiente.'
      );
      return;
    }

    const validationError = validateNewPassword(newPassword, confirmPassword);
    if (validationError) {
      setFormError(validationError);
      return;
    }

    setSaving(true);
    setFormError(null);
    setSupabaseError(null);

    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.access_token) {
        await supabase.auth.signOut().catch(() => {});
        onBackToLogin();
        return;
      }

      const { error } = await supabase.auth.updateUser({
        password: newPassword,
      });

      if (error) {
        const friendly = mapUpdatePasswordError(error);
        const msgLower = (error.message || '').toLowerCase();
        if (msgLower.includes('auth session missing') || msgLower.includes('session_not_found')) {
          await supabase.auth.signOut().catch(() => {});
          onBackToLogin();
          return;
        }
        if (
          friendly &&
          (msgLower.includes('session') ||
            msgLower.includes('expired') ||
            msgLower.includes('invalid token'))
        ) {
          setSessionExpiredDuringReset(true);
          return;
        }
        if (friendly) {
          setFormError(friendly);
        } else {
          setSupabaseError(
            extractSupabaseError(error, 'Não foi possível salvar a nova senha.')
          );
        }
        return;
      }

      // Close temporary recovery session so user signs in cleanly with the new password
      await supabase.auth.signOut().catch(() => {});
      setNewPassword('');
      setConfirmPassword('');
      setCompleted(true);
    } catch (err: any) {
      setSupabaseError(
        extractSupabaseError(err, 'Erro inesperado ao atualizar a senha.')
      );
    } finally {
      setSaving(false);
    }
  };

  const handleRequestNewLink = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setRecoveryRequestError(
        supabaseConfigError ||
          'Conexão com o Supabase não configurada nas variáveis de ambiente.'
      );
      return;
    }

    const normalizedEmail = recoveryEmail.trim().toLowerCase();
    if (!normalizedEmail || !normalizedEmail.includes('@')) {
      setRecoveryRequestError('Informe um e-mail válido.');
      return;
    }

    setSendingRecovery(true);
    setRecoveryRequestError(null);
    setSupabaseError(null);

    try {
      const redirectTo = `${window.location.origin}/`;
      const { error } = await supabase.auth.resetPasswordForEmail(normalizedEmail, {
        redirectTo,
      });

      if (error) {
        const msgLower = (error.message || '').toLowerCase();
        if (msgLower.includes('rate limit') || error.status === 429) {
          setRecoveryRequestError(
            'Muitas tentativas seguidas. Aguarde alguns instantes antes de solicitar outro e-mail.'
          );
        } else {
          setSupabaseError(
            extractSupabaseError(error, 'Não foi possível enviar o e-mail de recuperação.')
          );
        }
        return;
      }

      setRecoverySent(true);
    } catch (err: any) {
      setSupabaseError(
        extractSupabaseError(err, 'Erro ao solicitar novo link de recuperação.')
      );
    } finally {
      setSendingRecovery(false);
    }
  };

  if (mode === 'form' && !completed && (checkingSession || !hasValidSession)) {
    return null;
  }

  return (
    <div className="min-h-screen bg-canvas text-ink relative flex items-center justify-center p-4 overflow-hidden">
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 overflow-hidden"
      >
        <div className="absolute -top-32 -left-24 w-96 h-96 rounded-full bg-[#4B0BDB]/12 dark:bg-[#6B32F5]/20 blur-3xl" />
        <div className="absolute -bottom-32 -right-24 w-96 h-96 rounded-full bg-[#7A44FF]/12 dark:bg-[#4B0BDB]/20 blur-3xl" />
      </div>

      <div className="fixed top-4 right-4 z-20">
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </div>

      <div className="relative z-10 w-full max-w-md bg-surface rounded-3xl border border-border gema-elevated-shadow p-6 sm:p-8 space-y-5">
        {completed ? (
          <div className="text-center space-y-4">
            <div className="w-12 h-12 rounded-2xl bg-emerald-50 dark:bg-emerald-950/50 border border-emerald-200 dark:border-emerald-800/60 text-emerald-700 dark:text-emerald-300 flex items-center justify-center mx-auto">
              <CheckCircle2 className="w-6 h-6" />
            </div>
            <div className="flex flex-col items-center space-y-1.5">
              <GemaLogo variant="auto" size="sm" />
              <h1 className="font-display text-xl font-extrabold text-ink pt-1">
                Senha redefinida
              </h1>
              <p className="text-xs text-muted leading-relaxed">
                Sua nova senha foi salva com sucesso. Agora entre no sistema utilizando seu e-mail e a nova senha cadastrada.
              </p>
            </div>
            <Button
              type="button"
              variant="gradient"
              size="lg"
              className="w-full"
              onClick={() =>
                onBackToLogin(
                  'Senha atualizada com sucesso. Faça login com sua nova senha.'
                )
              }
            >
              Ir para o Login
            </Button>
          </div>
        ) : isLinkErrorView ? (
          <div className="space-y-4">
            <div className="text-center space-y-2">
              <div className="w-12 h-12 rounded-2xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-700 dark:text-amber-300 flex items-center justify-center mx-auto">
                <AlertTriangle className="w-6 h-6" />
              </div>
              <div className="flex justify-center pt-1">
                <GemaLogo variant="auto" size="sm" />
              </div>
              <h1 className="font-display text-xl font-extrabold text-ink">
                Link inválido ou expirado
              </h1>
              <p className="text-xs text-muted leading-relaxed">
                {linkErrorMessage ||
                  'Este link de recuperação expirou, é inválido ou já foi utilizado. Solicite um novo e-mail abaixo.'}
              </p>
            </div>

            <SupabaseErrorAlert
              error={supabaseError}
              onDismiss={() => setSupabaseError(null)}
            />

            {recoverySent ? (
              <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-900 dark:text-emerald-200 space-y-1.5 leading-relaxed">
                <p className="font-bold">Solicitação enviada!</p>
                <p>
                  Se o e-mail informado estiver cadastrado, você receberá um novo link de redefinição em instantes. Confira também a caixa de spam.
                </p>
              </div>
            ) : (
              <form onSubmit={handleRequestNewLink} className="space-y-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Seu e-mail de acesso
                  </label>
                  <div className="relative">
                    <Mail className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="email"
                      required
                      autoComplete="email"
                      placeholder="seuemail@empresa.com"
                      value={recoveryEmail}
                      onChange={(e) => {
                        setRecoveryEmail(e.target.value);
                        if (recoveryRequestError) setRecoveryRequestError(null);
                      }}
                      className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-surface-2 border border-border rounded-2xl text-sm text-ink outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
                    />
                  </div>
                </div>

                {recoveryRequestError && (
                  <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-2xl px-3 py-2">
                    {recoveryRequestError}
                  </p>
                )}

                <Button
                  type="submit"
                  variant="gradient"
                  size="lg"
                  loading={sendingRecovery}
                  disabled={!isSupabaseConfigured}
                  leftIcon={<Send className="w-4 h-4" />}
                  className="w-full"
                >
                  {sendingRecovery ? 'Enviando...' : 'Solicitar novo e-mail'}
                </Button>
              </form>
            )}

            <Button
              type="button"
              variant="outline"
              size="md"
              leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
              onClick={() => onBackToLogin()}
              className="w-full"
            >
              Voltar para o Login
            </Button>
          </div>
        ) : (
          <>
            <div className="flex flex-col items-center text-center space-y-2.5">
              <GemaLogo variant="auto" size="md" />
              <h1 className="font-display text-xl font-extrabold text-ink">
                Cadastrar nova senha
              </h1>
              <p className="text-xs text-muted leading-relaxed">
                Defina uma nova senha segura para acessar sua conta no sistema.
              </p>
            </div>

            <SupabaseErrorAlert
              error={supabaseError}
              onDismiss={() => setSupabaseError(null)}
            />

            <form onSubmit={handleSavePassword} className="space-y-4">
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">
                  Nova senha
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showNewPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    autoFocus
                    placeholder="Mínimo 8 caracteres"
                    value={newPassword}
                    onChange={(e) => {
                      setNewPassword(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full min-h-[46px] pl-10 pr-11 py-2.5 bg-surface-2 border border-border rounded-2xl text-sm text-ink outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowNewPassword((v) => !v)}
                    className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                    aria-label={showNewPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showNewPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">
                  Confirmar nova senha
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <input
                    type={showConfirmPassword ? 'text' : 'password'}
                    required
                    autoComplete="new-password"
                    placeholder="Repita a nova senha"
                    value={confirmPassword}
                    onChange={(e) => {
                      setConfirmPassword(e.target.value);
                      if (formError) setFormError(null);
                    }}
                    className="w-full min-h-[46px] pl-10 pr-11 py-2.5 bg-surface-2 border border-border rounded-2xl text-sm text-ink outline-none focus:border-primary focus:ring-4 focus:ring-primary/10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowConfirmPassword((v) => !v)}
                    className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                    aria-label={showConfirmPassword ? 'Ocultar senha' : 'Mostrar senha'}
                  >
                    {showConfirmPassword ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <div className="p-3.5 rounded-2xl bg-surface-2 border border-border space-y-1 text-[11px]">
                <p
                  className={
                    hasMinLen
                      ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-muted'
                  }
                >
                  • Pelo menos 8 caracteres
                </p>
                <p
                  className={
                    hasLetterAndNumber
                      ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-muted'
                  }
                >
                  • Pelo menos 1 letra e 1 número
                </p>
                <p
                  className={
                    passwordsMatch
                      ? 'text-emerald-700 dark:text-emerald-300 font-semibold'
                      : 'text-muted'
                  }
                >
                  • Confirmação igual à nova senha
                </p>
              </div>

              {formError && (
                <p className="text-xs font-semibold text-rose-700 dark:text-rose-300 bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 rounded-2xl px-3 py-2">
                  {formError}
                </p>
              )}

              <Button
                type="submit"
                variant="gradient"
                size="lg"
                loading={saving}
                disabled={!isSupabaseConfigured}
                className="w-full"
              >
                {saving ? 'Salvando nova senha...' : 'Salvar nova senha'}
              </Button>
            </form>

            <button
              type="button"
              onClick={async () => {
                await supabase.auth.signOut().catch(() => {});
                onBackToLogin();
              }}
              className="w-full min-h-[38px] text-xs font-semibold text-muted hover:text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              Cancelar e voltar ao login
            </button>
          </>
        )}
      </div>
    </div>
  );
};
