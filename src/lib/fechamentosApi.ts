import { extractSupabaseError, SupabaseErrorState } from '../components/SupabaseErrorAlert';
import {
  ComissaoFaixa,
  FechamentoMensagem,
  FechamentoPedidoDetalhe,
  FechamentoSemanalStatus,
  FechamentoSemanalVendedor,
  PaymentMethod,
  PaymentStatus,
  TeamRole,
  UsuarioEquipe,
} from '../types/gema';
import {
  fetchComissaoFaixas,
  matchOrderSeller,
  resolveSellerTier,
} from './commissionApi';
import {
  extractLocalISODate,
  formatarDataBR,
  getOrderEffectiveDateISO,
} from './format';
import { supabase } from './supabase';
import { getActiveEmpresaId } from './empresaTenant';
import { getAgoraServidor } from './serverTime';

export interface FechamentoApiResult<T> {
  ok: boolean;
  data?: T;
  error?: SupabaseErrorState;
}

export function formatPeriodoCurto(inicio?: string | null, fim?: string | null): string {
  const s = extractLocalISODate(inicio);
  const e = extractLocalISODate(fim);
  if (s && e) {
    const startDDMM = formatarDataBR(s).slice(0, 5);
    const endDDMM = formatarDataBR(e).slice(0, 5);
    return `${startDDMM} a ${endDDMM}`;
  }
  if (s) return formatarDataBR(s);
  return 'Semana';
}

export function formatPeriodoCompactoHifen(inicio?: string | null, fim?: string | null): string {
  const s = extractLocalISODate(inicio);
  const e = extractLocalISODate(fim);
  if (s && e) {
    return `${formatarDataBR(s).slice(0, 5)}–${formatarDataBR(e).slice(0, 5)}`;
  }
  return formatPeriodoCurto(inicio, fim);
}

export function formatAssinaturaDataHora(isoTimestamp?: string | null): string {
  if (!isoTimestamp) return '—';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return formatarDataBR(isoTimestamp);
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const ano = d.getFullYear();
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dia}/${mes}/${ano} às ${hh}:${mm}`;
}

export function formatMensagemHoraBR(isoTimestamp?: string | null): string {
  if (!isoTimestamp) return '';
  const d = new Date(isoTimestamp);
  if (Number.isNaN(d.getTime())) return '';
  const dia = String(d.getDate()).padStart(2, '0');
  const mes = String(d.getMonth() + 1).padStart(2, '0');
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${dia}/${mes} ${hh}:${mm}`;
}

function normalizeStatus(raw: unknown): FechamentoSemanalStatus {
  const s = String(raw || '').trim().toLowerCase();
  if (s === 'aprovado' || s === 'assinado' || s === 'validado') return 'aprovado';
  if (s === 'revisao_solicitada' || s === 'em_revisao' || s === 'revisao') {
    return 'revisao_solicitada';
  }
  return 'pendente_revisao';
}

export function normalizeFechamentoRow(
  raw: Record<string, any>,
  sellerNameLookup?: Map<string, string>
): FechamentoSemanalVendedor {
  const vendedorId = String(raw.vendedor_id || '').trim();
  const semanaInicio = extractLocalISODate(
    raw.semana_inicio || raw.ciclo_inicio || raw.data_inicio || raw.inicio
  );
  const semanaFim = extractLocalISODate(
    raw.semana_fim || raw.ciclo_fim || raw.data_fim || raw.fim
  );

  const joinedUser = Array.isArray(raw.usuarios_equipe)
    ? raw.usuarios_equipe[0]
    : raw.usuarios_equipe;

  const vendedorNome =
    String(
      raw.vendedor_nome ||
        joinedUser?.nome ||
        (vendedorId ? sellerNameLookup?.get(vendedorId) : '') ||
        'Vendedor'
    ).trim() || 'Vendedor';

  return {
    id: String(raw.id || ''),
    created_at: String(raw.created_at || ''),
    updated_at: raw.updated_at ? String(raw.updated_at) : null,
    vendedor_id: vendedorId,
    vendedor_nome: vendedorNome,
    semana_inicio: semanaInicio,
    semana_fim: semanaFim,
    periodo_label:
      String(raw.periodo_label || raw.ciclo_label || '').trim() ||
      formatPeriodoCurto(semanaInicio, semanaFim),
    qtd_pedidos: Number(raw.qtd_pedidos ?? raw.pedidos_entregues ?? raw.total_pedidos ?? 0) || 0,
    qtd_mercadorias:
      Number(
        raw.qtd_mercadorias ??
          raw.total_mercadorias ??
          raw.qtd_itens ??
          raw.total_itens ??
          0
      ) || 0,
    valor_total_cobrado:
      Number(
        raw.valor_total_cobrado ??
          raw.valor_total ??
          raw.volume_total_vendas ??
          raw.total_cobrado ??
          0
      ) || 0,
    valor_comissao:
      Number(
        raw.valor_comissao ??
          raw.comissao_valor ??
          raw.valor_comissao_total ??
          raw.comissao ??
          0
      ) || 0,
    status: normalizeStatus(raw.status),
    assinado_por_nome: raw.assinado_por_nome ? String(raw.assinado_por_nome) : null,
    assinado_em: raw.assinado_em ? String(raw.assinado_em) : null,
    notificado_admin:
      raw.notificado_admin === undefined || raw.notificado_admin === null
        ? true
        : Boolean(raw.notificado_admin),
  };
}

