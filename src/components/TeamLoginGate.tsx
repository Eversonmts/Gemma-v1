import React, { useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
  Send,
} from 'lucide-react';
import type { Session } from '@supabase/supabase-js';
import {
  isSupabaseConfigured,
  supabase,
  supabaseConfigError,
} from '../lib/supabase';
import { UsuarioEquipe } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface TeamLoginGateProps {
  externalError?: string | null;
  externalSuccess?: string | null;
  externalSupabaseError?: SupabaseErrorState | null;
  onClearExternalError?: () => void;
  onClearExternalSuccess?: () => void;
  onSessionAuthenticated: (session: Session) => Promise<UsuarioEquipe | null>;
}

export const TeamLoginGate: React.FC<TeamLoginGateProps> = ({
  externalError = null,
  externalSuccess = null,
  externalSupabaseError = null,
  onClearExternalError,
  onClearExternalSuccess,
  onSessionAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotForm, setShowForgotForm] = useState(false);
  const [resetEmail, setResetEmail] = useState('');
  const [sendingReset, setSendingReset] = useState(false);
  const [resetSuccessMsg, setResetSuccessMsg] = useState<string | null>(null);
  const [resetErrorMsg, setResetErrorMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  const displayedError = errorMsg || externalError;
  const displayedSupabaseError =
    supabaseError ||
    externalSupabaseError ||
    (!isSupabaseConfigured && supabaseConfigError
      ? { message: supabaseConfigError }
      : null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!isSupabaseConfigured) {
      setErrorMsg(
        supabaseConfigError ||
          'Conexão com o Supabase não configurada nas variáveis de ambiente.'
      );
      return;
    }

    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !password) {
      setErrorMsg('Informe seu e-mail e sua senha.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setSupabaseError(null);
    onClearExternalError?.();
    onClearExternalSuccess?.();

    try {
      const { data, error } = await supabase.auth.signInWithPassword({
        email: normalizedEmail,
        password,
      });

      if (error) {
        const msgLower = (error.message || '').toLowerCase();
        if (msgLower.includes('invalid login credentials')) {
          setErrorMsg('E-mail ou senha inválidos.');
        } else if (msgLower.includes('email not confirmed')) {
          setErrorMsg(
            'E-mail ainda não confirmado no Supabase Auth. Solicite confirmação ao administrador.'
          );
        } else {
          setSupabaseError(extractSupabaseError(error, 'Erro ao autenticar'));
        }
        return;
      }

      if (!data.session || !data.user) {
        setErrorMsg('Não foi possível iniciar a sessão. Tente novamente.');
        return;
      }

      await onSessionAuthenticated(data.session);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao realizar login'));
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
      const redirectTo = `${window.location.origin}/`;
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
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-border shadow-lg p-6 space-y-5">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 text-primary flex items-center justify-center mx-auto">
            <Lock className="w-6 h-6" />
          </div>
          <p className="font-display text-xs font-extrabold uppercase tracking-widest text-primary">
            Gema
          </p>
          <h1 className="font-display text-xl font-bold text-ink">Entrar no Sistema</h1>
          <p className="text-xs text-muted leading-relaxed">
            Acesse com seu e-mail e senha autenticados pelo sistema.
          </p>
        </div>

        <SupabaseErrorAlert
          error={displayedSupabaseError}
          onDismiss={() => {
            setSupabaseError(null);
            onClearExternalError?.();
          }}
        />

        {externalSuccess && (
          <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-200 text-xs font-semibold text-emerald-900 flex items-start gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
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
                className="w-full min-h-[46px] pl-10 pr-4 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
                className="w-full min-h-[46px] pl-10 pr-11 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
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
            <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {displayedError}
            </p>
          )}

          <button
            type="submit"
            disabled={loading || !isSupabaseConfigured}
            className="w-full min-h-[48px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Entrando...' : 'Entrar'}
          </button>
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
              className="p-3.5 rounded-xl bg-slate-50 border border-border space-y-3"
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
                  className="w-full min-h-[42px] pl-9 pr-3 py-2 bg-white border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                />
              </div>

              {resetErrorMsg && (
                <p className="text-[11px] font-semibold text-red-600 bg-red-50 border border-red-200 rounded-lg px-2.5 py-2">
                  {resetErrorMsg}
                </p>
              )}

              {resetSuccessMsg && (
                <p className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-2.5 py-2 leading-relaxed">
                  {resetSuccessMsg}
                </p>
              )}

              <button
                type="submit"
                disabled={sendingReset || !isSupabaseConfigured}
                className="w-full min-h-[40px] rounded-xl bg-white border border-primary/40 text-primary text-xs font-semibold hover:bg-teal-50 disabled:opacity-50 inline-flex items-center justify-center gap-1.5 cursor-pointer"
              >
                <Send className="w-3.5 h-3.5" />
                {sendingReset ? 'Enviando link...' : 'Enviar link de recuperação'}
              </button>
            </form>
          )}
        </div>
      </div>
    </div>
  );
};
