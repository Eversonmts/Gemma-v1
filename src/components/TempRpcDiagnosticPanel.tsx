import React, { useState } from 'react';
import { AlertTriangle, CheckCircle2, Copy, Play, ShieldAlert, XCircle } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { UsuarioEquipe } from '../types/gema';

interface TempRpcDiagnosticPanelProps {
  currentUser: UsuarioEquipe | null;
}

interface RpcCheckResult {
  id: string;
  label: string;
  fnName: string;
  argsLabel: string;
  ok: boolean;
  data: unknown;
  error: Record<string, unknown> | null;
  durationMs: number;
}

interface DiagnosticReport {
  executedAt: string;
  sessaoAtiva: boolean;
  authEmail: string | null;
  authUid: string | null;
  equipePerfilLocal: string | null;
  sessionError: Record<string, unknown> | null;
  results: RpcCheckResult[];
}

function serializeFullError(err: unknown): Record<string, unknown> | null {
  if (!err) return null;
  if (typeof err === 'string') return { message: err };
  if (typeof err !== 'object') return { raw: String(err) };

  const source = err as Record<string, unknown>;
  const out: Record<string, unknown> = {};

  for (const key of ['name', 'code', 'status', 'statusCode', 'message', 'details', 'hint']) {
    if (source[key] !== undefined) {
      out[key] = source[key];
    }
  }

  for (const key of Object.keys(source)) {
    if (!(key in out) && source[key] !== undefined) {
      out[key] = source[key];
    }
  }

  return Object.keys(out).length > 0 ? out : { message: 'Erro desconhecido' };
}

/**
 * COMPONENTE TEMPORÁRIO DE DIAGNÓSTICO (FASE 1)
 * - Somente leitura, restrito ao administrador autenticado.
 * - Pode ser removido com segurança após a validação das funções RPC na Vercel.
 */