export function normalizeFechamentoMensagem(raw: Record<string, any>): FechamentoMensagem {
  const perfilRaw = String(
    raw.autor_perfil || raw.remetente_perfil || raw.remetente_tipo || 'vendedor'
  )
    .trim()
    .toLowerCase();

  const autor_perfil: TeamRole | 'sistema' =
    perfilRaw === 'admin'
      ? 'admin'
      : perfilRaw === 'sistema'
        ? 'sistema'
        : perfilRaw === 'entregador'
          ? 'entregador'
          : 'vendedor';

  return {
    id: String(raw.id || ''),
    created_at: String(raw.created_at || getAgoraServidor().toISOString()),
    fechamento_id: String(raw.fechamento_id || ''),
    autor_id: raw.autor_id ? String(raw.autor_id) : raw.remetente_id ? String(raw.remetente_id) : null,
    autor_nome: String(raw.autor_nome || raw.remetente_nome || 'Equipe').trim() || 'Equipe',
    autor_perfil,
    mensagem: String(raw.mensagem || raw.texto || raw.conteudo || '').trim(),
    anexo_url: raw.anexo_url
      ? String(raw.anexo_url)
      : raw.imagem_url
        ? String(raw.imagem_url)
        : raw.print_url
          ? String(raw.print_url)
          : null,
  };
}

/**
 * Triggers automatic Monday-to-Sunday weekly closing generation in Supabase.
 * Silently catches missing RPC / already-generated states so it never blocks UI loading.
 */
export async function triggerGerarFechamentoSemanalAutomatico(): Promise<void> {
  try {
    await supabase.rpc('gerar_fechamento_semanal_automatico');
  } catch {
    // Non-blocking background generation
  }
}

export async function fetchFechamentosSemanais(options?: {
  vendedorId?: string;
  empresaId?: string | null;
}): Promise<FechamentoApiResult<FechamentoSemanalVendedor[]>> {
  try {
    const activeEmpresaId = options?.empresaId || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return { ok: true, data: [] };
    }

    const [fechRes, usersRes] = await Promise.all([
      (() => {
        let query = supabase
          .from('fechamentos_semanais_vendedor')
          .select('*')
          .eq('empresa_id', activeEmpresaId)
          .order('semana_fim', { ascending: false })
          .order('created_at', { ascending: false })
          .limit(60);

        if (options?.vendedorId) {
          query = query.eq('vendedor_id', options.vendedorId);
        }
        return query;
      })(),
      supabase
        .from('usuarios_equipe')
        .select('id, nome')
        .eq('empresa_id', activeEmpresaId),
    ]);

    if (fechRes.error) {
      const code = String(fechRes.error.code || '');
      const msg = String(fechRes.error.message || '').toLowerCase();
      // Gracefully return empty if table hasn't been created yet in a fresh DB
      if (code === '42P01' || code === 'PGRST205' || msg.includes('does not exist')) {
        return { ok: true, data: [] };
      }
      return {
        ok: false,
        error: extractSupabaseError(fechRes.error, 'Erro ao carregar fechamentos semanais.'),
      };
    }

    const sellerNameLookup = new Map<string, string>();
    if (!usersRes.error && usersRes.data) {
      for (const u of usersRes.data as Array<{ id: string; nome: string }>) {
        if (u.id && u.nome) sellerNameLookup.set(u.id, u.nome);
      }
    }

    const rows = ((fechRes.data || []) as Record<string, any>[]).map((r) =>
      normalizeFechamentoRow(r, sellerNameLookup)
    );

    return { ok: true, data: rows };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao carregar fechamentos semanais.'),
    };
  }
}

