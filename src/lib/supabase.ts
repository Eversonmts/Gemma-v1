import { createClient, SupabaseClient } from '@supabase/supabase-js';

export const LS_SUPABASE_URL_KEY = 'gema_supabase_url';
export const LS_SUPABASE_ANON_KEY = 'gema_supabase_anon_key';
const MOCK_DB_STORAGE_KEY = 'gema_local_tables_v4';

export interface SupabaseConfigInfo {
  url: string;
  anonKey: string;
  source: 'env' | 'localStorage' | 'mock';
}

export function getSupabaseConfig(): SupabaseConfigInfo {
  const envUrl = (import.meta.env.VITE_SUPABASE_URL || '').trim();
  const envKey = (import.meta.env.VITE_SUPABASE_ANON_KEY || '').trim();

  if (envUrl && envKey && /^https?:\/\//i.test(envUrl)) {
    return { url: envUrl, anonKey: envKey, source: 'env' };
  }

  try {
    const lsUrl = (window.localStorage.getItem(LS_SUPABASE_URL_KEY) || '').trim();
    const lsKey = (window.localStorage.getItem(LS_SUPABASE_ANON_KEY) || '').trim();
    if (lsUrl && lsKey && /^https?:\/\//i.test(lsUrl)) {
      return { url: lsUrl, anonKey: lsKey, source: 'localStorage' };
    }
  } catch {
    // ignore storage access errors
  }

  return { url: '', anonKey: '', source: 'mock' };
}

export function saveSupabaseConfig(url: string, anonKey: string): void {
  try {
    window.localStorage.setItem(LS_SUPABASE_URL_KEY, url.trim());
    window.localStorage.setItem(LS_SUPABASE_ANON_KEY, anonKey.trim());
  } catch {
    // ignore
  }
  activeClient = buildClient();
}

export function clearSupabaseConfig(): void {
  try {
    window.localStorage.removeItem(LS_SUPABASE_URL_KEY);
    window.localStorage.removeItem(LS_SUPABASE_ANON_KEY);
  } catch {
    // ignore
  }
  activeClient = buildClient();
}

// ---------------------------------------------------------------------------
// Local Fallback Database (mirrors the Supabase tables)
// ---------------------------------------------------------------------------

type TableName =
  | 'clientes'
  | 'produtos'
  | 'pedidos'
  | 'pedido_itens'
  | 'movimentacoes_financeiras'
  | 'revenda_pagamentos'
  | 'usuarios_equipe';

type MockDB = Record<TableName, any[]>;

