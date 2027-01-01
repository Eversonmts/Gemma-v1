import React, { useEffect, useState } from 'react';
import { Eye, Save, Shield, User } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { EQUIPE_PROFILE_COLUMNS } from '../lib/authProfile';
import {
  ExtendedMemberMeta,
  readExtendedMemberMeta,
  writeExtendedMemberMeta,
} from '../lib/permissions';
import {
  isSafeMediaUrl,
  readSellerHeaderOverride,
  slugifySellerName,
  writeSellerHeaderOverride,
} from '../lib/publicChatApi';
import { TeamRole, UsuarioEquipe } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

export { readExtendedMemberMeta, writeExtendedMemberMeta };
export type { ExtendedMemberMeta };

type ModalSubTab = 'dados' | 'permissoes' | 'escopo';

interface SwitchRowProps {
  label: string;
  description?: string;
  checked: boolean;
  onChange: (next: boolean) => void;
  disabled?: boolean;
}

const SwitchRow: React.FC<SwitchRowProps> = ({
  label,
  description,
  checked,
  onChange,
  disabled = false,
}) => (
  <button
    type="button"
    role="switch"
    aria-checked={checked}
    disabled={disabled}
    onClick={() => onChange(!checked)}
    className={`w-full px-3 py-2.5 rounded-xl border text-left flex items-center justify-between gap-3 transition-colors cursor-pointer disabled:opacity-50 ${
      checked
        ? 'bg-primary-soft/60 border-primary/40'
        : 'bg-surface-2/60 border-border hover:border-primary/30'
    }`}
  >
    <div className="min-w-0 flex-1">
      <span className="block text-xs font-bold text-ink leading-snug">
        {label}
      </span>
      {description && (
        <span className="block text-[11px] text-muted leading-snug mt-0.5">
          {description}
        </span>
      )}
    </div>
    <span
      aria-hidden="true"
      className={`relative inline-flex h-6 w-11 shrink-0 rounded-full border transition-colors ${
        checked ? 'bg-primary border-primary' : 'bg-surface border-border'
      }`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 rounded-full bg-white shadow-sm transform transition-transform mt-[1px] ${
          checked ? 'translate-x-5' : 'translate-x-[1px]'
        }`}
      />
    </span>
  </button>
);

interface TeamMemberPermissionsModalProps {
  open: boolean;
  member: UsuarioEquipe | null;
  onClose: () => void;
  onSaved: (updated: UsuarioEquipe) => void;
}

interface PermFormState {
  ver_dashboard: boolean;
  ver_custo_produto: boolean;
  ver_lucro: boolean;
  ver_financeiro: boolean;
  gerenciar_produtos: boolean;
  gerenciar_estoque: boolean;
  gerenciar_clientes: boolean;
  gerenciar_pedidos: boolean;
  alterar_status_pedido: boolean;
  excluir_pedido_finalizado: boolean;
  aplicar_desconto: boolean;
  acessar_configuracoes: boolean;
  gerenciar_configuracoes: boolean;
  gerenciar_equipe: boolean;
}

const ROLE_OPTIONS: Array<{ value: TeamRole; label: string; hint: string }> = [
  { value: 'vendedor', label: 'Vendedor', hint: 'Atendimento e criação de pedidos' },
  { value: 'entregador', label: 'Entregador', hint: 'Rota e conclusão de entregas' },
  { value: 'admin', label: 'Gestor', hint: 'Acesso administrativo completo' },
];

export const TeamMemberPermissionsModal: React.FC<TeamMemberPermissionsModalProps> = ({
  open,
  member,
  onClose,
  onSaved,
}) => {
  const [subTab, setSubTab] = useState<ModalSubTab>('dados');
  const [saving, setSaving] = useState(false);

  // Dados & Acesso
  const [nome, setNome] = useState('');
  const [email, setEmail] = useState('');
  const [telefone, setTelefone] = useState('');
  const [perfil, setPerfil] = useState<TeamRole>('vendedor');
  const [ativo, setAtivo] = useState(true);
  const [quickHeaderNome, setQuickHeaderNome] = useState('');
  const [quickHeaderTitulo, setQuickHeaderTitulo] = useState('Atendimento Oficial');
  const [quickHeaderAvatar, setQuickHeaderAvatar] = useState('');

  // Permissões (all Etapa 2 switches)
  const [perms, setPerms] = useState<PermFormState>({
    ver_dashboard: true,
    ver_custo_produto: false,
    ver_lucro: false,
    ver_financeiro: false,
    gerenciar_produtos: true,
    gerenciar_estoque: false,
    gerenciar_clientes: true,
    gerenciar_pedidos: true,
    alterar_status_pedido: false,
    excluir_pedido_finalizado: false,
    aplicar_desconto: false,
    acessar_configuracoes: false,
    gerenciar_configuracoes: false,
    gerenciar_equipe: false,
  });

  // Escopo de Visão (apenas_proprios_pedidos)
  const [apenasPropriosPedidos, setApenasPropriosPedidos] = useState(true);

  useEffect(() => {
    if (!open || !member) return;
    setSubTab('dados');
    setNome(member.nome || '');
    setEmail(member.email || '');
    const role: TeamRole =
      member.perfil === 'admin' || member.perfil === 'entregador'
        ? member.perfil
        : 'vendedor';
    setPerfil(role);
    setAtivo(member.ativo !== false);

    const ext = readExtendedMemberMeta(member.id);
    const rawMember = member as unknown as Record<string, unknown>;
    setTelefone(String(rawMember.telefone ?? ext.telefone ?? ''));
    const sellerSlugKey = String(
      rawMember.slug_loja || rawMember.slug || slugifySellerName(member.nome || '') || ''
    );
    const headerOverride = readSellerHeaderOverride([member.id, sellerSlugKey]);
    setQuickHeaderNome(headerOverride.nome_exibicao || member.nome || '');
    setQuickHeaderTitulo(headerOverride.titulo_atendimento || 'Atendimento Oficial');
    setQuickHeaderAvatar(headerOverride.avatar_url || '');

    const isAdminRole = role === 'admin';
    const pickBool = (
      dbKeys: string[],
      extKeys: (keyof ExtendedMemberMeta)[],
      fallback: boolean
    ): boolean => {
      for (const k of dbKeys) {
        if (typeof rawMember[k] === 'boolean') return rawMember[k] as boolean;
      }
      for (const ek of extKeys) {
        if (typeof ext[ek] === 'boolean') return ext[ek] as boolean;
      }
      return fallback;
    };

    setPerms({
      ver_dashboard: Boolean(member.ver_dashboard),
      ver_custo_produto: pickBool(
        ['ver_custo_produto', 'ver_custo'],
        ['ver_custo_produto', 'ver_custo'],
        isAdminRole
      ),
      ver_lucro: pickBool(['ver_lucro'], ['ver_lucro'], isAdminRole),
      ver_financeiro: Boolean(member.ver_financeiro),
      gerenciar_produtos: pickBool(
        ['gerenciar_produtos'],
        ['gerenciar_produtos'],
        Boolean(member.ver_produtos)
      ),
      gerenciar_estoque: Boolean(member.editar_produtos_estoque),
      gerenciar_clientes: pickBool(
        ['gerenciar_clientes'],
        ['gerenciar_clientes'],
        Boolean(member.cadastrar_clientes || member.editar_clientes)
      ),
      gerenciar_pedidos: pickBool(
        ['gerenciar_pedidos'],
        ['gerenciar_pedidos'],
        Boolean(member.criar_pedidos || member.editar_pedidos)
      ),
      alterar_status_pedido: pickBool(
        ['alterar_status_pedido'],
        ['alterar_status_pedido'],
        Boolean(member.mudar_status_entrega)
      ),
      excluir_pedido_finalizado: pickBool(
        ['excluir_pedido_finalizado', 'excluir_pedido'],
        ['excluir_pedido_finalizado'],
        Boolean(member.excluir_pedidos)
      ),
      aplicar_desconto: pickBool(
        ['aplicar_desconto'],
        ['aplicar_desconto'],
        isAdminRole
      ),
      acessar_configuracoes: pickBool(
        ['acessar_configuracoes'],
        ['acessar_configuracoes'],
        isAdminRole
      ),
      gerenciar_configuracoes: pickBool(
        ['gerenciar_configuracoes'],
        ['gerenciar_configuracoes'],
        isAdminRole
      ),
      gerenciar_equipe: Boolean(member.gerenciar_equipe ?? isAdminRole),
    });

    setApenasPropriosPedidos(
      pickBool(
        ['apenas_proprios_pedidos'],
        ['apenas_proprios_pedidos'],
        role === 'vendedor' ? true : !member.ver_todos_clientes
      )
    );
  }, [open, member]);

  const handleRoleChange = (nextRole: TeamRole) => {
    setPerfil(nextRole);
    if (nextRole === 'vendedor') {
      setApenasPropriosPedidos(true);
    } else if (nextRole === 'admin') {
      setApenasPropriosPedidos(false);
    }
  };

  const togglePerm = (key: keyof PermFormState, value: boolean) => {
    setPerms((prev) => ({ ...prev, [key]: value }));
  };

  const handleSave = async () => {
    if (!member) return;
    const cleanNome = nome.trim();
    const cleanEmail = email.trim().toLowerCase();
    const cleanTelefone = telefone.trim();

    if (cleanNome.length < 2) {
      toast.error('Informe um nome válido (mínimo 2 caracteres).');
      setSubTab('dados');
      return;
    }
    if (!cleanEmail || !cleanEmail.includes('@')) {
      toast.error('Informe um e-mail válido.');
      setSubTab('dados');
      return;
    }
    const cleanQuickAvatar = quickHeaderAvatar.trim();
    if (cleanQuickAvatar && !isSafeMediaUrl(cleanQuickAvatar)) {
      toast.error('Use uma URL de foto válida começando com https://, http:// ou /');
      setSubTab('dados');
      return;
    }

    setSaving(true);
    try {
      // 1. Confirmed core columns in public.usuarios_equipe
      const corePayload: Record<string, unknown> = {
        nome: cleanNome,
        email: cleanEmail,
        perfil,
        ativo,
        ver_dashboard: perms.ver_dashboard,
        ver_financeiro: perms.ver_financeiro,
        ver_todos_clientes: !apenasPropriosPedidos,
        cadastrar_clientes: perms.gerenciar_clientes,
        editar_clientes: perms.gerenciar_clientes,
        criar_pedidos: perms.gerenciar_pedidos,
        editar_pedidos: perms.gerenciar_pedidos,
        excluir_pedidos: perms.excluir_pedido_finalizado,
        mudar_status_entrega: perms.alterar_status_pedido,
        ver_produtos: perms.gerenciar_produtos,
        editar_produtos_estoque: perms.gerenciar_estoque,
        gerenciar_equipe: perms.gerenciar_equipe,
      };

      const { data: coreData, error: coreError } = await supabase
        .from('usuarios_equipe')
        .update(corePayload)
        .eq('id', member.id)
        .select(EQUIPE_PROFILE_COLUMNS)
        .limit(1)
        .maybeSingle();

      if (coreError || !coreData) {
        const msg =
          coreError?.message ||
          'Não foi possível salvar os dados do membro no banco.';
        toast.error(msg);
        return;
      }

      const rawMemberObj = member as unknown as Record<string, unknown>;
      const sellerSlugKey = String(
        rawMemberObj.slug_loja ||
          rawMemberObj.slug ||
          slugifySellerName(cleanNome) ||
          ''
      );
      writeSellerHeaderOverride(
        [member.id, sellerSlugKey],
        {
          nome_exibicao: quickHeaderNome.trim() || cleanNome,
          titulo_atendimento: quickHeaderTitulo.trim() || 'Atendimento Oficial',
          avatar_url: cleanQuickAvatar || null,
        }
      );

      // 2. All Etapa 2 extended permission columns in public.usuarios_equipe
      const extendedPayload: Record<string, unknown> = {
        telefone: cleanTelefone || null,
        apenas_proprios_pedidos: apenasPropriosPedidos,
        excluir_pedido_finalizado: perms.excluir_pedido_finalizado,
        ver_custo_produto: perms.ver_custo_produto,
        ver_lucro: perms.ver_lucro,
        gerenciar_produtos: perms.gerenciar_produtos,
        gerenciar_clientes: perms.gerenciar_clientes,
        gerenciar_pedidos: perms.gerenciar_pedidos,
        alterar_status_pedido: perms.alterar_status_pedido,
        acessar_configuracoes: perms.acessar_configuracoes,
        gerenciar_configuracoes: perms.gerenciar_configuracoes,
        aplicar_desconto: perms.aplicar_desconto,
      };

      const { error: extError } = await supabase
        .from('usuarios_equipe')
        .update(extendedPayload)
        .eq('id', member.id);

      const savedDbFields: Record<string, unknown> = {};
      if (!extError) {
        Object.assign(savedDbFields, extendedPayload);
      } else {
        // Fallback: persist every extended column that exists individually in public.usuarios_equipe
        for (const [col, val] of Object.entries(extendedPayload)) {
          try {
            const { error: singleErr } = await supabase
              .from('usuarios_equipe')
              .update({ [col]: val })
              .eq('id', member.id);
            if (!singleErr) {
              savedDbFields[col] = val;
            }
          } catch {
            // Skip absent column gracefully
          }
        }
      }

      // Always mirror extended metadata locally for immediate UI consistency
      writeExtendedMemberMeta(member.id, {
        telefone: cleanTelefone,
        apenas_proprios_pedidos: apenasPropriosPedidos,
        ver_custo: perms.ver_custo_produto,
        ver_custo_produto: perms.ver_custo_produto,
        ver_lucro: perms.ver_lucro,
        gerenciar_produtos: perms.gerenciar_produtos,
        gerenciar_clientes: perms.gerenciar_clientes,
        gerenciar_pedidos: perms.gerenciar_pedidos,
        alterar_status_pedido: perms.alterar_status_pedido,
        excluir_pedido_finalizado: perms.excluir_pedido_finalizado,
        aplicar_desconto: perms.aplicar_desconto,
        acessar_configuracoes: perms.acessar_configuracoes,
        gerenciar_configuracoes: perms.gerenciar_configuracoes,
      });

      const mergedUpdated = {
        ...(coreData as unknown as UsuarioEquipe),
        ...extendedPayload,
        ...savedDbFields,
      } as UsuarioEquipe;

      toast.success(`Ajustes e permissões de ${cleanNome} salvos com sucesso!`);
      onSaved(mergedUpdated);
      onClose();
    } catch (err: any) {
      toast.error(err?.message || 'Erro inesperado ao salvar ajustes da equipe.');
    } finally {
      setSaving(false);
    }
  };

  if (!member) return null;

  const SUB_TABS: Array<{
    key: ModalSubTab;
    label: string;
    icon: React.ReactNode;
  }> = [
    {
      key: 'dados',
      label: 'Dados & Acesso',
      icon: <User className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      key: 'permissoes',
      label: 'Permissões',
      icon: <Shield className="w-3.5 h-3.5 shrink-0" />,
    },
    {
      key: 'escopo',
      label: 'Escopo de Visão',
      icon: <Eye className="w-3.5 h-3.5 shrink-0" />,
    },
  ];

  const PERMISSION_ITEMS: Array<{
    key: keyof PermFormState;
    label: string;
    description: string;
  }> = [
    {
      key: 'ver_dashboard',
      label: 'Ver Dashboard',
      description: 'Acessar o painel inicial e indicadores.',
    },
    {
      key: 'ver_custo_produto',
      label: 'Ver Custo do Produto',
      description: 'Visualizar preço de custo dos produtos e pedidos.',
    },
    {
      key: 'ver_lucro',
      label: 'Ver Lucro',
      description: 'Visualizar margem e lucro líquido estimado.',
    },
    {
      key: 'ver_financeiro',
      label: 'Ver Financeiro',
      description: 'Acessar caixa, extrato, fiado e comissões.',
    },
    {
      key: 'gerenciar_produtos',
      label: 'Gerenciar Produtos',
      description: 'Visualizar e editar catálogo de produtos.',
    },
    {
      key: 'gerenciar_estoque',
      label: 'Gerenciar Estoque',
      description: 'Ajustar saldo de estoque e kits.',
    },
    {
      key: 'gerenciar_clientes',
      label: 'Gerenciar Clientes',
      description: 'Cadastrar e editar dados de clientes.',
    },
    {
      key: 'gerenciar_pedidos',
      label: 'Gerenciar Pedidos',
      description: 'Criar e editar pedidos na fila.',
    },
    {
      key: 'alterar_status_pedido',
      label: 'Alterar Status do Pedido',
      description: 'Mover entre Pendente, Em Rota, Próxima e Entregue.',
    },
    {
      key: 'excluir_pedido_finalizado',
      label: 'Excluir Pedido Finalizado',
      description: 'Permitir cancelar venda ou excluir pedidos finalizados.',
    },
    {
      key: 'aplicar_desconto',
      label: 'Aplicar Desconto',
      description: 'Conceder descontos ao lançar ou editar pedidos.',
    },
    {
      key: 'acessar_configuracoes',
      label: 'Acessar Configurações',
      description: 'Visualizar configurações da loja, IA, WhatsApp e taxas.',
    },
    {
      key: 'gerenciar_configuracoes',
      label: 'Gerenciar Configurações',
      description: 'Editar e salvar parâmetros gerais da loja e mensagens.',
    },
    {
      key: 'gerenciar_equipe',
      label: 'Gerenciar Equipe',
      description: 'Editar membros, cargos e permissões de acesso.',
    },
  ];

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title={member.nome || 'Membro da Equipe'}
      subtitle="Ajustes cadastrais, permissões e escopo de pedidos"
      icon={<Shield className="w-5 h-5" />}
      headerTone="gradient"
      maxWidth="lg"
      footer={
        <div className="flex items-center justify-end gap-2">
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={onClose}
            disabled={saving}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            variant="gradient"
            size="sm"
            loading={saving}
            leftIcon={<Save className="w-4 h-4" />}
            onClick={() => void handleSave()}
          >
            Salvar Alterações
          </Button>
        </div>
      }
    >
      <div className="p-4 space-y-4">
        {/* Sub-tabs */}
        <div
          role="tablist"
          aria-label="Seções de gestão do membro"
          className="flex items-center gap-1 p-1 rounded-xl bg-surface-2 border border-border overflow-x-auto whitespace-nowrap no-scrollbar"
        >
          {SUB_TABS.map((t) => {
            const active = subTab === t.key;
            return (
              <button
                key={t.key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setSubTab(t.key)}
                className={`min-h-[34px] px-3 rounded-lg text-xs font-bold inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 sm:flex-1 cursor-pointer transition-all ${
                  active
                    ? 'gema-gradient text-white shadow-xs'
                    : 'text-muted hover:text-ink'
                }`}
              >
                {t.icon}
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Sub-tab 1: Dados & Acesso */}
        {subTab === 'dados' && (
          <div className="space-y-3">
            <div className="space-y-1">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                Nome Completo
              </label>
              <input
                type="text"
                value={nome}
                onChange={(e) => setNome(e.target.value)}
                placeholder="Nome do colaborador"
                className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  E-mail
                </label>
                <input
                  type="email"
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  placeholder="email@exemplo.com"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1">
                <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                  Telefone / WhatsApp
                </label>
                <input
                  type="tel"
                  inputMode="tel"
                  value={telefone}
                  onChange={(e) => setTelefone(e.target.value)}
                  placeholder="(41) 99999-9999"
                  className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-sm text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="p-3 rounded-xl bg-surface-2/70 border border-border space-y-2.5">
              <div>
                <p className="text-[11px] font-bold uppercase tracking-wider text-primary">
                  Cabeçalho no Link de Pedidos Rápidos
                </p>
                <p className="text-[11px] text-muted">
                  Personaliza foto, título e nome exibidos no topo quando o cliente abre o link deste atendente.
                </p>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                    Nome exibido
                  </label>
                  <input
                    type="text"
                    value={quickHeaderNome}
                    onChange={(e) => setQuickHeaderNome(e.target.value)}
                    placeholder="Nome do vendedor/atendente"
                    className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1">
                  <label className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                    Título (ex.: Atendimento Oficial)
                  </label>
                  <input
                    type="text"
                    value={quickHeaderTitulo}
                    onChange={(e) => setQuickHeaderTitulo(e.target.value)}
                    placeholder="Atendimento Oficial"
                    className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                  />
                </div>
              </div>
              <div className="space-y-1">
                <label className="block text-[10px] font-bold uppercase tracking-wider text-muted">
                  URL da Foto / Avatar (opcional)
                </label>
                <input
                  type="text"
                  value={quickHeaderAvatar}
                  onChange={(e) => setQuickHeaderAvatar(e.target.value)}
                  placeholder="https://... (ou caminho relativo /...)"
                  className="w-full h-9 px-3 rounded-xl bg-surface border border-border text-xs text-ink outline-none focus:border-primary"
                />
              </div>
            </div>

            <div className="space-y-1.5">
              <label className="block text-[11px] font-bold uppercase tracking-wider text-muted">
                Cargo
              </label>
              <div className="grid grid-cols-3 gap-2">
                {ROLE_OPTIONS.map((opt) => {
                  const selected = perfil === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => handleRoleChange(opt.value)}
                      className={`p-2.5 rounded-xl border text-left transition-all cursor-pointer ${
                        selected
                          ? 'gema-gradient text-white border-transparent shadow-xs'
                          : 'bg-surface-2 border-border text-ink hover:border-primary/40'
                      }`}
                    >
                      <span className="block text-xs font-bold leading-tight">
                        {opt.label}
                      </span>
                      <span
                        className={`block text-[10px] mt-0.5 leading-tight ${
                          selected ? 'text-white/80' : 'text-muted'
                        }`}
                      >
                        {opt.hint}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <SwitchRow
              label={ativo ? 'Status: Ativo' : 'Status: Inativo'}
              description={
                ativo
                  ? 'Este membro pode acessar o aplicativo normalmente.'
                  : 'Acesso bloqueado até que seja reativado.'
              }
              checked={ativo}
              onChange={setAtivo}
            />
          </div>
        )}

        {/* Sub-tab 2: Permissões */}
        {subTab === 'permissoes' && (
          <div className="space-y-2">
            {PERMISSION_ITEMS.map((item) => (
              <SwitchRow
                key={item.key}
                label={item.label}
                description={item.description}
                checked={perms[item.key]}
                onChange={(val) => togglePerm(item.key, val)}
              />
            ))}
          </div>
        )}

        {/* Sub-tab 3: Escopo de Visão */}
        {subTab === 'escopo' && (
          <div className="space-y-3">
            <SwitchRow
              label="Exibir apenas os pedidos vinculados a este vendedor"
              description={
                apenasPropriosPedidos
                  ? 'Ativado (apenas_proprios_pedidos): visualiza somente os pedidos vinculados ao próprio usuário.'
                  : 'Desativado: pode visualizar todos os pedidos da empresa conforme suas permissões.'
              }
              checked={apenasPropriosPedidos}
              onChange={setApenasPropriosPedidos}
            />

            <div className="p-3 rounded-xl bg-surface-2 border border-border text-xs text-muted leading-relaxed">
              {perfil === 'vendedor' ? (
                <span>
                  Recomendado manter <strong className="text-ink">ativado</strong> para
                  vendedores, garantindo isolamento dos pedidos e comissões de cada
                  membro.
                </span>
              ) : perfil === 'entregador' ? (
                <span>
                  Entregadores visualizam apenas as entregas atribuídas ao seu perfil na
                  fila de pedidos.
                </span>
              ) : (
                <span>
                  Gestores normalmente visualizam todos os pedidos da operação com este
                  controle desativado.
                </span>
              )}
            </div>
          </div>
        )}
      </div>
    </ModalShell>
  );
};
