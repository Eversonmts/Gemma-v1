import React, { useCallback, useEffect, useState } from 'react';
import {
  CheckCircle2,
  Copy,
  Database,
  Edit2,
  Lock,
  Plus,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import {
  clearSupabaseConfig,
  getSupabaseConfig,
  saveSupabaseConfig,
  supabase,
  testSupabaseConnection,
} from '../lib/supabase';
import { TeamRole, UsuarioEquipe } from '../types/gema';
import { PWAInstallButton } from './PWAHelpers';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';

interface SettingsModalProps {
  isOpen: boolean;
  currentUser?: UsuarioEquipe | null;
  onClose: () => void;
  onConfigChanged: () => void;
  onSwitchUser?: (user: UsuarioEquipe | null) => void;
}

const ROLE_LABEL: Record<TeamRole, string> = {
  admin: 'Admin',
  vendedor: 'Vendedor',
  entregador: 'Entregador',
};

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  currentUser = null,
  onClose,
  onConfigChanged,
  onSwitchUser,
}) => {
  const [section, setSection] = useState<'database' | 'equipe'>('database');

  // Database config state
  const [url, setUrl] = useState('');
  const [anonKey, setAnonKey] = useState('');
  const [source, setSource] = useState<'env' | 'localStorage' | 'mock'>('mock');
  const [testing, setTesting] = useState(false);
  const [testOkMsg, setTestOkMsg] = useState<string | null>(null);
  const [testError, setTestError] = useState<SupabaseErrorState | null>(null);

  // Team & Permissions state
  const [adminUnlocked, setAdminUnlocked] = useState(false);
  const [adminCodeInput, setAdminCodeInput] = useState('');
  const [adminCodeError, setAdminCodeError] = useState<string | null>(null);

  const [teamUsers, setTeamUsers] = useState<UsuarioEquipe[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [teamError, setTeamError] = useState<SupabaseErrorState | null>(null);
  const [savingMember, setSavingMember] = useState(false);

  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberNome, setMemberNome] = useState('');
  const [memberPerfil, setMemberPerfil] = useState<TeamRole>('vendedor');
  const [memberCodigo, setMemberCodigo] = useState('');
  const [permFinanceiro, setPermFinanceiro] = useState(false);
  const [permTodosClientes, setPermTodosClientes] = useState(false);
  const [permEditarPedidos, setPermEditarPedidos] = useState(true);
  const [permMudarStatus, setPermMudarStatus] = useState(false);

  const loadTeamUsers = useCallback(async () => {
    setLoadingTeam(true);
    setTeamError(null);
    try {
      const { data, error } = await supabase
        .from('usuarios_equipe')
        .select('*')
        .order('nome', { ascending: true });
      if (error) {
        setTeamError(extractSupabaseError(error));
        return;
      }
      setTeamUsers((data || []) as UsuarioEquipe[]);
    } catch (err: any) {
      setTeamError(extractSupabaseError(err, 'Erro ao carregar equipe'));
    } finally {
      setLoadingTeam(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen) return;
    const cfg = getSupabaseConfig();
    setUrl(cfg.url);
    setAnonKey(cfg.anonKey);
    setSource(cfg.source);
    setTestOkMsg(null);
    setTestError(null);
    setAdminCodeInput('');
    setAdminCodeError(null);
    setAdminUnlocked(!currentUser || currentUser.perfil === 'admin');
    if (section === 'equipe') {
      loadTeamUsers();
    }
  }, [isOpen, currentUser, section, loadTeamUsers]);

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

  const handleSaveDb = (e: React.FormEvent) => {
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

  const handleClearDb = () => {
    clearSupabaseConfig();
    toast.success('Chaves locais removidas. Modo local ativado.');
    onConfigChanged();
    onClose();
  };

  const handleUnlockAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    const entered = adminCodeInput.trim();
    if (entered === '1234') {
      setAdminUnlocked(true);
      setAdminCodeError(null);
      loadTeamUsers();
      return;
    }
    const { data, error } = await supabase
      .from('usuarios_equipe')
      .select('*')
      .eq('codigo_acesso', entered);
    if (error) {
      setTeamError(extractSupabaseError(error));
      return;
    }
    const foundAdmin = ((data || []) as UsuarioEquipe[]).find(
      (u) => u.perfil === 'admin'
    );
    if (foundAdmin) {
      setAdminUnlocked(true);
      setAdminCodeError(null);
      loadTeamUsers();
    } else {
      setAdminCodeError('Código de administrador inválido (padrão: 1234).');
    }
  };

  const resetMemberForm = (nextRole: TeamRole = 'vendedor') => {
    setEditingMemberId(null);
    setMemberNome('');
    setMemberPerfil(nextRole);
    setMemberCodigo('');
    setPermFinanceiro(nextRole === 'admin');
    setPermTodosClientes(nextRole === 'admin');
    setPermEditarPedidos(nextRole !== 'entregador');
    setPermMudarStatus(nextRole === 'admin' || nextRole === 'entregador');
  };

  const applyRoleDefaults = (role: TeamRole) => {
    setMemberPerfil(role);
    if (role === 'admin') {
      setPermFinanceiro(true);
      setPermTodosClientes(true);
      setPermEditarPedidos(true);
      setPermMudarStatus(true);
    } else if (role === 'vendedor') {
      setPermFinanceiro(false);
      setPermTodosClientes(false);
      setPermEditarPedidos(true);
      setPermMudarStatus(false);
    } else {
      setPermFinanceiro(false);
      setPermTodosClientes(false);
      setPermEditarPedidos(false);
      setPermMudarStatus(true);
    }
  };

  const startEditMember = (u: UsuarioEquipe) => {
    setEditingMemberId(u.id);
    setMemberNome(u.nome);
    setMemberPerfil(u.perfil);
    setMemberCodigo(u.codigo_acesso);
    setPermFinanceiro(Boolean(u.ver_financeiro));
    setPermTodosClientes(Boolean(u.ver_todos_clientes));
    setPermEditarPedidos(Boolean(u.editar_pedidos));
    setPermMudarStatus(Boolean(u.mudar_status_entrega));
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!memberNome.trim()) {
      toast.error('Informe o nome do membro');
      return;
    }
    if (!memberCodigo.trim()) {
      toast.error('Informe o código de acesso');
      return;
    }

    setSavingMember(true);
    setTeamError(null);
    try {
      const payload = {
        nome: memberNome.trim(),
        perfil: memberPerfil,
        codigo_acesso: memberCodigo.trim(),
        ver_financeiro: permFinanceiro,
        ver_todos_clientes: permTodosClientes,
        editar_pedidos: permEditarPedidos,
        mudar_status_entrega: permMudarStatus,
      };

      if (editingMemberId) {
        const { error } = await supabase
          .from('usuarios_equipe')
          .update(payload)
          .eq('id', editingMemberId);
        if (error) {
          setTeamError(extractSupabaseError(error));
          return;
        }
        toast.success('Membro atualizado');
      } else {
        const { error } = await supabase.from('usuarios_equipe').insert([payload]);
        if (error) {
          setTeamError(extractSupabaseError(error));
          return;
        }
        toast.success('Membro cadastrado na equipe');
      }

      resetMemberForm('vendedor');
      await loadTeamUsers();
      onConfigChanged();
    } catch (err: any) {
      setTeamError(extractSupabaseError(err, 'Erro ao salvar membro da equipe'));
    } finally {
      setSavingMember(false);
    }
  };

  const handleDeleteMember = async (u: UsuarioEquipe) => {
    setTeamError(null);
    const { error } = await supabase.from('usuarios_equipe').delete().eq('id', u.id);
    if (error) {
      setTeamError(extractSupabaseError(error));
      return;
    }
    toast.success(`${u.nome} removido da equipe`);
    await loadTeamUsers();
  };

  const sellerLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?modo=vendedor`
      : '/?modo=vendedor';
  const driverLink =
    typeof window !== 'undefined'
      ? `${window.location.origin}/?modo=entregador`
      : '/?modo=entregador';

  const copyLink = async (link: string, label: string) => {
    try {
      await navigator.clipboard.writeText(link);
      toast.success(`${label} copiado!`);
    } catch {
      toast.success(`Link pronto: ${link}`);
    }
  };

  const sourceLabel =
    source === 'env'
      ? 'Conectado via variáveis de ambiente'
      : source === 'localStorage'
      ? 'Conectado via chaves salvas no dispositivo'
      : 'Modo demonstração local (sem banco remoto)';

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
      <div className="w-full sm:max-w-xl bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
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

        {/* Section Tabs */}
        <div className="px-6 pt-3 pb-2 border-b border-border bg-slate-50/70 shrink-0">
          <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-border">
            <button
              type="button"
              onClick={() => setSection('database')}
              className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                section === 'database' ? 'bg-white text-ink shadow-xs' : 'text-muted'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              Banco Supabase
            </button>
            <button
              type="button"
              onClick={() => {
                setSection('equipe');
                if (adminUnlocked) loadTeamUsers();
              }}
              className={`min-h-[40px] rounded-lg text-xs font-semibold inline-flex items-center justify-center gap-1.5 cursor-pointer ${
                section === 'equipe' ? 'bg-white text-ink shadow-xs' : 'text-muted'
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Equipe & Permissões
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-6">
          {section === 'database' ? (
            <form onSubmit={handleSaveDb} className="space-y-5">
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
                      onClick={handleClearDb}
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
          ) : !adminUnlocked ? (
            <form onSubmit={handleUnlockAdmin} className="space-y-4 py-4">
              <div className="flex items-center gap-2.5 text-ink">
                <Lock className="w-5 h-5 text-primary" />
                <div>
                  <h3 className="text-sm font-bold">Área Protegida do Administrador</h3>
                  <p className="text-xs text-muted">
                    Digite o código de acesso admin (padrão inicial: 1234) para gerenciar a equipe.
                  </p>
                </div>
              </div>

              <SupabaseErrorAlert
                error={teamError}
                onDismiss={() => setTeamError(null)}
              />

              <input
                type="password"
                inputMode="numeric"
                placeholder="Código Admin (1234)"
                value={adminCodeInput}
                onChange={(e) => setAdminCodeInput(e.target.value)}
                className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
              />

              {adminCodeError && (
                <p className="text-xs font-semibold text-red-600">{adminCodeError}</p>
              )}

              <button
                type="submit"
                className="w-full min-h-[44px] rounded-xl bg-ink text-white text-sm font-semibold hover:opacity-90 cursor-pointer"
              >
                Desbloquear Equipe
              </button>
            </form>
          ) : (
            <div className="space-y-5">
              <SupabaseErrorAlert
                error={teamError}
                onDismiss={() => setTeamError(null)}
              />

              {/* Quick Share Links */}
              <div className="p-4 rounded-xl bg-teal-50/70 border border-teal-200 space-y-2.5">
                <p className="text-xs font-bold text-ink">Links de Acesso da Equipe</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => copyLink(sellerLink, 'Link do Vendedor')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    Copiar Link do Vendedor
                  </button>
                  <button
                    type="button"
                    onClick={() => copyLink(driverLink, 'Link do Entregador')}
                    className="min-h-[40px] px-3.5 rounded-xl bg-white border border-border text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 cursor-pointer"
                  >
                    <Copy className="w-3.5 h-3.5 text-muted" />
                    Copiar Link Entregador
                  </button>
                </div>
                <p className="text-[11px] text-muted break-all">{sellerLink}</p>
              </div>

              {/* Team Members List */}
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-muted uppercase tracking-wide">
                    Membros Cadastrados ({teamUsers.length})
                  </h3>
                  {currentUser && onSwitchUser && (
                    <button
                      type="button"
                      onClick={() => {
                        onSwitchUser(null);
                        onClose();
                      }}
                      className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Voltar p/ Admin Principal
                    </button>
                  )}
                </div>

                {loadingTeam ? (
                  <div className="h-16 rounded-xl bg-slate-100 animate-pulse" />
                ) : teamUsers.length === 0 ? (
                  <p className="text-xs text-muted py-3">
                    Nenhum usuário cadastrado na equipe.
                  </p>
                ) : (
                  <div className="border border-border rounded-xl divide-y divide-border overflow-hidden">
                    {teamUsers.map((u) => (
                      <div
                        key={u.id}
                        className="px-3.5 py-2.5 flex items-center justify-between gap-2 bg-white"
                      >
                        <div className="min-w-0">
                          <div className="flex items-center gap-1.5">
                            <p className="text-sm font-semibold text-ink truncate">
                              {u.nome}
                            </p>
                            <span className="px-1.5 py-0.5 rounded bg-slate-100 text-[10px] font-bold text-ink uppercase">
                              {ROLE_LABEL[u.perfil]}
                            </span>
                          </div>
                          <p className="text-[11px] text-muted tabular-nums">
                            Código: <strong className="text-ink">{u.codigo_acesso}</strong>
                            {u.ver_financeiro ? ' · Financeiro' : ''}
                            {u.ver_todos_clientes ? ' · Todos clientes' : ''}
                            {u.editar_pedidos ? ' · Edita pedidos' : ''}
                            {u.mudar_status_entrega ? ' · Status entrega' : ''}
                          </p>
                        </div>

                        <div className="flex items-center gap-1 shrink-0">
                          {onSwitchUser && (
                            <button
                              type="button"
                              onClick={() => {
                                onSwitchUser(u);
                                toast.success(`Modo ativo: ${u.nome} (${ROLE_LABEL[u.perfil]})`);
                                onClose();
                              }}
                              title="Entrar com este perfil"
                              className="h-8 px-2.5 rounded-lg bg-slate-100 text-ink text-[11px] font-semibold hover:bg-slate-200 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <UserCheck className="w-3.5 h-3.5" />
                              Usar
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => startEditMember(u)}
                            className="h-8 w-8 rounded-lg border border-border bg-white text-ink hover:bg-slate-50 flex items-center justify-center cursor-pointer"
                            aria-label={`Editar ${u.nome}`}
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteMember(u)}
                            className="h-8 w-8 rounded-lg border border-red-200 bg-red-50 text-red-700 hover:bg-red-100 flex items-center justify-center cursor-pointer"
                            aria-label={`Excluir ${u.nome}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Create / Edit Member Form */}
              <form
                onSubmit={handleSaveMember}
                className="p-4 rounded-xl bg-slate-50 border border-border space-y-3"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-xs font-bold text-ink">
                    {editingMemberId ? 'Editar Membro' : 'Novo Membro da Equipe'}
                  </h3>
                  {editingMemberId && (
                    <button
                      type="button"
                      onClick={() => resetMemberForm('vendedor')}
                      className="text-xs font-semibold text-muted hover:text-ink cursor-pointer"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                  <input
                    type="text"
                    required
                    placeholder="Nome (ex: Maria)"
                    value={memberNome}
                    onChange={(e) => setMemberNome(e.target.value)}
                    className="min-h-[40px] px-3 py-1.5 bg-white border border-border rounded-xl text-xs text-ink outline-none focus:border-primary"
                  />
                  <select
                    value={memberPerfil}
                    onChange={(e) => applyRoleDefaults(e.target.value as TeamRole)}
                    className="min-h-[40px] px-3 py-1.5 bg-white border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary"
                  >
                    <option value="vendedor">Vendedor</option>
                    <option value="entregador">Entregador</option>
                    <option value="admin">Admin</option>
                  </select>
                  <input
                    type="text"
                    required
                    placeholder="Código (ex: 3030)"
                    value={memberCodigo}
                    onChange={(e) => setMemberCodigo(e.target.value)}
                    className="min-h-[40px] px-3 py-1.5 bg-white border border-border rounded-xl text-xs font-mono-num text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1 text-xs text-ink">
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permFinanceiro}
                      onChange={(e) => setPermFinanceiro(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded"
                    />
                    <span>Ver aba Financeiro</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permTodosClientes}
                      onChange={(e) => setPermTodosClientes(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded"
                    />
                    <span>Ver todos os clientes</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permEditarPedidos}
                      onChange={(e) => setPermEditarPedidos(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded"
                    />
                    <span>Editar/excluir pedidos</span>
                  </label>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={permMudarStatus}
                      onChange={(e) => setPermMudarStatus(e.target.checked)}
                      className="w-4 h-4 accent-primary rounded"
                    />
                    <span>Mudar status de entrega</span>
                  </label>
                </div>

                <button
                  type="submit"
                  disabled={savingMember}
                  className="w-full min-h-[42px] rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  <Plus className="w-4 h-4" />
                  {savingMember
                    ? 'Salvando...'
                    : editingMemberId
                    ? 'Salvar Alterações'
                    : 'Adicionar à Equipe'}
                </button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
