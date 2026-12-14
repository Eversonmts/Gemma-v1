import React, { useEffect, useState } from 'react';
import {
  Eye,
  EyeOff,
  HelpCircle,
  KeyRound,
  Lock,
  Mail,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { UsuarioEquipe } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface TeamLoginGateProps {
  onAuthenticated: (user: UsuarioEquipe) => void;
}

export const TeamLoginGate: React.FC<TeamLoginGateProps> = ({
  onAuthenticated,
}) => {
  const [email, setEmail] = useState('');
  const [senha, setSenha] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [showForgotMessage, setShowForgotMessage] = useState(false);
  const [showDefaultHint, setShowDefaultHint] = useState(true);
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    let active = true;
    const checkDefaultAdmin = async () => {
      try {
        const { data } = await supabase
          .from('usuarios_equipe')
          .select('id, email, perfil')
          .eq('perfil', 'admin');
        if (!active || !data) return;
        const hasCustomAdmin = data.some(
          (u: any) => String(u.email || '').toLowerCase() !== 'admin@gema.com'
        );
        const hasInitialAdmin = data.some(
          (u: any) => String(u.email || '').toLowerCase() === 'admin@gema.com'
        );
        setShowDefaultHint(!hasCustomAdmin && hasInitialAdmin);
      } catch {
        // ignore pre-check errors
      }
    };
    checkDefaultAdmin();
    return () => {
      active = false;
    };
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const normalizedEmail = email.trim().toLowerCase();
    if (!normalizedEmail || !senha) {
      setErrorMsg('Informe seu e-mail e sua senha.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setSupabaseError(null);
    try {
      const { data, error } = await supabase
        .from('usuarios_equipe')
        .select('*')
        .eq('email', normalizedEmail)
        .eq('senha', senha)
        .eq('ativo', true);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      const list = (data || []) as UsuarioEquipe[];
      if (list.length === 0) {
        setErrorMsg('E-mail ou senha inválidos, ou conta bloqueada.');
        return;
      }

      const matched = { ...list[0] };
      delete matched.senha;
      onAuthenticated(matched);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao realizar login'));
    } finally {
      setLoading(false);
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
            Acesse com seu e-mail e senha cadastrados pela administração.
          </p>
        </div>

        <SupabaseErrorAlert
          error={supabaseError}
          onDismiss={() => setSupabaseError(null)}
        />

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
                onChange={(e) => setEmail(e.target.value)}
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
                value={senha}
                onChange={(e) => setSenha(e.target.value)}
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

          {errorMsg && (
            <p className="text-xs font-semibold text-red-600 bg-red-50 border border-red-200 rounded-xl px-3 py-2">
              {errorMsg}
            </p>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full min-h-[48px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Entrando...' : 'Entrar'}
          </button>
        </form>

        <div className="space-y-3 pt-1">
          <button
            type="button"
            onClick={() => setShowForgotMessage((v) => !v)}
            className="w-full min-h-[36px] text-xs font-semibold text-primary hover:underline inline-flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <HelpCircle className="w-3.5 h-3.5" />
            Esqueci minha senha
          </button>

          {showForgotMessage && (
            <div className="p-3 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-950 leading-relaxed">
              Para sua segurança, a redefinição de senha é feita pelo Administrador do sistema. Solicite uma nova senha ao responsável.
            </div>
          )}

          {showDefaultHint && (
            <button
              type="button"
              onClick={() => {
                setEmail('admin@gema.com');
                setSenha('123456');
                setErrorMsg(null);
              }}
              className="w-full p-2.5 rounded-xl bg-slate-50 border border-border text-[11px] text-muted hover:text-ink hover:bg-slate-100 transition-colors cursor-pointer text-center"
            >
              Acesso admin inicial: <strong className="text-ink">admin@gema.com</strong> /{' '}
              <strong className="text-ink">123456</strong>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
