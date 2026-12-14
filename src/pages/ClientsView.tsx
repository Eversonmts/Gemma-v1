import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Edit2,
  MapPin,
  MessageCircle,
  Plus,
  Search,
  ShoppingBag,
  Trash2,
  Wallet,
  X,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildMapsUrl, buildWhatsAppUrl, formatBRL, formatShortDate } from '../lib/format';
import { Cliente, ClientType } from '../types/gema';
import {
  extractSupabaseError,
  SupabaseErrorAlert,
  SupabaseErrorState,
} from '../components/SupabaseErrorAlert';
import { ResellerWalletModal } from '../components/ResellerWalletModal';

interface ClientsViewProps {
  refreshTrigger: number;
  subTab: ClientType;
  onSubTabChange: (tab: ClientType) => void;
  onStartOrderForClient: (client: Cliente) => void;
  onClientsChanged: () => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  refreshTrigger,
  subTab,
  onSubTabChange,
  onStartOrderForClient,
  onClientsChanged,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [supabaseError, setSupabaseError] = useState<SupabaseErrorState | null>(null);
  const [modalError, setModalError] = useState<SupabaseErrorState | null>(null);

  // Wallet modal
  const [walletClient, setWalletClient] = useState<Cliente | null>(null);

  // Delete confirmation modal
  const [deletingClient, setDeletingClient] = useState<Cliente | null>(null);
  const [deleting, setDeleting] = useState(false);

  // Create/Edit modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Cliente | null>(null);
  const [tipoCliente, setTipoCliente] = useState<ClientType>('final');
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [precoRevenda, setPrecoRevenda] = useState('');
  const [observacoes, setObservacoes] = useState('');

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('clientes')
        .select('*')
        .order('nome', { ascending: true });

      if (error) {
        setSupabaseError(extractSupabaseError(error));
        return;
      }

