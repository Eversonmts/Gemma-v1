import { supabase } from './supabase';
import { formatBRL, formatarDataBR, getHojeLocalISO } from './format';
import { getActiveEmpresaId } from './empresaTenant';
import type {
  CrediarioContrato,
  CrediarioParcela,
  CrediarioResumoVencimento,
} from '../types/gema';
import { isSchemaMissingError } from './variacoesApi';

export interface ParcelaCalculada {
  numero: number;
  totalParcelas: number;
  valor: number;
  dataVencimento: string; // YYYY-MM-DD
}

/**
 * Distribui valorTotal em qtdParcelas com arredondamento em centavos:
 * Math.floor nas parcelas iniciais e ajuste do resto na última parcela para SUM === valorTotal.
 */
export function calcularParcelasCentavos(valorTotal: number, qtdParcelas: number): number[] {
  const n = Math.max(1, Math.min(24, Math.floor(Number(qtdParcelas) || 1)));
  const totalCents = Math.max(0, Math.round((Number(valorTotal) || 0) * 100));
  const baseCents = Math.floor(totalCents / n);
  const parcelas: number[] = [];

  for (let i = 0; i < n; i++) {
    if (i < n - 1) {
      parcelas.push(baseCents / 100);
    } else {
      const restCents = totalCents - baseCents * (n - 1);
      parcelas.push(restCents / 100);
    }
  }
  return parcelas;
}

/**
 * Gera datas mensais respeitando dia_vencimento (1..28).
 * Se a data base já passou (ou for <= hoje) no mês atual, inicia no mês seguinte.
 */
export function gerarDatasVencimentoMensais(
  qtdParcelas: number,
  diaVencimento: number,
  baseDateISO?: string
): string[] {
  const n = Math.max(1, Math.min(24, Math.floor(Number(qtdParcelas) || 1)));
  const clampedDay = Math.max(1, Math.min(28, Math.floor(Number(diaVencimento) || 10)));

  const baseStr = baseDateISO || getHojeLocalISO();
  const [yStr, mStr, dStr] = baseStr.split('-');
  const year = parseInt(yStr, 10) || new Date().getFullYear();
  const monthIdx = (parseInt(mStr, 10) || new Date().getMonth() + 1) - 1;
  const day = parseInt(dStr, 10) || new Date().getDate();

  const startOffset = clampedDay <= day ? 1 : 0;

  const dates: string[] = [];
  for (let i = 0; i < n; i++) {
    const dt = new Date(year, monthIdx + startOffset + i, 1);
    const maxDay = new Date(dt.getFullYear(), dt.getMonth() + 1, 0).getDate();
    const targetDay = Math.min(clampedDay, maxDay);
    const yy = dt.getFullYear();
    const mm = String(dt.getMonth() + 1).padStart(2, '0');
    const dd = String(targetDay).padStart(2, '0');
    dates.push(`${yy}-${mm}-${dd}`);
  }
  return dates;
}

export function previewParcelasCrediario(
  valorTotal: number,
  qtdParcelas: number,
  diaVencimento: number,
  baseDateISO?: string
): ParcelaCalculada[] {
  const valores = calcularParcelasCentavos(valorTotal, qtdParcelas);
  const datas = gerarDatasVencimentoMensais(valores.length, diaVencimento, baseDateISO);
  return valores.map((valor, idx) => ({
    numero: idx + 1,
    totalParcelas: valores.length,
    valor,
    dataVencimento: datas[idx],
  }));
}

/**
 * Soma GREATEST(valor_parcela - valor_pago, 0) em crediario_parcelas com status != 'pago' / 'cancelada'.
 */
