import React, { useCallback, useEffect, useState } from 'react';
import {
  ArrowLeft,
  Ban,
  CheckCircle2,
  Clock,
  Edit2,
  Eye,
  EyeOff,
  History,
  Info,
  KeyRound,
  LogOut,
  MessageCircle,
  Plus,
  RefreshCw,
  ShieldCheck,
  Trash2,
  UserPlus,
  Users,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { EQUIPE_PROFILE_COLUMNS } from '../lib/authProfile';
import {
  createSellerOrDriverDirect,
  setSellerActiveDirect,
  updateTeamMemberDirect,
} from '../lib/sellerAdminApi';
import {
  ResetSellerPasswordErrorKind,
  sendSellerPasswordResetEmail,
} from '../lib/sellerPasswordResetApi';
import {
  EquipePermission,
  HistoricoAuditoria,
  TeamRole,
  UsuarioEquipe,
} from '../types/gema';
import { PWAInstallButton } from './PWAHelpers';
import { Button } from './ui/Button';
import { Badge } from './ui/Badge';
import { SkeletonBlock } from './ui/Skeleton';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from './SupabaseErrorAlert';
import { TempRpcDiagnosticPanel } from './TempRpcDiagnosticPanel';
import { AtendimentoIALinksTab } from './AtendimentoIALinksTab';

interface SettingsModalProps {
  isOpen: boolean;
  initialTab?: 'equipe' | 'whatsapp';
  currentUser?: UsuarioEquipe | null;
  onClose: () => void;
  onConfigChanged: () => void;
  onLogout?: () => void;
}

type PermissionKey = EquipePermission;

type PermissionsMap = Record<PermissionKey, boolean>;

const PERMISSION_GROUPS: Array<{
  title: string;
  items: Array<{ key: PermissionKey; label: string }>;
}> = [
  {
    title: 'Dashboard & Financeiro',
    items: [
      { key: 'ver_dashboard', label: 'Ver Dashboard Inicial' },
      { key: 'ver_financeiro', label: 'Ver Painel Financeiro e Lucro Real (Admin)' },
      { key: 'lancar_despesas', label: 'Lançar Despesas e Entradas Avulsas (Admin)' },
    ],
  },
  {
    title: 'Clientes & Fiado',
    items: [
      {
        key: 'ver_todos_clientes',
        label: 'Ver todos os clientes da empresa (vendedor vê apenas os seus)',
      },
      { key: 'cadastrar_clientes', label: 'Cadastrar novos clientes' },
      { key: 'editar_clientes', label: 'Editar dados de clientes' },
      { key: 'excluir_clientes', label: 'Excluir clientes' },
      {
        key: 'gerenciar_fiado_revenda',
        label: 'Acessar carteira de fiado e abater pagamentos de revenda',
      },
    ],
  },
  {
    title: 'Pedidos & Entregas',
    items: [
      { key: 'criar_pedidos', label: 'Criar novos pedidos' },
      { key: 'editar_pedidos', label: 'Editar pedidos existentes' },
      { key: 'excluir_pedidos', label: 'Excluir pedidos' },
      {
        key: 'mudar_status_entrega',
        label: 'Alterar status: Pendente / Em Rota / Entregue / Cancelado',
      },
      { key: 'ver_historico_geral', label: 'Acessar aba de Histórico de Pedidos' },
    ],
  },
  {
    title: 'Produtos & Estoque',
    items: [
      { key: 'ver_produtos', label: 'Visualizar catálogo e preços de venda' },
      {
        key: 'editar_produtos_estoque',
        label: 'Cadastrar/editar produtos e ajustar estoque raiz',
      },
    ],
  },
];

const SELLER_RESTRICTED_PERMISSIONS: ReadonlySet<PermissionKey> = new Set([
  'ver_financeiro',
  'lancar_despesas',
  'ver_todos_clientes',
]);

function getDefaultPermissionsForRole(role: TeamRole): PermissionsMap {
  if (role === 'admin') {
    return {
      ver_dashboard: true,
      ver_financeiro: true,
      lancar_despesas: true,
      ver_todos_clientes: true,
      cadastrar_clientes: true,
      editar_clientes: true,
      excluir_clientes: true,
      gerenciar_fiado_revenda: true,
      criar_pedidos: true,
      editar_pedidos: true,
      excluir_pedidos: true,
      mudar_status_entrega: true,
      ver_historico_geral: true,
      ver_produtos: true,
      editar_produtos_estoque: true,
    };
  }
  if (role === 'vendedor') {
    return {
      ver_dashboard: true,
      ver_financeiro: false,
      lancar_despesas: false,
      ver_todos_clientes: false,
      cadastrar_clientes: true,
      editar_clientes: true,
      excluir_clientes: false,
      gerenciar_fiado_revenda: false,
      criar_pedidos: true,
      editar_pedidos: true,
      excluir_pedidos: false,
      mudar_status_entrega: false,
      ver_historico_geral: true,
      ver_produtos: true,
      editar_produtos_estoque: false,
    };
  }
  return {
    ver_dashboard: false,
    ver_financeiro: false,
    lancar_despesas: false,
    ver_todos_clientes: true,
    cadastrar_clientes: false,
    editar_clientes: false,
    excluir_clientes: false,
    gerenciar_fiado_revenda: false,
    criar_pedidos: false,
    editar_pedidos: false,
    excluir_pedidos: false,
    mudar_status_entrega: true,
    ver_historico_geral: false,
    ver_produtos: false,
    editar_produtos_estoque: false,
  };
}

const ROLE_LABEL: Record<TeamRole, string> = {
  admin: 'Admin',
  vendedor: 'Vendedor',
  entregador: 'Entregador',
};

function formatAuditDateTime(isoStr: string): string {
  const d = new Date(isoStr);
  if (Number.isNaN(d.getTime())) return isoStr;
  return d.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  initialTab = 'equipe',
  currentUser = null,
  onClose,
  onConfigChanged,
  onLogout,
}) => {
  const isAdmin = currentUser?.perfil === 'admin';
  const [activeSettingsTab, setActiveSettingsTab] = useState<'equipe' | 'whatsapp'>(initialTab);

  // Team & Permissions state (admin only)
  const [teamUsers, setTeamUsers] = useState<UsuarioEquipe[]>([]);
  const [loadingTeam, setLoadingTeam] = useState(false);
  const [teamError, setTeamError] = useState<SupabaseErrorState | null>(null);
  const [savingMember, setSavingMember] = useState(false);

  // Audit timeline state (per member)
  const [auditMember, setAuditMember] = useState<UsuarioEquipe | null>(null);
  const [auditLogs, setAuditLogs] = useState<HistoricoAuditoria[]>([]);
  const [loadingAudit, setLoadingAudit] = useState(false);
  const [auditError, setAuditError] = useState<SupabaseErrorState | null>(null);

  // Create/Edit Member state (no password or auth_user_id editing in common UI)
  const [editingMemberId, setEditingMemberId] = useState<string | null>(null);
  const [memberNome, setMemberNome] = useState('');
  const [memberEmail, setMemberEmail] = useState('');
  const [memberPerfil, setMemberPerfil] = useState<TeamRole>('vendedor');
  const [memberAtivo, setMemberAtivo] = useState(true);
  const [perms, setPerms] = useState<PermissionsMap>(() =>
    getDefaultPermissionsForRole('vendedor')
  );

  // Add Seller / Driver flow (Auth signUp sem sessao + insert direto em usuarios_equipe)
  const [isAddingSeller, setIsAddingSeller] = useState(false);
  const [sellerNome, setSellerNome] = useState('');
  const [sellerEmail, setSellerEmail] = useState('');
  const [sellerPassword, setSellerPassword] = useState('');
  const [sellerRole, setSellerRole] = useState<'vendedor' | 'entregador'>('vendedor');
  const [showSellerPassword, setShowSellerPassword] = useState(false);
  const [sellerPerms, setSellerPerms] = useState<PermissionsMap>(() =>
    getDefaultPermissionsForRole('vendedor')
  );
  const [savingSeller, setSavingSeller] = useState(false);
  const [sellerFormError, setSellerFormError] = useState<string | null>(null);

  // Send Password Reset Email flow (supabase.auth.resetPasswordForEmail)
  const [resetPasswordMember, setResetPasswordMember] =
    useState<UsuarioEquipe | null>(null);
  const [resettingPassword, setResettingPassword] = useState(false);
  const [resetPasswordError, setResetPasswordError] = useState<{
    kind: ResetSellerPasswordErrorKind;
    message: string;
  } | null>(null);

  // Quick seller activation/deactivation loading id
  const [togglingAccessId, setTogglingAccessId] = useState<string | null>(null);

  const loadTeamUsers = useCallback(async () => {
    setLoadingTeam(true);
    setTeamError(null);
    try {
      const { data, error } = await supabase
        .from('usuarios_equipe')
        .select(EQUIPE_PROFILE_COLUMNS)
        .order('nome', { ascending: true });
      if (error) {
        setTeamError(extractSupabaseError(error));
        return;
      }
      setTeamUsers((data || []) as unknown as UsuarioEquipe[]);
    } catch (err: any) {
      setTeamError(extractSupabaseError(err, 'Erro ao carregar equipe'));
    } finally {
      setLoadingTeam(false);
    }
  }, []);

  const loadAuditForMember = useCallback(async (member: UsuarioEquipe) => {
    setIsAddingSeller(false);
    setResetPasswordMember(null);
    setAuditMember(member);
    setLoadingAudit(true);
    setAuditError(null);
    try {
      const { data, error } = await supabase
        .from('historico_auditoria')
        .select('*')
        .eq('usuario_id', member.id)
        .order('created_at', { ascending: false });

      if (error) {
        setAuditError(extractSupabaseError(error));
        return;
      }
      setAuditLogs((data || []) as HistoricoAuditoria[]);
    } catch (err: any) {
      setAuditError(extractSupabaseError(err, 'Erro ao carregar auditoria de edições'));
    } finally {
      setLoadingAudit(false);
    }
  }, []);

  useEffect(() => {
    if (!isOpen || !isAdmin) return;
    setActiveSettingsTab(initialTab);
    setAuditMember(null);
    setAuditLogs([]);
    setAuditError(null);
    setIsAddingSeller(false);
    setSellerPassword('');
    setSellerRole('vendedor');
    setSellerFormError(null);
    setResetPasswordMember(null);
    setResetPasswordError(null);
    loadTeamUsers();
  }, [isOpen, isAdmin, initialTab, loadTeamUsers]);

  if (!isOpen || !isAdmin) return null;

  const resetMemberForm = (nextRole: TeamRole = 'vendedor') => {
    setEditingMemberId(null);
    setMemberNome('');
    setMemberEmail('');
    setMemberPerfil(nextRole);
    setMemberAtivo(true);
    setPerms(getDefaultPermissionsForRole(nextRole));
  };

  const applyRoleDefaults = (role: TeamRole) => {
    setMemberPerfil(role);
    if (!editingMemberId) {
      setPerms(getDefaultPermissionsForRole(role));
    }
  };

  const startEditMember = (u: UsuarioEquipe) => {
    setAuditMember(null);
    setEditingMemberId(u.id);
    setMemberNome(u.nome);
    setMemberEmail(u.email || '');
    setMemberPerfil(u.perfil);
    setMemberAtivo(u.ativo !== false);
    setPerms({
      ver_dashboard: Boolean(u.ver_dashboard),
      ver_financeiro: Boolean(u.ver_financeiro),
      lancar_despesas: Boolean(u.lancar_despesas),
      ver_todos_clientes: Boolean(u.ver_todos_clientes),
      cadastrar_clientes: Boolean(u.cadastrar_clientes),
      editar_clientes: Boolean(u.editar_clientes),
      excluir_clientes: Boolean(u.excluir_clientes),
      gerenciar_fiado_revenda: Boolean(u.gerenciar_fiado_revenda),
      criar_pedidos: Boolean(u.criar_pedidos),
      editar_pedidos: Boolean(u.editar_pedidos),
      excluir_pedidos: Boolean(u.excluir_pedidos),
      mudar_status_entrega: Boolean(u.mudar_status_entrega),
      ver_historico_geral: Boolean(u.ver_historico_geral),
      ver_produtos: Boolean(u.ver_produtos),
      editar_produtos_estoque: Boolean(u.editar_produtos_estoque),
    });
  };

  const togglePerm = (key: PermissionKey) => {
    setPerms((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleSaveMember = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNome = memberNome.trim();
    const cleanEmail = memberEmail.trim().toLowerCase();

    if (!cleanNome) {
      toast.error('Informe o nome do membro');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Informe um e-mail válido');
      return;
    }
    if (editingMemberId === currentUser?.id && !memberAtivo) {
      toast.error('Você não pode bloquear a própria conta em uso');
      return;
    }

    const emailConflict = teamUsers.some(
      (u) =>
        u.id !== editingMemberId &&
        String(u.email || '').trim().toLowerCase() === cleanEmail
    );
    if (emailConflict) {
      toast.error('Já existe outro membro cadastrado com este e-mail');
      return;
    }

    setSavingMember(true);
    setTeamError(null);
    try {
      const payload: Record<string, any> = {
        nome: cleanNome,
        email: cleanEmail,
        perfil: memberPerfil,
        ativo: memberAtivo,
        ver_dashboard: perms.ver_dashboard,
        ver_financeiro: memberPerfil === 'admin' ? perms.ver_financeiro : false,
        lancar_despesas: memberPerfil === 'admin' ? perms.lancar_despesas : false,
        ver_todos_clientes: memberPerfil === 'vendedor' ? false : perms.ver_todos_clientes,
        cadastrar_clientes: perms.cadastrar_clientes,
        editar_clientes: perms.editar_clientes,
        excluir_clientes: perms.excluir_clientes,
        gerenciar_fiado_revenda: perms.gerenciar_fiado_revenda,
        criar_pedidos: perms.criar_pedidos,
        editar_pedidos: perms.editar_pedidos,
        excluir_pedidos: perms.excluir_pedidos,
        mudar_status_entrega: perms.mudar_status_entrega,
        ver_historico_geral: perms.ver_historico_geral,
        ver_produtos: perms.ver_produtos,
        editar_produtos_estoque: perms.editar_produtos_estoque,
      };

      if (editingMemberId) {
        const updateRes = await updateTeamMemberDirect({
          memberId: editingMemberId,
          nome: cleanNome,
          email: cleanEmail,
          perfil: memberPerfil,
          ativo: memberAtivo,
          permissions: perms,
        });

        if (!updateRes.ok) {
          setTeamError({
            message: updateRes.error || 'Erro ao atualizar membro em usuarios_equipe.',
          });
          return;
        }

        toast.success('Membro atualizado com sucesso');
      } else {
        const { error } = await supabase.from('usuarios_equipe').insert([payload]);
        if (error) {
          setTeamError(extractSupabaseError(error));
          return;
        }
        toast.success(
          'Cadastro interno criado em usuarios_equipe. Utilize "Adicionar vendedor/entregador" para criar já vinculado ao login.'
        );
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

  const openAddSellerForm = () => {
    setAuditMember(null);
    setResetPasswordMember(null);
    setTeamError(null);
    setSellerNome('');
    setSellerEmail('');
    setSellerPassword('');
    setSellerRole('vendedor');
    setShowSellerPassword(false);
    setSellerPerms(getDefaultPermissionsForRole('vendedor'));
    setSellerFormError(null);
    setIsAddingSeller(true);
  };

  const closeAddSellerForm = () => {
    setIsAddingSeller(false);
    setSellerPassword('');
    setSellerFormError(null);
  };

  const handleSellerRoleChange = (nextRole: 'vendedor' | 'entregador') => {
    setSellerRole(nextRole);
    setSellerPerms(getDefaultPermissionsForRole(nextRole));
  };

  const toggleSellerPerm = (key: PermissionKey) => {
    if (sellerRole === 'vendedor' && SELLER_RESTRICTED_PERMISSIONS.has(key)) return;
    setSellerPerms((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  const handleCreateSeller = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNome = sellerNome.trim();
    const cleanEmail = sellerEmail.trim().toLowerCase();

    if (cleanNome.length < 2) {
      setSellerFormError('Informe o nome completo.');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      setSellerFormError('Informe um endereço de e-mail válido.');
      return;
    }
    if (sellerPassword.length < 6) {
      setSellerFormError('A senha inicial deve ter pelo menos 6 caracteres.');
      return;
    }

    setSavingSeller(true);
    setSellerFormError(null);
    setTeamError(null);

    try {
      const result = await createSellerOrDriverDirect({
        nome: cleanNome,
        email: cleanEmail,
        password: sellerPassword,
        perfil: sellerRole,
        permissions:
          sellerRole === 'vendedor'
            ? {
                ...sellerPerms,
                ver_financeiro: false,
                lancar_despesas: false,
                ver_todos_clientes: false,
              }
            : {
                ...sellerPerms,
                ver_financeiro: false,
                lancar_despesas: false,
              },
      });

      if (!result.ok) {
        setSellerFormError(
          result.error || 'Não foi possível cadastrar o membro.'
        );
        return;
      }

      setSellerPassword('');
      setSellerNome('');
      setSellerEmail('');
      setIsAddingSeller(false);
      toast.success(
        result.message || 'Cadastro concluído e pronto para acessar com e-mail e senha!'
      );
      await loadTeamUsers();
      onConfigChanged();
    } catch (err: any) {
      setSellerFormError(
        err?.message || 'Erro inesperado ao cadastrar membro.'
      );
    } finally {
      setSavingSeller(false);
    }
  };

  const openResetPasswordModal = (member: UsuarioEquipe) => {
    setAuditMember(null);
    setIsAddingSeller(false);
    setResetPasswordMember(member);
    setResetPasswordError(null);
  };

  const handleResetSellerPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetPasswordMember) return;

    setResettingPassword(true);
    setResetPasswordError(null);

    try {
      const result = await sendSellerPasswordResetEmail({
        email: resetPasswordMember.email,
      });

      if (!result.ok) {
        setResetPasswordError({
          kind: result.errorKind || 'password_update',
          message:
            result.error || 'Não foi possível enviar o e-mail de redefinição.',
        });
        return;
      }

      setResetPasswordMember(null);
      toast.success(
        result.message || 'E-mail de redefinição de senha enviado com sucesso.'
      );
    } catch (err: any) {
      setResetPasswordError({
        kind: 'communication',
        message:
          err?.message ||
          'Erro inesperado de comunicação ao solicitar redefinição de senha.',
      });
    } finally {
      setResettingPassword(false);
    }
  };

  const handleToggleSellerAccess = async (member: UsuarioEquipe) => {
    if (currentUser && member.id === currentUser.id) {
      toast.error('Você não pode desativar a própria conta em uso.');
      return;
    }

    const currentAtivo = member.ativo !== false;
    const nextAtivo = !currentAtivo;

    setTogglingAccessId(member.id);
    setTeamError(null);

    try {
      const result = await setSellerActiveDirect({
        memberId: member.id,
        ativo: nextAtivo,
      });

      if (!result.ok) {
        setTeamError({
          message:
            result.error || 'Não foi possível atualizar o status de acesso.',
        });
        return;
      }

      toast.success(
        result.message ||
          (nextAtivo
            ? `Acesso de ${member.nome} reativado.`
            : `Acesso de ${member.nome} desativado.`)
      );
      await loadTeamUsers();
      onConfigChanged();
    } catch (err: any) {
      setTeamError(
        extractSupabaseError(err, 'Erro ao alterar o acesso do membro')
      );
    } finally {
      setTogglingAccessId(null);
    }
  };

  const handleDeleteMember = async (u: UsuarioEquipe) => {
    if (currentUser && u.id === currentUser.id) {
      toast.error('Você não pode excluir o usuário atualmente conectado');
      return;
    }
    setTeamError(null);
    const { error } = await supabase.from('usuarios_equipe').delete().eq('id', u.id);
    if (error) {
      setTeamError(extractSupabaseError(error));
      return;
    }
    toast.success(`${u.nome} removido da equipe`);
    if (auditMember?.id === u.id) {
      setAuditMember(null);
    }
    await loadTeamUsers();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/55 backdrop-blur-xs p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-full sm:max-w-2xl bg-surface text-ink rounded-t-3xl sm:rounded-3xl border border-border gema-elevated-shadow overflow-hidden max-h-[92vh] flex flex-col">
        <div className="px-4 sm:px-6 py-4 border-b border-border bg-surface flex items-center justify-between gap-2 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 rounded-2xl bg-primary-soft text-primary flex items-center justify-center shrink-0">
              <Users className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2 className="font-display text-base sm:text-lg font-bold text-ink truncate">
                Equipe, Permissões & Auditoria
              </h2>
              <p className="text-[11px] text-muted truncate">
                Controle de acessos, credenciais e histórico
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            {currentUser && onLogout && (
              <Button
                type="button"
                variant="secondary"
                size="sm"
                leftIcon={<LogOut className="w-3.5 h-3.5 text-muted" />}
                onClick={() => {
                  onClose();
                  onLogout();
                }}
              >
                <span className="hidden sm:inline">Sair / Trocar Conta</span>
                <span className="sm:hidden">Sair</span>
              </Button>
            )}
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl text-muted hover:text-ink hover:bg-surface-2 cursor-pointer transition-colors"
              aria-label="Fechar"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div className="px-4 sm:px-6 py-2.5 border-b border-border bg-surface-2/60 flex items-center gap-2 shrink-0 overflow-x-auto">
          <button
            type="button"
            onClick={() => setActiveSettingsTab('equipe')}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeSettingsTab === 'equipe'
                ? 'gema-gradient text-white shadow-xs'
                : 'bg-surface border border-border text-muted hover:text-ink'
            }`}
          >
            <Users className="w-3.5 h-3.5" />
            <span>Equipe & Auditoria</span>
          </button>

          <button
            type="button"
            onClick={() => setActiveSettingsTab('whatsapp')}
            className={`min-h-[38px] px-3.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap ${
              activeSettingsTab === 'whatsapp'
                ? 'gema-gradient text-white shadow-xs'
                : 'bg-surface border border-border text-muted hover:text-ink'
            }`}
          >
            <MessageCircle className="w-3.5 h-3.5" />
            <span>Mensagens WhatsApp</span>
          </button>
        </div>

        <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 sm:p-6">
          {activeSettingsTab === 'whatsapp' ? (
            <AtendimentoIALinksTab onTemplatesSaved={onConfigChanged} />
          ) : auditMember ? (
            /* Anti-Fraud Audit Timeline for Selected Team Member */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                    onClick={() => setAuditMember(null)}
                  >
                    Voltar
                  </Button>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-ink truncate flex items-center gap-1.5">
                      <ShieldCheck className="w-4 h-4 text-primary shrink-0" />
                      Auditoria de Edições — {auditMember.nome}
                    </h3>
                    <p className="text-[11px] text-muted truncate">
                      {ROLE_LABEL[auditMember.perfil]} · {auditMember.email}
                    </p>
                  </div>
                </div>

                <Button
                  type="button"
                  variant="secondary"
                  size="sm"
                  onClick={() => loadAuditForMember(auditMember)}
                  disabled={loadingAudit}
                  leftIcon={
                    <RefreshCw className={`w-3.5 h-3.5 ${loadingAudit ? 'animate-spin' : ''}`} />
                  }
                >
                  Atualizar
                </Button>
              </div>

              <SupabaseErrorAlert
                error={auditError}
                onDismiss={() => setAuditError(null)}
              />

              {loadingAudit ? (
                <div className="space-y-2.5">
                  {[1, 2, 3].map((i) => (
                    <SkeletonBlock key={i} className="h-20 w-full rounded-2xl" />
                  ))}
                </div>
              ) : auditLogs.length === 0 ? (
                <div className="p-8 rounded-2xl border border-border bg-surface-2/70 text-center space-y-1">
                  <History className="w-6 h-6 text-muted mx-auto mb-1" />
                  <p className="text-sm font-semibold text-ink">
                    Nenhuma edição registrada para {auditMember.nome}
                  </p>
                  <p className="text-xs text-muted">
                    Alterações em clientes ou pedidos feitas por este membro aparecerão aqui em ordem cronológica.
                  </p>
                </div>
              ) : (
                <div className="relative pl-4 border-l-2 border-border space-y-3">
                  {auditLogs.map((log) => {
                    const changeParts = (log.detalhes_alteracao || '')
                      .split(' | ')
                      .filter(Boolean);
                    const isOrder = log.entidade === 'pedido';

                    return (
                      <div
                        key={log.id}
                        className="relative p-3.5 rounded-2xl border border-border bg-surface gema-card-shadow space-y-2"
                      >
                        <span
                          aria-hidden="true"
                          className="w-2.5 h-2.5 rounded-full bg-primary border-2 border-surface absolute -left-[22px] top-4"
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 min-w-0">
                            <Badge tone={isOrder ? 'purple' : 'warning'}>
                              {isOrder ? 'Pedido' : 'Cliente'}
                            </Badge>
                            <span className="text-xs font-bold text-ink truncate">
                              {log.registro_referencia}
                            </span>
                          </div>

                          <span className="text-[11px] text-muted tabular-nums inline-flex items-center gap-1 shrink-0">
                            <Clock className="w-3 h-3" />
                            {formatAuditDateTime(log.created_at)}
                          </span>
                        </div>

                        <ul className="space-y-1 pt-1 border-t border-border/70">
                          {changeParts.map((part, idx) => (
                            <li
                              key={`${log.id}-${idx}`}
                              className="text-xs text-ink leading-relaxed bg-surface-2 rounded-xl px-2.5 py-1.5"
                            >
                              {part}
                            </li>
                          ))}
                        </ul>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          ) : isAddingSeller ? (
            /* Add Seller / Driver View (Direct signUp without session + insert usuarios_equipe) */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={closeAddSellerForm}
                    disabled={savingSeller}
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                  >
                    Voltar
                  </Button>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-ink truncate flex items-center gap-1.5">
                      <UserPlus className="w-4 h-4 text-primary shrink-0" />
                      Adicionar vendedor / entregador
                    </h3>
                    <p className="text-[11px] text-muted truncate">
                      Cria a conta no Supabase Auth sem sair da sessão atual e grava direto em usuarios_equipe.
                    </p>
                  </div>
                </div>
              </div>

              {sellerFormError && (
                <div
                  role="alert"
                  className="p-3 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs font-semibold text-rose-700 dark:text-rose-300"
                >
                  {sellerFormError}
                </div>
              )}

              <form onSubmit={handleCreateSeller} className="space-y-4">
                <div className="p-4 rounded-2xl bg-surface-2 border border-border space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-muted">
                        Nome completo *
                      </label>
                      <input
                        type="text"
                        required
                        autoFocus
                        placeholder="Ex: Maria Silva"
                        value={sellerNome}
                        onChange={(e) => {
                          setSellerNome(e.target.value);
                          if (sellerFormError) setSellerFormError(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-muted">
                        Função *
                      </label>
                      <select
                        value={sellerRole}
                        onChange={(e) =>
                          handleSellerRoleChange(
                            e.target.value as 'vendedor' | 'entregador'
                          )
                        }
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm font-semibold text-ink outline-none focus:border-primary"
                      >
                        <option value="vendedor">Vendedor</option>
                        <option value="entregador">Entregador</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-muted">
                        E-mail *
                      </label>
                      <input
                        type="email"
                        required
                        autoComplete="off"
                        placeholder="usuario@empresa.com"
                        value={sellerEmail}
                        onChange={(e) => {
                          setSellerEmail(e.target.value);
                          if (sellerFormError) setSellerFormError(null);
                        }}
                        className="w-full min-h-[44px] px-3.5 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                      />
                    </div>

                    <div className="space-y-1">
                      <label className="block text-xs font-semibold text-muted">
                        Senha inicial *
                      </label>
                      <div className="relative">
                        <input
                          type={showSellerPassword ? 'text' : 'password'}
                          required
                          minLength={6}
                          autoComplete="new-password"
                          placeholder="Mínimo 6 caracteres"
                          value={sellerPassword}
                          onChange={(e) => {
                            setSellerPassword(e.target.value);
                            if (sellerFormError) setSellerFormError(null);
                          }}
                          className="w-full min-h-[44px] pl-3.5 pr-11 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                        />
                        <button
                          type="button"
                          onClick={() => setShowSellerPassword((v) => !v)}
                          className="min-h-[38px] min-w-[38px] absolute right-1 top-1/2 -translate-y-1/2 flex items-center justify-center text-muted hover:text-ink cursor-pointer"
                          aria-label={
                            showSellerPassword ? 'Ocultar senha' : 'Mostrar senha'
                          }
                        >
                          {showSellerPassword ? (
                            <EyeOff className="w-4 h-4" />
                          ) : (
                            <Eye className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>
                  </div>
                </div>

                {/* Access Permissions */}
                <div className="space-y-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-bold text-ink">
                      Permissões de acesso ({ROLE_LABEL[sellerRole]})
                    </p>
                    <span className="text-[11px] text-muted">
                      Perfil: {ROLE_LABEL[sellerRole]} · Status: Ativo
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {PERMISSION_GROUPS.map((group) => {
                      const allowedItems = group.items.filter((item) => {
                        if (item.key === 'ver_financeiro' || item.key === 'lancar_despesas') {
                          return false;
                        }
                        if (sellerRole === 'vendedor' && SELLER_RESTRICTED_PERMISSIONS.has(item.key)) {
                          return false;
                        }
                        return true;
                      });
                      if (allowedItems.length === 0) return null;
                      return (
                        <div
                          key={group.title}
                          className="p-3.5 rounded-2xl bg-surface border border-border space-y-2"
                        >
                          <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
                            {group.title}
                          </p>
                          <div className="space-y-1.5">
                            {allowedItems.map((item) => (
                              <label
                                key={item.key}
                                className="flex items-start gap-2 text-xs text-ink cursor-pointer leading-snug"
                              >
                                <input
                                  type="checkbox"
                                  checked={sellerPerms[item.key]}
                                  onChange={() => toggleSellerPerm(item.key)}
                                  className="w-4 h-4 mt-0.5 accent-primary rounded shrink-0"
                                />
                                <span>{item.label}</span>
                              </label>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5 pt-1">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={closeAddSellerForm}
                    disabled={savingSeller}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    variant="gradient"
                    size="lg"
                    loading={savingSeller}
                    leftIcon={<UserPlus className="w-4 h-4" />}
                    className="flex-1"
                  >
                    {savingSeller
                      ? 'Cadastrando...'
                      : sellerRole === 'entregador'
                      ? 'Criar Entregador'
                      : 'Criar Vendedor'}
                  </Button>
                </div>
              </form>
            </div>
          ) : resetPasswordMember ? (
            /* Send Password Reset Email View */
            <div className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-border">
                <div className="flex items-center gap-2.5 min-w-0">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      setResetPasswordMember(null);
                      setResetPasswordError(null);
                    }}
                    disabled={resettingPassword}
                    leftIcon={<ArrowLeft className="w-3.5 h-3.5" />}
                  >
                    Voltar
                  </Button>
                  <div className="min-w-0">
                    <h3 className="text-sm font-bold text-ink truncate flex items-center gap-1.5">
                      <KeyRound className="w-4 h-4 text-primary shrink-0" />
                      Redefinir senha — {resetPasswordMember.nome}
                    </h3>
                    <p className="text-[11px] text-muted truncate">
                      {resetPasswordMember.email}
                    </p>
                  </div>
                </div>
              </div>

              {resetPasswordError && (
                <div
                  role="alert"
                  className="p-3.5 rounded-2xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800/60 text-xs text-rose-800 dark:text-rose-200 space-y-1"
                >
                  <p className="font-bold text-rose-900 dark:text-rose-100">
                    {resetPasswordError.kind === 'communication'
                      ? 'Falha de comunicação'
                      : resetPasswordError.kind === 'validation'
                      ? 'Dados inválidos'
                      : 'Não foi possível enviar o e-mail'}
                  </p>
                  <p className="font-medium leading-relaxed">
                    {resetPasswordError.message}
                  </p>
                </div>
              )}

              <form
                onSubmit={handleResetSellerPassword}
                className="p-4 rounded-2xl bg-surface-2 border border-border space-y-4"
              >
                <div className="p-3.5 rounded-xl bg-surface border border-border text-xs text-muted leading-relaxed">
                  Será enviado um link oficial de recuperação de senha para{' '}
                  <strong className="text-ink">{resetPasswordMember.email}</strong>{' '}
                  via Supabase Auth, permitindo que o usuário defina uma nova senha com segurança.
                </div>

                <div className="flex flex-col-reverse sm:flex-row items-stretch sm:items-center gap-2.5">
                  <Button
                    type="button"
                    variant="outline"
                    size="lg"
                    onClick={() => {
                      setResetPasswordMember(null);
                      setResetPasswordError(null);
                    }}
                    disabled={resettingPassword}
                  >
                    Cancelar
                  </Button>
                  <Button
                    type="submit"
                    variant="gradient"
                    size="lg"
                    loading={resettingPassword}
                    leftIcon={<KeyRound className="w-4 h-4" />}
                    className="flex-1"
                  >
                    {resettingPassword
                      ? 'Enviando e-mail...'
                      : 'Enviar e-mail de redefinição'}
                  </Button>
                </div>
              </form>
            </div>
          ) : (
            <div className="space-y-6">
              <TempRpcDiagnosticPanel currentUser={currentUser} />

              <SupabaseErrorAlert
                error={teamError}
                onDismiss={() => setTeamError(null)}
              />

              {/* Team Members List */}
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-xs font-bold text-muted uppercase tracking-wide">
                    Membros Cadastrados ({teamUsers.length})
                  </h3>

                  <Button
                    type="button"
                    variant="gradient"
                    size="sm"
                    onClick={openAddSellerForm}
                    leftIcon={<UserPlus className="w-3.5 h-3.5" />}
                  >
                    Adicionar vendedor / entregador
                  </Button>
                </div>

                {loadingTeam ? (
                  <SkeletonBlock className="h-16 w-full rounded-2xl" />
                ) : teamUsers.length === 0 ? (
                  <p className="text-xs text-muted py-3">
                    Nenhum usuário cadastrado na equipe.
                  </p>
                ) : (
                  <div className="border border-border rounded-2xl divide-y divide-border overflow-hidden">
                    {teamUsers.map((u) => {
                      const isActiveAccount = u.ativo !== false;
                      const isAuthLinked = Boolean(u.auth_user_id);
                      const isSellerOrDriver =
                        u.perfil === 'vendedor' || u.perfil === 'entregador';
                      const isToggling = togglingAccessId === u.id;
                      return (
                        <div
                          key={u.id}
                          className="px-4 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 bg-surface"
                        >
                          <div className="min-w-0">
                            <div className="flex items-center gap-1.5 flex-wrap">
                              <p className="text-sm font-bold text-ink truncate">
                                {u.nome}
                              </p>
                              <Badge tone="neutral">{ROLE_LABEL[u.perfil]}</Badge>
                              <Badge tone={isActiveAccount ? 'success' : 'danger'}>
                                {isActiveAccount ? 'Ativo' : 'Bloqueado'}
                              </Badge>
                              <Badge tone={isAuthLinked ? 'purple' : 'neutral'}>
                                {isAuthLinked ? 'Auth vinculado' : 'Sem vínculo Auth'}
                              </Badge>
                            </div>
                            <p className="text-[11px] text-muted truncate mt-0.5">{u.email}</p>
                          </div>

                          <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                            <button
                              type="button"
                              onClick={() => loadAuditForMember(u)}
                              className="h-8 px-2.5 rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50 dark:bg-amber-950/40 text-amber-900 dark:text-amber-200 text-[11px] font-semibold hover:brightness-95 inline-flex items-center gap-1 cursor-pointer"
                            >
                              <History className="w-3.5 h-3.5" />
                              Auditoria / Edições
                            </button>

                            {u.email && isAuthLinked && (
                              <button
                                type="button"
                                onClick={() => openResetPasswordModal(u)}
                                title={`Enviar redefinição de senha para ${u.nome}`}
                                aria-label={`Enviar redefinição de senha para ${u.nome}`}
                                className="h-8 px-2.5 rounded-xl border border-border bg-surface text-ink text-[11px] font-semibold hover:bg-surface-2 inline-flex items-center gap-1 cursor-pointer"
                              >
                                <KeyRound className="w-3.5 h-3.5 text-primary" />
                                Redefinir senha
                              </button>
                            )}

                            {isSellerOrDriver && u.id !== currentUser?.id && (
                              <button
                                type="button"
                                onClick={() => void handleToggleSellerAccess(u)}
                                disabled={isToggling}
                                title={
                                  isActiveAccount
                                    ? `Desativar acesso de ${u.nome}`
                                    : `Reativar acesso de ${u.nome}`
                                }
                                aria-label={
                                  isActiveAccount
                                    ? `Desativar acesso de ${u.nome}`
                                    : `Reativar acesso de ${u.nome}`
                                }
                                className={`h-8 px-2.5 rounded-xl border text-[11px] font-semibold inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 ${
                                  isActiveAccount
                                    ? 'border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:brightness-95'
                                    : 'border-emerald-200 dark:border-emerald-800/60 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 hover:brightness-95'
                                }`}
                              >
                                {isActiveAccount ? (
                                  <>
                                    <Ban className="w-3.5 h-3.5" />
                                    {isToggling ? 'Salvando...' : 'Desativar'}
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    {isToggling ? 'Salvando...' : 'Reativar'}
                                  </>
                                )}
                              </button>
                            )}

                            <button
                              type="button"
                              onClick={() => startEditMember(u)}
                              className="h-8 w-8 rounded-xl border border-border bg-surface text-ink hover:bg-surface-2 flex items-center justify-center cursor-pointer"
                              aria-label={`Editar ${u.nome}`}
                            >
                              <Edit2 className="w-3.5 h-3.5" />
                            </button>

                            {u.id !== currentUser?.id && (
                              <button
                                type="button"
                                onClick={() => handleDeleteMember(u)}
                                className="h-8 w-8 rounded-xl border border-rose-200 dark:border-rose-800/60 bg-rose-50 dark:bg-rose-950/40 text-rose-700 dark:text-rose-300 hover:brightness-95 flex items-center justify-center cursor-pointer"
                                aria-label={`Excluir ${u.nome}`}
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Create / Edit Member + Granular Permissions Form */}
              <form
                onSubmit={handleSaveMember}
                className="p-4 rounded-2xl bg-surface-2 border border-border space-y-4"
              >
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-bold text-ink">
                    {editingMemberId ? 'Editar Membro & Permissões' : 'Novo Membro da Equipe'}
                  </h3>
                  {editingMemberId && (
                    <button
                      type="button"
                      onClick={() => resetMemberForm('vendedor')}
                      className="text-xs font-semibold text-primary hover:underline cursor-pointer"
                    >
                      Cancelar edição
                    </button>
                  )}
                </div>

                <div className="p-3.5 rounded-xl bg-surface border border-border flex items-start gap-2 text-xs text-muted leading-relaxed">
                  <Info className="w-4 h-4 text-primary shrink-0 mt-0.5" />
                  <span>
                    As credenciais de login e senha são gerenciadas exclusivamente pelo{' '}
                    <strong className="text-ink">Supabase Auth</strong>. Este formulário define apenas os dados internos, perfil, status e permissões do membro.
                  </span>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">Nome *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ex: Yasmin"
                      value={memberNome}
                      onChange={(e) => setMemberNome(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">
                      E-mail *
                    </label>
                    <input
                      type="email"
                      required
                      placeholder="usuario@empresa.com"
                      value={memberEmail}
                      onChange={(e) => setMemberEmail(e.target.value)}
                      className="w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">
                      Perfil
                    </label>
                    <select
                      value={memberPerfil}
                      onChange={(e) => applyRoleDefaults(e.target.value as TeamRole)}
                      className="w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary"
                    >
                      <option value="vendedor">Vendedor</option>
                      <option value="entregador">Entregador</option>
                      <option value="admin">Admin</option>
                    </select>
                  </div>

                  <div className="space-y-1">
                    <label className="block text-xs font-semibold text-muted">
                      Status
                    </label>
                    <select
                      value={memberAtivo ? 'ativo' : 'bloqueado'}
                      onChange={(e) => setMemberAtivo(e.target.value === 'ativo')}
                      className="w-full min-h-[42px] px-3 py-2 bg-surface border border-border rounded-xl text-xs font-semibold text-ink outline-none focus:border-primary"
                    >
                      <option value="ativo">Ativo</option>
                      <option value="bloqueado">Bloqueado</option>
                    </select>
                  </div>
                </div>

                {/* Grouped Permissions Panel */}
                <div className="space-y-3 pt-1">
                  <p className="text-xs font-bold text-ink">
                    Painel Completo de Permissões
                  </p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    {PERMISSION_GROUPS.map((group) => (
                      <div
                        key={group.title}
                        className="p-3.5 rounded-2xl bg-surface border border-border space-y-2"
                      >
                        <p className="text-[11px] font-bold uppercase tracking-wide text-primary">
                          {group.title}
                        </p>
                        <div className="space-y-1.5">
                          {group.items.map((item) => (
                            <label
                              key={item.key}
                              className="flex items-start gap-2 text-xs text-ink cursor-pointer leading-snug"
                            >
                              <input
                                type="checkbox"
                                checked={perms[item.key]}
                                onChange={() => togglePerm(item.key)}
                                className="w-4 h-4 mt-0.5 accent-primary rounded shrink-0"
                              />
                              <span>{item.label}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="gradient"
                  size="lg"
                  loading={savingMember}
                  leftIcon={<Plus className="w-4 h-4" />}
                  className="w-full"
                >
                  {savingMember
                    ? 'Salvando...'
                    : editingMemberId
                    ? 'Salvar Alterações do Membro'
                    : 'Cadastrar Membro'}
                </Button>
              </form>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
