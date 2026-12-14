import React, { useState } from 'react';
import { KeyRound, ShieldCheck, Truck, User } from 'lucide-react';
import { supabase } from '../lib/supabase';
import { TeamRole, UsuarioEquipe } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface TeamLoginGateProps {
  expectedMode?: TeamRole | null;
  onAuthenticated: (user: UsuarioEquipe) => void;
  onExitToDefaultAdmin?: () => void;
}

export const TeamLoginGate: React.FC<TeamLoginGateProps> = ({
  expectedMode = null,
  onAuthenticated,
  onExitToDefaultAdmin,
}) => {
  const [code, setCode] = useState('');
  const [loading, setLoading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = code.trim();
    if (!trimmed) {
      setErrorMsg('Digite seu código de acesso.');
      return;
    }

    setLoading(true);
    setErrorMsg(null);
    setSupabaseError(null);
    try {
      const { data, error } = await supabase
        .from('usuarios_equipe')
        .select('*')
        .eq('codigo_acesso', trimmed);

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      const list = (data || []) as UsuarioEquipe[];
      if (list.length === 0) {
        setErrorMsg('Código de acesso não encontrado na equipe.');
        return;
      }

      const matched = list[0];
      onAuthenticated(matched);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao validar código de acesso'));
    } finally {
      setLoading(false);
    }
  };

  const title =
    expectedMode === 'vendedor'
      ? 'Acesso do Vendedor'
      : expectedMode === 'entregador'
      ? 'Acesso do Entregador'
      : 'Acesso da Equipe';

  const subtitle =
    expectedMode === 'vendedor'
      ? 'Digite seu código de acesso para gerenciar seus clientes e pedidos.'
      : expectedMode === 'entregador'
      ? 'Digite seu código de acesso para visualizar a rota de entregas do dia.'
      : 'Informe seu código individual cadastrado na equipe.';

  const Icon =
    expectedMode === 'entregador'
      ? Truck
      : expectedMode === 'vendedor'
      ? User
      : ShieldCheck;

  return (
    <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
      <div className="w-full max-w-sm bg-white rounded-2xl border border-border shadow-lg p-6 space-y-5">
        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-teal-50 border border-teal-200 text-primary flex items-center justify-center mx-auto">
            <Icon className="w-6 h-6" />
          </div>
          <p className="font-display text-xs font-extrabold uppercase tracking-widest text-primary">
            Gema
          </p>
          <h1 className="font-display text-xl font-bold text-ink">{title}</h1>
          <p className="text-xs text-muted leading-relaxed">{subtitle}</p>
        </div>

        <SupabaseErrorAlert
          error={supabaseError}
          onDismiss={() => setSupabaseError(null)}
        />

        <form onSubmit={handleSubmit} className="space-y-4">
          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Código de Acesso
            </label>
            <div className="relative">
              <KeyRound className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="password"
                inputMode="numeric"
                autoFocus
                placeholder="Ex: 1010"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="w-full min-h-[48px] pl-10 pr-4 py-2.5 bg-slate-50 border border-border rounded-xl text-base font-mono-num tracking-widest text-ink outline-none focus:border-primary"
              />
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
            {loading ? 'Validando...' : 'Entrar'}
          </button>
        </form>

        {onExitToDefaultAdmin && (
          <button
            type="button"
            onClick={onExitToDefaultAdmin}
            className="w-full min-h-[40px] text-xs font-semibold text-muted hover:text-ink cursor-pointer"
          >
            Voltar para acesso principal
          </button>
        )}
      </div>
    </div>
  );
};
