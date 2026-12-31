import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Check,
  ClipboardList,
  Copy,
  Link2,
  RefreshCw,
  Settings2,
  TrendingUp,
  Truck,
  UserPlus,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { EQUIPE_PROFILE_COLUMNS } from '../lib/authProfile';
import { fetchPedidosCompletos } from '../lib/pedidosViewApi';
import { formatBRL } from '../lib/format';
import {
  buildMemberOrderChatUrl,
  buildStoreOrderChatUrl,
} from '../services/orderService';
import { Pedido, TeamRole, UsuarioEquipe } from '../types/gema';
import { Button } from '../components/ui/Button';
import { GemaCard } from '../components/ui/Card';
import { Badge } from '../components/ui/Badge';
import { EmptyState } from '../components/ui/EmptyState';
import { SkeletonBlock } from '../components/ui/Skeleton';
import { ModalShell } from '../components/ui/Modal';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { TeamManagementPanel } from '../components/TeamManagementPanel';
import {
  readExtendedMemberMeta,
  TeamMemberPermissionsModal,
} from '../components/TeamMemberPermissionsModal';

type EquipeSubTab = 'vendedores' | 'entregadores';

interface EquipeViewProps {
  refreshTrigger: number;
  currentUser?: UsuarioEquipe | null;
  onViewMemberOrders: (role: 'vendedor' | 'entregador', memberId: string) => void;
  onViewMemberPerformance?: (memberId: string) => void;
  onOpenNewMember: () => void;
  onTeamChanged?: () => void;
}

function getRoleLabel(perfil?: TeamRole | null): string {
  if (perfil === 'admin') return 'Gestor';
  if (perfil === 'entregador') return 'Entregador';
  return 'Vendedor';
}