export const TempRpcDiagnosticPanel: React.FC<TempRpcDiagnosticPanelProps> = ({
  currentUser,
}) => {
  const [running, setRunning] = useState(false);
  const [report, setReport] = useState<DiagnosticReport | null>(null);

  if (!currentUser || currentUser.perfil !== 'admin') {
    return null;
  }

  const runReadOnlyDiagnostics = async () => {
    setRunning(true);
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      const activeUser = sessionData?.session?.user ?? null;

      if (sessionErr || !activeUser) {
        setReport({
          executedAt: new Date().toISOString(),
          sessaoAtiva: false,
          authEmail: null,
          authUid: null,
          equipePerfilLocal: currentUser.perfil,
          sessionError: serializeFullError(
            sessionErr || { message: 'Nenhuma sessão Supabase Auth ativa.' }
          ),
          results: [],
        });
        return;
      }

      const checks: Array<{
        id: string;
        label: string;
        fnName: string;
        argsLabel: string;
        run: () => PromiseLike<{ data: unknown; error: unknown }>;
      }> = [
        {
          id: 'current_equipe_id',
          label: 'current_equipe_id()',
          fnName: 'current_equipe_id',
          argsLabel: 'sem parâmetros',
          run: () => supabase.rpc('current_equipe_id'),
        },
        {
          id: 'current_equipe_perfil',
          label: 'current_equipe_perfil()',
          fnName: 'current_equipe_perfil',
          argsLabel: 'sem parâmetros',
          run: () => supabase.rpc('current_equipe_perfil'),
        },
        {
          id: 'is_admin',
          label: 'is_admin()',
          fnName: 'is_admin',
          argsLabel: 'sem parâmetros',
          run: () => supabase.rpc('is_admin'),
        },
        {
          id: 'has_permission_ver_financeiro',
          label: "has_permission('ver_financeiro')",
          fnName: 'has_permission',
          argsLabel: "{ perm: 'ver_financeiro' }",
          run: () => supabase.rpc('has_permission', { perm: 'ver_financeiro' }),
        },
        {
          id: 'has_permission_inexistente',
          label: "has_permission('permissao_inexistente')",
          fnName: 'has_permission',
          argsLabel: "{ perm: 'permissao_inexistente' }",
          run: () => supabase.rpc('has_permission', { perm: 'permissao_inexistente' }),
        },
      ];

      const results: RpcCheckResult[] = [];

      for (const check of checks) {
        const startedAt = performance.now();
        try {
          const { data, error } = await check.run();
          results.push({
            id: check.id,
            label: check.label,
            fnName: check.fnName,
            argsLabel: check.argsLabel,
            ok: !error,
            data: data ?? null,
            error: serializeFullError(error),
            durationMs: Math.round(performance.now() - startedAt),
          });
        } catch (unexpectedErr: unknown) {
          results.push({
            id: check.id,
            label: check.label,
            fnName: check.fnName,
            argsLabel: check.argsLabel,
            ok: false,
            data: null,
            error: serializeFullError(unexpectedErr),
            durationMs: Math.round(performance.now() - startedAt),
          });
        }
      }

      setReport({
        executedAt: new Date().toISOString(),
        sessaoAtiva: true,
        authEmail: activeUser.email ?? null,
        authUid: activeUser.id ?? null,
        equipePerfilLocal: currentUser.perfil,
        sessionError: null,
        results,
      });
    } finally {
      setRunning(false);
    }
  };

  const handleCopyJson = async () => {
    if (!report) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(report, null, 2));
      toast.success('Resultado do diagnóstico copiado');
    } catch {
      toast.error('Não foi possível copiar automaticamente');
    }
  };

  return (
    <section
      aria-label="Diagnóstico temporário das funções RPC"
      className="p-4 rounded-2xl border border-amber-200 bg-amber-50/70 space-y-3"
    >
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="space-y-1 min-w-0">
          <div className="flex items-center gap-1.5 flex-wrap">
            <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
            <h3 className="text-xs font-bold uppercase tracking-wide text-amber-950">
              Diagnóstico Temporário — Funções RPC (Admin)
            </h3>
            <span className="px-1.5 py-0.5 rounded bg-amber-200/80 text-[10px] font-bold uppercase text-amber-950">
              Temporário / Removível
            </span>
          </div>
          <p className="text-[11px] text-amber-900 leading-relaxed">
            Executa chamadas RPC somente de leitura usando exclusivamente a sessão Supabase Auth ativa. Não altera dados, tabelas ou regras e será removido após a validação.
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {report && (
            <button
              type="button"
              onClick={() => void handleCopyJson()}
              className="h-9 px-3 rounded-xl border border-amber-300 bg-white text-xs font-semibold text-amber-950 hover:bg-amber-100/60 inline-flex items-center gap-1.5 cursor-pointer"
            >
              <Copy className="w-3.5 h-3.5" />
              Copiar JSON
            </button>
          )}
          <button
            type="button"
            onClick={() => void runReadOnlyDiagnostics()}
            disabled={running}
            className="h-9 px-3.5 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950 disabled:opacity-50 inline-flex items-center gap-1.5 cursor-pointer"
          >
            <Play className="w-3.5 h-3.5" />
            {running ? 'Testando RPCs...' : 'Executar Validação RPC'}
          </button>
        </div>
      </div>

      {report && (
        <div className="space-y-2.5 pt-1">
          <div className="p-2.5 rounded-xl bg-white border border-amber-200/80 text-[11px] text-ink flex flex-wrap items-center gap-x-4 gap-y-1">
            <span>
              <strong>Sessão Auth:</strong> {report.sessaoAtiva ? 'Ativa' : 'Inativa'}
            </span>
            <span>
              <strong>E-mail:</strong> {report.authEmail || '—'}
            </span>
            <span>
              <strong>Auth UID:</strong>{' '}
              <code className="font-mono text-[10px] bg-slate-100 px-1 py-0.5 rounded">
                {report.authUid || '—'}
              </code>
            </span>
            <span>
              <strong>Executado:</strong>{' '}
              {new Date(report.executedAt).toLocaleTimeString('pt-BR')}
            </span>
          </div>

          {report.sessionError && (
            <div className="p-3 rounded-xl border border-red-200 bg-red-50 text-xs text-red-900 space-y-1">
              <div className="flex items-center gap-1.5 font-bold">
                <AlertTriangle className="w-4 h-4 text-red-700 shrink-0" />
                Erro na sessão Supabase Auth
              </div>
              <pre className="text-[11px] font-mono whitespace-pre-wrap break-all bg-white/80 p-2 rounded-lg border border-red-200">
                {JSON.stringify(report.sessionError, null, 2)}
              </pre>
            </div>
          )}

          {report.results.length > 0 && (
            <div className="space-y-2">
              {report.results.map((item) => (
                <div
                  key={item.id}
                  className={`p-3 rounded-xl border bg-white space-y-1.5 ${
                    item.ok ? 'border-emerald-200' : 'border-red-200'
                  }`}
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5 min-w-0">
                      {item.ok ? (
                        <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                      ) : (
                        <XCircle className="w-4 h-4 text-red-600 shrink-0" />
                      )}
                      <code className="text-xs font-bold font-mono text-ink truncate">
                        {item.label}
                      </code>
                    </div>
                    <span className="text-[10px] font-semibold text-muted tabular-nums">
                      {item.ok ? 'OK' : 'ERRO'} · {item.durationMs} ms
                    </span>
                  </div>

                  <div className="grid grid-cols-1 gap-1.5 text-[11px]">
                    <div className="bg-slate-50 rounded-lg px-2.5 py-1.5 border border-border/70">
                      <span className="font-semibold text-muted">Retorno (data): </span>
                      <code className="font-mono text-ink break-all">
                        {JSON.stringify(item.data)}
                      </code>
                    </div>
                    {item.error && (
                      <div className="bg-red-50 rounded-lg px-2.5 py-1.5 border border-red-200">
                        <p className="font-semibold text-red-800 mb-1">Erro completo:</p>
                        <pre className="font-mono text-[10px] text-red-900 whitespace-pre-wrap break-all">
                          {JSON.stringify(item.error, null, 2)}
                        </pre>
                      </div>
                    )}
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </section>
  );
};