function buildItemsSummaryFromRow(
  raw: Record<string, any>,
  fallbackItems: Array<{ produto_nome?: string; quantidade?: number }>
): { itensResumo: string; qtdMercadorias: number } {
  const embedded = Array.isArray(raw.pedido_itens)
    ? raw.pedido_itens
    : Array.isArray(raw.itens)
      ? raw.itens
      : fallbackItems;

  if (embedded && embedded.length > 0) {
    let totalQty = 0;
    const parts: string[] = [];
    for (const item of embedded) {
      const qty = Math.max(0, Number(item.quantidade ?? item.qtd ?? 1) || 0);
      totalQty += qty;
      const nome = String(item.produto_nome || item.nome || 'Produto').trim();
      parts.push(`${qty}x ${nome}`);
    }
    return {
      itensResumo: parts.join(', '),
      qtdMercadorias: totalQty,
    };
  }

  const stringSummary = String(
    raw.itens_resumo || raw.resumo_itens || raw.produtos_resumo || ''
  ).trim();
  const numericQty = Number(
    raw.qtd_mercadorias ?? raw.total_itens ?? raw.qtd_itens ?? raw.quantidade_itens ?? 0
  );

  return {
    itensResumo: stringSummary || 'Itens do pedido',
    qtdMercadorias: numericQty > 0 ? numericQty : 0,
  };
}

