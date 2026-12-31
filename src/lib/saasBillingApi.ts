import { ensureFreshSession, supabase } from './supabase';

export type SaasPeriodicidade = 'mensal' | 'trimestral' | 'semestral' | 'anual';

export type SaasAssinaturaStatus =
  | 'trial'
  | 'ativa'
  | 'pendente'
  | 'atrasada'
  | 'cancelada'
  | 'bloqueada';

export type SaasFaturaStatus =
  | 'pendente'
  | 'aguardando_aprovacao'
  | 'paga'
  | 'rejeitada'
  | 'cancelada'
  | 'em_aberto'
  | 'atrasada';

export type SaasGatewayProvider =
  | 'nenhum'
  | 'mercadopago'
  | 'asaas'
  | 'infinitepay'
  | 'stripe';

export type SaasGatewayAmbiente = 'sandbox' | 'producao';

export interface SaasPlano {
  id: string;
  nome: string;
  slug: string;
  descricao: string | null;
  valor: number;
  periodicidade: SaasPeriodicidade;
  trial_dias: number;
  limite_produtos: number | null;
  limite_usuarios: number | null;
  limite_pedidos_mes: number | null;
  recursos: string[];
  gateway_price_id: string | null;
  ordem: number;
  destaque: boolean;
  ativo: boolean;
  created_at?: string;
  updated_at?: string;
}

export interface SaasGatewayConfig {
  id: string;
  pix_manual_ativo: boolean;
  pix_tipo_chave: 'cpf' | 'cnpj' | 'email' | 'telefone' | 'aleatoria';
  pix_chave: string | null;
  pix_titular: string | null;
  pix_banco: string | null;
  pix_instrucoes: string | null;
  pix_exigir_comprovante: boolean;
  mp_ativo: boolean;
  mp_public_key: string | null;
  mp_ambiente: SaasGatewayAmbiente;
  gateway_auto_provedor: SaasGatewayProvider;
  gateway_auto_ativo: boolean;
  gateway_auto_ambiente: SaasGatewayAmbiente;
  whatsapp_suporte_ativo: boolean;
  whatsapp_suporte_numero: string | null;
  whatsapp_suporte_mensagem: string | null;
  updated_at?: string;
}

export interface SaasAssinatura {
  id: string;
  empresa_id: string;
  plano_id: string | null;
  status: SaasAssinaturaStatus;
  data_inicio: string | null;
  trial_fim: string | null;
  data_vencimento: string | null;
  cancelada_em: string | null;
  observacao_admin: string | null;
  created_at?: string;
  updated_at?: string;
  plano?: SaasPlano | null;
  empresa_nome?: string | null;
  empresa_slug?: string | null;
}

export interface SaasFaturaCompleta {
  id: string;
  empresa_id: string;
  assinatura_id?: string | null;
  plano_id?: string | null;
  competencia?: string | null;
  valor: number;
  valor_contratado?: number | null;
  desconto?: number | null;
  ajuste?: number | null;
  valor_recebido?: number | null;
  data_vencimento?: string | null;
  data_pagamento?: string | null;
  forma_pagamento?: string | null;
  gateway_provedor?: string | null;
  gateway_cobranca_id?: string | null;
  gateway_status?: string | null;
  checkout_url?: string | null;
  pix_copia_cola?: string | null;
  pix_qr_code_base64?: string | null;
  comprovante_url?: string | null;
  comprovante_enviado_em?: string | null;
  motivo_rejeicao?: string | null;
  aprovado_por?: string | null;
  aprovado_em?: string | null;
  status: SaasFaturaStatus | string;
  observacao?: string | null;
  criado_em?: string | null;
  atualizado_em?: string | null;
  empresa_nome?: string | null;
  empresa_slug?: string | null;
  plano_nome?: string | null;
}

export interface SaasGatewayTestResult {
  ok: boolean;
  provider: string;
  configured: boolean;
  missingSecrets: string[];
  ambiente?: string | null;
  message: string;
  httpStatus?: number | null;
  accountInfo?: string | null;
}

export const SAAS_PERIODICIDADE_LABELS: Record<SaasPeriodicidade, string> = {
  mensal: 'Mensal',
  trimestral: 'Trimestral',
  semestral: 'Semestral',
  anual: 'Anual',
};