      setSupabaseError(null);
      setClients((data || []) as Cliente[]);
    } catch (err: any) {
      setSupabaseError(extractSupabaseError(err, 'Erro ao carregar clientes'));
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClients();
  }, [loadClients, refreshTrigger]);

  const openCreate = () => {
    setEditing(null);
    setTipoCliente(subTab);
    setNome('');
    setTelefone('');
    setEndereco('');
    setBairro('');
    setTaxaEntrega('0');
    setPrecoRevenda('');
    setObservacoes('');
    setModalError(null);
    setIsModalOpen(true);
  };

  const openEdit = (c: Cliente) => {
    const isRevenda = c.tipo_cliente === 'revenda';
    setEditing(c);
    setTipoCliente(isRevenda ? 'revenda' : 'final');
    setNome(c.nome);
    setTelefone(c.telefone || '');
    setEndereco(c.endereco || '');
    setBairro(c.bairro || '');
    setTaxaEntrega(isRevenda ? '0' : String(c.taxa_entrega_padrao ?? 0));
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
      const payload = {
        nome: nome.trim(),
        telefone: telefone.trim() || null,
        endereco: endereco.trim() || null,
        bairro: bairro.trim() || null,
        taxa_entrega_padrao:
          tipoCliente === 'revenda'
            ? 0
            : Number(String(taxaEntrega).replace(',', '.')) || 0,
        observacoes: observacoes.trim() || null,
        tipo_cliente: tipoCliente,
        preco_padrao_revenda: tipoCliente === 'revenda' ? numericRevendaPrice : null,
        ...(editing ? {} : { saldo_devedor: 0 }),
      };

      if (editing) {
        const { error } = await supabase.from('clientes').update(payload).eq('id', editing.id);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        toast.success('Cliente atualizado');
      } else {
        const { error } = await supabase.from('clientes').insert([payload]);
        if (error) {
          const parsed = extractSupabaseError(error);
          setModalError(parsed);
          setSupabaseError(parsed);
          return;
        }
        toast.success('Cliente cadastrado');
      }

      setIsModalOpen(false);
      onSubTabChange(tipoCliente);
      await loadClients();
      onClientsChanged();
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

  const counts = useMemo(() => {
    let final = 0;
    let revenda = 0;
    for (const c of clients) {
      if (c.tipo_cliente === 'revenda') revenda += 1;
      else final += 1;
    }
    return { final, revenda };
  }, [clients]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return clients.filter((c) => {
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
  }, [clients, subTab, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Clientes
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Consumidores finais com taxa de entrega e revendedores com carteira de fiado.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          {subTab === 'revenda' ? 'Novo Revendedor' : 'Novo Cliente'}
        </button>
      </div>

      <SupabaseErrorAlert
        error={supabaseError}
        onDismiss={() => setSupabaseError(null)}
      />

      {/* Sub-tabs: Clientes Finais vs Clientes Revenda */}
      <div className="flex flex-col sm:flex-row sm:items-center gap-3">
        <div className="inline-flex p-1 bg-slate-100 rounded-xl border border-border self-start">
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

      {/* Client Cards */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-44 rounded-2xl bg-white border border-border animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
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
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((c) => {
            const isRevenda = c.tipo_cliente === 'revenda';
            const waUrl = buildWhatsAppUrl(c.telefone);
            const mapsUrl = buildMapsUrl(c.endereco, c.bairro);
            const addressLine = [c.endereco, c.bairro].filter(Boolean).join(' — ');
            const saldoDevedor = Number(c.saldo_devedor) || 0;
            const hasDebt = saldoDevedor > 0;

            return (
              <article
                key={c.id}
                className="bg-white rounded-2xl border border-border p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-3">
                  {/* Name, Phone & Standard Price */}
                  <div className="min-w-0">
                    <h3 className="font-display text-base font-bold text-ink truncate">
                      {c.nome}
                    </h3>
                    <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted mt-0.5">
                      <span>{c.telefone || 'Sem telefone'}</span>
                      <span aria-hidden="true">·</span>
                      {isRevenda ? (
                        <span className="tabular-nums text-primary font-semibold">
                          {formatBRL(c.preco_padrao_revenda)} / un
                        </span>
                      ) : (
                        <span className="tabular-nums">
                          Entrega {formatBRL(c.taxa_entrega_padrao)}
                        </span>
                      )}
                    </div>
                  </div>

                  {/* External Visible Reseller Debt & Last Delivery Highlight */}
                  {isRevenda && (
                    <div
                      className={`p-3.5 rounded-xl border space-y-1 ${
                        hasDebt
                          ? 'bg-red-50/90 border-red-200'
                          : 'bg-amber-50/70 border-amber-200'
                      }`}
                    >
                      <p
                        className={`font-mono-num text-base font-bold ${
                          hasDebt ? 'text-red-700' : 'text-amber-900'
                        }`}
                      >
                        Deve: {formatBRL(saldoDevedor)}
                      </p>
                      <p
                        className={`text-xs font-medium tabular-nums ${
                          hasDebt ? 'text-red-800/90' : 'text-amber-800'
                        }`}
                      >
                        Última entrega:{' '}
                        {c.data_ultima_entrega
                          ? formatShortDate(c.data_ultima_entrega)
                          : 'Sem entregas'}
                      </p>
                    </div>
                  )}

                  {addressLine && (
                    <p className="text-xs text-ink/80 flex items-start gap-1.5">
                      <MapPin className="w-4 h-4 text-muted shrink-0 mt-0.5" />
                      <span>{addressLine}</span>
                    </p>
                  )}

                  {c.observacoes && (
                    <p className="text-xs text-muted italic">Obs: {c.observacoes}</p>
                  )}
                </div>

                {/* Visible Quick Action Buttons */}
                <div className="space-y-2 pt-3 border-t border-border">
                  {isRevenda && (
                    <button
                      type="button"
                      onClick={() => setWalletClient(c)}
                      className="w-full min-h-[44px] px-3.5 rounded-xl bg-slate-900 text-white text-xs font-semibold inline-flex items-center justify-center gap-1.5 hover:opacity-90 transition-opacity cursor-pointer"
                    >
                      <Wallet className="w-4 h-4" />
                      Carteira / Fiado
                    </button>
                  )}

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => openEdit(c)}
                      className="min-h-[44px] px-3 rounded-xl border border-border bg-white text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-50 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Edit2 className="w-3.5 h-3.5 text-muted" />
                      Editar
                    </button>

                    <button
                      type="button"
                      onClick={() => setDeletingClient(c)}
                      className="min-h-[44px] px-3 rounded-xl border border-red-200 bg-red-50/70 text-red-700 text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-red-100 transition-colors cursor-pointer whitespace-nowrap shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      Excluir
                    </button>

                    {waUrl && (
                      <a
                        href={waUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-emerald-600 text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-emerald-700 transition-colors whitespace-nowrap shrink-0"
                      >
                        <MessageCircle className="w-4 h-4" />
                        WhatsApp
                      </a>
                    )}

                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="min-h-[44px] px-3 rounded-xl bg-slate-100 text-ink text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
                      >
                        <MapPin className="w-4 h-4" />
                        Mapa
                      </a>
                    )}

                    <button
                      type="button"
                      onClick={() => onStartOrderForClient(c)}
                      className="min-h-[44px] px-3.5 rounded-xl bg-primary text-white text-xs font-semibold inline-flex items-center gap-1.5 hover:bg-primary-hover transition-colors ml-auto whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ShoppingBag className="w-4 h-4" />
                      Pedido
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}

      {/* Modal: Reseller Fiado Wallet */}
      <ResellerWalletModal
        client={walletClient}
        onClose={() => setWalletClient(null)}
        onWalletUpdated={async () => {
          await loadClients();
          onClientsChanged();
        }}
      />

      {/* Modal: Confirm Delete Client */}
      {deletingClient && (
        <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/45 backdrop-blur-xs p-0 sm:p-4">
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between">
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
          <div className="w-full sm:max-w-md bg-white rounded-t-3xl sm:rounded-2xl border border-border shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className="sm:hidden w-10 h-1.5 bg-slate-300 rounded-full mx-auto mt-3 shrink-0" />
            <div className="px-6 py-4 border-b border-border flex items-center justify-between shrink-0">
              <h3 className="font-display text-lg font-bold text-ink">
                {editing ? 'Editar Cliente' : 'Novo Cliente'}
              </h3>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:bg-slate-100 cursor-pointer"
                aria-label="Fechar"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSave} className="p-6 space-y-4 overflow-y-auto">
              <SupabaseErrorAlert
                error={modalError}
                onDismiss={() => setModalError(null)}
              />

              {/* Tipo de Cliente */}
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Tipo de Cliente</label>
                <div className="grid grid-cols-2 gap-2 p-1 bg-slate-100 rounded-xl border border-border">
                  <button
                    type="button"
                    onClick={() => setTipoCliente('final')}
                    className={`min-h-[40px] rounded-lg text-xs font-semibold cursor-pointer ${
                      tipoCliente === 'final' ? 'bg-white text-ink shadow-xs' : 'text-muted'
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
                      tipoCliente === 'revenda' ? 'bg-white text-ink shadow-xs' : 'text-muted'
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

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">
                    Telefone / WhatsApp
                  </label>
                  <input
                    type="tel"
                    placeholder="(41) 99999-9999"
                    value={telefone}
                    onChange={(e) => setTelefone(e.target.value)}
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
              </div>

              {tipoCliente === 'revenda' && (
                <p className="text-xs text-muted">
                  Clientes de revenda têm taxa de entrega zerada automaticamente (R$ 0,00) e acesso à carteira de fiado.
                </p>
              )}

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Endereço</label>
                <input
                  type="text"
                  placeholder="Rua, número e complemento"
                  value={endereco}
                  onChange={(e) => setEndereco(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Bairro</label>
                <input
                  type="text"
                  placeholder="Ex: Centro, Batel..."
                  value={bairro}
                  onChange={(e) => setBairro(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Observações</label>
                <textarea
                  rows={2}
                  placeholder="Ponto de referência, preferência de horário..."
                  value={observacoes}
                  onChange={(e) => setObservacoes(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="flex gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setIsModalOpen(false)}
                  className="flex-1 min-h-[44px] rounded-xl border border-border text-sm font-semibold text-muted hover:bg-slate-50 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="flex-[2] min-h-[44px] rounded-xl bg-primary text-white text-sm font-semibold hover:bg-primary-hover disabled:opacity-50 cursor-pointer"
                >
                  {saving ? 'Salvando...' : 'Salvar Cliente'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