function extractOrderHourLabel(raw: Record<string, any>): string | null {
  const ts = raw.entregue_em || raw.created_at || raw.updated_at;
  if (!ts) return null;
  const d = new Date(String(ts));
  if (Number.isNaN(d.getTime())) return null;
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

export async function fetchFechamentoPedidosDetalhados(params: {
  vendedorId: string;
  vendedorNome?: string | null;
  inicio: string;
  fim: string;
  empresaId?: string | null;
}): Promise<
  FechamentoApiResult<{
    pedidos: FechamentoPedidoDetalhe[];
    qtdPedidos: number;
    qtdMercadorias: number;
    valorTotalCobrado: number;
  }>
> {
  try {
    const activeEmpresaId = params.empresaId || getActiveEmpresaId();
    if (!activeEmpresaId) {
      return {
        ok: true,
        data: { pedidos: [], qtdPedidos: 0, qtdMercadorias: 0, valorTotalCobrado: 0 },
      };
    }

    const startISO = extractLocalISODate(params.inicio);
    const endISO = extractLocalISODate(params.fim);
    if (!startISO || !endISO) {
      return {
        ok: true,
        data: { pedidos: [], qtdPedidos: 0, qtdMercadorias: 0, valorTotalCobrado: 0 },
      };
    }

    // Load seller record (if nome not supplied) to support name-based matching consistently
    let sellerList: Array<{ id: string; nome: string }> = [];
    if (params.vendedorNome) {
      sellerList = [{ id: params.vendedorId, nome: params.vendedorNome }];
    } else {
      const { data: uData } = await supabase
        .from('usuarios_equipe')
        .select('id, nome')
        .eq('empresa_id', activeEmpresaId)
        .eq('id', params.vendedorId)
        .limit(1);
      if (uData && uData.length > 0) {
        sellerList = uData as Array<{ id: string; nome: string }>;
      } else {
        sellerList = [{ id: params.vendedorId, nome: '' }];
      }
    }

    // Prefer vw_pedidos_completos, fallback to pedidos if view is unavailable
    let rawOrders: Record<string, any>[] = [];
    const viewRes = await supabase
      .from('vw_pedidos_completos')
      .select('*')
      .eq('empresa_id', activeEmpresaId)
      .eq('status', 'entregue')
      .order('data_entrega', { ascending: true })
      .order('created_at', { ascending: true })
      .limit(2000);

    if (!viewRes.error && viewRes.data) {
      rawOrders = viewRes.data as Record<string, any>[];
    } else {
      const pedRes = await supabase
        .from('pedidos')
        .select('*, pedido_itens(id, pedido_id, produto_nome, quantidade)')
        .eq('empresa_id', activeEmpresaId)
        .eq('status', 'entregue')
        .order('data_entrega', { ascending: true })
        .order('created_at', { ascending: true })
        .limit(2000);

      if (pedRes.error) {
        return {
          ok: false,
          error: extractSupabaseError(pedRes.error, 'Erro ao buscar pedidos do fechamento.'),
        };
      }
      rawOrders = (pedRes.data || []) as Record<string, any>[];
    }

    const matchedRaw = rawOrders.filter((row) => {
      if (row.status !== 'entregue') return false;
      const effDate = getOrderEffectiveDateISO(row);
      if (!effDate || effDate < startISO || effDate > endISO) return false;
      return String(row.vendedor_id || '').trim() === params.vendedorId;
    });

    // Fetch pedido_itens if vw_pedidos_completos didn't embed item arrays
    const idsNeedingItems = matchedRaw
      .filter((r) => !Array.isArray(r.pedido_itens) && !Array.isArray(r.itens))
      .map((r) => String(r.id || r.pedido_id || ''))
      .filter(Boolean);

    const itemsByOrderId = new Map<
      string,
      Array<{ produto_nome?: string; quantidade?: number }>
    >();

    if (idsNeedingItems.length > 0) {
      const { data: itemsData } = await supabase
        .from('pedido_itens')
        .select('pedido_id, produto_nome, quantidade')
        .in('pedido_id', idsNeedingItems);

      if (itemsData) {
        for (const item of itemsData as Array<{
          pedido_id: string;
          produto_nome: string;
          quantidade: number;
        }>) {
          const list = itemsByOrderId.get(item.pedido_id) || [];
          list.push(item);
          itemsByOrderId.set(item.pedido_id, list);
        }
      }
    }

    const pedidos: FechamentoPedidoDetalhe[] = matchedRaw
      .map((raw) => {
        const orderId = String(raw.id || raw.pedido_id || '');
        const fallbackItems = itemsByOrderId.get(orderId) || [];
        const { itensResumo, qtdMercadorias } = buildItemsSummaryFromRow(
          raw,
          fallbackItems
        );
        const effDate = getOrderEffectiveDateISO(raw);
        return {
          id: orderId,
          cliente_nome: String(raw.cliente_nome || 'Cliente'),
          data_referencia: effDate,
          hora_referencia: extractOrderHourLabel(raw),
          itens_resumo: itensResumo,
          qtd_mercadorias: qtdMercadorias,
          valor_total: Number(raw.valor_total ?? raw.valor_cobrado ?? 0) || 0,
          status_pagamento: (raw.status_pagamento as PaymentStatus | null) ?? null,
          forma_pagamento: (raw.forma_pagamento as PaymentMethod | null) ?? null,
        };
      })
      .sort((a, b) => {
        const dateCmp = a.data_referencia.localeCompare(b.data_referencia);
        if (dateCmp !== 0) return dateCmp;
        return (a.hora_referencia || '').localeCompare(b.hora_referencia || '');
      });

    const qtdPedidos = pedidos.length;
    const qtdMercadorias = pedidos.reduce((sum, p) => sum + p.qtd_mercadorias, 0);
    const valorTotalCobrado = Number(
      pedidos.reduce((sum, p) => sum + p.valor_total, 0).toFixed(2)
    );

    return {
      ok: true,
      data: {
        pedidos,
        qtdPedidos,
        qtdMercadorias,
        valorTotalCobrado,
      },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao detalhar pedidos do fechamento.'),
    };
  }
}

export async function aprovarAssinarFechamento(params: {
  fechamentoId: string;
  assinadoPorNome: string;
}): Promise<FechamentoApiResult<FechamentoSemanalVendedor>> {
  try {
    const cleanName = params.assinadoPorNome.trim();
    if (!cleanName) {
      return {
        ok: false,
        error: {
          message: 'Informe seu nome completo para confirmar e assinar o fechamento.',
        },
      };
    }

    const nowISO = getAgoraServidor().toISOString();
    const { data, error } = await supabase
      .from('fechamentos_semanais_vendedor')
      .update({
        status: 'aprovado',
        assinado_por_nome: cleanName,
        assinado_em: nowISO,
        notificado_admin: false,
      })
      .eq('id', params.fechamentoId)
      .select('*')
      .single();

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(error, 'Erro ao assinar fechamento semanal.'),
      };
    }

    return {
      ok: true,
      data: normalizeFechamentoRow((data || {}) as Record<string, any>),
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao confirmar fechamento.'),
    };
  }
}

/**
 * Compresses an image file into a lightweight JPEG data URL (~max 1200px)
 * as an automatic fallback when Supabase Storage buckets are unavailable.
 */