export const EquipeView: React.FC<EquipeViewProps> = ({
  refreshTrigger,
  currentUser = null,
  onViewMemberOrders,
  onViewMemberPerformance,
  onTeamChanged,
}) => {
  const [subTab, setSubTab] = useState<EquipeSubTab>('vendedores');
  const [members, setMembers] = useState<UsuarioEquipe[]>([]);
  const [orders, setOrders] = useState<Pedido[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<SupabaseErrorState | null>(null);
  const [selectedMember, setSelectedMember] = useState<UsuarioEquipe | null>(null);
  const [teamAdminModalOpen, setTeamAdminModalOpen] = useState(false);
  const [copiedLinkKey, setCopiedLinkKey] = useState<string | null>(null);

  const generalOrderLink = useMemo(() => buildStoreOrderChatUrl(), []);

  const handleCopyOrderLink = async (key: string, url: string, label: string) => {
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

  const loadData = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [teamRes, fullTeamRes, ordersRes] = await Promise.all([
        supabase
          .from('usuarios_equipe')
          .select(EQUIPE_PROFILE_COLUMNS)
          .order('ativo', { ascending: false })
          .order('nome', { ascending: true }),
        supabase
          .from('usuarios_equipe')
          .select('*')
          .order('ativo', { ascending: false })
          .order('nome', { ascending: true }),
        fetchPedidosCompletos({
          orderBy: 'created_desc',
          limit: 1500,
        }),
      ]);

      if (teamRes.error) {
        const extracted = extractSupabaseError(
          teamRes.error,
          'Erro ao carregar membros da equipe.'
        );
        setError(extracted);
        toast.error(extracted.message);
        return;
      }

      const baseRows = (teamRes.data || []) as unknown as UsuarioEquipe[];
      const fullRowsMap = new Map<string, Partial<UsuarioEquipe>>();
      if (!fullTeamRes.error && Array.isArray(fullTeamRes.data)) {
        for (const row of fullTeamRes.data as unknown as UsuarioEquipe[]) {
          if (row?.id) fullRowsMap.set(row.id, row);
        }
      }
      setMembers(
        baseRows.map((m) => ({
          ...m,
          ...(fullRowsMap.get(m.id) || {}),
        }))
      );
      if (!ordersRes.error) {
        setOrders((ordersRes.data || []) as Pedido[]);
      }
    } catch (err: any) {
      const extracted = extractSupabaseError(
        err,
        'Erro inesperado ao consultar a equipe.'
      );
      setError(extracted);
      toast.error(extracted.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTrigger]);

  const sellersList = useMemo(
    () =>
      members.filter(
        (m) => m.perfil === 'vendedor' || m.perfil === 'admin'
      ),
    [members]
  );

  const driversList = useMemo(
    () => members.filter((m) => m.perfil === 'entregador'),
    [members]
  );

  const sellerStats = useMemo(() => {
    const map = new Map<string, { delivered: number; active: number; total: number }>();
    for (const o of orders) {
      const key = o.vendedor_id;
      if (!key) continue;
      const cur = map.get(key) || { delivered: 0, active: 0, total: 0 };
      if (o.status === 'entregue') {
        cur.delivered += 1;
        cur.total += Number(o.valor_total) || 0;
      } else if (
        o.status === 'pendente' ||
        o.status === 'em_rota' ||
        o.status === 'proxima'
      ) {
        cur.active += 1;
      }
      map.set(key, cur);
    }
    return map;
  }, [orders]);

  const driverStats = useMemo(() => {
    const map = new Map<string, { delivered: number; active: number }>();
    for (const o of orders) {
      const key = o.entregador_id;
      if (!key) continue;
      const cur = map.get(key) || { delivered: 0, active: 0 };
      if (o.status === 'entregue') {
        cur.delivered += 1;
      } else if (
        o.status === 'pendente' ||
        o.status === 'em_rota' ||
        o.status === 'proxima'
      ) {
        cur.active += 1;
      }
      map.set(key, cur);
    }
    return map;
  }, [orders]);

  const visibleList = subTab === 'vendedores' ? sellersList : driversList;

  const handleOpenSettings = (member: UsuarioEquipe) => {
    try {
      setSelectedMember(member);
    } catch {
      toast.error('Não foi possível abrir os ajustes deste membro.');
    }
  };

  const handleOpenOrders = (member: UsuarioEquipe) => {
    try {
      const targetRole: 'vendedor' | 'entregador' =
        subTab === 'entregadores' ? 'entregador' : 'vendedor';
      onViewMemberOrders(targetRole, member.id);
    } catch {
      toast.error('Não foi possível abrir os pedidos deste membro.');
    }
  };

  return (
    <div className="w-full max-w-full overflow-x-hidden space-y-3">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 min-w-0">
        <div className="min-w-0">
          <h1 className="font-display text-xl sm:text-2xl font-bold tracking-tight text-ink">
            Equipe
          </h1>
          <p className="text-xs text-muted">
            Gestão de vendedores, entregadores, acessos e permissões
          </p>
        </div>

        <div className="flex items-center gap-1.5 shrink-0">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => void loadData()}
            disabled={loading}
            leftIcon={<RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />}
            className="h-9 px-2.5 text-xs"
          >
            <span className="hidden sm:inline">Atualizar</span>
          </Button>
          <Button
            type="button"
            variant="gradient"
            size="sm"
            onClick={() => setTeamAdminModalOpen(true)}
            leftIcon={<UserPlus className="w-3.5 h-3.5" />}
            className="h-9 px-3 text-xs whitespace-nowrap"
          >
            Novo Membro
          </Button>
        </div>
      </div>

      {/* Sub-tabs: Vendedores | Entregadores */}
      <div
        role="tablist"
        aria-label="Categorias da equipe"
        className="flex items-center gap-1.5 p-1 rounded-xl bg-surface border border-border gema-card-shadow overflow-x-auto whitespace-nowrap no-scrollbar"
      >
        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'vendedores'}
          onClick={() => setSubTab('vendedores')}
          className={`min-h-[38px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 flex-1 cursor-pointer transition-all ${
            subTab === 'vendedores'
              ? 'gema-gradient text-white shadow-xs'
              : 'text-muted hover:text-ink hover:bg-surface-2'
          }`}
        >
          <Users className="w-4 h-4 shrink-0" />
          <span>Vendedores</span>
          <span
            className={`px-1.5 py-0.5 rounded-md font-mono-num text-[10px] ${
              subTab === 'vendedores'
                ? 'bg-white/20 text-white'
                : 'bg-surface-2 text-ink'
            }`}
          >
            {sellersList.length}
          </span>
        </button>

        <button
          type="button"
          role="tab"
          aria-selected={subTab === 'entregadores'}
          onClick={() => setSubTab('entregadores')}
          className={`min-h-[38px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 flex-1 cursor-pointer transition-all ${
            subTab === 'entregadores'
              ? 'gema-gradient text-white shadow-xs'
              : 'text-muted hover:text-ink hover:bg-surface-2'
          }`}
        >
          <Truck className="w-4 h-4 shrink-0" />
          <span>Entregadores</span>
          <span
            className={`px-1.5 py-0.5 rounded-md font-mono-num text-[10px] ${
              subTab === 'entregadores'
                ? 'bg-white/20 text-white'
                : 'bg-surface-2 text-ink'
            }`}
          >
            {driversList.length}
          </span>
        </button>
      </div>

      <SupabaseErrorAlert error={error} onDismiss={() => setError(null)} />

      {/* Link geral da loja (/pedido) */}
      <GemaCard padding="sm" className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
        <div className="min-w-0 flex items-center gap-2">
          <div className="w-8 h-8 rounded-lg bg-primary/10 text-primary flex items-center justify-center shrink-0">
            <Link2 className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <p className="text-[11px] font-bold text-ink">Link geral da loja (pedidos)</p>
            <p className="text-[11px] font-mono text-muted truncate">{generalOrderLink}</p>
          </div>
        </div>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => void handleCopyOrderLink('loja', generalOrderLink, 'da loja')}
          leftIcon={
            copiedLinkKey === 'loja' ? (
              <Check className="w-3.5 h-3.5 text-emerald-600" />
            ) : (
              <Copy className="w-3.5 h-3.5" />
            )
          }
          className="h-8 px-3 text-xs shrink-0 whitespace-nowrap"
        >
          {copiedLinkKey === 'loja' ? 'Copiado' : 'Copiar link'}
        </Button>
      </GemaCard>

      {/* Members Grid */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {[1, 2, 3, 4].map((i) => (
            <SkeletonBlock key={i} className="h-32 w-full rounded-2xl" />
          ))}
        </div>
      ) : visibleList.length === 0 ? (
        <EmptyState
          icon={
            subTab === 'vendedores' ? (
              <Users className="w-6 h-6" />
            ) : (
              <Truck className="w-6 h-6" />
            )
          }
          title={
            subTab === 'vendedores'
              ? 'Nenhum vendedor encontrado'
              : 'Nenhum entregador cadastrado'
          }
          description={
            subTab === 'vendedores'
              ? 'Cadastre vendedores ou gestores para acompanhar pedidos e permissões.'
              : 'Cadastre entregadores para atribuir rotas e gerenciar entregas.'
          }
          action={
            <Button
              type="button"
              variant="gradient"
              size="sm"
              leftIcon={<UserPlus className="w-4 h-4" />}
              onClick={() => setTeamAdminModalOpen(true)}
            >
              Cadastrar Membro
            </Button>
          }
        />
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
          {visibleList.map((member) => {
            const isAtivo = member.ativo !== false;
            const ext = readExtendedMemberMeta(member.id);
            const rawMember = member as unknown as Record<string, unknown>;
            const phone = String(rawMember.telefone ?? ext.telefone ?? '').trim();
            const initials = (member.nome || 'M')
              .trim()
              .split(/\s+/)
              .slice(0, 2)
              .map((p) => p[0]?.toUpperCase() || '')
              .join('');

            const sStat = sellerStats.get(member.id);
            const dStat = driverStats.get(member.id);

            return (
              <GemaCard key={member.id} padding="sm" className="space-y-2.5">
                <div className="flex items-start justify-between gap-2.5 min-w-0">
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <div
                      className={`w-10 h-10 rounded-xl flex items-center justify-center font-display font-bold text-xs shrink-0 ${
                        isAtivo
                          ? 'gema-gradient text-white shadow-xs'
                          : 'bg-surface-2 text-muted border border-border'
                      }`}
                    >
                      {initials}
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-bold text-ink truncate">
                        {member.nome || 'Sem nome'}
                      </p>
                      <p className="text-[11px] text-muted truncate">
                        {member.email || 'Sem e-mail'}
                      </p>
                      {phone && (
                        <p className="text-[10px] text-muted/80 font-mono-num truncate">
                          {phone}
                        </p>
                      )}
                    </div>
                  </div>

                  <div className="flex flex-col items-end gap-1 shrink-0">
                    <Badge tone={isAtivo ? 'success' : 'danger'}>
                      {isAtivo ? 'Ativo' : 'Inativo'}
                    </Badge>
                    <Badge tone={member.perfil === 'admin' ? 'purple' : 'neutral'}>
                      {getRoleLabel(member.perfil)}
                    </Badge>
                  </div>
                </div>

                {/* Compact performance summary from vw_pedidos_completos */}
                <div className="px-2.5 py-1.5 rounded-lg bg-surface-2/70 border border-border/70 flex items-center justify-between gap-2 text-[11px]">
                  {subTab === 'vendedores' ? (
                    <>
                      <span className="text-muted font-medium truncate">
                        {sStat?.delivered || 0} entregue(s) · {sStat?.active || 0} ativo(s)
                      </span>
                      <span className="font-mono-num font-bold text-emerald-600 dark:text-emerald-400 shrink-0">
                        {formatBRL(sStat?.total || 0)}
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="text-muted font-medium truncate">
                        Entregas concluídas
                      </span>
                      <span className="font-mono-num font-bold text-ink shrink-0">
                        {dStat?.delivered || 0} · {dStat?.active || 0} em andamento
                      </span>
                    </>
                  )}
                </div>

                {/* Link individual do membro (/pedido?v=<slug>) */}
                {(() => {
                  const memberOrderLink = buildMemberOrderChatUrl(member);
                  const isCopied = copiedLinkKey === member.id;
                  return (
                    <div className="px-2.5 py-1.5 rounded-lg bg-surface-2/60 border border-border/70 flex items-center justify-between gap-2">
                      <span
                        className="text-[10px] font-mono text-muted truncate min-w-0"
                        title={memberOrderLink}
                      >
                        {memberOrderLink}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void handleCopyOrderLink(
                            member.id,
                            memberOrderLink,
                            member.nome || 'membro'
                          )
                        }
                        className="h-7 px-2 rounded-md border border-border bg-surface hover:bg-surface-2 text-[10px] font-bold text-ink inline-flex items-center gap-1 shrink-0 cursor-pointer transition-colors"
                      >
                        {isCopied ? (
                          <>
                            <Check className="w-3 h-3 text-emerald-600" />
                            Copiado
                          </>
                        ) : (
                          <>
                            <Copy className="w-3 h-3 text-primary" />
                            Copiar link
                          </>
                        )}
                      </button>
                    </div>
                  );
                })()}

                {/* Quick Actions */}
                <div className={`grid gap-2 ${subTab === 'vendedores' && onViewMemberPerformance ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2'}`}>
                  <Button
                    type="button"
                    variant="secondary"
                    size="sm"
                    onClick={() => handleOpenSettings(member)}
                    leftIcon={<Settings2 className="w-3.5 h-3.5 text-primary shrink-0" />}
                    className="h-9 text-xs whitespace-nowrap"
                  >
                    Ajustes &amp; Permissões
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => handleOpenOrders(member)}
                    leftIcon={<ClipboardList className="w-3.5 h-3.5 shrink-0" />}
                    className="h-9 text-xs whitespace-nowrap"
                  >
                    Ver Pedidos
                  </Button>
                </div>
              </GemaCard>
            );
          })}
        </div>
      )}

      <TeamMemberPermissionsModal
        open={Boolean(selectedMember)}
        member={selectedMember}
        onClose={() => setSelectedMember(null)}
        onSaved={(updated) => {
          setMembers((prev) =>
            prev.map((m) => (m.id === updated.id ? updated : m))
          );
          onTeamChanged?.();
          void loadData();
        }}
      />

      <ModalShell
        open={teamAdminModalOpen}
        onClose={() => setTeamAdminModalOpen(false)}
        title="Cadastro de Equipe & Auditoria"
        subtitle="Adicione novos vendedores, entregadores ou administradores"
        icon={<UserPlus className="w-5 h-5" />}
        headerTone="gradient"
        maxWidth="2xl"
      >
        <div className="p-4">
          <TeamManagementPanel
            currentUser={currentUser}
            active={teamAdminModalOpen}
            onConfigChanged={() => {
              onTeamChanged?.();
              void loadData();
            }}
          />
        </div>
      </ModalShell>
    </div>
  );
};