export const SAAS_PERIODICIDADE_DAYS: Record<SaasPeriodicidade, number> = {
  mensal: 30,
  trimestral: 90,
  semestral: 180,
  anual: 365,
};

export const SAAS_PERIODICIDADE_SHORT: Record<SaasPeriodicidade, string> = {
  mensal: '/mês',
  trimestral: '/trimestre',
  semestral: '/semestre',
  anual: '/ano',
};

export const SAAS_AVAILABLE_FEATURES = [
  'Vitrine online pública',
  'Chat guiado / IA de atendimento',
  'Financeiro completo & fechamentos',
  'Múltiplos vendedores & comissões',
  'PWA personalizado da loja',
  'Remarketing CRM',
  'Domínio personalizado',
  'API & Integrações avançadas',
  'Suporte prioritário no WhatsApp',
] as const;

export const DEFAULT_GATEWAY_CONFIG: SaasGatewayConfig = {
  id: 'default',
  pix_manual_ativo: false,
  pix_tipo_chave: 'cnpj',
  pix_chave: '',
  pix_titular: '',
  pix_banco: '',
  pix_instrucoes: 'Após o pagamento via Pix, envie o comprovante para aprovação rápida.',
  pix_exigir_comprovante: true,
  mp_ativo: false,
  mp_public_key: '',
  mp_ambiente: 'sandbox',
  gateway_auto_provedor: 'nenhum',
  gateway_auto_ativo: false,
  gateway_auto_ambiente: 'sandbox',
  whatsapp_suporte_ativo: false,
  whatsapp_suporte_numero: '',
  whatsapp_suporte_mensagem:
    'Olá! Gostaria de ativar ou tirar dúvidas sobre o plano da minha loja.',
};

export function isSaasTableMissingError(err: any): boolean {
  const msg = String(err?.message || err || '').toLowerCase();
  const code = String(err?.code || '');
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    msg.includes('does not exist') ||
    msg.includes('could not find the table') ||
    msg.includes('schema cache')
  );
}

export function slugifyPlanName(raw: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);
}

