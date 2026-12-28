import { supabase } from './supabase';
import { formatBRL, formatarDataBR, getHojeLocalISO } from './format';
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
 * Se a data base já passou (ou for igual/menor que hoje) no mês atual, inicia no mês seguinte.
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
  const monthIdx = (parseInt(mStr, 10) || new Date().getMonth() + 1) - 1; // 0..11
  const day = parseInt(dStr, 10) || new Date().getDate();

  // Se o dia de vencimento já passou no mês atual, começa no mês seguinte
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
 * Soma GREATEST(valor_parcela - valor_pago, 0) das parcelas abertas do cliente.
 */
export async function fetchSaldoAbertoCrediarioCliente(
  clienteId: string,
  empresaId?: string | null
): Promise<{ saldoAberto: number; error: any | null }> {
  if (!clienteId) return { saldoAberto: 0, error: null };

  try {
    // Tenta buscar diretamente pelas parcelas vinculadas ao cliente
    let query = supabase
      .from('crediario_parcelas')
      .select('id, valor_parcela, valor_pago, status, contrato_id')
      .eq('cliente_id', clienteId)
      .neq('status', 'paga')
      .neq('status', 'cancelada');

    if (empresaId) {
      query = query.or(`empresa_id.eq.${empresaId},empresa_id.is.null`);
    }

    let { data, error } = await query;

    // Caso a coluna cliente_id não exista em crediario_parcelas, busca via crediario_contratos
    if (error && (String(error.message || '').toLowerCase().includes('cliente_id') || String(error.message || '').toLowerCase().includes('empresa_id'))) {
      const { data: contratos, error: cErr } = await supabase
        .from('crediario_contratos')
        .select('id')
        .eq('cliente_id', clienteId)
        .neq('status', 'cancelado');

      if (cErr) {
        if (isSchemaMissingError(cErr)) return { saldoAberto: 0, error: null };
        return { saldoAberto: 0, error: cErr };
      }

      const ids = (contratos || []).map((c: any) => c.id).filter(Boolean);
      if (ids.length === 0) return { saldoAberto: 0, error: null };

      const retry = await supabase
        .from('crediario_parcelas')
        .select('id, valor_parcela, valor_pago, status, contrato_id')
        .in('contrato_id', ids)
        .neq('status', 'paga')
        .neq('status', 'cancelada');
      data = retry.data;
      error = retry.error;
    }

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
 * Insere um NOVO contrato em crediario_contratos + suas parcelas em crediario_parcelas.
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

  const parcelas = previewParcelasCrediario(valorTotal, qtdParcelas, diaVencimento, baseDateISO);

  try {
    const contratoPayload: Record<string, any> = {
      cliente_id: clienteId,
      pedido_id: pedidoId,
      valor_total: Number(valorTotal.toFixed(2)),
      qtd_parcelas: parcelas.length,
      dia_vencimento: Math.max(1, Math.min(28, Math.floor(diaVencimento))),
      status: 'ativo',
      observacoes: observacoes?.trim() || null,
      ...(empresaId ? { empresa_id: empresaId } : {}),
      ...(motivoOverrideLimite ? { motivo_override_limite: motivoOverrideLimite.trim() } : {}),
      ...(aprovadoPor ? { aprovado_por: aprovadoPor } : {}),
    };

    let { data: contratoData, error: cErr } = await supabase
      .from('crediario_contratos')
      .insert([contratoPayload])
      .select('id')
      .single();

    // Retry removendo colunas opcionais caso não existam na migração
    if (cErr && String(cErr.code) === '42703' || String(cErr?.code) === 'PGRST204') {
      const msg = String(cErr.message || '').toLowerCase();
      if (msg.includes('motivo_override_limite')) delete contratoPayload.motivo_override_limite;
      if (msg.includes('aprovado_por')) delete contratoPayload.aprovado_por;
      if (msg.includes('empresa_id')) delete contratoPayload.empresa_id;
      if (msg.includes('observacoes')) delete contratoPayload.observacoes;
      const retry = await supabase
        .from('crediario_contratos')
        .insert([contratoPayload])
        .select('id')
        .single();
      contratoData = retry.data;
      cErr = retry.error;
    }

    if (cErr || !contratoData?.id) {
      return { ok: false, error: cErr || new Error('Contrato não retornado pelo banco.') };
    }

    const parcelasPayload: Array<Record<string, any>> = parcelas.map((p) => ({
      contrato_id: contratoData!.id,
      cliente_id: clienteId,
      numero_parcela: p.numero,
      valor_parcela: Number(p.valor.toFixed(2)),
      valor_pago: 0,
      data_vencimento: p.dataVencimento,
      status: 'aberta',
      ...(empresaId ? { empresa_id: empresaId } : {}),
    }));

    let { error: pErr } = await supabase
      .from('crediario_parcelas')
      .insert(parcelasPayload);

    if (pErr && (String(pErr.code) === '42703' || String(pErr.code) === 'PGRST204')) {
      const cleaned = parcelasPayload.map((row) => {
        const copy = { ...row };
        const msg = String(pErr!.message || '').toLowerCase();
        if (msg.includes('cliente_id')) delete copy.cliente_id;
        if (msg.includes('empresa_id')) delete copy.empresa_id;
        return copy;
      });
      const retry = await supabase.from('crediario_parcelas').insert(cleaned);
      pErr = retry.error;
    }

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
    status: 'vencida' | 'hoje' | 'aberta';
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
  const hoje = getHojeLocalISO();
  const mesPrefix = hoje.slice(0, 7); // YYYY-MM

  const empty: CrediarioDashboardData = {
    clientes: [],
    totalEmCrediario: 0,
    totalVencidos: 0,
    totalVenceHoje: 0,
    recebidoNoMes: 0,
    schemaMissing: false,
  };

  try {
    // 1. Buscar contratos e parcelas
    let cQuery = supabase
      .from('crediario_contratos')
      .select('*')
      .order('created_at', { ascending: false });
    if (empresaId) {
      cQuery = cQuery.or(`empresa_id.eq.${empresaId},empresa_id.is.null`);
    }
    let { data: contratosData, error: cErr } = await cQuery;
    if (cErr && String(cErr.message || '').toLowerCase().includes('empresa_id')) {
      const retry = await supabase
        .from('crediario_contratos')
        .select('*')
        .order('created_at', { ascending: false });
      contratosData = retry.data;
      cErr = retry.error;
    }

    if (cErr) {
      if (isSchemaMissingError(cErr)) {
        return { data: { ...empty, schemaMissing: true }, error: null };
      }
      return { data: empty, error: cErr };
    }

    const contratos = ((contratosData || []) as CrediarioContrato[]).filter(
      (c) => c.status !== 'cancelado'
    );

    const contratoIds = contratos.map((c) => c.id);
    let parcelas: CrediarioParcela[] = [];
    if (contratoIds.length > 0) {
      const { data: pData, error: pErr } = await supabase
        .from('crediario_parcelas')
        .select('*')
        .in('contrato_id', contratoIds)
        .order('data_vencimento', { ascending: true })
        .order('numero_parcela', { ascending: true });
      if (pErr) {
        if (isSchemaMissingError(pErr)) {
          return { data: { ...empty, schemaMissing: true }, error: null };
        }
        return { data: empty, error: pErr };
      }
      parcelas = (pData || []) as CrediarioParcela[];
    }

    // 2. Buscar clientes envolvidos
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

    // 3. Tentar ler vw_crediario_resumo_vencimento (preferencial)
    const viewResumoMap = new Map<string, CrediarioResumoVencimento>();
    try {
      let vQuery = supabase.from('vw_crediario_resumo_vencimento').select('*');
      if (empresaId) {
        vQuery = vQuery.or(`empresa_id.eq.${empresaId},empresa_id.is.null`);
      }
      let { data: vData, error: vErr } = await vQuery;
      if (vErr && String(vErr.message || '').toLowerCase().includes('empresa_id')) {
        const retry = await supabase.from('vw_crediario_resumo_vencimento').select('*');
        vData = retry.data;
        vErr = retry.error;
      }
      if (!vErr && Array.isArray(vData)) {
        for (const row of vData as any[]) {
          if (row.cliente_id) {
            viewResumoMap.set(row.cliente_id, {
              cliente_id: row.cliente_id,
              cliente_nome: row.cliente_nome || clientesMap.get(row.cliente_id)?.nome || 'Cliente',
              telefone: row.telefone ?? clientesMap.get(row.cliente_id)?.telefone ?? null,
              cpf: row.cpf ?? clientesMap.get(row.cliente_id)?.cpf ?? null,
              limite_crediario: row.limite_crediario ?? clientesMap.get(row.cliente_id)?.limite_crediario ?? null,
              dia_vencimento_crediario: row.dia_vencimento_crediario ?? clientesMap.get(row.cliente_id)?.dia_vencimento_crediario ?? null,
              saldo_aberto: Number(row.saldo_aberto) || 0,
              valor_vencido: Number(row.valor_vencido) || 0,
              valor_vence_hoje: Number(row.valor_vence_hoje) || 0,
              valor_a_vencer: Number(row.valor_a_vencer) || 0,
              qtd_contratos_ativos: Number(row.qtd_contratos_ativos) || 0,
              qtd_parcelas_abertas: Number(row.qtd_parcelas_abertas) || 0,
              proximo_vencimento: row.proximo_vencimento || row.menor_vencimento || null,
              status_vencimento: row.status_vencimento || null,
            });
          }
        }
      }
    } catch {
      // Fallback para agregação local abaixo
    }

    // 4. Recebido no mês em movimentacoes_financeiras referentes ao crediário
    let recebidoNoMes = 0;
    try {
      const { data: movs } = await supabase
        .from('movimentacoes_financeiras')
        .select('tipo, valor, data_movimentacao, descricao, categoria')
        .gte('data_movimentacao', `${mesPrefix}-01`);

      if (Array.isArray(movs)) {
        for (const m of movs as any[]) {
          const desc = String(m.descricao || '').toLowerCase();
          const cat = String(m.categoria || '').toLowerCase();
          const isCrediario = desc.includes('crediário') || desc.includes('crediario') || cat.includes('crediário') || cat.includes('crediario');
          if (!isCrediario) continue;
          const val = Number(m.valor) || 0;
          if (m.tipo === 'entrada' || m.tipo === 'receita') {
            recebidoNoMes += val;
          } else if (m.tipo === 'estorno') {
            recebidoNoMes -= val;
          }
        }
      }
    } catch {
      // Se falhar, soma a partir das parcelas pagas no mês
      recebidoNoMes = parcelas
        .filter((p) => p.data_pagamento && String(p.data_pagamento).startsWith(mesPrefix))
        .reduce((acc, p) => acc + (Number(p.valor_pago) || 0), 0);
    }

    if (recebidoNoMes < 0) recebidoNoMes = 0;

    // 5. Agrupar por cliente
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
        const viewResumo = viewResumoMap.get(c.cliente_id);
        groupedMap.set(c.cliente_id, {
          resumo: viewResumo || {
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
      let qtdContratosAtivos = 0;
      let nextDue: string | null = null;

      for (const ct of item.contratos) {
        let hasOpen = false;
        for (const p of ct.parcelas) {
          if (p.status === 'cancelada' || p.status === 'paga') continue;
          const rest = Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0));
          if (rest <= 0.009) continue;
          hasOpen = true;
          qtdAbertas += 1;
          calcSaldo += rest;

          const dv = String(p.data_vencimento || '').slice(0, 10);
          if (dv && (!nextDue || dv < nextDue)) {
            nextDue = dv;
          }
          if (dv && dv < hoje) {
            calcVencido += rest;
          } else if (dv === hoje) {
            calcHoje += rest;
          } else {
            calcAVencer += rest;
          }

          if (dv) {
            const cur = vencMap.get(dv) || { total: 0, qtd: 0 };
            cur.total += rest;
            cur.qtd += 1;
            vencMap.set(dv, cur);
          }
        }
        if (hasOpen || ct.status === 'ativo') qtdContratosAtivos += 1;
      }

      // Sempre consolida saldos reais das parcelas abertas para garantir precisão
      const saldoFinal = Number(calcSaldo.toFixed(2));
      const vencidoFinal = Number(calcVencido.toFixed(2));
      const hojeFinal = Number(calcHoje.toFixed(2));

      item.resumo = {
        ...item.resumo,
        saldo_aberto: saldoFinal,
        valor_vencido: vencidoFinal,
        valor_vence_hoje: hojeFinal,
        valor_a_vencer: Number(calcAVencer.toFixed(2)),
        qtd_contratos_ativos: qtdContratosAtivos,
        qtd_parcelas_abertas: qtdAbertas,
        proximo_vencimento: nextDue || item.resumo.proximo_vencimento,
      };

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
              : 'aberta',
        }));

      totalEmCrediario += saldoFinal;
      totalVencidos += vencidoFinal;
      totalVenceHoje += hojeFinal;

      clientesList.push(item);
    }

    // Ordena: vencidos primeiro, depois vence hoje, depois maior saldo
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
 * Baixa pagamento FIFO no crediário via RPC rpc_baixar_crediario_fifo.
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
  if (!clienteId || valorPago <= 0) {
    return { ok: false, error: { message: 'Informe um valor de pagamento maior que zero.' } };
  }

  try {
    let res = await supabase.rpc('rpc_baixar_crediario_fifo', {
      p_empresa_id: empresaId,
      p_cliente_id: clienteId,
      p_valor: Number(valorPago.toFixed(2)),
      p_forma_pagamento: formaPagamento,
      p_data_pagamento: dataPagamento,
      p_observacao: observacao?.trim() || null,
    });

    if (res.error && isSchemaMissingError(res.error)) {
      res = await supabase.rpc('rpc_baixar_crediario_fifo', {
        p_cliente_id: clienteId,
        p_valor_pago: Number(valorPago.toFixed(2)),
        p_forma_pagamento: formaPagamento,
        p_data_pagamento: dataPagamento,
      });
    }

    if (res.error) {
      return { ok: false, error: res.error };
    }

    return { ok: true, data: res.data };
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
    c.parcelas.some((p) => p.status !== 'paga' && p.status !== 'cancelada')
  );

  if (ativos.length > 0) {
    lines.push('*Contratos Ativos:*');
    ativos.forEach((ct, idx) => {
      const pagas = ct.parcelas.filter((p) => p.status === 'paga').length;
      const total = ct.parcelas.length || ct.qtd_parcelas;
      const restantes = Math.max(0, total - pagas);
      const saldoCt = ct.parcelas
        .filter((p) => p.status !== 'paga' && p.status !== 'cancelada')
        .reduce((acc, p) => acc + Math.max(0, (Number(p.valor_parcela) || 0) - (Number(p.valor_pago) || 0)), 0);
      lines.push(
        `• Contrato #${idx + 1}: ${pagas}/${total} pagas · ${restantes} restante(s) · Saldo: ${formatBRL(saldoCt)}`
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
  const lines = [
    `*${lojaNome} — Comprovante de Pagamento*`,
    `Cliente: *${clienteNome}*`,
    `Valor recebido: *${formatBRL(valorPago)}*`,
    `Forma de pagamento: ${formaLabel}`,
    `Data: ${formatarDataBR(dataPagamento)}`,
    `Saldo restante no crediário: *${formatBRL(Math.max(0, saldoRestante))}*`,
    '',
    'Obrigado pela preferência!',
  ];
  return lines.join('\n');
}