function todayStr(offsetDays = 0): string {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function createInitialMockDB(): MockDB {
  const now = new Date().toISOString();
  const today = todayStr(0);
  const yesterday = todayStr(-1);

  const c1 = '11111111-1111-4111-8111-111111111111';
  const c2 = '11111111-1111-4111-8111-111111111112';
  const c3 = '11111111-1111-4111-8111-111111111113';

  const pRoot1 = '22222222-2222-4222-8222-222222222221';
  const pKit1 = '22222222-2222-4222-8222-222222222222';
  const pKit2 = '22222222-2222-4222-8222-222222222223';
  const pRoot2 = '22222222-2222-4222-8222-222222222224';

  const o1 = '33333333-3333-4333-8333-333333333331';
  const o2 = '33333333-3333-4333-8333-333333333332';
  const o3 = '33333333-3333-4333-8333-333333333333';

  const uAdmin = '77777777-7777-4777-8777-777777777770';
  const uSeller = '77777777-7777-4777-8777-777777777771';
  const uDriver = '77777777-7777-4777-8777-777777777772';

  return {
    usuarios_equipe: [
      {
        id: uAdmin,
        created_at: now,
        nome: 'Administrador',
        perfil: 'admin',
        codigo_acesso: '1234',
        ver_financeiro: true,
        ver_todos_clientes: true,
        editar_pedidos: true,
        mudar_status_entrega: true,
      },
      {
        id: uSeller,
        created_at: now,
        nome: 'Carlos Vendedor',
        perfil: 'vendedor',
        codigo_acesso: '1010',
        ver_financeiro: false,
        ver_todos_clientes: false,
        editar_pedidos: true,
        mudar_status_entrega: false,
      },
      {
        id: uDriver,
        created_at: now,
        nome: 'João Entregador',
        perfil: 'entregador',
        codigo_acesso: '2020',
        ver_financeiro: false,
        ver_todos_clientes: false,
        editar_pedidos: false,
        mudar_status_entrega: true,
      },
    ],
    clientes: [
      {
        id: c1,
        created_at: now,
        nome: 'Mariana Costa',
        telefone: '(41) 99842-1120',
        endereco: 'Rua XV de Novembro, 1020',
        bairro: 'Centro',
        taxa_entrega_padrao: 5,
        observacoes: 'Portão azul, interfone 12',
        tipo_cliente: 'final',
        preco_padrao_revenda: null,
        saldo_devedor: 0,
        data_ultima_entrega: null,
        vendedor_id: uSeller,
        vendedor_nome: 'Carlos Vendedor',
      },
      {
        id: c2,
        created_at: now,
        nome: 'Padaria Pão Quente',
        telefone: '(41) 99710-4455',
        endereco: 'Av. Sete de Setembro, 3840',
        bairro: 'Batel',
        taxa_entrega_padrao: 0,
        observacoes: 'Entregar nos fundos antes das 16h',
        tipo_cliente: 'revenda',
        preco_padrao_revenda: 24.0,
        saldo_devedor: 120.0,
        data_ultima_entrega: yesterday,
        vendedor_id: uAdmin,
        vendedor_nome: 'Administrador',
      },
      {
        id: c3,
        created_at: now,
        nome: 'Rafael Mendes',
        telefone: '(41) 99612-8833',
        endereco: 'Rua Mateus Leme, 2140',
        bairro: 'São Lourenço',
        taxa_entrega_padrao: 8,
        observacoes: 'Troco para R$ 100 quando pagar em dinheiro',
        tipo_cliente: 'final',
        preco_padrao_revenda: null,
        saldo_devedor: 0,
        data_ultima_entrega: null,
        vendedor_id: uAdmin,
        vendedor_nome: 'Administrador',
      },
    ],
    produtos: [
      {
        id: pRoot1,
        created_at: now,
        nome: 'Galinha Caipira',
        variacao: 'Unidade inteira',
        preco_custo: 18.0,
        preco_venda: 32.0,
        estoque_atual: 40,
        ativo: true,
        tipo_produto: 'raiz',
        produto_raiz_id: null,
        quantidade_por_kit: 1,
      },
      {
        id: pKit1,
        created_at: now,
        nome: 'Kit 4 Galinhas',
        variacao: 'Pacote econômico 4 un',
        preco_custo: 72.0,
        preco_venda: 118.0,
        estoque_atual: 0,
        ativo: true,
        tipo_produto: 'kit',
        produto_raiz_id: pRoot1,
        quantidade_por_kit: 4,
      },
      {
        id: pKit2,
        created_at: now,
        nome: 'Avulsa 1 Galinha',
        variacao: 'Embalagem unitária',
        preco_custo: 18.0,
        preco_venda: 34.0,
        estoque_atual: 0,
        ativo: true,
        tipo_produto: 'kit',
        produto_raiz_id: pRoot1,
        quantidade_por_kit: 1,
      },
      {
        id: pRoot2,
        created_at: now,
        nome: 'Ovos Caipiras',
        variacao: 'Bandeja 30 un',
        preco_custo: 16.5,
        preco_venda: 28.0,
        estoque_atual: 24,
        ativo: true,
        tipo_produto: 'raiz',
        produto_raiz_id: null,
        quantidade_por_kit: 1,
      },
    ],
    pedidos: [
      {
        id: o1,
        created_at: now,
        cliente_id: c1,
        cliente_nome: 'Mariana Costa',
        status: 'pendente',
        forma_pagamento: 'pix',
        status_pagamento: 'pago',
        valor_produtos: 118.0,
        taxa_entrega: 5.0,
        valor_total: 123.0,
        lucro_estimado: 46.0,
        data_entrega: today,
        observacoes: 'Ligar ao chegar',
        vendedor_id: uSeller,
        vendedor_nome: 'Carlos Vendedor',
      },
      {
        id: o2,
        created_at: now,
        cliente_id: c3,
        cliente_nome: 'Rafael Mendes',
        status: 'em_rota',
        forma_pagamento: 'dinheiro',
        status_pagamento: 'pago',
        valor_produtos: 62.0,
        taxa_entrega: 8.0,
        valor_total: 70.0,
        lucro_estimado: 27.5,
        data_entrega: today,
        observacoes: 'Troco para R$ 100',
        vendedor_id: uAdmin,
        vendedor_nome: 'Administrador',
      },
      {
        id: o3,
        created_at: now,
        cliente_id: c2,
        cliente_nome: 'Padaria Pão Quente',
        status: 'entregue',
        forma_pagamento: 'fiado',
        status_pagamento: 'fiado',
        valor_produtos: 120.0,
        taxa_entrega: 0,
        valor_total: 120.0,
        lucro_estimado: 30.0,
        data_entrega: yesterday,
        observacoes: 'Entrega semanal revenda',
        vendedor_id: uAdmin,
        vendedor_nome: 'Administrador',
      },
    ],
    pedido_itens: [
      {
        id: '44444444-4444-4444-8444-444444444441',
        pedido_id: o1,
        produto_id: pKit1,
        produto_nome: 'Kit 4 Galinhas (Pacote econômico 4 un)',
        quantidade: 1,
        preco_unitario_venda: 118.0,
        preco_unitario_custo: 72.0,
      },
      {
        id: '44444444-4444-4444-8444-444444444442',
        pedido_id: o2,
        produto_id: pKit2,
        produto_nome: 'Avulsa 1 Galinha (Embalagem unitária)',
        quantidade: 1,
        preco_unitario_venda: 34.0,
        preco_unitario_custo: 18.0,
      },
      {
        id: '44444444-4444-4444-8444-444444444443',
        pedido_id: o2,
        produto_id: pRoot2,
        produto_nome: 'Ovos Caipiras (Bandeja 30 un)',
        quantidade: 1,
        preco_unitario_venda: 28.0,
        preco_unitario_custo: 16.5,
      },
      {
        id: '44444444-4444-4444-8444-444444444445',
        pedido_id: o3,
        produto_id: pRoot1,
        produto_nome: 'Galinha Caipira (Unidade inteira)',
        quantidade: 5,
        preco_unitario_venda: 24.0,
        preco_unitario_custo: 18.0,
      },
    ],
    movimentacoes_financeiras: [
      {
        id: '55555555-5555-4555-8555-555555555551',
        created_at: now,
        tipo: 'saida',
        categoria: 'Combustível',
        descricao: 'Abastecimento moto de entregas',
        valor: 32.0,
        data_movimentacao: today,
      },
      {
        id: '55555555-5555-4555-8555-555555555552',
        created_at: now,
        tipo: 'saida',
        categoria: 'Embalagem',
        descricao: 'Sacolas kraft e etiquetas',
        valor: 18.5,
        data_movimentacao: yesterday,
      },
    ],
    revenda_pagamentos: [
      {
        id: '66666666-6666-4666-8666-666666666661',
        created_at: now,
        cliente_id: c2,
        pedido_id: o3,
        tipo_lancamento: 'entrega_fiado',
        valor: 120.0,
      },
    ],
  };
}

function createMockSupabaseClient(): SupabaseClient {
  let memoryDB: MockDB | null = null;

  const loadDB = (): MockDB => {
    if (memoryDB) return memoryDB;
    try {
      const raw = window.localStorage.getItem(MOCK_DB_STORAGE_KEY);
      if (raw) {
        memoryDB = { ...createInitialMockDB(), ...JSON.parse(raw) };
        return memoryDB!;
      }
    } catch {
      // ignore storage issues
    }
    memoryDB = createInitialMockDB();
    saveDB(memoryDB);
    return memoryDB;
  };

  const saveDB = (db: MockDB) => {
    memoryDB = db;
    try {
      window.localStorage.setItem(MOCK_DB_STORAGE_KEY, JSON.stringify(db));
    } catch {
      // ignore
    }
  };

  const genId = () =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  const hydrate = (table: TableName, rows: any[], selectCols: string) => {
    const db = loadDB();
    if (table !== 'pedidos') return rows.map((r) => ({ ...r }));

    return rows.map((row) => {
      const copy = { ...row };
      if (selectCols.includes('pedido_itens(')) {
        copy.pedido_itens = db.pedido_itens.filter((it) => it.pedido_id === row.id);
      }
      if (selectCols.includes('clientes(')) {
        const cli = db.clientes.find((c) => c.id === row.cliente_id);
        copy.clientes = cli
          ? {
              id: cli.id,
              nome: cli.nome,
              telefone: cli.telefone,
              endereco: cli.endereco,
              bairro: cli.bairro,
              tipo_cliente: cli.tipo_cliente || 'final',
              preco_padrao_revenda: cli.preco_padrao_revenda ?? null,
            }
          : null;
      }
      return copy;
    });
  };

  const createQueryBuilder = (table: TableName) => {
    let op: 'select' | 'insert' | 'update' | 'delete' = 'select';
    let selectCols = '*';
    let returnRows = false;
    let payload: any = null;
    const predicates: Array<(row: any) => boolean> = [];
    let orderBy: { col: string; ascending: boolean } | null = null;
    let limitNum: number | null = null;
    let mode: 'many' | 'single' | 'maybeSingle' = 'many';

    const execute = async (): Promise<{ data: any; error: any }> => {
      const db = loadDB();
      const list = db[table] || [];
      const matches = (row: any) => predicates.every((fn) => fn(row));

      if (op === 'select') {
        let rows = list.filter(matches);
        if (orderBy) {
          const { col, ascending } = orderBy;
          rows = [...rows].sort((a, b) => {
            const av = a[col] ?? '';
            const bv = b[col] ?? '';
            if (av < bv) return ascending ? -1 : 1;
            if (av > bv) return ascending ? 1 : -1;
            return 0;
          });
        }
        if (limitNum !== null) rows = rows.slice(0, limitNum);
        const hydrated = hydrate(table, rows, selectCols);

        if (mode === 'single') {
          if (hydrated.length === 0) {
            return { data: null, error: { message: 'Registro não encontrado' } };
          }
          return { data: hydrated[0], error: null };
        }
        if (mode === 'maybeSingle') {
          return { data: hydrated[0] ?? null, error: null };
        }
        return { data: hydrated, error: null };
      }

      if (op === 'insert') {
        const items = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
          id: item.id || genId(),
          created_at: item.created_at || new Date().toISOString(),
          ...item,
        }));
        db[table] = [...items, ...list];
        saveDB(db);
        if (mode === 'single') return { data: items[0], error: null };
        if (mode === 'maybeSingle') return { data: items[0] ?? null, error: null };
        return { data: items, error: null };
      }

      if (op === 'update') {
        const updated: any[] = [];
        db[table] = list.map((row) => {
          if (matches(row)) {
            const next = { ...row, ...payload };
            updated.push(next);
            return next;
          }
          return row;
        });
        saveDB(db);
        if (mode === 'single') return { data: updated[0] ?? null, error: null };
        return { data: returnRows ? updated : null, error: null };
      }

      if (op === 'delete') {
        const removed = list.filter(matches);
        db[table] = list.filter((row) => !matches(row));
        saveDB(db);
        return { data: returnRows ? removed : null, error: null };
      }

      return { data: null, error: null };
    };

    const builder: any = {
      select(cols = '*') {
        if (op === 'select') selectCols = cols;
        else {
          returnRows = true;
          selectCols = cols;
        }
        return builder;
      },
      insert(values: any) {
        op = 'insert';
        payload = values;
        return builder;
      },
      update(values: any) {
        op = 'update';
        payload = values;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        predicates.push((row) => row[col] === val);
        return builder;
      },
      in(col: string, vals: any[]) {
        predicates.push((row) => vals.includes(row[col]));
        return builder;
      },
      gte(col: string, val: any) {
        predicates.push((row) => (row[col] ?? '') >= val);
        return builder;
      },
      lte(col: string, val: any) {
        predicates.push((row) => (row[col] ?? '') <= val);
        return builder;
      },
      order(col: string, opts?: { ascending?: boolean }) {
        orderBy = { col, ascending: opts?.ascending !== false };
        return builder;
      },
      limit(n: number) {
        limitNum = n;
        return builder;
      },
      single() {
        mode = 'single';
        return builder;
      },
      maybeSingle() {
        mode = 'maybeSingle';
        return builder;
      },
      then(onFulfilled: any, onRejected: any) {
        return execute().then(onFulfilled, onRejected);
      },
    };

    return builder;
  };

  return {
    from: (table: TableName) => createQueryBuilder(table),
  } as unknown as SupabaseClient;
}

