import React, { useEffect, useState } from 'react';
import {
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  LogOut,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { completeFirstAccessApi } from '../lib/teamRbacApi';
import { useTheme } from '../hooks/useTheme';
import type { UsuarioEquipe } from '../types/gema';
import { GemaLogo } from './ui/GemaLogo';
import { ThemeToggle } from './ui/ThemeToggle';
import { Button } from './ui/Button';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface FirstAccessPasswordGateProps {
  user: UsuarioEquipe;
  onPasswordChanged: () => void | Promise<void>;
  onLogout: () => void | Promise<void>;
}

export const FirstAccessPasswordGate: React.FC<FirstAccessPasswordGateProps> = ({
  user,
  onPasswordChanged,
  onLogout,
}) => {
  const { theme, toggleTheme } = useTheme();
  const [newPassword, setNewPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [retryingFlag, setRetryingFlag] = useState(false);
  const [passwordAlreadyUpdated, setPasswordAlreadyUpdated] = useState(false);
  const [flagWarning, setFlagWarning] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [hasValidSession, setHasValidSession] = useState(false);

  useEffect(() => {
    let active = true;
    const verifySession = async () => {
      try {
        const { data, error } = await supabase.auth.getSession();
        if (!active) return;
        if (error || !data?.session?.access_token) {
          setHasValidSession(false);
          setCheckingSession(false);
          void onLogout();
          return;
        }
        setHasValidSession(true);
        setCheckingSession(false);
      } catch {
        if (!active) return;
        setHasValidSession(false);
        setCheckingSession(false);
        void onLogout();
      }
    };
    void verifySession();
    return () => {
      active = false;
    };
  }, [onLogout]);

  const hasMinLen = newPassword.length >= 8;
  const hasLetterAndNumber = /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  // Etapa 2 isolada: libera SOMENTE trocar_senha_primeiro_acesso = false
  // usando rota segura do servidor ou RPC SECURITY DEFINER dedicada (nunca UPDATE direto em usuarios_equipe).
  const clearFirstAccessFlagSafely = async (): Promise<{ ok: boolean; error?: string }> => {
    const serverRes = await completeFirstAccessApi();
    if (serverRes.ok) {
      return { ok: true };
    }

    const { error: rpcErr } = await supabase.rpc('concluir_troca_senha_primeiro_acesso');
    if (!rpcErr) {
      return { ok: true };
    }

    return {
      ok: false,
      error:
        serverRes.error ||
        rpcErr.message ||
        'Não foi possível atualizar o indicador de primeiro acesso automaticamente.',
    };
  };

  const handleRetryRelease = async () => {
    setRetryingFlag(true);
    setFlagWarning(null);
    setSupabaseError(null);
    try {
      const releaseRes = await clearFirstAccessFlagSafely();
      if (!releaseRes.ok) {
        setFlagWarning(
          releaseRes.error ||
            'Sua senha já foi alterada, mas a liberação do primeiro acesso ainda está pendente. Tente novamente ou avise o administrador.'
        );
        return;
      }
      toast.success('Acesso liberado! Bem-vindo(a).');
      await onPasswordChanged();
    } catch {
      setFlagWarning(
        'Sua senha já foi alterada, mas houve falha de conexão ao liberar o primeiro acesso. Tente novamente.'
      );
    } finally {
      setRetryingFlag(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (passwordAlreadyUpdated) {
      await handleRetryRelease();
      return;
    }

    if (!hasMinLen) {
      setFormError('A nova senha deve ter pelo menos 8 caracteres.');
      return;
    }
    if (!hasLetterAndNumber) {
      setFormError('A nova senha deve conter pelo menos uma letra e um número.');
      return;
    }
    if (newPassword !== confirmPassword) {
      setFormError('As senhas digitadas não coincidem.');
      return;
    }

    setSaving(true);
    setFormError(null);
    setFlagWarning(null);
    setSupabaseError(null);
    let updatedInAuth = false;
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr || !sessionData?.session?.access_token) {
        void onLogout();
        return;
      }

      // Etapa 1: alteração da senha pessoal na própria conta autenticada (sem permissão de admin)
      const { error: authErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (authErr) {
        const msg = String(authErr.message || '').toLowerCase();
        if (msg.includes('auth session missing') || msg.includes('session_not_found')) {
          void onLogout();
          return;
        }
        if (msg.includes('different from the old password') || msg.includes('same_password')) {
          setFormError('Escolha uma senha diferente da senha provisória.');
        } else {
          setSupabaseError(
            extractSupabaseError(authErr, 'Não foi possível atualizar sua senha pessoal.')
          );
        }
        return;
      }

      // Senha já atualizada com sucesso no Supabase Auth — limpa campos em memória imediatamente
      updatedInAuth = true;
      setPasswordAlreadyUpdated(true);
      setNewPassword('');
      setConfirmPassword('');

      // Etapa 2: atualizar SOMENTE o flag de primeiro acesso sem exigir permissão administrativa
      const releaseRes = await clearFirstAccessFlagSafely();
      if (!releaseRes.ok) {
        setFlagWarning(
          releaseRes.error ||
            'Sua nova senha foi salva, mas o sistema ainda não conseguiu concluir a liberação do primeiro acesso.'
        );
        return;
      }

      toast.success('Nova senha definida com sucesso! Bem-vindo(a).');
      await onPasswordChanged();
    } catch (err: any) {
      if (updatedInAuth) {
        setFlagWarning(
          'Sua nova senha foi alterada com sucesso, mas houve um erro ao concluir a liberação do primeiro acesso. Clique em tentar novamente.'
        );
      } else {
        setSupabaseError(
          extractSupabaseError(err, 'Erro inesperado ao salvar sua nova senha.')
        );
      }
    } finally {
      setSaving(false);
    }
  };

  if (checkingSession || !hasValidSession) {
    return null;
  }

  return (
    <div className="min-h-screen bg-canvas text-ink relative flex items-center justify-center p-4 overflow-hidden">
      <div aria-hidden="true" className="pointer-events-none fixed inset-0 overflow-hidden">
        <div className="absolute -top-32 -left-24 w-96 h-96 rounded-full bg-[#4B0BDB]/12 dark:bg-[#6B32F5]/20 blur-3xl" />
        <div className="absolute -bottom-32 -right-24 w-96 h-96 rounded-full bg-[#7A44FF]/12 dark:bg-[#4B0BDB]/20 blur-3xl" />
      </div>

      <div className="fixed top-4 right-4 z-20">
        <ThemeToggle theme={theme} onToggle={toggleTheme} />
      </div>

      <div className="relative z-10 w-full max-w-md bg-surface rounded-3xl border border-border gema-elevated-shadow p-6 sm:p-8 space-y-5">
        <div className="flex flex-col items-center text-center space-y-2.5">
          <GemaLogo variant="auto" size="md" />
          <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-300 text-[11px] font-bold">
            {passwordAlreadyUpdated ? (
              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
            ) : (
              <ShieldAlert className="w-3.5 h-3.5" />
            )}
            <span>
              {passwordAlreadyUpdated
                ? 'Senha alterada — liberação pendente'
                : 'Troca obrigatória no primeiro acesso'}
            </span>
          </div>
          <h1 className="font-display text-xl font-extrabold text-ink">
            {passwordAlreadyUpdated ? 'Sua senha já foi atualizada' : 'Defina sua nova senha'}
          </h1>
          <p className="text-xs text-muted leading-relaxed">
            {passwordAlreadyUpdated ? (
              <>
                A nova senha pessoal de <strong className="text-ink">{user.nome || user.email}</strong>{' '}
                já foi salva com segurança. Falta apenas concluir a liberação do indicador de primeiro acesso.
              </>
            ) : (
              <>
                Olá, <strong className="text-ink">{user.nome || user.email}</strong>. Por
                segurança, crie uma senha pessoal antes de acessar o painel.
              </>
            )}
          </p>
        </div>

        <SupabaseErrorAlert
          error={supabaseError}
          onDismiss={() => setSupabaseError(null)}
        />

        {passwordAlreadyUpdated ? (
          <div className="space-y-4">
            <div className="p-3.5 rounded-2xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/60 text-xs text-emerald-800 dark:text-emerald-200 flex items-start gap-2.5">
              <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5" />
              <span>
                Sua senha pessoal foi alterada com sucesso. Não é necessário digitá-la novamente.
              </span>
            </div>

            {flagWarning && (
              <div className="p-3.5 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-xs text-amber-900 dark:text-amber-200 leading-relaxed">
                {flagWarning}
              </div>
            )}

            <Button
              type="button"
              variant="gradient"
              size="lg"
              loading={retryingFlag}
              onClick={() => void handleRetryRelease()}
              leftIcon={<RefreshCw className="w-4 h-4" />}
              className="w-full"
            >
              {retryingFlag ? 'Liberando acesso...' : 'Tentar liberar acesso novamente'}
            </Button>
          </div>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="space-y-1.5">
              <label className="block text-xs font-semibold text-muted">
                Nova senha pessoal
              </label>
              <div className="relative">
                <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type={showNew ? 'text' : 'password'}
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
                  onClick={() => setShowNew((v) => !v)}
                  className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                  aria-label={showNew ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showNew ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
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
                  type={showConfirm ? 'text' : 'password'}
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
                  onClick={() => setShowConfirm((v) => !v)}
                  className="min-h-[40px] min-w-[40px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                  aria-label={showConfirm ? 'Ocultar senha' : 'Mostrar senha'}
                >
                  {showConfirm ? (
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
                  hasMinLen ? 'text-emerald-700 dark:text-emerald-300 font-semibold' : 'text-muted'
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
              className="w-full"
            >
              {saving ? 'Salvando senha...' : 'Salvar nova senha e entrar'}
            </Button>
          </form>
        )}

        <button
          type="button"
          onClick={() => void onLogout()}
          className="w-full min-h-[38px] text-xs font-semibold text-muted hover:text-ink inline-flex items-center justify-center gap-1.5 cursor-pointer"
        >
          <LogOut className="w-3.5 h-3.5" />
          Sair desta conta
        </button>
      </div>
    </div>
  );
};