export async function fetchSaldoAbertoCrediarioCliente(
  clienteId: string,
  empresaId?: string | null
): Promise<{ saldoAberto: number; error: any | null }> {
  if (!clienteId) return { saldoAberto: 0, error: null };
  const resolvedEmpresaId = empresaId || getActiveEmpresaId();

  try {
    let query = supabase
      .from('crediario_parcelas')
      .select('id, valor_parcela, valor_pago, status')
      .eq('cliente_id', clienteId)
      .in('status', ['pendente', 'parcial']);

    if (resolvedEmpresaId) {
      query = query.eq('empresa_id', resolvedEmpresaId);
    }

    const { data, error } = await query;

    if (error) {
      if (isSchemaMissingError(error)) return { saldoAberto: 0, error: null };
      return { saldoAberto: 0, error };
    }

    const total = ((data || []) as any[]).reduce((sum, p) => {
      const rest = Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0));
      return sum + rest;
    }, 0);

    return { saldoAberto: Number(total.toFixed(2)), error: null };
  } catch (err: any) {
    return { saldoAberto: 0, error: err };
  }
}

/**
 * Insere NOVO contrato em crediario_contratos (status='aberto', descricao)
 * e parcelas em crediario_parcelas (status='pendente', total_parcelas, forma_pagamento=null).
 * Nunca sobrescreve contratos anteriores do cliente no mesmo ciclo.
 */
