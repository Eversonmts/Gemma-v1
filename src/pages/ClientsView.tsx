import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Edit2, MapPin, MessageCircle, Plus, Search, ShoppingBag, Trash2, X } from 'lucide-react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { buildMapsUrl, buildWhatsAppUrl, formatBRL } from '../lib/format';
import { Cliente } from '../types/gema';

interface ClientsViewProps {
  refreshTrigger: number;
  onStartOrderForClient: (client: Cliente) => void;
  onClientsChanged: () => void;
}

export const ClientsView: React.FC<ClientsViewProps> = ({
  refreshTrigger,
  onStartOrderForClient,
  onClientsChanged,
}) => {
  const [clients, setClients] = useState<Cliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  // Modal state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [saving, setSaving] = useState(false);
  const [editing, setEditing] = useState<Cliente | null>(null);
  const [nome, setNome] = useState('');
  const [telefone, setTelefone] = useState('');
  const [endereco, setEndereco] = useState('');
  const [bairro, setBairro] = useState('');
  const [taxaEntrega, setTaxaEntrega] = useState('0');
  const [observacoes, setObservacoes] = useState('');

  const loadClients = useCallback(async () => {
    setLoading(true);
    try {
      const { data, error } = await supabase
        .from('clientes')
        .select('*')
        .order('nome', { ascending: true });
      if (error) throw error;
      setClients((data || []) as Cliente[]);
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao carregar clientes');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClients();
  }, [loadClients, refreshTrigger]);

  const openCreate = () => {
    setEditing(null);
    setNome('');
    setTelefone('');
    setEndereco('');
    setBairro('');
    setTaxaEntrega('0');
    setObservacoes('');
    setIsModalOpen(true);
  };

  const openEdit = (c: Cliente) => {
    setEditing(c);
    setNome(c.nome);
    setTelefone(c.telefone || '');
    setEndereco(c.endereco || '');
    setBairro(c.bairro || '');
    setTaxaEntrega(String(c.taxa_entrega_padrao ?? 0));
    setObservacoes(c.observacoes || '');
    setIsModalOpen(true);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nome.trim()) {
      toast.error('Informe o nome do cliente');
      return;
    }

    setSaving(true);
    try {
      const payload = {
        nome: nome.trim(),
        telefone: telefone.trim() || null,
        endereco: endereco.trim() || null,
        bairro: bairro.trim() || null,
        taxa_entrega_padrao: Number(String(taxaEntrega).replace(',', '.')) || 0,
        observacoes: observacoes.trim() || null,
      };

      if (editing) {
        const { error } = await supabase.from('clientes').update(payload).eq('id', editing.id);
        if (error) throw error;
        toast.success('Cliente atualizado');
      } else {
        const { error } = await supabase.from('clientes').insert([payload]);
        if (error) throw error;
        toast.success('Cliente cadastrado');
      }

      setIsModalOpen(false);
      await loadClients();
      onClientsChanged();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao salvar cliente');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (c: Cliente) => {
    try {
      const { error } = await supabase.from('clientes').delete().eq('id', c.id);
      if (error) throw error;
      setClients((prev) => prev.filter((item) => item.id !== c.id));
      toast.success('Cliente removido');
      onClientsChanged();
    } catch (err: any) {
      toast.error(err?.message || 'Erro ao excluir cliente');
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return clients;
    return clients.filter(
      (c) =>
        c.nome.toLowerCase().includes(q) ||
        (c.telefone || '').toLowerCase().includes(q) ||
        (c.bairro || '').toLowerCase().includes(q) ||
        (c.endereco || '').toLowerCase().includes(q)
    );
  }, [clients, search]);

  return (
    <div className="space-y-5">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-ink">
            Clientes
          </h1>
          <p className="text-sm text-muted mt-0.5">
            Base de contatos, endereços e taxa padrão de entrega.
          </p>
        </div>

        <button
          type="button"
          onClick={openCreate}
          className="min-h-[44px] px-4 py-2.5 rounded-xl bg-primary text-white text-sm font-semibold inline-flex items-center justify-center gap-2 hover:bg-primary-hover transition-colors cursor-pointer whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          Novo Cliente
        </button>
      </div>

      {/* Search */}
      <div className="relative">
        <Search className="w-4 h-4 text-muted absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar por nome, telefone ou bairro..."
          className="w-full min-h-[44px] pl-10 pr-4 py-2.5 bg-white border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
        />
      </div>

      {/* Client Cards */}
      {loading ? (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-40 rounded-2xl bg-white border border-border animate-pulse" />
          ))}
        </div>
      ) : filtered.length === 0 ? (
        <div className="bg-white rounded-2xl border border-border px-6 py-12 text-center">
          <p className="text-sm font-semibold text-ink">Nenhum cliente encontrado</p>
          <p className="text-xs text-muted mt-1">
            Toque em "Novo Cliente" para cadastrar seus compradores frequentes.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
          {filtered.map((c) => {
            const waUrl = buildWhatsAppUrl(c.telefone);
            const mapsUrl = buildMapsUrl(c.endereco, c.bairro);
            const addressLine = [c.endereco, c.bairro].filter(Boolean).join(' — ');

            return (
              <article
                key={c.id}
                className="bg-white rounded-2xl border border-border p-5 flex flex-col justify-between gap-4"
              >
                <div className="space-y-2">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h3 className="font-display text-base font-bold text-ink truncate">
                        {c.nome}
                      </h3>
                      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted mt-0.5">
                        <span>{c.telefone || 'Sem telefone'}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          Entrega {formatBRL(c.taxa_entrega_padrao)}
                        </span>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => openEdit(c)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-ink hover:bg-slate-100 cursor-pointer"
                        aria-label={`Editar ${c.nome}`}
                      >
                        <Edit2 className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDelete(c)}
                        className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-muted hover:text-red-600 hover:bg-red-50 cursor-pointer"
                        aria-label={`Excluir ${c.nome}`}
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>

                  {addressLine && (
                    <p className="text-xs text-ink/80 flex items-start gap-1.5 pt-1">
                      <MapPin className="w-4 h-4 text-muted shrink-0 mt-0.5" />
                      <span>{addressLine}</span>
                    </p>
                  )}

                  {c.observacoes && (
                    <p className="text-xs text-muted italic">Obs: {c.observacoes}</p>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2 pt-3 border-t border-border">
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
                    Novo Pedido
                  </button>
                </div>
              </article>
            );
          })}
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
              <div className="space-y-1.5">
                <label className="block text-xs font-semibold text-muted">Nome *</label>
                <input
                  required
                  type="text"
                  placeholder="Nome completo ou comércio"
                  value={nome}
                  onChange={(e) => setNome(e.target.value)}
                  className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">Telefone / WhatsApp</label>
                  <input
                    type="tel"
                    placeholder="(41) 99999-9999"
                    value={telefone}
                    onChange={(e) => setTelefone(e.target.value)}
                    className="w-full min-h-[44px] px-3.5 py-2.5 bg-slate-50 border border-border rounded-xl text-sm text-ink outline-none focus:border-primary"
                  />
                </div>
                <div className="space-y-1.5">
                  <label className="block text-xs font-semibold text-muted">Taxa Entrega Padrão (R$)</label>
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
              </div>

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
