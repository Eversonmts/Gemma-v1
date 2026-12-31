import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Clock,
  Copy,
  History,
  KeyRound,
  Link2,
  Lock,
  Mail,
  Pencil,
  Phone,
  Plus,
  RefreshCw,
  Shield,
  ShieldCheck,
  Unlock,
  UserPlus,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { TeamRole, UsuarioEquipe } from '../../types/gema';
import { useEmpresaAtiva } from '../../contexts/EmpresaContext';
import {
  buildMemberOrderChatUrl,
  buildStoreOrderChatUrl,
} from '../../services/orderService';
import {
  AccessStatus,
  buildEmptyPermissions,
  DEFAULT_ROLE_TEMPLATES,
  GranularPermissionKey,
  GranularPermissionMap,
  normalizePermissionsFromMember,
  PERMISSION_MODULES,
  RoleTemplateDef,
} from '../../lib/rbacCatalog';
import {
  createTeamMemberApi,
  fetchTeamAuditApi,
  fetchTeamOverview,
  manageTeamMemberCredentialsApi,
  saveCustomRoleTemplateApi,
  TeamAuditEntry,
  TeamMemberFull,
  updateTeamMemberApi,
  updateTeamMemberPermissionsApi,
  updateTeamMemberStatusApi,
} from '../../lib/teamRbacApi';
import { formatarDataBR } from '../../lib/format';
import { GemaCard } from '../ui/Card';
import { Badge } from '../ui/Badge';
import { Button } from '../ui/Button';
import { ModalShell } from '../ui/Modal';

type ManagerSubTab = 'funcionarios' | 'perfis' | 'auditoria';

interface TeamPermissionsManagerProps {
  currentUser?: UsuarioEquipe | null;
  onTeamChanged?: () => void;
}

function formatDateTimeShort(iso?: string | null): string {
  if (!iso) return 'Nunca acessou';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return formatarDataBR(iso);
    return d.toLocaleString('pt-BR', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return formatarDataBR(iso);
  }
}