export async function criarContratoCrediario(params: {
  empresaId: string | null;
  clienteId: string;
  pedidoId: string;
  valorTotal: number;
  qtdParcelas: number;
  diaVencimento: number;
  observacoes?: string | null;
  motivoOverrideLimite?: string | null;
  aprovadoPor?: string | null;
  baseDateISO?: string;
}): Promise<{
  ok: boolean;
  contratoId?: string;
  parcelas?: ParcelaCalculada[];
  error?: any;
}> {
  const {
    empresaId,
    clienteId,
    pedidoId,
    valorTotal,
    qtdParcelas,
    diaVencimento,
    observacoes,
    motivoOverrideLimite,
    aprovadoPor,
    baseDateISO,
  } = params;

  const resolvedEmpresaId = empresaId || getActiveEmpresaId();
  const parcelas = previewParcelasCrediario(valorTotal, qtdParcelas, diaVencimento, baseDateISO);

  const descParts = [
    `Pedido #${pedidoId.slice(0, 8)} (${parcelas.length}x)`,
    observacoes?.trim() || null,
    motivoOverrideLimite
      ? `Liberação acima do limite por ${aprovadoPor || 'Admin'}: ${motivoOverrideLimite.trim()}`
      : null,
  ].filter(Boolean);

  try {
    const contratoPayload: Record<string, any> = {
      empresa_id: resolvedEmpresaId,
      cliente_id: clienteId,
      pedido_id: pedidoId,
      descricao: descParts.join(' · '),
      valor_total: Number(valorTotal.toFixed(2)),
      qtd_parcelas: parcelas.length,
      dia_vencimento: Math.max(1, Math.min(28, Math.floor(diaVencimento))),
      status: 'aberto',
    };

    const { data: contratoData, error: cErr } = await supabase
      .from('crediario_contratos')
      .insert([contratoPayload])
      .select('id')
      .single();

    if (cErr || !contratoData?.id) {
      return { ok: false, error: cErr || new Error('Contrato não retornado pelo banco.') };
    }

    const parcelasPayload = parcelas.map((p) => ({
      empresa_id: resolvedEmpresaId,
      contrato_id: contratoData.id,
      cliente_id: clienteId,
      numero_parcela: p.numero,
      total_parcelas: p.totalParcelas,
      data_vencimento: p.dataVencimento,
      valor_parcela: Number(p.valor.toFixed(2)),
      valor_pago: 0,
      data_pagamento: null,
      forma_pagamento: null,
      status: 'pendente',
    }));

    const { error: pErr } = await supabase
      .from('crediario_parcelas')
      .insert(parcelasPayload);

    if (pErr) {
      return { ok: false, error: pErr };
    }

    return { ok: true, contratoId: contratoData.id, parcelas };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export interface ClienteCrediarioAgrupado {
  resumo: CrediarioResumoVencimento;
  contratos: Array<
    CrediarioContrato & {
      parcelas: CrediarioParcela[];
    }
  >;
  porVencimento: Array<{
    data_vencimento: string;
    total_aberto: number;
    qtd_parcelas: number;
    status: 'vencida' | 'hoje' | 'pendente';
  }>;
}

export interface CrediarioDashboardData {
  clientes: ClienteCrediarioAgrupado[];
  totalEmCrediario: number;
  totalVencidos: number;
  totalVenceHoje: number;
  recebidoNoMes: number;
  schemaMissing: boolean;
}

export async function fetchCrediarioDashboard(
  empresaId?: string | null
): Promise<{ data: CrediarioDashboardData; error: any | null }> {
  const resolvedEmpresaId = empresaId || getActiveEmpresaId();
  const hoje = getHojeLocalISO();
  const mesPrefix = hoje.slice(0, 7);

  const empty: CrediarioDashboardData = {
    clientes: [],
    totalEmCrediario: 0,
    totalVencidos: 0,
    totalVenceHoje: 0,
    recebidoNoMes: 0,
    schemaMissing: false,
  };

  try {
    // 1. Contratos
    let cQuery = supabase
      .from('crediario_contratos')
      .select('id, empresa_id, cliente_id, pedido_id, descricao, valor_total, qtd_parcelas, dia_vencimento, status, created_at')
      .neq('status', 'cancelado')
      .order('created_at', { ascending: false });

    if (resolvedEmpresaId) {
      cQuery = cQuery.eq('empresa_id', resolvedEmpresaId);
    }

    const { data: contratosData, error: cErr } = await cQuery;
    if (cErr) {
      if (isSchemaMissingError(cErr)) {
        return { data: { ...empty, schemaMissing: true }, error: null };
      }
      return { data: empty, error: cErr };
    }

    const contratos = (contratosData || []) as CrediarioContrato[];
    const contratoIds = contratos.map((c) => c.id);

    // 2. Parcelas
    let parcelas: CrediarioParcela[] = [];
    if (contratoIds.length > 0) {
      let pQuery = supabase
        .from('crediario_parcelas')
        .select('id, empresa_id, contrato_id, cliente_id, numero_parcela, total_parcelas, data_vencimento, valor_parcela, valor_pago, data_pagamento, forma_pagamento, status')
        .in('contrato_id', contratoIds)
        .order('data_vencimento', { ascending: true })
        .order('numero_parcela', { ascending: true });

      if (resolvedEmpresaId) {
        pQuery = pQuery.eq('empresa_id', resolvedEmpresaId);
      }

      const { data: pData, error: pErr } = await pQuery;
      if (pErr) {
        if (isSchemaMissingError(pErr)) {
          return { data: { ...empty, schemaMissing: true }, error: null };
        }
        return { data: empty, error: pErr };
      }
      parcelas = (pData || []) as CrediarioParcela[];
    }

    // 3. Clientes envolvidos
    const clienteIds = Array.from(new Set(contratos.map((c) => c.cliente_id).filter(Boolean)));
    const clientesMap = new Map<string, any>();
    if (clienteIds.length > 0) {
      const { data: cliData } = await supabase
        .from('clientes')
        .select('id, nome, telefone, cpf, limite_crediario, dia_vencimento_crediario')
        .in('id', clienteIds);
      for (const cli of (cliData || []) as any[]) {
        clientesMap.set(cli.id, cli);
      }
    }

    // 4. Ler vw_crediario_resumo_vencimento (consolida parcelas abertas por cliente e data_vencimento)
    const viewByClient = new Map<
      string,
      Array<{ data_vencimento: string; total_aberto: number; qtd_parcelas: number }>
    >();
    try {
      let vQuery = supabase.from('vw_crediario_resumo_vencimento').select('*');
      if (resolvedEmpresaId) {
        vQuery = vQuery.eq('empresa_id', resolvedEmpresaId);
      }
      const { data: vData, error: vErr } = await vQuery;
      if (!vErr && Array.isArray(vData)) {
        for (const row of vData as any[]) {
          if (!row.cliente_id || !row.data_vencimento) continue;
          const dv = String(row.data_vencimento).slice(0, 10);
          const total =
            Number(row.valor_aberto ?? row.total_aberto ?? row.saldo_aberto ?? 0) || 0;
          const qtd = Number(row.qtd_parcelas ?? 1) || 1;
          const list = viewByClient.get(row.cliente_id) || [];
          list.push({ data_vencimento: dv, total_aberto: total, qtd_parcelas: qtd });
          viewByClient.set(row.cliente_id, list);
        }
      }
    } catch {
      // Fallback para agregação das parcelas já carregadas
    }

    // 5. Recebido no mês em movimentacoes_financeiras referentes ao crediário
    let recebidoNoMes = 0;
    try {
      let movQuery = supabase
        .from('movimentacoes_financeiras')
        .select('tipo, valor, data_movimentacao, descricao, categoria')
        .gte('data_movimentacao', `${mesPrefix}-01`);

      if (resolvedEmpresaId) {
        movQuery = movQuery.eq('empresa_id', resolvedEmpresaId);
      }

      const { data: movs } = await movQuery;
      if (Array.isArray(movs)) {
        for (const m of movs as any[]) {
          const desc = String(m.descricao || '').toLowerCase();
          const cat = String(m.categoria || '').toLowerCase();
          const isCrediario =
            desc.includes('crediário') ||
            desc.includes('crediario') ||
            cat.includes('crediário') ||
            cat.includes('crediario');
          if (!isCrediario) continue;
          const val = Number(m.valor) || 0;
          if (m.tipo === 'entrada' || m.tipo === 'receita') recebidoNoMes += val;
          else if (m.tipo === 'estorno') recebidoNoMes -= val;
        }
      }
    } catch {
      recebidoNoMes = parcelas
        .filter((p) => p.data_pagamento && String(p.data_pagamento).startsWith(mesPrefix))
        .reduce((acc, p) => acc + (Number(p.valor_pago) || 0), 0);
    }
    if (recebidoNoMes < 0) recebidoNoMes = 0;

    // 6. Agrupar por cliente
    const parcelasPorContrato = new Map<string, CrediarioParcela[]>();
    for (const p of parcelas) {
      const list = parcelasPorContrato.get(p.contrato_id) || [];
      list.push(p);
      parcelasPorContrato.set(p.contrato_id, list);
    }

    const groupedMap = new Map<string, ClienteCrediarioAgrupado>();
    for (const c of contratos) {
      const cParcelas = parcelasPorContrato.get(c.id) || [];
      const cli = clientesMap.get(c.cliente_id);
      const existing = groupedMap.get(c.cliente_id);
      if (existing) {
        existing.contratos.push({ ...c, parcelas: cParcelas });
      } else {
        groupedMap.set(c.cliente_id, {
          resumo: {
            cliente_id: c.cliente_id,
            cliente_nome: cli?.nome || 'Cliente',
            telefone: cli?.telefone || null,
            cpf: cli?.cpf || null,
            limite_crediario: cli?.limite_crediario ?? null,
            dia_vencimento_crediario: cli?.dia_vencimento_crediario ?? null,
            saldo_aberto: 0,
            valor_vencido: 0,
            valor_vence_hoje: 0,
            valor_a_vencer: 0,
            qtd_contratos_ativos: 0,
            qtd_parcelas_abertas: 0,
            proximo_vencimento: null,
          },
          contratos: [{ ...c, parcelas: cParcelas }],
          porVencimento: [],
        });
      }
    }

    let totalEmCrediario = 0;
    let totalVencidos = 0;
    let totalVenceHoje = 0;

    const clientesList: ClienteCrediarioAgrupado[] = [];
    for (const item of groupedMap.values()) {
      const vencMap = new Map<string, { total: number; qtd: number }>();
      let calcSaldo = 0;
      let calcVencido = 0;
      let calcHoje = 0;
      let calcAVencer = 0;
      let qtdAbertas = 0;
      let qtdContratosAbertos = 0;
      let nextDue: string | null = null;

      for (const ct of item.contratos) {
        let hasOpen = false;
        for (const p of ct.parcelas) {
          if (p.status === 'cancelada' || p.status === 'pago') continue;
          const rest = Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0));
          if (rest <= 0.009) continue;
          hasOpen = true;
          qtdAbertas += 1;
          calcSaldo += rest;

          const dv = String(p.data_vencimento || '').slice(0, 10);
          if (dv && (!nextDue || dv < nextDue)) nextDue = dv;
          if (dv && dv < hoje) calcVencido += rest;
          else if (dv === hoje) calcHoje += rest;
          else calcAVencer += rest;

          if (dv) {
            const cur = vencMap.get(dv) || { total: 0, qtd: 0 };
            cur.total += rest;
            cur.qtd += 1;
            vencMap.set(dv, cur);
          }
        }
        if (hasOpen || ct.status === 'aberto') qtdContratosAbertos += 1;
      }

      // Usa agrupamento da view quando disponível
      const viewRows = viewByClient.get(item.resumo.cliente_id);
      if (viewRows && viewRows.length > 0) {
        item.porVencimento = viewRows
          .sort((a, b) => a.data_vencimento.localeCompare(b.data_vencimento))
          .map((vr) => ({
            ...vr,
            status:
              vr.data_vencimento < hoje
                ? 'vencida'
                : vr.data_vencimento === hoje
                ? 'hoje'
                : 'pendente',
          }));
      } else {
        item.porVencimento = Array.from(vencMap.entries())
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([data_vencimento, info]) => ({
            data_vencimento,
            total_aberto: Number(info.total.toFixed(2)),
            qtd_parcelas: info.qtd,
            status:
              data_vencimento < hoje
                ? 'vencida'
                : data_vencimento === hoje
                ? 'hoje'
                : 'pendente',
          }));
      }

      item.resumo = {
        ...item.resumo,
        saldo_aberto: Number(calcSaldo.toFixed(2)),
        valor_vencido: Number(calcVencido.toFixed(2)),
        valor_vence_hoje: Number(calcHoje.toFixed(2)),
        valor_a_vencer: Number(calcAVencer.toFixed(2)),
        qtd_contratos_ativos: qtdContratosAbertos,
        qtd_parcelas_abertas: qtdAbertas,
        proximo_vencimento: nextDue,
      };

      totalEmCrediario += item.resumo.saldo_aberto;
      totalVencidos += item.resumo.valor_vencido;
      totalVenceHoje += item.resumo.valor_vence_hoje;

      clientesList.push(item);
    }

    clientesList.sort((a, b) => {
      if (a.resumo.valor_vencido > 0 && b.resumo.valor_vencido <= 0) return -1;
      if (b.resumo.valor_vencido > 0 && a.resumo.valor_vencido <= 0) return 1;
      if (a.resumo.valor_vence_hoje > 0 && b.resumo.valor_vence_hoje <= 0) return -1;
      if (b.resumo.valor_vence_hoje > 0 && a.resumo.valor_vence_hoje <= 0) return 1;
      return b.resumo.saldo_aberto - a.resumo.saldo_aberto;
    });

    return {
      data: {
        clientes: clientesList,
        totalEmCrediario: Number(totalEmCrediario.toFixed(2)),
        totalVencidos: Number(totalVencidos.toFixed(2)),
        totalVenceHoje: Number(totalVenceHoje.toFixed(2)),
        recebidoNoMes: Number(recebidoNoMes.toFixed(2)),
        schemaMissing: false,
      },
      error: null,
    };
  } catch (err: any) {
    return { data: empty, error: err };
  }
}

