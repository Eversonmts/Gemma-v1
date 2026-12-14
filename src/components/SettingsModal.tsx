import React, { useEffect, useState } from 'react';
import { CheckCircle2, Database, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import {
  clearSupabaseConfig,
  getSupabaseConfig,
  saveSupabaseConfig,
  testSupabaseConnection,
} from '../lib/supabase';
import { PWAInstallButton } from './PWAHelpers';
import { SupabaseErrorAlert, SupabaseErrorState } from './SupabaseErrorAlert';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onConfigChanged: () => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  onConfigChanged,
}) => {
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [source, setSource] = useState<'env' | 'localStorage' | 'mock'>('mock');
  const [testing, setTesting] = useState(false);
  const [testOkMsg, setTestOkMsg] = useState<string | null>(null);
  const [testError, setTestError] = useState<SupabaseErrorState | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const cfg = getSupabaseConfig();
    setUrl(cfg.url);
    setAnonKey(cfg.anonKey);
    setSource(cfg.source);
    setTestOkMsg(null);
    setTestError(null);
  }, [isOpen]);

  if (!isOpen) return null;

  const handleTest = async () => {
    if (!url.trim() || !anonKey.trim()) {
      toast.error('Preencha a URL e a Anon Key do Supabase');
      return;
    }
    setTesting(true);
    setTestOkMsg(null);
    setTestError(null);
    const res = await testSupabaseConnection(url, anonKey);
    setTesting(false);
    if (res.ok) {
      setTestOkMsg('Conexão validada com sucesso!');
    } else {
      setTestError(res.error || { message: 'Erro ao conectar', details: null });
    }
  };

  const handleSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (!url.trim() || !anonKey.trim()) {
      toast.error('Informe a URL e a Anon Key do Supabase');
      return;
    }
    if (!/^https?:\/\//i.test(url.trim())) {
      toast.error('A URL deve começar com https://');
      return;
    }

    saveSupabaseConfig(url, anonKey);
    toast.success('Configuração salva no navegador!');
    onConfigChanged();
    onClose();
  };

  const handleClear = () => {
    clearSupabaseConfig();
    toast.success('Chaves locais removidas. Modo local ativado.');
    onConfigChanged();
    onClose();
  };

  const sourceLabel =
    source === 'env'
      ? 'Conectado via variáveis de ambiente'
      : source === 'localStorage'
      ? 'Conectado via chaves salvas no dispositivo'
      : 'Modo demonstração local (sem banco remoto)';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
        <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
        <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2">
            <Database className="w-5 h-5 text-primary" />
            <h2 className="font-display text-lg font-bold text-ink">Configurações</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
            aria-label="Fechar"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSave} className="p-6 space-y-5 overflow-y-auto">
          <div className="p-4 rounded-xl bg-slate-50 border border-border space-y-1">
            <p className="text-xs font-semibold text-ink">Status do Banco de Dados</p>
            <p className="text-xs text-muted">{sourceLabel}</p>
          </div>

          {source === 'env' && (
            <p className="text-xs text-muted leading-relaxed">
              As variáveis <code className="font-mono text-ink">VITE_SUPABASE_URL</code> e{' '}
              <code className="font-mono text-ink">VITE_SUPABASE_ANON_KEY</code> já estão
              configuradas no ambiente de deploy.
            </p>
          )}

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Supabase Project URL (VITE_SUPABASE_URL)
            </label>
            <input
              type="url"
              placeholder="https://seu-projeto.supabase.co"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              disabled={source === 'env'}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary disabled:opacity-60"
            />
          </div>

          <div className="space-y-1.5">
            <label className="block text-xs font-semibold text-muted">
              Supabase Anon Key (VITE_SUPABASE_ANON_KEY)
            </label>
            <input
              type="password"
              placeholder="eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9..."
              value={anonKey}
              onChange={(e) => setAnonKey(e.target.value)}
              disabled={source === 'env'}
              className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono text-ink outline-none focus:border-primary disabled:opacity-60"
            />
          </div>

          {testOkMsg && (
            <div className="p-3 rounded-xl text-xs font-medium flex items-center gap-2 border bg-emerald-50 border-emerald-200 text-emerald-800">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{testOkMsg}</span>
            </div>
          )}

          <SupabaseErrorAlert
            error={testError}
            onDismiss={() => setTestError(null)}
          />

          {source !== 'env' && (
            <div className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={handleTest}
                disabled={testing}
                className="min-h-[44px] px-4 rounded-xl border border-border bg-white text-xs font-semibold text-ink hover:bg-slate-50 cursor-pointer disabled:opacity-50"
              >
                {testing ? 'Testando...' : 'Testar Conexão'}
              </button>

              {source === 'localStorage' && (
                <button
                  type="button"
                  onClick={handleClear}
                  className="min-h-[44px] px-4 rounded-xl border border-red-200 bg-red-50 text-xs font-semibold text-red-700 hover:bg-red-100 inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Trash2 className="w-4 h-4" />
                  Remover Chaves Locais
                </button>
              )}
            </div>
          )}

          <div className="pt-2 border-t border-border flex items-center justify-between gap-3">
            <PWAInstallButton />

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="min-h-[44px] px-4 rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
              >
                Fechar
              </button>
              {source !== 'env' && (
                <button
                  type="submit"
                  className="min-h-[44px] px-5 rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover cursor-pointer"
                >
                  Salvar e Conectar
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