export function getSubscriptionStatusMeta(status?: string | null): {
  label: string;
  badgeClass: string;
} {
  const norm = String(status || '').trim().toLowerCase();
  if (norm === 'ativa' || norm === 'ativo') {
    return {
      label: 'Ativa',
      badgeClass:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (norm === 'trial' || norm === 'teste' || norm === 'em_avaliacao') {
    return {
      label: 'Teste',
      badgeClass: 'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
    };
  }
  if (norm === 'pendente' || norm === 'aguardando_aprovacao') {
    return {
      label: 'Pendente',
      badgeClass:
        'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (norm === 'atrasada' || norm === 'inadimplente' || norm === 'vencida') {
    return {
      label: 'Atrasada',
      badgeClass:
        'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    };
  }
  if (norm === 'bloqueada' || norm === 'suspensa') {
    return {
      label: 'Bloqueada',
      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  if (norm === 'cancelada') {
    return {
      label: 'Cancelada',
      badgeClass:
        'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    };
  }
  return {
    label: status ? String(status) : 'Sem plano',
    badgeClass:
      'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-400/30',
  };
}

export function getInvoiceStatusMeta(status?: string | null): {
  label: string;
  badgeClass: string;
} {
  const norm = String(status || '').trim().toLowerCase();
  if (norm === 'paga' || norm === 'pago' || norm === 'approved') {
    return {
      label: 'Paga',
      badgeClass:
        'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30',
    };
  }
  if (norm === 'aguardando_aprovacao') {
    return {
      label: 'Aguardando aprovação',
      badgeClass:
        'bg-blue-500/15 text-blue-700 dark:text-blue-300 border-blue-500/30',
    };
  }
  if (norm === 'pendente' || norm === 'em_aberto') {
    return {
      label: 'Pendente',
      badgeClass:
        'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30',
    };
  }
  if (norm === 'rejeitada') {
    return {
      label: 'Rejeitada',
      badgeClass: 'bg-rose-500/15 text-rose-700 dark:text-rose-300 border-rose-500/30',
    };
  }
  if (norm === 'cancelada') {
    return {
      label: 'Cancelada',
      badgeClass:
        'bg-slate-500/15 text-slate-700 dark:text-slate-300 border-slate-500/30',
    };
  }
  if (norm === 'atrasada') {
    return {
      label: 'Atrasada',
      badgeClass:
        'bg-orange-500/15 text-orange-700 dark:text-orange-300 border-orange-500/30',
    };
  }
  return {
    label: status ? String(status) : '—',
    badgeClass:
      'bg-slate-500/10 text-slate-600 dark:text-slate-400 border-slate-400/30',
  };
}

export function addDaysToIsoDate(baseDate: string | null | undefined, days: number): string {
  const now = new Date();
  let start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (baseDate) {
    const parsed = new Date(baseDate.length === 10 ? `${baseDate}T00:00:00Z` : baseDate);
    if (!Number.isNaN(parsed.getTime()) && parsed.getTime() > start.getTime()) {
      start = new Date(
        Date.UTC(parsed.getUTCFullYear(), parsed.getUTCMonth(), parsed.getUTCDate())
      );
    }
  }
  start.setUTCDate(start.getUTCDate() + Math.max(0, Math.round(days)));
  return start.toISOString().slice(0, 10);
}

export function computeDaysLeft(dateIso?: string | null): number | null {
  if (!dateIso) return null;
  const parsed = new Date(dateIso.length === 10 ? `${dateIso}T00:00:00Z` : dateIso);
  if (Number.isNaN(parsed.getTime())) return null;
  const now = new Date();
  const todayUtc = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const targetUtc = Date.UTC(
    parsed.getUTCFullYear(),
    parsed.getUTCMonth(),
    parsed.getUTCDate()
  );
  return Math.ceil((targetUtc - todayUtc) / 86_400_000);
}

// ============================================================
// Gerador real de Pix Copia e Cola (EMVCo BR Code + CRC16-CCITT)
// ============================================================
function emvField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return `${id}${len}${value}`;
}

function crc16Ccitt(payload: string): string {
  let crc = 0xffff;
  for (let i = 0; i < payload.length; i++) {
    crc ^= payload.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function stripAccentsAscii(raw: string, maxLen: number): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9 .\-]/g, '')
    .trim()
    .slice(0, maxLen)
    .toUpperCase();
}

export function buildPixCopiaECola(params: {
  chave: string;
  titular?: string | null;
  cidade?: string | null;
  valor?: number | null;
  txid?: string | null;
}): string {
  const cleanKey = String(params.chave || '').trim();
  if (!cleanKey) return '';

  const merchantName = stripAccentsAscii(params.titular || 'RECEBEDOR', 25) || 'RECEBEDOR';
  const merchantCity = stripAccentsAscii(params.cidade || 'BRASIL', 15) || 'BRASIL';
  const txid =
    String(params.txid || '***')
      .replace(/[^a-zA-Z0-9]/g, '')
      .slice(0, 25) || '***';

  const merchantAccount =
    emvField('00', 'br.gov.bcb.pix') + emvField('01', cleanKey);

  let payload =
    emvField('00', '01') +
    emvField('01', '12') +
    emvField('26', merchantAccount) +
    emvField('52', '0000') +
    emvField('53', '986');

  if (typeof params.valor === 'number' && Number.isFinite(params.valor) && params.valor > 0) {
    payload += emvField('54', params.valor.toFixed(2));
  }

  payload +=
    emvField('58', 'BR') +
    emvField('59', merchantName) +
    emvField('60', merchantCity) +
    emvField('62', emvField('05', txid)) +
    '6304';

  return `${payload}${crc16Ccitt(payload)}`;
}

// ============================================================
// Normalizers
// ============================================================
function normalizePlanoRow(row: any): SaasPlano {
  const per = String(row.periodicidade || 'mensal').toLowerCase();
  const periodicidade: SaasPeriodicidade =
    per === 'trimestral' || per === 'semestral' || per === 'anual' ? per : 'mensal';
  const recursosRaw = Array.isArray(row.recursos)
    ? row.recursos
    : typeof row.recursos === 'string'
      ? (() => {
          try {
            const p = JSON.parse(row.recursos);
            return Array.isArray(p) ? p : [];
          } catch {
            return [];
          }
        })()
      : [];

  return {
    id: String(row.id),
    nome: String(row.nome || ''),
    slug: String(row.slug || ''),
    descricao: row.descricao ?? null,
    valor: Number(row.valor) || 0,
    periodicidade,
    trial_dias: Number(row.trial_dias) || 0,
    limite_produtos:
      row.limite_produtos === null || row.limite_produtos === undefined
        ? null
        : Number(row.limite_produtos),
    limite_usuarios:
      row.limite_usuarios === null || row.limite_usuarios === undefined
        ? null
        : Number(row.limite_usuarios),
    limite_pedidos_mes:
      row.limite_pedidos_mes === null || row.limite_pedidos_mes === undefined
        ? null
        : Number(row.limite_pedidos_mes),
    recursos: recursosRaw.map((item: any) => String(item)).filter(Boolean),
    gateway_price_id: row.gateway_price_id ?? null,
    ordem: Number(row.ordem) || 0,
    destaque: Boolean(row.destaque),
    ativo: row.ativo !== false,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}

function normalizeGatewayConfigRow(row: any): SaasGatewayConfig {
  const tipo = String(row?.pix_tipo_chave || 'cnpj').toLowerCase();
  const pixTipoChave: SaasGatewayConfig['pix_tipo_chave'] =
    tipo === 'cpf' || tipo === 'email' || tipo === 'telefone' || tipo === 'aleatoria'
      ? tipo
      : 'cnpj';
  const prov = String(row?.gateway_auto_provedor || 'nenhum').toLowerCase();
  const provedor: SaasGatewayProvider =
    prov === 'mercadopago' ||
    prov === 'asaas' ||
    prov === 'infinitepay' ||
    prov === 'stripe'
      ? prov
      : 'nenhum';

  return {
    id: String(row?.id || 'default'),
    pix_manual_ativo: Boolean(row?.pix_manual_ativo),
    pix_tipo_chave: pixTipoChave,
    pix_chave: row?.pix_chave ?? '',
    pix_titular: row?.pix_titular ?? '',
    pix_banco: row?.pix_banco ?? '',
    pix_instrucoes: row?.pix_instrucoes ?? DEFAULT_GATEWAY_CONFIG.pix_instrucoes,
    pix_exigir_comprovante: row?.pix_exigir_comprovante !== false,
    mp_ativo: Boolean(row?.mp_ativo),
    mp_public_key: row?.mp_public_key ?? '',
    mp_ambiente: row?.mp_ambiente === 'producao' ? 'producao' : 'sandbox',
    gateway_auto_provedor: provedor,
    gateway_auto_ativo: Boolean(row?.gateway_auto_ativo),
    gateway_auto_ambiente:
      row?.gateway_auto_ambiente === 'producao' ? 'producao' : 'sandbox',
    whatsapp_suporte_ativo: Boolean(row?.whatsapp_suporte_ativo),
    whatsapp_suporte_numero: row?.whatsapp_suporte_numero ?? '',
    whatsapp_suporte_mensagem:
      row?.whatsapp_suporte_mensagem ?? DEFAULT_GATEWAY_CONFIG.whatsapp_suporte_mensagem,
    updated_at: row?.updated_at,
  };
}

// ============================================================
// CRUD de Planos (saas_planos)
// ============================================================
export async function fetchSaasPlanos(options?: { onlyActive?: boolean }): Promise<{
  data: SaasPlano[];
  error: any | null;
  tableMissing: boolean;
}> {
  let query = supabase
    .from('saas_planos')
    .select('*')
    .order('ordem', { ascending: true })
    .order('valor', { ascending: true });

  if (options?.onlyActive) {
    query = query.eq('ativo', true);
  }

  const { data, error } = await query;
  if (error) {
    return {
      data: [],
      error,
      tableMissing: isSaasTableMissingError(error),
    };
  }
  return {
    data: ((data || []) as any[]).map(normalizePlanoRow),
    error: null,
    tableMissing: false,
  };
}

export async function saveSaasPlano(
  input: Omit<SaasPlano, 'id' | 'created_at' | 'updated_at'> & { id?: string }
): Promise<{ data: SaasPlano | null; error: any | null }> {
  const payload = {
    nome: input.nome.trim(),
    slug: slugifyPlanName(input.slug || input.nome),
    descricao: input.descricao?.trim() || null,
    valor: Math.max(0, Number(input.valor) || 0),
    periodicidade: input.periodicidade,
    trial_dias: Math.max(0, Math.round(Number(input.trial_dias) || 0)),
    limite_produtos:
      input.limite_produtos && input.limite_produtos > 0
        ? Math.round(input.limite_produtos)
        : null,
    limite_usuarios:
      input.limite_usuarios && input.limite_usuarios > 0
        ? Math.round(input.limite_usuarios)
        : null,
    limite_pedidos_mes:
      input.limite_pedidos_mes && input.limite_pedidos_mes > 0
        ? Math.round(input.limite_pedidos_mes)
        : null,
    recursos: Array.isArray(input.recursos) ? input.recursos : [],
    gateway_price_id: input.gateway_price_id?.trim() || null,
    ordem: Math.round(Number(input.ordem) || 0),
    destaque: Boolean(input.destaque),
    ativo: Boolean(input.ativo),
    updated_at: new Date().toISOString(),
  };

  const query = input.id
    ? supabase.from('saas_planos').update(payload).eq('id', input.id).select('*').single()
    : supabase.from('saas_planos').insert(payload).select('*').single();

  const { data, error } = await query;
  if (error || !data) return { data: null, error };
  return { data: normalizePlanoRow(data), error: null };
}

export async function toggleSaasPlanoAtivo(
  id: string,
  ativo: boolean
): Promise<{ error: any | null }> {
  const { error } = await supabase
    .from('saas_planos')
    .update({ ativo, updated_at: new Date().toISOString() })
    .eq('id', id);
  return { error };
}

export async function deleteSaasPlano(id: string): Promise<{ error: any | null }> {
  const { error } = await supabase.from('saas_planos').delete().eq('id', id);
  return { error };
}

// ============================================================
// Configuração Global de Gateways (saas_gateway_config)
// ============================================================
export async function fetchSaasGatewayConfig(): Promise<{
  data: SaasGatewayConfig;
  error: any | null;
  tableMissing: boolean;
}> {
  const { data, error } = await supabase
    .from('saas_gateway_config')
    .select('*')
    .eq('id', 'default')
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      data: { ...DEFAULT_GATEWAY_CONFIG },
      error,
      tableMissing: isSaasTableMissingError(error),
    };
  }

  return {
    data: data ? normalizeGatewayConfigRow(data) : { ...DEFAULT_GATEWAY_CONFIG },
    error: null,
    tableMissing: false,
  };
}

export async function saveSaasGatewayConfig(
  input: Omit<SaasGatewayConfig, 'updated_at'>
): Promise<{ data: SaasGatewayConfig | null; error: any | null }> {
  const payload = {
    id: 'default',
    pix_manual_ativo: Boolean(input.pix_manual_ativo),
    pix_tipo_chave: input.pix_tipo_chave,
    pix_chave: input.pix_chave?.trim() || null,
    pix_titular: input.pix_titular?.trim() || null,
    pix_banco: input.pix_banco?.trim() || null,
    pix_instrucoes: input.pix_instrucoes?.trim() || null,
    pix_exigir_comprovante: Boolean(input.pix_exigir_comprovante),
    mp_ativo: Boolean(input.mp_ativo),
    mp_public_key: input.mp_public_key?.trim() || null,
    mp_ambiente: input.mp_ambiente,
    gateway_auto_provedor: input.gateway_auto_provedor,
    gateway_auto_ativo: Boolean(input.gateway_auto_ativo),
    gateway_auto_ambiente: input.gateway_auto_ambiente,
    whatsapp_suporte_ativo: Boolean(input.whatsapp_suporte_ativo),
    whatsapp_suporte_numero: input.whatsapp_suporte_numero?.trim() || null,
    whatsapp_suporte_mensagem: input.whatsapp_suporte_mensagem?.trim() || null,
    updated_at: new Date().toISOString(),
  };

  const { data, error } = await supabase
    .from('saas_gateway_config')
    .upsert(payload, { onConflict: 'id' })
    .select('*')
    .single();

  if (error || !data) return { data: null, error };
  return { data: normalizeGatewayConfigRow(data), error: null };
}

// ============================================================
// Assinaturas (saas_assinaturas + empresas)
// ============================================================
export async function fetchSaasAssinaturas(): Promise<{
  data: SaasAssinatura[];
  error: any | null;
  tableMissing: boolean;
}> {
  const { data, error } = await supabase
    .from('saas_assinaturas')
    .select('*')
    .order('updated_at', { ascending: false });

  if (error) {
    return {
      data: [],
      error,
      tableMissing: isSaasTableMissingError(error),
    };
  }

  return {
    data: ((data || []) as any[]).map((r) => ({
      ...r,
      status: String(r.status || 'trial').toLowerCase() as SaasAssinaturaStatus,
    })),
    error: null,
    tableMissing: false,
  };
}

export async function fetchEmpresaAssinatura(empresaId: string): Promise<{
  data: SaasAssinatura | null;
  error: any | null;
  tableMissing: boolean;
}> {
  const { data, error } = await supabase
    .from('saas_assinaturas')
    .select('*')
    .eq('empresa_id', empresaId)
    .order('updated_at', { ascending: false })
    .limit(1)
    .maybeSingle();

  if (error) {
    return {
      data: null,
      error,
      tableMissing: isSaasTableMissingError(error),
    };
  }
  if (!data) return { data: null, error: null, tableMissing: false };
  return {
    data: {
      ...(data as any),
      status: String((data as any).status || 'trial').toLowerCase() as SaasAssinaturaStatus,
    },
    error: null,
    tableMissing: false,
  };
}

export async function upsertSaasAssinaturaManual(params: {
  empresaId: string;
  planoId?: string | null;
  status: SaasAssinaturaStatus;
  dataInicio?: string | null;
  trialFim?: string | null;
  dataVencimento?: string | null;
  observacaoAdmin?: string | null;
}): Promise<{ data: SaasAssinatura | null; error: any | null }> {
  const nowIso = new Date().toISOString();
  const payload: Record<string, any> = {
    empresa_id: params.empresaId,
    status: params.status,
    updated_at: nowIso,
  };
  if (params.planoId !== undefined) payload.plano_id = params.planoId;
  if (params.dataInicio !== undefined) payload.data_inicio = params.dataInicio;
  if (params.trialFim !== undefined) payload.trial_fim = params.trialFim;
  if (params.dataVencimento !== undefined) payload.data_vencimento = params.dataVencimento;
  if (params.observacaoAdmin !== undefined) payload.observacao_admin = params.observacaoAdmin;
  if (params.status === 'cancelada') payload.cancelada_em = nowIso;

  const { data, error } = await supabase
    .from('saas_assinaturas')
    .upsert(payload, { onConflict: 'empresa_id' })
    .select('*')
    .single();

  if (error) return { data: null, error };

  // Sincroniza campos compatíveis na tabela empresas (silencioso se alguma coluna opcional não existir)
  const empPatch: Record<string, any> = {};
  empPatch.status_assinatura =
    params.status === 'trial' ? 'teste' : params.status === 'bloqueada' ? 'suspensa' : params.status;
  if (params.dataVencimento) empPatch.proximo_vencimento = params.dataVencimento;
  if (params.trialFim) empPatch.data_fim_avaliacao = params.trialFim;
  if (params.status === 'bloqueada') empPatch.status_operacional = 'bloqueada';
  if (params.status === 'ativa') empPatch.status_operacional = 'ativa';
  try {
    await supabase.from('empresas').update(empPatch).eq('id', params.empresaId);
  } catch {
    // Mantém saas_assinaturas como fonte primária mesmo em schema legado
  }

  return { data: data as unknown as SaasAssinatura, error: null };
}

// ============================================================
// Faturas & Aprovações (saas_faturas)
// ============================================================
export async function fetchSaasFaturasCompleta(empresaId?: string | null): Promise<{
  data: SaasFaturaCompleta[];
  error: any | null;
  tableMissing: boolean;
}> {
  let query = supabase
    .from('saas_faturas')
    .select('*')
    .order('criado_em', { ascending: false });
  if (empresaId) {
    query = query.eq('empresa_id', empresaId);
  }

  let { data, error } = await query;
  // Fallback para schemas onde a coluna é data_vencimento/atualizado_em sem criado_em
  if (error && String(error.message || '').toLowerCase().includes('criado_em')) {
    let retryQuery = supabase
      .from('saas_faturas')
      .select('*')
      .order('data_vencimento', { ascending: false });
    if (empresaId) retryQuery = retryQuery.eq('empresa_id', empresaId);
    const retry = await retryQuery;
    data = retry.data;
    error = retry.error;
  }

  if (error) {
    return {
      data: [],
      error,
      tableMissing: isSaasTableMissingError(error),
    };
  }

  return {
    data: ((data || []) as any[]).map((row) => ({
      ...row,
      valor: Number(row.valor) || 0,
      valor_contratado:
        row.valor_contratado !== null && row.valor_contratado !== undefined
          ? Number(row.valor_contratado)
          : Number(row.valor) || 0,
      desconto: Number(row.desconto) || 0,
      ajuste: Number(row.ajuste) || 0,
      valor_recebido:
        row.valor_recebido !== null && row.valor_recebido !== undefined
          ? Number(row.valor_recebido)
          : null,
    })),
    error: null,
    tableMissing: false,
  };
}

export async function approveManualInvoice(params: {
  fatura: SaasFaturaCompleta;
  plano?: SaasPlano | null;
  assinaturaAtual?: SaasAssinatura | null;
  aprovadoPorId?: string | null;
}): Promise<{ error: any | null; nextDueDate?: string }> {
  const nowIso = new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);
  const days = params.plano
    ? SAAS_PERIODICIDADE_DAYS[params.plano.periodicidade] || 30
    : 30;
  const nextDueDate = addDaysToIsoDate(params.assinaturaAtual?.data_vencimento, days);

  const faturaPatch: Record<string, any> = {
    status: 'paga',
    data_pagamento: todayIso,
    valor_recebido: Number(params.fatura.valor) || 0,
    gateway_status: 'approved_manual',
    aprovado_em: nowIso,
    atualizado_em: nowIso,
  };
  if (params.aprovadoPorId) faturaPatch.aprovado_por = params.aprovadoPorId;

  const { error: fatErr } = await supabase
    .from('saas_faturas')
    .update(faturaPatch)
    .eq('id', params.fatura.id);
  if (fatErr) return { error: fatErr };

  const { error: assErr } = await upsertSaasAssinaturaManual({
    empresaId: params.fatura.empresa_id,
    planoId: params.fatura.plano_id ?? params.assinaturaAtual?.plano_id ?? null,
    status: 'ativa',
    dataInicio: params.assinaturaAtual?.data_inicio || todayIso,
    dataVencimento: nextDueDate,
  });
  if (assErr) return { error: assErr };

  return { error: null, nextDueDate };
}

export async function rejectManualInvoice(params: {
  faturaId: string;
  motivo: string;
  aprovadoPorId?: string | null;
}): Promise<{ error: any | null }> {
  const nowIso = new Date().toISOString();
  const patch: Record<string, any> = {
    status: 'rejeitada',
    motivo_rejeicao: params.motivo.trim() || 'Pagamento não confirmado.',
    gateway_status: 'rejected_manual',
    atualizado_em: nowIso,
  };
  if (params.aprovadoPorId) patch.aprovado_por = params.aprovadoPorId;

  const { error } = await supabase
    .from('saas_faturas')
    .update(patch)
    .eq('id', params.faturaId);
  return { error };
}

export async function registerManualSaasPayment(params: {
  empresaId: string;
  plano?: SaasPlano | null;
  assinaturaAtual?: SaasAssinatura | null;
  valor: number;
  formaPagamento: string;
  observacao?: string;
  aprovadoPorId?: string | null;
}): Promise<{ error: any | null; nextDueDate?: string }> {
  const nowIso = new Date().toISOString();
  const todayIso = nowIso.slice(0, 10);
  const competencia = todayIso.slice(0, 7);
  const days = params.plano
    ? SAAS_PERIODICIDADE_DAYS[params.plano.periodicidade] || 30
    : 30;
  const nextDueDate = addDaysToIsoDate(params.assinaturaAtual?.data_vencimento, days);

  const insertPayload: Record<string, any> = {
    empresa_id: params.empresaId,
    plano_id: params.plano?.id || params.assinaturaAtual?.plano_id || null,
    assinatura_id: params.assinaturaAtual?.id || null,
    competencia,
    valor: Math.max(0, Number(params.valor) || 0),
    valor_contratado: Math.max(0, Number(params.valor) || 0),
    valor_recebido: Math.max(0, Number(params.valor) || 0),
    data_vencimento: todayIso,
    data_pagamento: todayIso,
    forma_pagamento: params.formaPagamento || 'pix_manual',
    gateway_provedor: 'manual_admin',
    gateway_status: 'approved_manual',
    status: 'paga',
    observacao: params.observacao?.trim() || 'Pagamento registrado manualmente pelo Super Admin.',
    aprovado_em: nowIso,
    criado_em: nowIso,
    atualizado_em: nowIso,
  };
  if (params.aprovadoPorId) insertPayload.aprovado_por = params.aprovadoPorId;

  const { error: fatErr } = await supabase.from('saas_faturas').insert(insertPayload);
  if (fatErr) return { error: fatErr };

  const { error: assErr } = await upsertSaasAssinaturaManual({
    empresaId: params.empresaId,
    planoId: params.plano?.id || params.assinaturaAtual?.plano_id || null,
    status: 'ativa',
    dataInicio: params.assinaturaAtual?.data_inicio || todayIso,
    dataVencimento: nextDueDate,
  });
  if (assErr) return { error: assErr };

  return { error: null, nextDueDate };
}

// ============================================================
// Endpoints seguros no servidor (/api/saas/*)
// ============================================================
async function getAuthBearer(): Promise<string> {
  const sessionCheck = await ensureFreshSession({ notifyOnExpire: false });
  return sessionCheck.session?.access_token || '';
}

export async function createSaasCheckoutSession(params: {
  empresaId: string;
  planoId: string;
  metodo: 'pix_manual' | 'mercadopago' | 'asaas' | 'infinitepay' | 'stripe';
  comprovanteUrl?: string | null;
  observacao?: string | null;
}): Promise<{
  ok: boolean;
  error?: string;
  fatura?: SaasFaturaCompleta;
  checkoutUrl?: string | null;
  pixCopiaCola?: string | null;
  statusCode?: number;
}> {
  const token = await getAuthBearer();
  if (!token) {
    return { ok: false, error: 'Sessão expirada. Faça login novamente.' };
  }

  const resp = await fetch('/api/saas/checkout', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify(params),
  });

  const payload = (await resp.json().catch(() => ({}))) as Record<string, any>;
  if (!resp.ok || !payload.ok) {
    return {
      ok: false,
      error: payload.error || `Falha ao iniciar checkout (HTTP ${resp.status}).`,
      statusCode: resp.status,
    };
  }

  return {
    ok: true,
    fatura: payload.fatura as SaasFaturaCompleta | undefined,
    checkoutUrl: payload.checkoutUrl || payload.checkout_url || null,
    pixCopiaCola: payload.pixCopiaCola || payload.pix_copia_cola || null,
    statusCode: resp.status,
  };
}

export async function testSaasGatewayServer(
  provider: 'mercadopago' | 'asaas' | 'infinitepay' | 'stripe' | 'supabase'
): Promise<SaasGatewayTestResult> {
  const token = await getAuthBearer();
  if (!token) {
    return {
      ok: false,
      provider,
      configured: false,
      missingSecrets: [],
      message: 'Sessão expirada. Faça login novamente.',
    };
  }

  const resp = await fetch('/api/saas/admin/test-gateway', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ provider }),
  });

  const payload = (await resp.json().catch(() => ({}))) as Record<string, any>;
  if (!resp.ok) {
    return {
      ok: false,
      provider,
      configured: false,
      missingSecrets: Array.isArray(payload.missingSecrets) ? payload.missingSecrets : [],
      message: payload.error || `Erro ao testar gateway (HTTP ${resp.status}).`,
      httpStatus: resp.status,
    };
  }

  return {
    ok: Boolean(payload.ok),
    provider: String(payload.provider || provider),
    configured: Boolean(payload.configured),
    missingSecrets: Array.isArray(payload.missingSecrets) ? payload.missingSecrets : [],
    ambiente: payload.ambiente ?? null,
    message: String(payload.message || ''),
    httpStatus: payload.httpStatus ?? resp.status,
    accountInfo: payload.accountInfo ?? null,
  };
}