/**
 * RPC exata:
 * rpc_baixar_crediario_fifo(p_empresa_id, p_cliente_id, p_valor_pagamento, p_forma_pagamento, p_data_pagamento, p_observacao)
 */
export async function baixarCrediarioFifo(params: {
  empresaId: string | null;
  clienteId: string;
  valorPago: number;
  formaPagamento: string;
  dataPagamento: string;
  observacao?: string;
}): Promise<{ ok: boolean; data?: any; error?: any }> {
  const { empresaId, clienteId, valorPago, formaPagamento, dataPagamento, observacao } = params;
  const resolvedEmpresaId = empresaId || getActiveEmpresaId();

  if (!clienteId || valorPago <= 0) {
    return { ok: false, error: { message: 'Informe um valor de pagamento maior que zero.' } };
  }

  try {
    const { data, error } = await supabase.rpc('rpc_baixar_crediario_fifo', {
      p_empresa_id: resolvedEmpresaId,
      p_cliente_id: clienteId,
      p_valor_pagamento: Number(valorPago.toFixed(2)),
      p_forma_pagamento: formaPagamento,
      p_data_pagamento: dataPagamento,
      p_observacao: observacao?.trim() || null,
    });

    if (error) {
      return { ok: false, error };
    }

    return { ok: true, data };
  } catch (err: any) {
    return { ok: false, error: err };
  }
}

