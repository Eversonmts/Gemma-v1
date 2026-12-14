import { createClient, SupabaseClient, User, Session } from '@supabase/supabase-js';

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabaseAnonKey = import.meta.env.VITE_SUPABASE_ANON_KEY;

const hasSupabaseConfig =
  Boolean(supabaseUrl && supabaseAnonKey) &&
  /^https?:\/\//i.test(supabaseUrl);

// ---------------------------------------------------------------------------
// Local in-memory / localStorage mock for AI Studio when Supabase env vars
// are not configured, preventing boot crashes and enabling full UI preview.
// ---------------------------------------------------------------------------

const STORAGE_KEY = 'gema_mock_db_v1';
const LOGOUT_FLAG_KEY = 'gema_mock_logged_out';

type TableName =
  | 'profiles'
  | 'sellers'
  | 'drivers'
  | 'clients'
  | 'products'
  | 'kit_items'
  | 'orders'
  | 'order_items'
  | 'stock_movements'
  | 'transactions'
  | 'settings';

type MockDB = Record<TableName, any[]>;

const DEMO_ADMIN_ID = '00000000-0000-4000-8000-000000000001';
const DEMO_SELLER_ID = '00000000-0000-4000-8000-000000000011';
const DEMO_DRIVER_ID = '00000000-0000-4000-8000-000000000021';

