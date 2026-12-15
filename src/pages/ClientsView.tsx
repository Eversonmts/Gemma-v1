import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Edit2,
  History,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  Trash2,
  UserCheck,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import {
  buildMapsUrl,
  buildWhatsAppUrl,
  cleanPhoneDigits,
  formatBRL,
  phonesMatch,
} from '../lib/format';
import { diffClientChanges, recordAuditLog } from '../lib/auditLog';
import {
  Cliente,
  ClientType,
  UsuarioEquipe,
} from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { ResellerWalletModal } from '../components/ResellerWalletModal';
import { ClientHistoryModal } from '../components/ClientHistoryModal';

interface ClientsViewProps {
  refreshTrigger: number;
  subTab: ClientType;
  currentUser?: UsuarioEquipe | null;
  onSubTabChange: (tab: ClientType) => void;
  onStartOrderForClient: (client: Cliente) => void;
  onClientsChanged: () => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  refreshTrigger,
  subTab,
  currentUser = null,
  onSubTabChange,
  onStartOrderForClient,
  onClientsChanged,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Wallet & History modals
  const [walletClient, setWalletClient] = useState<Cliente | null>(null);
  const [historyClient, setHistoryClient] = useState<Cliente | null>(null);

  // Delete confirmation modal
  const [deletingClient, setDeletingClient] = useState<Cliente | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create/Edit modal + transition to standard Novo Pedido de Entrega
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Cliente | null>(null);
  const [tipoCliente, setTipoCliente] = useState<ClientType>('final');
  const [telefone, setTelefone] = useState('');
  const [nome, setNome] = useState('');
  const [endereco, setEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [precoRevenda, setPrecoRevenda] = useState('');
  const [observacoes, setObservacoes] = useState('');

  // Global anti-duplicate lookup by phone
  const [duplicateClient, setDuplicateClient] = useState<Cliente | null>(null);

  const isAdmin = currentUser?.perfil === 'admin';
  const isSeller = currentUser?.perfil === 'vendedor';
  const restrictBySeller =
    isSeller || (Boolean(currentUser) && !currentUser?.ver_todos_clientes);
  const canCreateClients = !currentUser || isSeller || Boolean(currentUser.cadastrar_clientes);
  const canEditClients = !currentUser || isSeller || Boolean(currentUser.editar_clientes);
  const canDeleteClients = !currentUser || Boolean(currentUser.excluir_clientes);
  const canManageFiado = isAdmin || (Boolean(currentUser?.gerenciar_fiado_revenda) && !isSeller);
  const canCreateOrders = !currentUser || isSeller || Boolean(currentUser.criar_pedidos);

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      let query = supabase
        .from('clientes')
        .select('*')
        .order('nome', { ascending: true });

      if (restrictBySeller && currentUser?.id) {
        query = query.eq('vendedor_id', currentUser.id);
      }

      const { data, error } = await query;

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      const rows = (data || []) as Cliente[];
      const sellerIds = Array.from(
        new Set(
          rows
            .map((c) => c.vendedor_id)
            .filter((id): id is string => Boolean(id))
        )
      );

      const sellerNameMap = new Map<string, string>();
      if (currentUser?.id && currentUser?.nome) {
        sellerNameMap.set(currentUser.id, currentUser.nome);
      }

      if (sellerIds.length > 0) {
        const { data: sellersData, error: sellersErr } = await supabase
          .from('usuarios_equipe')
          .select('id, nome')
          .in('id', sellerIds);

        if (!sellersErr && sellersData) {
          for (const seller of sellersData as Array<{ id: string; nome: string }>) {
            if (seller.id && seller.nome) {
              sellerNameMap.set(seller.id, seller.nome);
            }
          }
        }
      }

      setClients(
        rows.map((c) => ({
          ...c,
          vendedor:
            c.vendedor_id && sellerNameMap.has(c.vendedor_id)
              ? { id: c.vendedor_id, nome: sellerNameMap.get(c.vendedor_id)! }
              : null,
        }))
      );
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar clientes'));
    } finally {
      setLoading(false);
    }
  }, [restrictBySeller, currentUser?.id, currentUser?.nome]);

  useEffect(() => {
    loadClients();
  }, [loadClients, refreshTrigger]);

  // Real-time silent anti-duplicate lookup by exact phone (contact fields only — no financial history)
  useEffect(() => {
    if (!isModalOpen || editing) return;
    const digits = cleanPhoneDigits(telefone);
    if (digits.length < 8) {
      setDuplicateClient(null);
      return;
    }

    let cancelled = false;
    const timer = setTimeout(async () => {
      const { data, error } = await supabase
        .from('clientes')
        .select(
          'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
        );
      if (cancelled || error || !data) return;
      const allGlobalClients = data as unknown as Cliente[];
      const found = allGlobalClients.find((c) => phonesMatch(telefone, c.telefone)) || null;
      if (found) {
        setDuplicateClient(found);
        const isRev = found.tipo_cliente === 'revenda';
        setTipoCliente(isRev ? 'revenda' : 'final');
        setNome(found.nome);
        setEndereco(found.endereco || '');
        setBairro(found.bairro || '');
        setTaxaEntrega(String(found.taxa_entrega_padrao ?? 0));
        setPrecoRevenda(
          found.preco_padrao_revenda !== null && found.preco_padrao_revenda !== undefined
            ? String(found.preco_padrao_revenda)
            : ''
        );
        setObservacoes(found.observacoes || '');
      } else {
        setDuplicateClient(null);
      }
    }, 200);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [telefone, isModalOpen, editing]);

  const openCreate = () => {
    setEditing(null);
    setDuplicateClient(null);
    setTipoCliente(subTab);
    setTelefone('');
    setNome('');
    setEndereco('');
    setBairro('');
    setTaxaEntrega('0');
    setPrecoRevenda('');
    setObservacoes('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEdit = (c: Cliente) => {
    if (!canEditClients || (isSeller && c.vendedor_id !== currentUser?.id)) {
      toast.error('Você só pode editar clientes cadastrados por você.');
      return;
    }
    const isRevenda = c.tipo_cliente === 'revenda';
    setEditing(c);
    setDuplicateClient(null);
    setTipoCliente(isRevenda ? 'revenda' : 'final');
    setTelefone(c.telefone || '');
    setNome(c.nome);
    setEndereco(c.endereco || '');
    setBairro(c.bairro || '');
    setTaxaEntrega(String(c.taxa_entrega_padrao ?? 0));
    setPrecoRevenda(
      c.preco_padrao_revenda !== null && c.preco_padrao_revenda !== undefined
        ? String(c.preco_padrao_revenda)
        : ''
    );
    setObservacoes(c.observacoes || '');
    setModalError(null);
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (duplicateClient) {
      setIsModalOpen(false);
      if (canCreateOrders) {
        toast.success(`Cliente "${duplicateClient.nome}" carregado para novo pedido de entrega.`);
        onStartOrderForClient(duplicateClient);
      } else {
        toast.success(`Cliente "${duplicateClient.nome}" já está cadastrado`);
      }
      return;
    }

    if (!nome.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    const numericRevendaPrice = Number(String(precoRevenda).replace(',', '.'));
    if (tipoCliente === 'revenda' && (!numericRevendaPrice || numericRevendaPrice <= 0)) {
      toast.error('Informe o preço padrão de revenda maior que zero');
      return;
    }

    setSaving(true);
    setModalError(null);
    try {
      // Synchronous global anti-duplicate check by Telefone before insert (no vendedor_id filter)
      if (!editing && cleanPhoneDigits(telefone).length >= 8) {
        const { data: globalClients, error: globalErr } = await supabase
          .from('clientes')
          .select(
            'id, nome, telefone, endereco, bairro, taxa_entrega_padrao, observacoes, tipo_cliente, preco_padrao_revenda, vendedor_id'
          );

        if (globalErr) {
          const parsed = extractSupabaseError(globalErr);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }

        const existingByPhone =
          ((globalClients || []) as unknown as Cliente[]).find((c) =>
            phonesMatch(telefone, c.telefone)
          ) || null;

        if (existingByPhone) {
          setDuplicateClient(existingByPhone);
          setIsModalOpen(false);
          if (canCreateOrders) {
            toast.success(
              `Telefone já cadastrado: "${existingByPhone.nome}" carregado para o pedido.`
            );
            onStartOrderForClient(existingByPhone);
          } else {
            toast.success(`Cliente "${existingByPhone.nome}" já está cadastrado.`);
          }
          return;
        }
      }

      const payload = {
        nome: nome.trim(),
        telefone: telefone.trim() || null,
        endereco: endereco.trim() || null,
        bairro: bairro.trim() || null,
        taxa_entrega_padrao: Number(String(taxaEntrega).replace(',', '.')) || 0,
        observacoes: observacoes.trim() || null,
        tipo_cliente: tipoCliente,
        preco_padrao_revenda: tipoCliente === 'revenda' ? numericRevendaPrice : null,
        ...(editing
          ? {}
          : {
              saldo_devedor: 0,
              vendedor_id: currentUser?.id || null,
            }),
      };

      if (editing) {
        if (!canEditClients || (isSeller && editing.vendedor_id !== currentUser?.id)) {
          toast.error('Você só pode editar clientes cadastrados por você.');
          return;
        }

        const changes = diffClientChanges(editing, {
          nome: payload.nome,
          telefone: payload.telefone,
          endereco: payload.endereco,
          bairro: payload.bairro,
          taxa_entrega_padrao: payload.taxa_entrega_padrao,
          tipo_cliente: payload.tipo_cliente,
          preco_padrao_revenda: payload.preco_padrao_revenda,
          observacoes: payload.observacoes,
        });

        const { error } = await supabase.from('clientes').update(payload).eq('id', editing.id);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }

        if (changes.length > 0) {
          const auditRes = await recordAuditLog({
            currentUser,
            entidade: 'cliente',
            registroId: editing.id,
            registroReferencia: payload.nome,
            changes,
          });
          if (!auditRes.ok && auditRes.error) {
            setModalError(auditRes.error);
            setSupabaseError(auditRes.error);
            return;
          }
        }

        toast.success('Cliente atualizado');
        setIsModalOpen(false);
        onSubTabChange(tipoCliente);
        await loadClients();
        onClientsChanged();
        return;
      }

      // Create new client AND immediately open standard Novo Pedido de Entrega (status: pendente)
      const { data: createdClient, error } = await supabase
        .from('clientes')
        .insert([payload])
        .select()
        .single();

      if (error) {
        const parsed = extractSupabaseError(error);
        setModalError(parsed);
        setSupabaseError(parsed);
        return;
      }

      onSubTabChange(tipoCliente);
      await loadClients();
      onClientsChanged();
      setIsModalOpen(false);

      if (createdClient && canCreateOrders) {
        toast.success('Cliente salvo! Preencha os itens e a entrega do pedido.');
        onStartOrderForClient(createdClient as Cliente);
      } else {
        toast.success('Cliente cadastrado!');
      }
    } catch (err: any) {
      const parsed = extractSupabaseError(err, 'Erro ao salvar cliente');
      setModalError(parsed);
      setSupabaseError(parsed);
    } finally {
      setSaving(false);
    }
  };

  const confirmDelete = async () => {
    if (!deletingClient) return;
    setDeleting(true);
    setSupabaseError(null);
    try {
      const { error } = await supabase.from('clientes').delete().eq('id', deletingClient.id);
      if (error) {
        setSupabaseError(extractSupabaseError(error));
        setDeletingClient(null);
        return;
      }
      toast.success('Cliente excluído');
      setDeletingClient(null);
      await loadClients();
      onClientsChanged();
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao excluir cliente'));
      setDeletingClient(null);
    } finally {
      setDeleting(false);
    }
  };

  const roleScopedClients = useMemo(() => {
    if (restrictBySeller && currentUser) {
      return clients.filter((c) => c.vendedor_id === currentUser.id);
    }
    return clients;
  }, [clients, restrictBySeller, currentUser]);

  const counts = useMemo(() => {
    let final = 0;
    let revenda = 0;
    for (const c of roleScopedClients) {
      if (c.tipo_cliente === 'revenda') revenda += 1;
      else final += 1;
    }
    return { final, revenda };
  }, [roleScopedClients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return roleScopedClients.filter((c) => {
      const isRevenda = c.tipo_cliente === 'revenda';
      if (subTab === 'revenda' && !isRevenda) return false;
      if (subTab === 'final' && isRevenda) return false;
      if (!q) return true;
      return (
        c.nome.toLowerCase().includes(q) ||
        (c.telefone || '').toLowerCase().includes(q) ||
        (c.bairro || '').toLowerCase().includes(q) ||
        (c.endereco || '').toLowerCase().includes(q)
      );
    });
  }, [roleScopedClients, subTab, search]);

  return (
    <div className="w-full max-w-full space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Clientes
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Cadastro rápido com abertura direta do pedido de entrega para rota.
          </p>
        </div>

        {canCreateClients && (
          <button
            type="button"
            onClick={openCreate}
            className="min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
          >
            <Plus className="w-4 h-4" />
            {subTab === 'revenda' ? 'Novo Revendedor' : 'Novo Cliente'}
          </button>
        )}
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Sub-tabs: Clientes Finais vs Clientes Revenda */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3 min-w-0">
        <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border self-start max-w-full overflow-x-auto">
          <button
            type="button"
            onClick={() => onSubTabChange('final')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
              subTab === 'final' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
            }`}
          >
            <span>Clientes Finais</span>
            <span className="tabular-nums text-muted">{counts.final}</span>
          </button>
          <button
            type="button"
            onClick={() => onSubTabChange('revenda')}
            className={`min-h-[40px] px-4 py-1.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-2 ${
              subTab === 'revenda' ? 'bg-white text-ink shadow-xs' : 'text-muted hover:text-ink'
            }`}
          >
            <span>Clientes Revenda</span>
            <span className="tabular-nums text-muted">{counts.revenda}</span>
          </button>
        </div>

        <div className="relative flex-1">
          <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              subTab === 'revenda'
                ? 'Buscar revendedor por nome, telefone ou bairro...'
                : 'Buscar cliente final por nome, telefone ou bairro...'
            }
            className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
          />
        </div>
      </div>

      {/* Compact Client List */}
      {loading ? (
        <div className="bg-white rounded-2xl border border-border p-3 space-y-2">
          {[1, 2, 3, 4].map((i) => (
            <div key={i} className="h-16 rounded-xl bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-10 text-center">
          <p className="text-sm font-semibold text-ink">
            {subTab === 'revenda'
              ? 'Nenhum cliente revenda encontrado'
              : 'Nenhum cliente final encontrado'}
          </p>
          <p className="text-xs text-muted mt-1">
            Toque em "{subTab === 'revenda' ? 'Novo Revendedor' : 'Novo Cliente'}" para cadastrar.
          </p>
        </div>
      ) : (
        <div className="w-full max-w-full bg-white rounded-2xl border border-border divide-y divide-border overflow-hidden">
          {filtered.map((c) => {
            const isRevenda = c.tipo_cliente === 'revenda';
            const waUrl = buildWhatsAppUrl(c.telefone);
            const mapsUrl = buildMapsUrl(c.endereco, c.bairro);
            const saldoDevedor = Number(c.saldo_devedor) || 0;
            const hasDebt = saldoDevedor > 0;

            return (
              <div
                key={c.id}
                className="px-4 py-3 hover:bg-slate-50/70 transition-colors space-y-2"
              >
                {/* Linha 1: Nome do Cliente + mini badge REV apenas se revenda */}
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-1.5 min-w-0">
                    <p className="text-sm font-bold text-ink truncate">{c.nome}</p>
                    {isRevenda && (
                      <span className="px-1.5 py-0.5 rounded text-[10px] font-extrabold uppercase tracking-wider bg-amber-100 text-amber-900 border border-amber-200 shrink-0">
                        REV
                      </span>
                    )}
                    {c.bairro && (
                      <span className="hidden sm:inline text-xs text-muted truncate">
                        · {c.bairro}
                      </span>
                    )}
                    {c.vendedor?.nome && (() => {
                      const cleanSellerName = c.vendedor.nome
                        .replace(/^(vende\s*[:=]\s*|vendedor[a]?\s*[:=-]?\s*|vend\.\s*[:=]?\s*)/i, '')
                        .trim();
                      return cleanSellerName ? (
                        <span className="px-2 py-0.5 rounded-md text-[11px] font-semibold bg-slate-100 text-ink border border-border truncate max-w-[140px] shrink-0">
                          {cleanSellerName}
                        </span>
                      ) : null;
                    })()}
                  </div>

                  <div className="flex items-center gap-2 shrink-0 text-xs">
                    {isRevenda && !isSeller ? (
                      <span
                        className={`font-mono-num font-bold ${
                          hasDebt ? 'text-red-700' : 'text-amber-800'
                        }`}
                      >
                        Deve: {formatBRL(saldoDevedor)}
                      </span>
                    ) : (
                      <span className="text-muted tabular-nums">
                        {c.telefone || 'Sem tel.'}
                      </span>
                    )}
                  </div>
                </div>

                {/* Linha 2: Botões pequenos e diretos */}
                <div className="flex flex-wrap items-center gap-1.5">
                  {waUrl ? (
                    <a
                      href={waUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-emerald-700 transition-colors whitespace-nowrap"
                    >
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </a>
                  ) : (
                    <span className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap">
                      <MessageCircle className="w-3.5 h-3.5" />
                      WhatsApp
                    </span>
                  )}

                  {mapsUrl ? (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="h-8 px-2.5 rounded-lg bg-blue-600 text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-blue-700 transition-colors whitespace-nowrap"
                    >
                      <MapPin className="w-3.5 h-3.5" />
                      Maps
                    </a>
                  ) : (
                    <span className="h-8 px-2.5 rounded-lg bg-slate-100 text-slate-400 text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap">
                      <MapPin className="w-3.5 h-3.5" />
                      Maps
                    </span>
                  )}

                  {canCreateOrders && (
                    <button
                      type="button"
                      onClick={() => onStartOrderForClient(c)}
                      className="h-8 px-2.5 rounded-lg bg-primary text-white text-xs font-semibold inline-flex items-center gap-1 hover:bg-primary-hover transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Pedido
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => setHistoryClient(c)}
                    className="h-8 px-2.5 rounded-lg border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                  >
                    <History className="w-3.5 h-3.5 text-muted" />
                    Histórico
                  </button>

                  {isRevenda && canManageFiado && (
                    <button
                      type="button"
                      onClick={() => setWalletClient(c)}
                      className="h-8 px-2.5 rounded-lg bg-slate-900 text-white text-xs font-semibold inline-flex items-center gap-1 hover:opacity-90 transition-opacity whitespace-nowrap cursor-pointer"
                    >
                      <Wallet className="w-3.5 h-3.5" />
                      Fiado
                    </button>
                  )}

                  {canEditClients && (!isSeller || c.vendedor_id === currentUser?.id) && (
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="h-8 px-2.5 rounded-lg border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1 hover:bg-slate-100 transition-colors whitespace-nowrap cursor-pointer"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-muted" />
                      Editar
                    </button>
                  )}

                  {canDeleteClients && (!isSeller || c.vendedor_id === currentUser?.id) && (
                    <button
                      type="button"
                      onClick={() => setDeletingClient(c)}
                      className="h-8 px-2 rounded-lg border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold inline-flex items-center gap-1 hover:bg-red-100 transition-colors whitespace-nowrap cursor-pointer ml-auto"
                      aria-label={`Excluir ${c.nome}`}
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

      {/* Modal: Reseller Fiado Wallet */}
      <ResellerWalletModal
        client={walletClient}
        currentUser={currentUser}
        onClose={() => setWalletClient(null)}
        onWalletUpdated={async () => {
          await loadClients();
          onClientsChanged();
        }}
      />

      {/* Modal: Client Order History */}
      <ClientHistoryModal
        client={historyClient}
        currentUser={currentUser}
        canCreateOrder={canCreateOrders}
        canManageFiado={canManageFiado}
        onClose={() => setHistoryClient(null)}
        onNewOrder={(c) => onStartOrderForClient(c)}
        onOpenWallet={(c) => setWalletClient(c)}
      />

      {/* Modal: Confirm Delete Client */}
      {deletingClient && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
            <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2">
              <h3 className="font-display text-lg font-bold text-ink">Excluir Cliente</h3>
              <button
                type="button"
                onClick={() => setDeletingClient(null)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-6 space-y-4">
              <p className="text-sm text-ink leading-relaxed">
                Tem certeza que deseja excluir este cliente?
              </p>
              <p className="text-xs font-semibold text-muted">
                Cliente: <strong className="text-ink">{deletingClient.nome}</strong>
              </p>
              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  disabled={deleting}
                  onClick={() => setDeletingClient(null)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={deleting}
                  onClick={confirmDelete}
                  className="flex-1 min-h-[44px] rounded-xl bg-red-600 text-white text-sm font-semibold hover:bg-red-700 disabled:opacity-50 cursor-pointer"
                >
                  {deleting ? 'Excluindo...' : 'Sim, Excluir'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal: Create/Edit Client */}
      {isModalOpen && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full max-w-full sm:max-w-lg bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[92vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-4 sm:px-6 py-4 border-b border-border flex items-center justify-between gap-2 shrink-0">
              <h3 className="font-display text-lg font-bold text-ink truncate">
                {editing ? 'Editar Cliente' : 'Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => {
                  setIsModalOpen(false);
                  setDuplicateClient(null);
                }}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer shrink-0"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto overflow-x-hidden min-w-0 p-4 sm:p-6 space-y-4">
              <SupabaseErrorAlert
                error={modalError}
                onDismiss={() => setModalError(null)}
              />

              <form onSubmit={handleSave} className="space-y-4">
                {/* 1st Field: Telefone (with global anti-duplicate check) */}
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Telefone / WhatsApp *
                  </label>
                  <input
                    type="tel"
                    placeholder="(41) 99999-9999"
                    value={telefone}
                    onChange={(e) => setTelefone(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                {/* Anti-duplicate alert */}
                {duplicateClient && (
                  <div className="p-3.5 rounded-xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                    <div className="flex items-start gap-2.5">
                      <UserCheck className="w-5 h-5 text-amber-800 shrink-0 mt-0.5" />
                      <div className="text-xs text-amber-950 space-y-0.5">
                        <p className="font-bold">
                          Cliente já cadastrado: {duplicateClient.nome}
                        </p>
                        <p className="text-amber-800">
                          Este telefone já existe no sistema. Você pode iniciar um novo pedido de entrega sem duplicar o cadastro.
                        </p>
                      </div>
                    </div>
                    {canCreateOrders && (
                      <button
                        type="button"
                        onClick={() => {
                          setIsModalOpen(false);
                          onStartOrderForClient(duplicateClient);
                        }}
                        className="min-h-[40px] px-3.5 rounded-xl bg-amber-900 text-white text-xs font-semibold hover:bg-amber-950 cursor-pointer whitespace-nowrap shrink-0"
                      >
                        Iniciar Pedido
                      </button>
                    )}
                  </div>
                )}

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Tipo de Cliente
                  </label>
                  <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-border">
                    <button
                      type="button"
                      onClick={() => setTipoCliente('final')}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                        tipoCliente === 'final'
                          ? 'bg-white text-ink shadow-xs'
                          : 'text-muted'
                      }`}
                    >
                      Cliente Final
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setTipoCliente('revenda');
                        setTaxaEntrega('0');
                      }}
                      className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                        tipoCliente === 'revenda'
                          ? 'bg-white text-ink shadow-xs'
                          : 'text-muted'
                      }`}
                    >
                      Cliente Revenda
                    </button>
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">Nome *</label>
                  <input
                    required
                    type="text"
                    placeholder={
                      tipoCliente === 'revenda'
                        ? 'Ex: Padaria Pão Quente, Mercadinho...'
                        : 'Nome completo'
                    }
                    value={nome}
                    onChange={(e) => setNome(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                {tipoCliente === 'revenda' ? (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted">
                      Preço Padrão Revenda (R$) *
                    </label>
                    <input
                      required
                      type="number"
                      step="0.01"
                      min="0.01"
                      inputMode="decimal"
                      placeholder="Ex: 24,00"
                      value={precoRevenda}
                      onChange={(e) => setPrecoRevenda(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                ) : (
                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-muted">
                      Taxa Entrega Padrão (R$)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min="0"
                      inputMode="decimal"
                      value={taxaEntrega}
                      onChange={(e) => setTaxaEntrega(e.target.value)}
                      className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm font-mono-num text-ink outline-none focus:border-primary"
                    />
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-semibold text-muted">
                      Endereço
                    </label>
                    <input
                      type="text"
                      placeholder="Rua, número..."
                      value={endereco}
                      onChange={(e) => setEndereco(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                  <div className="space-y-1.5 min-w-0">
                    <label className="block text-xs font-semibold text-muted">Bairro</label>
                    <input
                      type="text"
                      placeholder="Ex: Centro, Batel..."
                      value={bairro}
                      onChange={(e) => setBairro(e.target.value)}
                      className="w-full min-w-0 min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Observações
                  </label>
                  <input
                    type="text"
                    placeholder="Ponto de referência, preferência..."
                    value={observacoes}
                    onChange={(e) => setObservacoes(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>

                <div className="flex gap-3 pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      setIsModalOpen(false);
                      setDuplicateClient(null);
                    }}
                    className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={saving}
                    className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                  >
                    {saving
                      ? 'Salvando...'
                      : duplicateClient
                      ? 'Usar Cliente e Abrir Pedido'
                      : editing
                      ? 'Salvar Alterações'
                      : canCreateOrders
                      ? 'Salvar Cliente e Abrir Pedido'
                      : 'Salvar Cliente'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