export function buildCrediarioCarneMessage(params: {
  lojaNome: string;
  cliente: ClienteCrediarioAgrupado;
  chavePix?: string | null;
}): string {
  const { lojaNome, cliente, chavePix } = params;
  const { resumo, contratos, porVencimento } = cliente;
  const lines: string[] = [
    `*${lojaNome} — Resumo do Crediário*`,
    `Olá, *${resumo.cliente_nome}*! Segue o resumo atualizado do seu crediário:`,
    '',
  ];

  const ativos = contratos.filter((c) =>
    c.parcelas.some((p) => p.status !== 'pago' && p.status !== 'cancelada')
  );

  if (ativos.length > 0) {
    lines.push('*Contratos Ativos:*');
    ativos.forEach((ct, idx) => {
      const pagas = ct.parcelas.filter((p) => p.status === 'pago').length;
      const total = ct.parcelas.length || ct.qtd_parcelas;
      const restantes = Math.max(0, total - pagas);
      const saldoCt = ct.parcelas
        .filter((p) => p.status !== 'pago' && p.status !== 'cancelada')
        .reduce(
          (acc, p) => acc + Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0)),
          0
        );
      lines.push(
        `• Contrato #${idx + 1}${ct.descricao ? ` (${ct.descricao})` : ''}: ${pagas}/${total} pagas · ${restantes} restante(s) · Saldo: ${formatBRL(saldoCt)}`
      );
    });
    lines.push('');
  }

  if (porVencimento.length > 0) {
    lines.push('*Próximos Vencimentos (consolidados):*');
    porVencimento.slice(0, 6).forEach((v) => {
      const tag = v.status === 'vencida' ? ' (VENCIDA)' : v.status === 'hoje' ? ' (HOJE)' : '';
      lines.push(`• ${formatarDataBR(v.data_vencimento)}: ${formatBRL(v.total_aberto)}${tag}`);
    });
    lines.push('');
  }

  if (resumo.proximo_vencimento) {
    lines.push(`Próximo vencimento: *${formatarDataBR(resumo.proximo_vencimento)}*`);
  }
  lines.push(`*Saldo Total em Aberto: ${formatBRL(resumo.saldo_aberto)}*`);
  if (chavePix) {
    lines.push('');
    lines.push(`PIX para pagamento: ${chavePix}`);
  }
  lines.push('');
  lines.push('Qualquer dúvida, estamos à disposição!');
  return lines.join('\n');
}

export function buildCrediarioComprovanteMessage(params: {
  lojaNome: string;
  clienteNome: string;
  valorPago: number;
  formaPagamento: string;
  dataPagamento: string;
  saldoRestante: number;
}): string {
  const { lojaNome, clienteNome, valorPago, formaPagamento, dataPagamento, saldoRestante } = params;
  const formaMap: Record<string, string> = {
    pix: 'PIX',
    dinheiro: 'Dinheiro',
    cartao: 'Cartão',
    transferencia: 'Transferência',
  };
  const formaLabel = formaMap[formaPagamento] || formaPagamento;
  return [
    `*${lojaNome} — Comprovante de Pagamento*`,
    `Cliente: *${clienteNome}*`,
    `Valor recebido: *${formatBRL(valorPago)}*`,
    `Forma de pagamento: ${formaLabel}`,
    `Data: ${formatarDataBR(dataPagamento)}`,
    `Saldo restante no crediário: *${formatBRL(Math.max(0, saldoRestante))}*`,
    '',
    'Obrigado pela preferência!',
  ].join('\n');
}
