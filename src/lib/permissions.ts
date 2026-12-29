import { UsuarioEquipe } from '../types/gema';
import { getEmpresaCacheScope } from './empresaTenant';

const EXTENDED_META_STORAGE_KEY = 'gema_equipe_extended_meta_v2';

function getScopedExtendedMetaKey(): string {
  return `${EXTENDED_META_STORAGE_KEY}:${getEmpresaCacheScope()}`;
}

export interface ExtendedMemberMeta {
  telefone?: string;
  apenas_proprios_pedidos?: boolean;
  ver_custo?: boolean;
  ver_custo_produto?: boolean;
  ver_lucro?: boolean;
  aplicar_desconto?: boolean;
  acessar_configuracoes?: boolean;
  gerenciar_configuracoes?: boolean;
  excluir_pedido_finalizado?: boolean;
  gerenciar_produtos?: boolean;
  gerenciar_clientes?: boolean;
  gerenciar_pedidos?: boolean;
  alterar_status_pedido?: boolean;
}

export function readExtendedMemberMeta(memberId: string): ExtendedMemberMeta {
  if (typeof window === 'undefined' || !memberId) return {};
  try {
    const raw = window.localStorage.getItem(getScopedExtendedMetaKey());
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, ExtendedMemberMeta>;
    return parsed?.[memberId] || {};
  } catch {
    return {};
  }
}

export function writeExtendedMemberMeta(
  memberId: string,
  meta: ExtendedMemberMeta
): void {
  if (typeof window === 'undefined' || !memberId) return;
  try {
    const key = getScopedExtendedMetaKey();
    const raw = window.localStorage.getItem(key);
    const parsed = raw ? (JSON.parse(raw) as Record<string, ExtendedMemberMeta>) : {};
    parsed[memberId] = { ...(parsed[memberId] || {}), ...meta };
    window.localStorage.setItem(key, JSON.stringify(parsed));
  } catch {
    // ignore storage quota errors
  }
}

function resolveBool(
  user: UsuarioEquipe | null | undefined,
  dbKeys: string[],
  metaKeys: (keyof ExtendedMemberMeta)[],
  fallback: boolean
): boolean {
  if (!user) return false;
  const raw = user as unknown as Record<string, unknown>;
  for (const k of dbKeys) {
    if (typeof raw[k] === 'boolean') return raw[k] as boolean;
  }
  const meta = readExtendedMemberMeta(user.id);
  for (const mk of metaKeys) {
    if (typeof meta[mk] === 'boolean') return meta[mk] as boolean;
  }
  return fallback;
}

export function isAdminUser(user?: UsuarioEquipe | null): boolean {
  return user?.perfil === 'admin';
}

export function isSuperAdminUser(user?: UsuarioEquipe | null): boolean {
  if (!user || user.ativo !== true) return false;
  return user.is_super_admin === true;
}

export function isSellerIsolated(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  const raw = user as unknown as Record<string, unknown>;
  const meta = readExtendedMemberMeta(user.id);
  if (typeof raw.apenas_proprios_pedidos === 'boolean') {
    if (raw.apenas_proprios_pedidos) return true;
    return user.perfil !== 'admin';
  }
  if (typeof meta.apenas_proprios_pedidos === 'boolean') {
    if (meta.apenas_proprios_pedidos) return true;
    return user.perfil !== 'admin';
  }
  if (user.perfil === 'admin') return false;
  if (user.perfil === 'entregador') return false;
  return true;
}

export function canDeleteOrCancelFinalizedOrder(
  user?: UsuarioEquipe | null
): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') return true;
  if (user.perfil === 'entregador') return false;
  return (
    Boolean(user.excluir_pedidos) ||
    resolveBool(
      user,
      ['excluir_pedido', 'excluir_pedido_finalizado'],
      ['excluir_pedido_finalizado'],
      false
    )
  );
}

export function canViewProductCost(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') {
    return resolveBool(
      user,
      ['ver_custo_produto', 'ver_custo'],
      ['ver_custo_produto', 'ver_custo'],
      true
    );
  }
  return resolveBool(
    user,
    ['ver_custo_produto', 'ver_custo'],
    ['ver_custo_produto', 'ver_custo'],
    false
  );
}

export function canViewProfit(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') {
    return resolveBool(user, ['ver_lucro'], ['ver_lucro'], true);
  }
  return resolveBool(user, ['ver_lucro'], ['ver_lucro'], false);
}

export function canViewFinance(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') {
    return user.ver_financeiro !== false;
  }
  return user.ver_financeiro === true;
}

export function canManageTeam(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') {
    return user.gerenciar_equipe !== false;
  }
  return user.gerenciar_equipe === true;
}

export function canAccessSettings(user?: UsuarioEquipe | null): boolean {
  if (!user) return false;
  if (user.perfil === 'admin') {
    return resolveBool(
      user,
      ['acessar_configuracoes', 'gerenciar_configuracoes'],
      ['acessar_configuracoes', 'gerenciar_configuracoes'],
      true
    );
  }
  return resolveBool(
    user,
    ['acessar_configuracoes', 'gerenciar_configuracoes'],
    ['acessar_configuracoes', 'gerenciar_configuracoes'],
    false
  );
}