async function compressImageToBase64DataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Não foi possível ler a imagem selecionada.'));
    reader.onload = () => {
      const result = String(reader.result || '');
      const img = new Image();
      img.onerror = () => resolve(result); // fallback to raw data URL if decoding fails
      img.onload = () => {
        try {
          const maxDim = 1200;
          let { width, height } = img;
          if (width > maxDim || height > maxDim) {
            if (width >= height) {
              height = Math.round((height * maxDim) / width);
              width = maxDim;
            } else {
              width = Math.round((width * maxDim) / height);
              height = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = Math.max(1, width);
          canvas.height = Math.max(1, height);
          const ctx = canvas.getContext('2d');
          if (!ctx) {
            resolve(result);
            return;
          }
          ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
          const compressed = canvas.toDataURL('image/jpeg', 0.72);
          resolve(compressed || result);
        } catch {
          resolve(result);
        }
      };
      img.src = result;
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Uploads screenshot attachment to Supabase Storage (`fechamentos-anexos` -> `comprovantes-comissao`)
 * and automatically falls back to a compressed base64 data URL if no bucket is provisioned.
 */
export async function uploadFechamentoAnexo(
  file: File,
  fechamentoId: string
): Promise<FechamentoApiResult<{ url: string; storageUsed: boolean }>> {
  try {
    const ext = (file.name.split('.').pop() || 'jpg').replace(/[^a-zA-Z0-9]/g, '') || 'jpg';
    const path = `fechamentos/${fechamentoId}/${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}.${ext}`;

    const buckets = ['fechamentos-anexos', 'comprovantes-comissao'];
    for (const bucket of buckets) {
      try {
        const { error: uploadError } = await supabase.storage
          .from(bucket)
          .upload(path, file, {
            cacheControl: '3600',
            upsert: false,
          });

        if (!uploadError) {
          const { data: pubData } = supabase.storage.from(bucket).getPublicUrl(path);
          if (pubData?.publicUrl) {
            return {
              ok: true,
              data: { url: pubData.publicUrl, storageUsed: true },
            };
          }
        }
      } catch {
        // Try next bucket or base64 fallback
      }
    }

    const base64DataUrl = await compressImageToBase64DataUrl(file);
    return {
      ok: true,
      data: { url: base64DataUrl, storageUsed: false },
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro ao processar anexo de imagem.'),
    };
  }
}

export async function fetchFechamentoMensagens(
  fechamentoId: string
): Promise<FechamentoApiResult<FechamentoMensagem[]>> {
  try {
    const { data, error } = await supabase
      .from('fechamentos_mensagens')
      .select('*')
      .eq('fechamento_id', fechamentoId)
      .order('created_at', { ascending: true });

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(error, 'Erro ao carregar mensagens da revisão.'),
      };
    }

    const list = ((data || []) as Record<string, any>[]).map(normalizeFechamentoMensagem);
    return { ok: true, data: list };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao carregar conversa.'),
    };
  }
}

export async function enviarMensagemRevisaoFechamento(params: {
  fechamentoId: string;
  currentUser: UsuarioEquipe;
  mensagem: string;
  anexoUrl?: string | null;
  marcarRevisaoSolicitada?: boolean;
}): Promise<FechamentoApiResult<FechamentoMensagem>> {
  try {
    const text = params.mensagem.trim();
    if (!text && !params.anexoUrl) {
      return {
        ok: false,
        error: {
          message: 'Escreva o motivo ou anexe um print para enviar.',
        },
      };
    }

    const { data, error } = await supabase
      .from('fechamentos_mensagens')
      .insert({
        fechamento_id: params.fechamentoId,
        autor_id: params.currentUser.id,
        autor_nome: params.currentUser.nome,
        autor_perfil: params.currentUser.perfil,
        mensagem: text || '📎 Anexo enviado',
        anexo_url: params.anexoUrl || null,
      })
      .select('*')
      .single();

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(error, 'Erro ao enviar mensagem de revisão.'),
      };
    }

    // When seller requests revision (or sends a message), update closing status & alert admin
    if (params.marcarRevisaoSolicitada) {
      const { error: updErr } = await supabase
        .from('fechamentos_semanais_vendedor')
        .update({
          status: 'revisao_solicitada',
          notificado_admin: false,
        })
        .eq('id', params.fechamentoId);

      if (updErr) {
        return {
          ok: false,
          error: extractSupabaseError(
            updErr,
            'Mensagem enviada, mas houve erro ao atualizar status do fechamento.'
          ),
        };
      }
    }

    return {
      ok: true,
      data: normalizeFechamentoMensagem((data || {}) as Record<string, any>),
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao enviar mensagem.'),
    };
  }
}