export const TeamPermissionsManager: React.FC<TeamPermissionsManagerProps> = ({
  currentUser = null,
  onTeamChanged,
}) => {
  const { empresa: activeEmpresa } = useEmpresaAtiva();
  const empresaId = activeEmpresa?.id || currentUser?.empresa_id || null;

  const [subTab, setSubTab] = useState<ManagerSubTab>('funcionarios');
  const [members, setMembers] = useState<TeamMemberFull[]>([]);
  const [roleTemplates, setRoleTemplates] = useState<RoleTemplateDef[]>(DEFAULT_ROLE_TEMPLATES);
  const [auditLogs, setAuditLogs] = useState<TeamAuditEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [errorBanner, setErrorBanner] = useState<string | null>(null);
  const [overviewWarning, setOverviewWarning] = useState<string | null>(null);
  const [auditWarning, setAuditWarning] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);

  const generalOrderLink = useMemo(() => buildStoreOrderChatUrl(), []);

  const handleCopyLink = async (key: string, url: string, label: string) => {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedLinkKey(key);
      toast.success(`Link de ${label} copiado!`);
      window.setTimeout(() => {
        setCopiedLinkKey((curr) => (curr === key ? null : curr));
      }, 2200);
    } catch {
      toast.error('Não foi possível copiar o link.');
    }
  };

  // Tela dedicada de edição de permissões
  const [permTarget, setPermTarget] = useState<TeamMemberFull | null>(null);
  const [permDraft, setPermDraft] = useState<GranularPermissionMap>(buildEmptyPermissions(false));
  const [permCargoDraft, setPermCargoDraft] = useState('');
  const [permRoleIdDraft, setPermRoleIdDraft] = useState<string | null>(null);
  const [savingPerms, setSavingPerms] = useState(false);

  // Modal Criar / Editar funcionário
  const [memberModalOpen, setMemberModalOpen] = useState(false);
  const [editingMember, setEditingMember] = useState<TeamMemberFull | null>(null);
  const [formNome, setFormNome] = useState('');
  const [formTelefone, setFormTelefone] = useState('');
  const [formEmail, setFormEmail] = useState('');
  const [formCargo, setFormCargo] = useState('Vendedor');
  const [formPerfilBase, setFormPerfilBase] = useState<TeamRole>('vendedor');
  const [formTemplateCodigo, setFormTemplateCodigo] = useState('vendedor');
  const [formStatus, setFormStatus] = useState<AccessStatus>('ativo');
  const [formObs, setFormObs] = useState('');
  const [formCredMode, setFormCredMode] = useState<'password' | 'invite'>('password');
  const [formInitialPassword, setFormInitialPassword] = useState('');
  const [formForceChange, setFormForceChange] = useState(true);
  const [savingMember, setSavingMember] = useState(false);

  // Modal Gerenciar Acesso & Credenciais
  const [accessTarget, setAccessTarget] = useState<TeamMemberFull | null>(null);
  const [tempPassword, setTempPassword] = useState('');
  const [forceChangeOnReset, setForceChangeOnReset] = useState(true);
  const [statusReason, setStatusReason] = useState('');
  const [savingAccess, setSavingAccess] = useState(false);

  // Modal Novo Perfil / Cargo personalizado
  const [newRoleOpen, setNewRoleOpen] = useState(false);
  const [newRoleNome, setNewRoleNome] = useState('');
  const [newRoleDesc, setNewRoleDesc] = useState('');
  const [newRoleBase, setNewRoleBase] = useState<TeamRole>('vendedor');
  const [newRolePerms, setNewRolePerms] = useState<GranularPermissionMap>(buildEmptyPermissions(false));
  const [savingRole, setSavingRole] = useState(false);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    setErrorBanner(null);
    setOverviewWarning(null);
    const res = await fetchTeamOverview(empresaId);
    if (!res.ok || !res.data) {
      const msg = res.error || 'Não foi possível carregar os dados da equipe.';
      console.error('[Equipe] Erro ao carregar funcionários:', msg);
      setErrorBanner(msg);
      setLoading(false);
      return;
    }
    setMembers(res.data.members || []);
    if (res.data.roleTemplates && res.data.roleTemplates.length > 0) {
      setRoleTemplates(res.data.roleTemplates);
    } else {
      setRoleTemplates(DEFAULT_ROLE_TEMPLATES);
    }
    if (res.warning) {
      setOverviewWarning(res.warning);
    }
    setLoading(false);
  }, [empresaId]);

  const loadAudit = useCallback(async () => {
    setLoadingAudit(true);
    setAuditWarning(null);
    const res = await fetchTeamAuditApi(empresaId, 120);
    if (res.ok && res.data) {
      setAuditLogs(res.data);
      if (res.warning) {
        console.warn('[Equipe] Aviso na auditoria:', res.warning);
        setAuditWarning(res.warning);
      }
    } else if (res.error) {
      console.error('[Equipe] Erro ao carregar auditoria:', res.error);
      setAuditLogs([]);
      setAuditWarning(res.error);
    }
    setLoadingAudit(false);
  }, [empresaId]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  useEffect(() => {
    if (subTab === 'auditoria') {
      void loadAudit();
    }
  }, [subTab, loadAudit]);

  const filteredMembers = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return members;
    return members.filter(
      (m) =>
        m.nome.toLowerCase().includes(q) ||
        m.email.toLowerCase().includes(q) ||
        String(m.cargo || '').toLowerCase().includes(q)
    );
  }, [members, search]);

  const openCreateMember = () => {
    setEditingMember(null);
    setFormNome('');
    setFormTelefone('');
    setFormEmail('');
    setFormCargo('Vendedor');
    setFormPerfilBase('vendedor');
    setFormTemplateCodigo('vendedor');
    setFormStatus('ativo');
    setFormObs('');
    setFormCredMode('password');
    setFormInitialPassword('');
    setFormForceChange(true);
    setMemberModalOpen(true);
  };

  const openEditMember = (m: TeamMemberFull) => {
    setEditingMember(m);
    setFormNome(m.nome);
    setFormTelefone(m.telefone || '');
    setFormEmail(m.email);
    setFormCargo(m.cargo || m.perfil);
    setFormPerfilBase(m.perfil);
    setFormStatus(m.status_acesso);
    setFormObs(m.observacoes_admin || '');
    setMemberModalOpen(true);
  };

  const openPermissionsEditor = (m: TeamMemberFull) => {
    setPermTarget(m);
    setPermDraft(normalizePermissionsFromMember(m as unknown as Record<string, any>));
    setPermCargoDraft(m.cargo || m.perfil);
    setPermRoleIdDraft(m.perfil_modelo_id || null);
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingMember(true);
    try {
      if (editingMember) {
        const res = await updateTeamMemberApi(editingMember.id, {
          empresaId,
          nome: formNome,
          telefone: formTelefone,
          email: formEmail,
          cargo: formCargo,
          perfil: formPerfilBase,
          observacoes_admin: formObs,
        });
        if (!res.ok) {
          toast.error(res.error || 'Erro ao atualizar funcionário.');
          return;
        }
        toast.success('Funcionário atualizado!');
      } else {
        const tpl =
          roleTemplates.find((r) => r.codigo === formTemplateCodigo) ||
          DEFAULT_ROLE_TEMPLATES.find((r) => r.codigo === formTemplateCodigo) ||
          DEFAULT_ROLE_TEMPLATES[3];
        const res = await createTeamMemberApi({
          empresaId,
          nome: formNome,
          telefone: formTelefone,
          email: formEmail,
          cargo: formCargo || tpl.nome,
          perfil: formPerfilBase || tpl.perfil_base,
          perfil_modelo_id: tpl.id || null,
          permissoes_granulares: tpl.permissoes,
          status_acesso: formStatus,
          observacoes_admin: formObs,
          credentialMode: formCredMode,
          initialPassword: formCredMode === 'password' ? formInitialPassword : undefined,
          forcePasswordChange: formForceChange,
        });
        if (!res.ok) {
          toast.error(res.error || 'Erro ao cadastrar funcionário.');
          return;
        }
        toast.success(
          formCredMode === 'invite'
            ? 'Funcionário cadastrado e convite enviado!'
            : 'Funcionário cadastrado com sucesso!'
        );
      }
      setMemberModalOpen(false);
      await loadOverview();
      onTeamChanged?.();
    } finally {
      setSavingMember(false);
    }
  };

  const handleSavePermissions = async () => {
    if (!permTarget) return;
    setSavingPerms(true);
    try {
      const res = await updateTeamMemberPermissionsApi(permTarget.id, {
        empresaId,
        cargo: permCargoDraft,
        perfil_modelo_id: permRoleIdDraft,
        permissoes_granulares: permDraft,
      });
      if (!res.ok) {
        toast.error(res.error || 'Erro ao salvar permissões.');
        return;
      }
      toast.success(`Permissões de ${permTarget.nome} salvas!`);
      setPermTarget(null);
      await loadOverview();
      onTeamChanged?.();
    } finally {
      setSavingPerms(false);
    }
  };

  const handleStatusChange = async (status: AccessStatus) => {
    if (!accessTarget) return;
    setSavingAccess(true);
    try {
      const res = await updateTeamMemberStatusApi(accessTarget.id, {
        empresaId,
        status_acesso: status,
        motivo: statusReason.trim() || undefined,
      });
      if (!res.ok) {
        toast.error(res.error || 'Erro ao atualizar status.');
        return;
      }
      toast.success('Status de acesso atualizado!');
      setStatusReason('');
      await loadOverview();
      setAccessTarget((prev) =>
        prev ? { ...prev, status_acesso: status, ativo: status === 'ativo' } : null
      );
      onTeamChanged?.();
    } finally {
      setSavingAccess(false);
    }
  };

  const handleCredentialAction = async (mode: 'reset_email' | 'temp_password' | 'revoke_sessions') => {
    if (!accessTarget) return;
    if (mode === 'temp_password' && tempPassword.length < 8) {
      toast.error('A senha temporária deve ter pelo menos 8 caracteres.');
      return;
    }
    setSavingAccess(true);
    try {
      const res = await manageTeamMemberCredentialsApi(accessTarget.id, {
        empresaId,
        mode,
        tempPassword: mode === 'temp_password' ? tempPassword : undefined,
        forcePasswordChange: forceChangeOnReset,
      });
      if (!res.ok) {
        toast.error(res.error || 'Não foi possível concluir a ação.');
        return;
      }
      toast.success(res.data?.message || 'Operação concluída.');
      if (mode === 'temp_password') setTempPassword('');
      await loadOverview();
    } finally {
      setSavingAccess(false);
    }
  };

  const handleSaveCustomRole = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingRole(true);
    try {
      const res = await saveCustomRoleTemplateApi({
        empresaId,
        nome: newRoleNome,
        descricao: newRoleDesc,
        perfil_base: newRoleBase,
        permissoes: newRolePerms,
      });
      if (!res.ok) {
        toast.error(res.error || 'Não foi possível criar o perfil.');
        return;
      }
      toast.success('Perfil personalizado criado!');
      setNewRoleOpen(false);
      setNewRoleNome('');
      setNewRoleDesc('');
      setNewRolePerms(buildEmptyPermissions(false));
      await loadOverview();
    } finally {
      setSavingRole(false);
    }
  };

  // Tela dedicada de edição granular de permissões
  if (permTarget) {
    const enabledCount = Object.values(permDraft).filter(Boolean).length;
    return (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            <Button variant="secondary" size="sm" onClick={() => setPermTarget(null)}>
              <ArrowLeft className="w-4 h-4" />
              Voltar
            </Button>
            <div>
              <h2 className="text-base font-extrabold text-ink">
                Permissões de {permTarget.nome}
              </h2>
              <p className="text-xs text-muted">
                {enabledCount} permissões habilitadas • Validadas no servidor e no banco (RBAC)
              </p>
            </div>
          </div>
          <Button onClick={() => void handleSavePermissions()} disabled={savingPerms}>
            <Check className="w-4 h-4" />
            {savingPerms ? 'Salvando...' : 'Salvar permissões'}
          </Button>
        </div>

        <GemaCard className="p-4 flex flex-wrap items-end justify-between gap-3">
          <div className="flex-1 min-w-[200px] space-y-1">
            <label className="block text-xs font-bold text-ink">Cargo exibido</label>
            <input
              type="text"
              value={permCargoDraft}
              onChange={(e) => setPermCargoDraft(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
            />
          </div>
          <div className="space-y-1">
            <p className="text-xs font-bold text-ink">Aplicar modelo de cargo</p>
            <div className="flex flex-wrap gap-1.5">
              {roleTemplates.map((tpl) => (
                <button
                  key={tpl.codigo}
                  type="button"
                  onClick={() => {
                    setPermDraft({ ...buildEmptyPermissions(false), ...tpl.permissoes });
                    setPermCargoDraft(tpl.nome);
                    setPermRoleIdDraft(tpl.id || null);
                  }}
                  className="px-2.5 py-1.5 rounded-lg border border-border bg-surface hover:bg-surface-2 text-xs font-bold text-ink cursor-pointer"
                >
                  {tpl.nome}
                </button>
              ))}
            </div>
          </div>
        </GemaCard>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
          {PERMISSION_MODULES.map((mod) => {
            const allChecked = mod.permissions.every((p) => permDraft[p.key]);
            return (
              <GemaCard key={mod.id} className="p-4 space-y-3">
                <div className="flex items-start justify-between gap-2 border-b border-border pb-2.5">
                  <div>
                    <h3 className="text-sm font-extrabold text-ink">{mod.title}</h3>
                    <p className="text-[11px] text-muted">{mod.description}</p>
                  </div>
                  <button
                    type="button"
                    onClick={() => {
                      const nextVal = !allChecked;
                      setPermDraft((prev) => {
                        const copy = { ...prev };
                        for (const p of mod.permissions) copy[p.key] = nextVal;
                        return copy;
                      });
                    }}
                    className="text-[11px] font-bold text-primary hover:underline cursor-pointer shrink-0"
                  >
                    {allChecked ? 'Desmarcar todos' : 'Marcar todos'}
                  </button>
                </div>

                <div className="space-y-2">
                  {mod.permissions.map((perm) => {
                    const checked = Boolean(permDraft[perm.key]);
                    return (
                      <label
                        key={perm.key}
                        className="flex items-start justify-between gap-3 p-2.5 rounded-xl hover:bg-surface-2 cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-ink">{perm.label}</p>
                          <p className="text-[11px] text-muted">{perm.description}</p>
                        </div>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={(e) =>
                            setPermDraft((prev) => ({
                              ...prev,
                              [perm.key as GranularPermissionKey]: e.target.checked,
                            }))
                          }
                          className="w-4 h-4 mt-0.5 accent-primary shrink-0 cursor-pointer"
                        />
                      </label>
                    );
                  })}
                </div>
              </GemaCard>
            );
          })}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-extrabold text-ink">Equipe e Permissões</h2>
          <p className="text-xs text-muted">
            Controle granular RBAC, gestão de credenciais e auditoria isolados por empresa.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <Button variant="secondary" size="sm" onClick={() => void loadOverview()} disabled={loading}>
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            Atualizar
          </Button>
          <Button size="sm" onClick={openCreateMember}>
            <UserPlus className="w-3.5 h-3.5" />
            Novo funcionário
          </Button>
        </div>
      </div>

      {/* Sub-abas */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border pb-2">
        {[
          { id: 'funcionarios' as ManagerSubTab, label: 'Funcionários', icon: Users },
          { id: 'perfis' as ManagerSubTab, label: 'Cargos & Modelos', icon: Shield },
          { id: 'auditoria' as ManagerSubTab, label: 'Auditoria', icon: History },
        ].map((t) => {
          const Icon = t.icon;
          const active = subTab === t.id;
          return (
            <button
              key={t.id}
              type="button"
              onClick={() => setSubTab(t.id)}
              className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
                active ? 'bg-primary text-white shadow-sm' : 'bg-surface-2 text-muted hover:text-ink'
              }`}
            >
              <Icon className="w-3.5 h-3.5" />
              {t.label}
            </button>
          );
        })}
      </div>

      {errorBanner && (
        <div className="p-3.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 text-xs flex items-start gap-2.5">
          <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
          <span>{errorBanner}</span>
        </div>
      )}

      {!errorBanner && overviewWarning && (
        <div className="px-3.5 py-2.5 rounded-2xl border border-border bg-surface-2 text-muted text-xs flex items-start gap-2">
          <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5 text-amber-600 dark:text-amber-400" />
          <span>{overviewWarning}</span>
        </div>
      )}

      {/* SUB-ABA: FUNCIONÁRIOS */}
      {subTab === 'funcionarios' && (
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Buscar por nome, e-mail ou cargo..."
              className="w-full sm:max-w-sm h-10 px-3.5 rounded-xl bg-surface border border-border text-sm text-ink outline-none focus:border-primary"
            />
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-surface-2 border border-border min-w-0">
              <Link2 className="w-3.5 h-3.5 text-primary shrink-0" />
              <span className="text-[11px] font-mono text-muted truncate max-w-[220px]">
                {generalOrderLink}
              </span>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void handleCopyLink('loja', generalOrderLink, 'da loja')}
              >
                {copiedLinkKey === 'loja' ? (
                  <Check className="w-3.5 h-3.5 text-emerald-600" />
                ) : (
                  <Copy className="w-3.5 h-3.5" />
                )}
                {copiedLinkKey === 'loja' ? 'Copiado' : 'Link geral'}
              </Button>
            </div>
          </div>

          <div className="space-y-2.5">
            {loading ? (
              <GemaCard className="p-6 text-center text-xs text-muted">
                Carregando funcionários...
              </GemaCard>
            ) : filteredMembers.length === 0 ? (
              <GemaCard className="p-6 text-center text-xs text-muted">
                Nenhum funcionário encontrado nesta empresa.
              </GemaCard>
            ) : (
              filteredMembers.map((m) => {
                const statusTone =
                  m.status_acesso === 'ativo'
                    ? 'success'
                    : m.status_acesso === 'bloqueado'
                      ? 'danger'
                      : 'neutral';
                const statusLabel =
                  m.status_acesso === 'ativo'
                    ? 'Ativo'
                    : m.status_acesso === 'bloqueado'
                      ? 'Bloqueado'
                      : 'Inativo';
                return (
                  <GemaCard
                    key={m.id}
                    className="p-4 flex flex-col md:flex-row md:items-center md:justify-between gap-3"
                  >
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className="text-sm font-extrabold text-ink truncate">{m.nome}</p>
                        <Badge tone={statusTone}>{statusLabel}</Badge>
                        <Badge tone="info">{m.cargo || m.perfil}</Badge>
                        {m.trocar_senha_primeiro_acesso && (
                          <Badge tone="warning">Troca de senha pendente</Badge>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-3 text-xs text-muted">
                        <span className="inline-flex items-center gap-1">
                          <Mail className="w-3.5 h-3.5" />
                          {m.email}
                        </span>
                        {m.telefone && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            <Phone className="w-3.5 h-3.5" />
                            {m.telefone}
                          </span>
                        )}
                        <span className="inline-flex items-center gap-1">
                          <Clock className="w-3.5 h-3.5" />
                          Último acesso: {formatDateTimeShort(m.auth_last_sign_in_at || m.ultimo_acesso_em)}
                        </span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 shrink-0">
                      {(() => {
                        const memberUrl = buildMemberOrderChatUrl({
                          id: m.id,
                          nome: m.nome,
                        });
                        const isCopied = copiedLinkKey === m.id;
                        return (
                          <Button
                            variant="secondary"
                            size="sm"
                            title={memberUrl}
                            onClick={() =>
                              void handleCopyLink(m.id, memberUrl, m.nome || 'membro')
                            }
                          >
                            {isCopied ? (
                              <Check className="w-3.5 h-3.5 text-emerald-600" />
                            ) : (
                              <Copy className="w-3.5 h-3.5" />
                            )}
                            {isCopied ? 'Copiado' : 'Copiar link'}
                          </Button>
                        );
                      })()}
                      <Button variant="secondary" size="sm" onClick={() => openEditMember(m)}>
                        <Pencil className="w-3.5 h-3.5" />
                        Editar
                      </Button>
                      <Button variant="secondary" size="sm" onClick={() => openPermissionsEditor(m)}>
                        <ShieldCheck className="w-3.5 h-3.5" />
                        Permissões
                      </Button>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() => {
                          setAccessTarget(m);
                          setTempPassword('');
                          setStatusReason('');
                        }}
                      >
                        <KeyRound className="w-3.5 h-3.5" />
                        Gerenciar acesso
                      </Button>
                    </div>
                  </GemaCard>
                );
              })
            )}
          </div>
        </div>
      )}

      {/* SUB-ABA: CARGOS & MODELOS */}
      {subTab === 'perfis' && (
        <div className="space-y-4">
          <div className="flex justify-end">
            <Button size="sm" onClick={() => setNewRoleOpen(true)}>
              <Plus className="w-3.5 h-3.5" />
              Criar perfil personalizado
            </Button>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {roleTemplates.map((tpl) => {
              const count = Object.values(tpl.permissoes || {}).filter(Boolean).length;
              return (
                <GemaCard key={tpl.id || tpl.codigo} className="p-4 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-sm font-extrabold text-ink">{tpl.nome}</h3>
                    <Badge tone={tpl.sistema ? 'info' : 'neutral'}>
                      {tpl.sistema ? 'Padrão' : 'Personalizado'}
                    </Badge>
                  </div>
                  <p className="text-xs text-muted leading-relaxed">{tpl.descricao}</p>
                  <p className="text-[11px] font-bold text-primary pt-1">
                    {count} permissões ativas
                  </p>
                </GemaCard>
              );
            })}
          </div>
        </div>
      )}

      {/* SUB-ABA: AUDITORIA */}
      {subTab === 'auditoria' && (
        <div className="space-y-2.5">
          {auditWarning && (
            <div className="px-3.5 py-2.5 rounded-2xl border border-amber-200 bg-amber-50 text-amber-900 dark:bg-amber-950/40 dark:border-amber-800 dark:text-amber-200 text-xs flex items-start gap-2">
              <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{auditWarning}</span>
            </div>
          )}
          {loadingAudit ? (
            <GemaCard className="p-6 text-center text-xs text-muted">
              Carregando histórico de auditoria...
            </GemaCard>
          ) : auditLogs.length === 0 ? (
            <GemaCard className="p-6 text-center text-xs text-muted">
              Nenhum registro de auditoria disponível ainda.
            </GemaCard>
          ) : (
            auditLogs.map((log) => (
              <GemaCard key={log.id} className="p-3.5 space-y-1">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-xs font-extrabold text-ink">{log.resumo}</p>
                  <span className="text-[11px] text-muted font-mono">
                    {formatDateTimeShort(log.created_at)}
                  </span>
                </div>
                <p className="text-[11px] text-muted">
                  Responsável: <strong className="text-ink">{log.autor_nome}</strong>
                  {log.usuario_alvo_nome ? (
                    <>
                      {' '}• Colaborador: <strong className="text-ink">{log.usuario_alvo_nome}</strong>
                    </>
                  ) : null}{' '}
                  • Ação: <code>{log.acao}</code>
                </p>
              </GemaCard>
            ))
          )}
        </div>
      )}

      {/* MODAL: CADASTRAR / EDITAR FUNCIONÁRIO */}
      <ModalShell
        open={memberModalOpen}
        onClose={() => !savingMember && setMemberModalOpen(false)}
        title={editingMember ? `Editar ${editingMember.nome}` : 'Cadastrar funcionário'}
        subtitle="Vinculado com segurança à empresa ativa (empresa_id)"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveMember} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Nome completo *</label>
              <input
                type="text"
                required
                value={formNome}
                onChange={(e) => setFormNome(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Telefone</label>
              <input
                type="tel"
                value={formTelefone}
                onChange={(e) => setFormTelefone(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">E-mail de acesso *</label>
              <input
                type="email"
                required
                value={formEmail}
                onChange={(e) => setFormEmail(e.target.value)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Cargo *</label>
              <input
                type="text"
                required
                value={formCargo}
                onChange={(e) => setFormCargo(e.target.value)}
                placeholder="Ex.: Gestor, Administrativo, Vendedor"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Perfil de acesso base</label>
              <select
                value={formPerfilBase}
                onChange={(e) => setFormPerfilBase(e.target.value as TeamRole)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              >
                <option value="admin">Administrador / Gestor</option>
                <option value="vendedor">Vendedor / Administrativo</option>
                <option value="entregador">Entregador</option>
              </select>
            </div>
            {!editingMember && (
              <div className="space-y-1">
                <label className="block text-xs font-bold text-ink">Modelo de permissões</label>
                <select
                  value={formTemplateCodigo}
                  onChange={(e) => {
                    const code = e.target.value;
                    setFormTemplateCodigo(code);
                    const found = roleTemplates.find((r) => r.codigo === code);
                    if (found) {
                      setFormCargo(found.nome);
                      setFormPerfilBase(found.perfil_base);
                    }
                  }}
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
                >
                  {roleTemplates.map((r) => (
                    <option key={r.codigo} value={r.codigo}>
                      {r.nome}
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          {!editingMember && (
            <div className="p-3.5 rounded-xl bg-surface-2 border border-border space-y-3">
              <div className="flex items-center gap-3">
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-ink cursor-pointer">
                  <input
                    type="radio"
                    checked={formCredMode === 'password'}
                    onChange={() => setFormCredMode('password')}
                  />
                  Definir senha inicial
                </label>
                <label className="inline-flex items-center gap-1.5 text-xs font-bold text-ink cursor-pointer">
                  <input
                    type="radio"
                    checked={formCredMode === 'invite'}
                    onChange={() => setFormCredMode('invite')}
                  />
                  Enviar convite por e-mail
                </label>
              </div>

              {formCredMode === 'password' && (
                <div className="space-y-2">
                  <input
                    type="password"
                    required
                    minLength={8}
                    value={formInitialPassword}
                    onChange={(e) => setFormInitialPassword(e.target.value)}
                    placeholder="Senha inicial segura (mínimo 8 caracteres)"
                    className="w-full h-10 px-3 rounded-xl bg-surface border border-border text-sm text-ink"
                  />
                  <label className="inline-flex items-center gap-2 text-xs text-muted cursor-pointer">
                    <input
                      type="checkbox"
                      checked={formForceChange}
                      onChange={(e) => setFormForceChange(e.target.checked)}
                    />
                    Forçar troca de senha no próximo acesso
                  </label>
                </div>
              )}
            </div>
          )}

          <div className="space-y-1">
            <label className="block text-xs font-bold text-ink">Observações administrativas</label>
            <textarea
              rows={2}
              value={formObs}
              onChange={(e) => setFormObs(e.target.value)}
              className="w-full p-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button variant="secondary" type="button" onClick={() => setMemberModalOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingMember}>
              {savingMember ? 'Salvando...' : editingMember ? 'Salvar alterações' : 'Cadastrar funcionário'}
            </Button>
          </div>
        </form>
      </ModalShell>

      {/* MODAL: GERENCIAR ACESSO E CREDENCIAIS */}
      <ModalShell
        open={Boolean(accessTarget)}
        onClose={() => !savingAccess && setAccessTarget(null)}
        title={`Gerenciar acesso — ${accessTarget?.nome || ''}`}
        subtitle="Operações executadas com segurança via Supabase Auth Admin API no servidor"
        maxWidth="lg"
      >
        {accessTarget && (
          <div className="space-y-4">
            <div className="p-3.5 rounded-xl bg-surface-2 border border-border space-y-2">
              <p className="text-xs font-bold text-ink">Status do acesso</p>
              <input
                type="text"
                value={statusReason}
                onChange={(e) => setStatusReason(e.target.value)}
                placeholder="Motivo (opcional, registrado na auditoria)"
                className="w-full h-9 px-3 rounded-lg bg-surface border border-border text-xs text-ink"
              />
              <div className="flex flex-wrap gap-2">
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingAccess || accessTarget.status_acesso === 'ativo'}
                  onClick={() => void handleStatusChange('ativo')}
                >
                  <Unlock className="w-3.5 h-3.5" />
                  Reativar / Desbloquear
                </Button>
                <Button
                  size="sm"
                  variant="danger"
                  disabled={savingAccess || accessTarget.status_acesso === 'bloqueado'}
                  onClick={() => void handleStatusChange('bloqueado')}
                >
                  <Lock className="w-3.5 h-3.5" />
                  Bloquear usuário
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingAccess || accessTarget.status_acesso === 'inativo'}
                  onClick={() => void handleStatusChange('inativo')}
                >
                  Desativar usuário
                </Button>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-surface-2 border border-border space-y-2.5">
              <p className="text-xs font-bold text-ink">Senha temporária segura</p>
              <input
                type="password"
                value={tempPassword}
                onChange={(e) => setTempPassword(e.target.value)}
                placeholder="Nova senha temporária (mín. 8 caracteres)"
                className="w-full h-10 px-3 rounded-xl bg-surface border border-border text-sm text-ink"
              />
              <label className="inline-flex items-center gap-2 text-xs text-muted cursor-pointer">
                <input
                  type="checkbox"
                  checked={forceChangeOnReset}
                  onChange={(e) => setForceChangeOnReset(e.target.checked)}
                />
                Exigir troca de senha no próximo login
              </label>
              <div className="flex flex-wrap gap-2 pt-1">
                <Button
                  size="sm"
                  disabled={savingAccess || tempPassword.length < 8}
                  onClick={() => void handleCredentialAction('temp_password')}
                >
                  <KeyRound className="w-3.5 h-3.5" />
                  Definir senha temporária
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingAccess}
                  onClick={() => void handleCredentialAction('reset_email')}
                >
                  <Mail className="w-3.5 h-3.5" />
                  Enviar link por e-mail
                </Button>
                <Button
                  size="sm"
                  variant="secondary"
                  disabled={savingAccess}
                  onClick={() => void handleCredentialAction('revoke_sessions')}
                >
                  Revogar sessões ativas
                </Button>
              </div>
            </div>
          </div>
        )}
      </ModalShell>

      {/* MODAL: NOVO PERFIL PERSONALIZADO */}
      <ModalShell
        open={newRoleOpen}
        onClose={() => !savingRole && setNewRoleOpen(false)}
        title="Criar perfil / cargo personalizado"
        subtitle="Disponível exclusivamente para a empresa ativa"
        maxWidth="lg"
      >
        <form onSubmit={handleSaveCustomRole} className="space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Nome do cargo *</label>
              <input
                type="text"
                required
                value={newRoleNome}
                onChange={(e) => setNewRoleNome(e.target.value)}
                placeholder="Ex.: Supervisor Financeiro"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              />
            </div>
            <div className="space-y-1">
              <label className="block text-xs font-bold text-ink">Perfil base RLS</label>
              <select
                value={newRoleBase}
                onChange={(e) => setNewRoleBase(e.target.value as TeamRole)}
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
              >
                <option value="vendedor">Vendedor / Administrativo</option>
                <option value="entregador">Entregador</option>
                <option value="admin">Administrador / Gestor</option>
              </select>
            </div>
          </div>
          <div className="space-y-1">
            <label className="block text-xs font-bold text-ink">Descrição</label>
            <input
              type="text"
              value={newRoleDesc}
              onChange={(e) => setNewRoleDesc(e.target.value)}
              className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink"
            />
          </div>
          <div className="max-h-60 overflow-y-auto space-y-2 border border-border rounded-xl p-3">
            {PERMISSION_MODULES.map((mod) => (
              <div key={mod.id} className="space-y-1">
                <p className="text-[11px] font-extrabold text-primary">{mod.title}</p>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                  {mod.permissions.map((perm) => (
                    <label key={perm.key} className="inline-flex items-center gap-2 text-xs text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={Boolean(newRolePerms[perm.key])}
                        onChange={(e) =>
                          setNewRolePerms((prev) => ({
                            ...prev,
                            [perm.key]: e.target.checked,
                          }))
                        }
                      />
                      <span>{perm.label}</span>
                    </label>
                  ))}
                </div>
              </div>
            ))}
          </div>
          <div className="flex justify-end gap-2">
            <Button variant="secondary" type="button" onClick={() => setNewRoleOpen(false)}>
              Cancelar
            </Button>
            <Button type="submit" disabled={savingRole}>
              {savingRole ? 'Salvando...' : 'Criar perfil'}
            </Button>
          </div>
        </form>
      </ModalShell>
    </div>
  );
};