function createInitialDB(): MockDB {
  const now = new Date().toISOString();
  const today = now.split('T')[0];

  const client1 = '10000000-0000-4000-8000-000000000001';
  const client2 = '10000000-0000-4000-8000-000000000002';
  const prod1 = '20000000-0000-4000-8000-000000000001';
  const prod2 = '20000000-0000-4000-8000-000000000002';
  const prod3 = '20000000-0000-4000-8000-000000000003';
  const order1 = '30000000-0000-4000-8000-000000000001';
  const order2 = '30000000-0000-4000-8000-000000000002';

  return {
    profiles: [
      {
        id: DEMO_ADMIN_ID,
        name: 'Administrador GEMA',
        email: 'mattos.mmn@gmail.com',
        photo_url: null,
        approved: true,
        role: 'admin',
        created_at: now,
        updated_at: now,
      },
      {
        id: '00000000-0000-4000-8000-000000000002',
        name: 'Carlos Vendedor',
        email: 'carlos@gema.local',
        photo_url: null,
        approved: true,
        role: 'seller',
        created_at: now,
        updated_at: now,
      },
    ],
    sellers: [
      {
        id: DEMO_SELLER_ID,
        name: 'Administrador GEMA',
        email: 'mattos.mmn@gmail.com',
        auth_uid: DEMO_ADMIN_ID,
        active: true,
        permissions: {
          can_edit_clients: true,
          can_view_finance: true,
          can_manage_stock: true,
          can_give_discount: true,
        },
        created_at: now,
        updated_at: now,
      },
    ],
    drivers: [
      {
        id: DEMO_DRIVER_ID,
        name: 'João Entregador',
        email: 'joao.entregas@gema.local',
        auth_uid: '',
        phone: '(41) 99999-1111',
        vehicle: 'Moto Honda CG',
        vehicle_plate: 'ABC-1234',
        payment_type: 'fixo',
        fixed_value: 15,
        active: true,
        created_at: now,
        updated_at: now,
      },
    ],
    clients: [
      {
        id: client1,
        name: 'Maria Silva',
        phone: '(41) 3333-1122',
        whatsapp: '(41) 99888-1122',
        address: 'Rua XV de Novembro',
        number: '1020',
        district: 'Centro',
        city: 'Curitiba',
        notes: 'Portão azul',
        type: 'final',
        cpf: '',
        birth_date: null,
        extra_details: '',
        lat: 0,
        lng: 0,
        created_at: now,
        updated_at: now,
      },
      {
        id: client2,
        name: 'Mercado Bom Preço',
        phone: '(41) 3222-4455',
        whatsapp: '(41) 99777-4455',
        address: 'Av. Sete de Setembro',
        number: '4500',
        district: 'Batel',
        city: 'Curitiba',
        notes: 'Entrega nos fundos',
        type: 'reseller',
        cpf: '',
        birth_date: null,
        extra_details: '',
        lat: 0,
        lng: 0,
        created_at: now,
        updated_at: now,
      },
    ],
    products: [
      {
        id: prod1,
        name: 'Galão Água Mineral 20L',
        category_id: 'bebidas',
        type: 'simple',
        cost_price: 6.5,
        sale_price: 15.0,
        stock: 48,
        min_stock: 10,
        commission_value: 1.5,
        active: true,
        image_url: '',
        is_virtual: false,
        created_at: now,
        updated_at: now,
      },
      {
        id: prod2,
        name: 'Fardo Água c/ Gás (12x500ml)',
        category_id: 'bebidas',
        type: 'simple',
        cost_price: 12.0,
        sale_price: 24.0,
        stock: 25,
        min_stock: 5,
        commission_value: 2.0,
        active: true,
        image_url: '',
        is_virtual: false,
        created_at: now,
        updated_at: now,
      },
      {
        id: prod3,
        name: 'Gás de Cozinha P13',
        category_id: 'gas',
        type: 'simple',
        cost_price: 82.0,
        sale_price: 115.0,
        stock: 18,
        min_stock: 5,
        commission_value: 5.0,
        active: true,
        image_url: '',
        is_virtual: false,
        created_at: now,
        updated_at: now,
      },
    ],
    kit_items: [],
    orders: [
      {
        id: order1,
        client_id: client1,
        seller_id: DEMO_SELLER_ID,
        driver_id: DEMO_DRIVER_ID,
        total: 130.0,
        subtotal: 130.0,
        delivery_fee: 0,
        discount: 0,
        notes: '',
        delivery_date_predicted: null,
        status: 'entregue',
        payment_method: 'pix',
        created_at: now,
        updated_at: now,
      },
      {
        id: order2,
        client_id: client2,
        seller_id: DEMO_SELLER_ID,
        driver_id: DEMO_DRIVER_ID,
        total: 80.0,
        subtotal: 72.0,
        delivery_fee: 8.0,
        discount: 0,
        notes: 'Entregar até 17h',
        delivery_date_predicted: null,
        status: 'novo',
        payment_method: 'dinheiro',
        created_at: now,
        updated_at: now,
      },
    ],
    order_items: [
      {
        id: '40000000-0000-4000-8000-000000000001',
        order_id: order1,
        product_id: prod3,
        name: 'Gás de Cozinha P13',
        quantity: 1,
        price: 115.0,
        unit_price: 115.0,
        total_price: 115.0,
        commission: 5.0,
      },
      {
        id: '40000000-0000-4000-8000-000000000002',
        order_id: order1,
        product_id: prod1,
        name: 'Galão Água Mineral 20L',
        quantity: 1,
        price: 15.0,
        unit_price: 15.0,
        total_price: 15.0,
        commission: 1.5,
      },
      {
        id: '40000000-0000-4000-8000-000000000003',
        order_id: order2,
        product_id: prod2,
        name: 'Fardo Água c/ Gás (12x500ml)',
        quantity: 3,
        price: 24.0,
        unit_price: 24.0,
        total_price: 72.0,
        commission: 2.0,
      },
    ],
    stock_movements: [],
    transactions: [
      {
        id: '50000000-0000-4000-8000-000000000001',
        type: 'income',
        value: 130.0,
        description: `Venda #${order1.slice(-6)} - Maria Silva`,
        order_id: order1,
        category: 'Vendas',
        date: today,
        created_at: now,
      },
    ],
    settings: [
      {
        id: 'config',
        value: {
          company_name: 'GEMA Distribuidora',
          company_address: 'Curitiba - PR',
          company_phone: '(41) 99999-0000',
          order_statuses: [
            { id: 'novo', label: 'Pedido feito', color: 'blue' },
            { id: 'confirmado', label: 'Confirmado', color: 'emerald' },
            { id: 'em-rota', label: 'Em rota', color: 'purple' },
            { id: 'entregue', label: 'Entregue', color: 'slate' },
            { id: 'cancelado', label: 'Cancelado', color: 'red' },
            { id: 'remarcado', label: 'Remarcado', color: 'orange' },
          ],
          default_delivery_fee: 0,
        },
        updated_at: now,
      },
    ],
  };
}

