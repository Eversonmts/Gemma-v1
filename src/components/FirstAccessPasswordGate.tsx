import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, ShieldAlert } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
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
  const [formError, setFormError] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  const hasMinLen = newPassword.length >= 8;
  const hasLetterAndNumber = /[A-Za-z]/.test(newPassword) && /\d/.test(newPassword);
  const passwordsMatch = confirmPassword.length > 0 && newPassword === confirmPassword;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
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
    setSupabaseError(null);
    try {
      const { error: authErr } = await supabase.auth.updateUser({
        password: newPassword,
      });
      if (authErr) {
        const msg = String(authErr.message || '').toLowerCase();
        if (msg.includes('different from the old password') || msg.includes('same_password')) {
          setFormError('Escolha uma senha diferente da senha provisória.');
        } else {
          setSupabaseError(
            extractSupabaseError(authErr, 'Não foi possível atualizar sua senha.')
          );
        }
        return;
      }

      const { error: dbErr } = await supabase
        .from('usuarios_equipe')
        .update({ trocar_senha_primeiro_acesso: false })
        .eq('id', user.id);

      if (dbErr) {
        setSupabaseError(
          extractSupabaseError(
            dbErr,
            'Senha alterada, mas não foi possível liberar o flag de primeiro acesso.'
          )
        );
        return;
      }

      setNewPassword('');
      setConfirmPassword('');
      toast.success('Nova senha definida com sucesso! Bem-vindo(a).');
      await onPasswordChanged();
    } catch (err: any) {
      setSupabaseError(
        extractSupabaseError(err, 'Erro inesperado ao salvar sua nova senha.')
      );
    } finally {
      setSaving(false);
    }
  };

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
            <ShieldAlert className="w-3.5 h-3.5" />
            <span>Troca obrigatória no primeiro acesso</span>
          </div>
          <h1 className="font-display text-xl font-extrabold text-ink">
            Defina sua nova senha
          </h1>
          <p className="text-xs text-muted leading-relaxed">
            Olá, <strong className="text-ink">{user.nome || user.email}</strong>. Por
            segurança, crie uma senha pessoal antes de acessar o painel.
          </p>
        </div>

        <SupabaseErrorAlert
          error={supabaseError}
          onDismiss={() => setSupabaseError(null)}
        />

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