export async function recalcularReenviarFechamento(params: {
  fechamento: FechamentoSemanalVendedor;
  currentUser: UsuarioEquipe;
  faixas?: ComissaoFaixa[];
}): Promise<FechamentoApiResult<FechamentoSemanalVendedor>> {
  try {
    const [detalhesRes, faixasRes] = await Promise.all([
      fetchFechamentoPedidosDetalhados({
        vendedorId: params.fechamento.vendedor_id,
        vendedorNome: params.fechamento.vendedor_nome,
        inicio: params.fechamento.semana_inicio,
        fim: params.fechamento.semana_fim,
      }),
      params.faixas && params.faixas.length > 0
        ? Promise.resolve({ ok: true, data: params.faixas })
        : fetchComissaoFaixas(),
    ]);

    if (!detalhesRes.ok || !detalhesRes.data) {
      return {
        ok: false,
        error: detalhesRes.error || {
          message: 'Não foi possível recalcular os pedidos deste fechamento.',
        },
      };
    }

    const { qtdPedidos, qtdMercadorias, valorTotalCobrado } = detalhesRes.data;
    const tiers = faixasRes.ok && faixasRes.data ? faixasRes.data : [];

    let novaComissao = params.fechamento.valor_comissao;
    if (tiers.length > 0) {
      const tierInfo = resolveSellerTier(qtdPedidos, tiers);
      const valorPorPedido = tierInfo.currentTier
        ? Number(tierInfo.currentTier.valor_por_pedido) || 0
        : 0;
      novaComissao = Number((qtdPedidos * valorPorPedido).toFixed(2));
    }

    const { data: updatedRow, error: updError } = await supabase
      .from('fechamentos_semanais_vendedor')
      .update({
        qtd_pedidos: qtdPedidos,
        qtd_mercadorias: qtdMercadorias,
        valor_total_cobrado: valorTotalCobrado,
        valor_comissao: novaComissao,
        status: 'pendente_revisao',
        assinado_por_nome: null,
        assinado_em: null,
        notificado_admin: true,
      })
      .eq('id', params.fechamento.id)
      .select('*')
      .single();

    if (updError) {
      return {
        ok: false,
        error: extractSupabaseError(updError, 'Erro ao atualizar totais do fechamento.'),
      };
    }

    // Post an informational note in the closing thread so seller knows totals were refreshed
    await supabase.from('fechamentos_mensagens').insert({
      fechamento_id: params.fechamento.id,
      autor_id: params.currentUser.id,
      autor_nome: params.currentUser.nome,
      autor_perfil: params.currentUser.perfil,
      mensagem: `🔄 Totais atualizados (${qtdPedidos} pedidos · ${qtdMercadorias} mercadorias) e reenviados para conferência e visto final.`,
      anexo_url: null,
    });

    return {
      ok: true,
      data: normalizeFechamentoRow((updatedRow || {}) as Record<string, any>),
    };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao atualizar totais do fechamento.'),
    };
  }
}

export async function marcarFechamentosNotificadosAdmin(
  ids: string[]
): Promise<FechamentoApiResult<void>> {
  const cleanIds = ids.map((id) => String(id).trim()).filter(Boolean);
  if (cleanIds.length === 0) return { ok: true };
  try {
    const { error } = await supabase
      .from('fechamentos_semanais_vendedor')
      .update({ notificado_admin: true })
      .in('id', cleanIds);

    if (error) {
      return {
        ok: false,
        error: extractSupabaseError(error, 'Erro ao marcar alertas como visualizados.'),
      };
    }
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: extractSupabaseError(err, 'Erro inesperado ao atualizar notificações.'),
    };
  }
}

export function buildAdminClosingAlertText(f: FechamentoSemanalVendedor): string {
  const periodo = formatPeriodoCompactoHifen(f.semana_inicio, f.semana_fim);
  if (f.status === 'aprovado') {
    return `✅ ${f.vendedor_nome} validou o fechamento ${periodo}`;
  }
  if (f.status === 'revisao_solicitada') {
    return `⚠️ ${f.vendedor_nome} solicitou revisão no fechamento ${periodo}`;
  }
  return `📋 Fechamento ${periodo} de ${f.vendedor_nome} aguardando conferência`;
}