function createMockSupabase(): SupabaseClient {
  console.warn(
    '[AI Studio] Supabase credentials missing — running with local in-memory/localStorage mock.'
  );

  let memoryDB: MockDB | null = null;

  const loadDB = (): MockDB => {
    if (memoryDB) return memoryDB;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        memoryDB = { ...createInitialDB(), ...parsed };
        return memoryDB!;
      }
    } catch {
      // ignore storage access issues
    }
    memoryDB = createInitialDB();
    saveDB(memoryDB);
    return memoryDB;
  };

  const saveDB = (db: MockDB) => {
    memoryDB = db;
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(db));
    } catch {
      // ignore quota / storage issues
    }
  };

  const genId = () =>
    typeof crypto !== 'undefined' && crypto.randomUUID
      ? crypto.randomUUID()
      : `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

  // Realtime listeners
  type PgListener = {
    table: string;
    filter?: string;
    callback: (payload: any) => void;
  };
  const channelListeners = new Map<any, PgListener[]>();

  const notifyTableChange = (table: string, eventType: string, row: any) => {
    setTimeout(() => {
      for (const listeners of channelListeners.values()) {
        for (const l of listeners) {
          if (l.table === table || l.table === '*') {
            if (l.filter && row) {
              const [col, expr] = l.filter.split('=');
              const val = expr?.replace(/^eq\./, '');
              if (col && val !== undefined && String(row[col]) !== String(val)) {
                continue;
              }
            }
            l.callback({ eventType, new: row, old: row, table });
          }
        }
      }
    }, 0);
  };

  // Auth state
  const buildUser = (profile: any): User =>
    ({
      id: profile.id,
      email: profile.email,
      aud: 'authenticated',
      role: 'authenticated',
      app_metadata: {},
      user_metadata: { name: profile.name },
      created_at: profile.created_at || new Date().toISOString(),
    } as User);

  let loggedOut = false;
  try {
    loggedOut = window.sessionStorage.getItem(LOGOUT_FLAG_KEY) === '1';
  } catch {
    loggedOut = false;
  }

  let currentSession: Session | null = null;
  if (!loggedOut) {
    const db = loadDB();
    const adminProfile = db.profiles.find((p) => p.id === DEMO_ADMIN_ID) || db.profiles[0];
    if (adminProfile) {
      const user = buildUser(adminProfile);
      currentSession = {
        access_token: 'mock-access-token',
        refresh_token: 'mock-refresh-token',
        expires_in: 3600,
        token_type: 'bearer',
        user,
      } as Session;
    }
  }

  const authSubscribers = new Set<(event: string, session: Session | null) => void>();
  const emitAuth = (event: string, session: Session | null) => {
    currentSession = session;
    authSubscribers.forEach((cb) => cb(event, session));
  };

  const hydrateRows = (table: TableName, rows: any[], selectCols?: string) => {
    const db = loadDB();
    return rows.map((row) => {
      const copy = { ...row };
      if (table === 'orders' && selectCols) {
        if (selectCols.includes('clients(')) {
          const client = db.clients.find((c) => c.id === row.client_id);
          copy.clients = client
            ? { name: client.name, phone: client.phone, address: client.address }
            : null;
        }
        if (selectCols.includes('seller:seller_id(')) {
          const seller = db.sellers.find((s) => s.id === row.seller_id);
          copy.seller = seller ? { name: seller.name } : null;
        }
        if (selectCols.includes('driver:driver_id(')) {
          const driver = db.drivers.find((d) => d.id === row.driver_id);
          copy.driver = driver ? { name: driver.name } : null;
        }
        if (selectCols.includes('order_items(')) {
          const items = db.order_items.filter((it) => it.order_id === row.id);
          copy.order_items = items.map((it) => {
            const prod = db.products.find((p) => p.id === it.product_id);
            return {
              ...it,
              products: prod ? { name: prod.name } : null,
            };
          });
        }
      }
      if (table === 'products') {
        const kits = db.kit_items.filter((k) => k.kit_id === row.id);
        if (kits.length > 0 && !copy.kit_items) {
          copy.kit_items = kits;
        }
      }
      return copy;
    });
  };

  const createQueryBuilder = (table: TableName) => {
    let op: 'select' | 'insert' | 'update' | 'upsert' | 'delete' = 'select';
    let selectCols = '*';
    let wantCount = false;
    let returnRows = false;
    let payload: any = null;
    const filters: Array<{ col: string; val: any }> = [];
    let orderBy: { col: string; ascending: boolean } | null = null;
    let limitNum: number | null = null;
    let mode: 'many' | 'single' | 'maybeSingle' = 'many';

    const execute = async (): Promise<{ data: any; error: any; count?: number | null }> => {
      const db = loadDB();
      if (!db[table]) db[table] = [];
      const list = db[table];
      const matchesFilters = (row: any) =>
        filters.every((f) => String(row[f.col]) === String(f.val));

      if (op === 'select') {
        let rows = list.filter(matchesFilters);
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
        const totalCount = rows.length;
        if (limitNum !== null) {
          rows = rows.slice(0, limitNum);
        }
        const hydrated = hydrateRows(table, rows, selectCols);

        if (mode === 'single') {
          if (hydrated.length === 0) {
            return { data: null, error: { message: 'No rows found', code: 'PGRST116' }, count: wantCount ? totalCount : null };
          }
          return { data: hydrated[0], error: null, count: wantCount ? totalCount : null };
        }
        if (mode === 'maybeSingle') {
          return { data: hydrated[0] ?? null, error: null, count: wantCount ? totalCount : null };
        }
        return { data: hydrated, error: null, count: wantCount ? totalCount : null };
      }

      if (op === 'insert') {
        const items = (Array.isArray(payload) ? payload : [payload]).map((item) => ({
          id: item.id || genId(),
          created_at: item.created_at || new Date().toISOString(),
          updated_at: item.updated_at || new Date().toISOString(),
          ...item,
        }));
        db[table] = [...list, ...items];
        saveDB(db);
        items.forEach((it) => notifyTableChange(table, 'INSERT', it));

        if (!returnRows && mode === 'many') {
          return { data: items, error: null };
        }
        if (mode === 'single') return { data: items[0], error: null };
        if (mode === 'maybeSingle') return { data: items[0] ?? null, error: null };
        return { data: items, error: null };
      }

      if (op === 'update') {
        const updated: any[] = [];
        db[table] = list.map((row) => {
          if (matchesFilters(row)) {
            const next = { ...row, ...payload, updated_at: new Date().toISOString() };
            updated.push(next);
            return next;
          }
          return row;
        });
        saveDB(db);
        updated.forEach((it) => notifyTableChange(table, 'UPDATE', it));
        if (mode === 'single') return { data: updated[0] ?? null, error: null };
        if (mode === 'maybeSingle') return { data: updated[0] ?? null, error: null };
        return { data: returnRows ? updated : null, error: null };
      }

      if (op === 'upsert') {
        const items = Array.isArray(payload) ? payload : [payload];
        const resultRows: any[] = [];
        for (const item of items) {
          const idx = db[table].findIndex((r) => r.id && item.id && r.id === item.id);
          if (idx >= 0) {
            const next = { ...db[table][idx], ...item, updated_at: new Date().toISOString() };
            db[table][idx] = next;
            resultRows.push(next);
          } else {
            const next = {
              id: item.id || genId(),
              created_at: item.created_at || new Date().toISOString(),
              updated_at: item.updated_at || new Date().toISOString(),
              ...item,
            };
            db[table].push(next);
            resultRows.push(next);
          }
        }
        saveDB(db);
        resultRows.forEach((it) => notifyTableChange(table, 'UPDATE', it));
        if (mode === 'single') return { data: resultRows[0] ?? null, error: null };
        return { data: resultRows, error: null };
      }

      if (op === 'delete') {
        const removed = list.filter(matchesFilters);
        db[table] = list.filter((row) => !matchesFilters(row));
        saveDB(db);
        removed.forEach((it) => notifyTableChange(table, 'DELETE', it));
        return { data: returnRows ? removed : null, error: null };
      }

      return { data: null, error: null };
    };

    const builder: any = {
      select(cols = '*', options?: { count?: string }) {
        if (op === 'select') {
          selectCols = cols;
          if (options?.count) wantCount = true;
        } else {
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
      upsert(values: any) {
        op = 'upsert';
        payload = values;
        return builder;
      },
      delete() {
        op = 'delete';
        return builder;
      },
      eq(col: string, val: any) {
        filters.push({ col, val });
        return builder;
      },
      order(col: string, options?: { ascending?: boolean }) {
        orderBy = { col, ascending: options?.ascending !== false };
        return builder;
      },
      limit(count: number) {
        limitNum = count;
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
    channel: (_name: string) => {
      const listeners: PgListener[] = [];
      const ch: any = {
        on(_type: string, filter: { event: string; schema: string; table: string; filter?: string }, callback: (payload: any) => void) {
          listeners.push({ table: filter.table, filter: filter.filter, callback });
          return ch;
        },
        subscribe() {
          channelListeners.set(ch, listeners);
          return ch;
        },
      };
      return ch;
    },
    removeChannel: (ch: any) => {
      channelListeners.delete(ch);
      return Promise.resolve('ok');
    },
    auth: {
      async getSession() {
        return { data: { session: currentSession }, error: null };
      },
      async getUser() {
        return { data: { user: currentSession?.user || null }, error: null };
      },
      onAuthStateChange(callback: (event: string, session: Session | null) => void) {
        authSubscribers.add(callback);
        return {
          data: {
            subscription: {
              unsubscribe: () => {
                authSubscribers.delete(callback);
              },
            },
          },
        };
      },
      async signInWithOAuth() {
        try {
          window.sessionStorage.removeItem(LOGOUT_FLAG_KEY);
        } catch {}
        const db = loadDB();
        const adminProfile = db.profiles.find((p) => p.id === DEMO_ADMIN_ID) || db.profiles[0];
        const user = buildUser(adminProfile);
        const session = {
          access_token: 'mock-access-token',
          refresh_token: 'mock-refresh-token',
          expires_in: 3600,
          token_type: 'bearer',
          user,
        } as Session;
        emitAuth('SIGNED_IN', session);
        return { data: { provider: 'google', url: window.location.origin }, error: null };
      },
      async signInWithPassword({ email }: { email: string; password: string }) {
        try {
          window.sessionStorage.removeItem(LOGOUT_FLAG_KEY);
        } catch {}
        const db = loadDB();
        let profile = db.profiles.find((p) => p.email?.toLowerCase() === email.toLowerCase());
        if (!profile) {
          profile = {
            id: genId(),
            name: email.split('@')[0],
            email,
            photo_url: null,
            approved: true,
            role: 'admin',
            created_at: new Date().toISOString(),
            updated_at: new Date().toISOString(),
          };
          db.profiles.push(profile);
          saveDB(db);
        }
        const user = buildUser(profile);
        const session = {
          access_token: 'mock-access-token',
          refresh_token: 'mock-refresh-token',
          expires_in: 3600,
          token_type: 'bearer',
          user,
        } as Session;
        emitAuth('SIGNED_IN', session);
        return { data: { user, session }, error: null };
      },
      async signUp({ email, options }: { email: string; password: string; options?: any }) {
        try {
          window.sessionStorage.removeItem(LOGOUT_FLAG_KEY);
        } catch {}
        const db = loadDB();
        const isOwner = email.toLowerCase() === 'mattos.mmn@gmail.com';
        const profile = {
          id: genId(),
          name: options?.data?.name || email.split('@')[0],
          email,
          photo_url: null,
          approved: isOwner,
          role: isOwner ? 'admin' : 'pending',
          created_at: new Date().toISOString(),
          updated_at: new Date().toISOString(),
        };
        db.profiles.push(profile);
        saveDB(db);
        notifyTableChange('profiles', 'INSERT', profile);

        const user = buildUser(profile);
        const session = {
          access_token: 'mock-access-token',
          refresh_token: 'mock-refresh-token',
          expires_in: 3600,
          token_type: 'bearer',
          user,
        } as Session;
        emitAuth('SIGNED_IN', session);
        return { data: { user, session }, error: null };
      },
      async signOut() {
        try {
          window.sessionStorage.setItem(LOGOUT_FLAG_KEY, '1');
        } catch {}
        emitAuth('SIGNED_OUT', null);
        return { error: null };
      },
    },
  } as unknown as SupabaseClient;
}

export const supabase: SupabaseClient = hasSupabaseConfig
  ? createClient(supabaseUrl, supabaseAnonKey)
  : createMockSupabase();