function buildClient(): SupabaseClient {
  const cfg = getSupabaseConfig();
  if (cfg.source !== 'mock') {
    return createClient(cfg.url, cfg.anonKey);
  }
  return createMockSupabaseClient();
}

let activeClient: SupabaseClient = buildClient();

export function getSupabaseClient(): SupabaseClient {
  return activeClient;
}

export async function testSupabaseConnection(
  url: string,
  anonKey: string
): Promise<{ ok: boolean; error?: { message: string; details?: string | null } }> {
  try {
    if (!/^https?:\/\//i.test(url.trim())) {
      return {
        ok: false,
        error: { message: 'URL inválida. Deve começar com https://', details: null },
      };
    }
    const client = createClient(url.trim(), anonKey.trim());
    const { error } = await client.from('produtos').select('id').limit(1);
    if (error) {
      return {
        ok: false,
        error: {
          message: error.message,
          details: error.details || error.hint || null,
        },
      };
    }
    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: { message: err?.message || 'Falha ao conectar', details: err?.details || null },
    };
  }
}

export const supabase: SupabaseClient = new Proxy({} as SupabaseClient, {
  get(_target, prop) {
    const client = activeClient as any;
    const value = client[prop];
    return typeof value === 'function' ? value.bind(client) : value;
  },
});
