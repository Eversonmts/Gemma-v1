import React, { useEffect, useMemo, useState } from 'react';
import {
  Calendar,
  MapPin,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShoppingBag,
  Users,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL } from '../../lib/format';
import { formatBrazilianWhatsAppMask } from '../../lib/storefrontTracking';
import {
  portalListarClientesParceiro,
  type PortalClienteParceiro,
} from '../../lib/portalApi';
import type { DemoOrder } from '../../lib/portalDemoData';

interface PartnerClientsTabProps {
  parceiroId: string;
  parceiroNome: string;
  localOrders: DemoOrder[];
  onOpenWhatsApp: (client: PortalClienteParceiro) => void;
}

function formatDateBR(raw?: string | null): string {
  if (!raw) return '—';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('pt-BR', {
    timeZone: 'America/Sao_Paulo',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

export const PartnerClientsTab: React.FC<PartnerClientsTabProps> = ({
  parceiroId,
  parceiroNome,
  localOrders,
  onOpenWhatsApp,
}) => {
  const [clients, setClients] = useState<PortalClienteParceiro[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const loadClients = async (showToastOnErr = false) => {
    setLoading(true);
    setErrorMsg(null);
    try {
      const res = await portalListarClientesParceiro(parceiroId);
      const map = new Map<string, PortalClienteParceiro>();

      if (res.ok && Array.isArray(res.data)) {
        res.data.forEach((c) => {
          const digits = c.telefone.replace(/\D/g, '') || c.id;
          map.set(digits, c);
        });
      } else if (res.error) {
        setErrorMsg(res.error);
        if (showToastOnErr) toast.error(res.error);
      }

      // Complementa com pedidos recentes da fila local isolada deste parceiro_id
      localOrders.forEach((ord) => {
        const digits = String(ord.cliente_telefone || '').replace(/\D/g, '');
        const key = digits || ord.cliente_nome.toLowerCase();
        const existing = map.get(key);
        const ordTotal = Math.max(0, Number(ord.valor_total) || 0);
        const ordItems = ord.itens
          .map((it) => `${it.quantidade}x ${it.nome}`)
          .join(', ');
        if (!existing) {
          map.set(key, {
            id: `local-${key}`,
            nome: ord.cliente_nome || 'Cliente',
            telefone: ord.cliente_telefone || '',
            ultimo_endereco: ord.endereco_resumo || 'Não informado',
            total_pedidos: 1,
            total_gasto: ordTotal,
            ultimo_pedido_em: ord.created_at,
            ultimo_pedido_codigo: ord.codigo_entrega || ord.codigo_curto,
            ultimo_pedido_total: ordTotal,
            ultimo_pedido_itens: ordItems,
          });
        } else if (!existing.ultimo_pedido_em && ord.created_at) {
          existing.ultimo_pedido_em = ord.created_at;
          existing.ultimo_pedido_codigo = ord.codigo_entrega || ord.codigo_curto;
        }
      });

      const merged = Array.from(map.values()).sort((a, b) => {
        const ta = a.ultimo_pedido_em ? new Date(a.ultimo_pedido_em).getTime() : 0;
        const tb = b.ultimo_pedido_em ? new Date(b.ultimo_pedido_em).getTime() : 0;
        return tb - ta;
      });
      setClients(merged);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadClients(false);
  }, [parceiroId, localOrders.length]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const qDigits = search.replace(/\D/g, '');
    if (!q) return clients;
    return clients.filter((c) => {
      const nameMatch = c.nome.toLowerCase().includes(q);
      const addrMatch = c.ultimo_endereco.toLowerCase().includes(q);
      const phoneDigits = c.telefone.replace(/\D/g, '');
      const phoneMatch = qDigits.length > 0 && phoneDigits.includes(qDigits);
      return nameMatch || addrMatch || phoneMatch;
    });
  }, [clients, search]);

  const totalRevenue = useMemo(
    () => clients.reduce((sum, c) => sum + (Number(c.total_gasto) || 0), 0),
    [clients]
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold text-[#0F172A] flex items-center gap-2">
            <Users className="w-4 h-4 text-[#0052FF]" />
            <span>Clientes · {parceiroNome}</span>
          </h2>
          <p className="text-xs text-[#64748B]">
            Base isolada de clientes que já compraram nesta loja (<code>portal_listar_clientes_parceiro</code>).
          </p>
        </div>

        <button
          type="button"
          onClick={() => void loadClients(true)}
          disabled={loading}
          className="h-9 px-3 rounded-xl border border-[#DCE2EC] bg-white hover:bg-[#F8FAFC] text-xs font-bold text-[#0F172A] inline-flex items-center gap-1.5 cursor-pointer self-start sm:self-auto"
        >
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Atualizar</span>
        </button>
      </div>

      {/* Resumo rápido */}
      <div className="grid grid-cols-2 sm:grid-cols-3 gap-3">
        <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0]">
          <p className="text-[10.5px] font-bold uppercase text-[#64748B]">
            Clientes cadastrados
          </p>
          <p className="text-xl font-extrabold text-[#0F172A] tabular-nums mt-0.5">
            {clients.length}
          </p>
        </div>
        <div className="p-3.5 rounded-2xl bg-[#F8FAFC] border border-[#E2E8F0]">
          <p className="text-[10.5px] font-bold uppercase text-[#64748B]">
            Total de pedidos
          </p>
          <p className="text-xl font-extrabold text-[#0F172A] tabular-nums mt-0.5">
            {clients.reduce((s, c) => s + c.total_pedidos, 0)}
          </p>
        </div>
        <div className="col-span-2 sm:col-span-1 p-3.5 rounded-2xl bg-emerald-50 border border-emerald-200">
          <p className="text-[10.5px] font-bold uppercase text-emerald-800">
            Total acumulado
          </p>
          <p className="text-xl font-extrabold text-[#15803D] tabular-nums mt-0.5">
            {formatBRL(totalRevenue)}
          </p>
        </div>
      </div>

      {/* Busca rápida */}
      <div className="relative">
        <Search className="w-4 h-4 text-[#94A3B8] absolute left-3.5 top-1/2 -translate-y-1/2" />
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="Buscar cliente por nome, WhatsApp ou endereço..."
          className="w-full h-10 pl-10 pr-4 rounded-xl border border-[#CBD5E1] bg-white text-xs sm:text-sm focus:outline-none focus:border-[#0052FF]"
        />
      </div>

      {errorMsg && (
        <div className="px-3.5 py-2.5 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900 font-semibold">
          Aviso ao consultar CRM remoto: {errorMsg}
        </div>
      )}

      {loading && clients.length === 0 ? (
        <div className="py-12 text-center text-xs text-[#64748B]">
          Carregando clientes da loja...
        </div>
      ) : filtered.length === 0 ? (
        <div className="py-12 text-center border border-dashed border-[#DCE2EC] rounded-2xl space-y-1">
          <Users className="w-8 h-8 text-[#94A3B8] mx-auto" />
          <p className="text-sm font-bold text-[#334155]">
            {clients.length === 0
              ? 'Nenhum cliente registrado ainda'
              : 'Nenhum cliente encontrado para essa busca'}
          </p>
          <p className="text-xs text-[#64748B]">
            Assim que pedidos chegarem para {parceiroNome}, os clientes aparecerão aqui automaticamente.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
          {filtered.map((c) => {
            const formattedPhone = c.telefone
              ? formatBrazilianWhatsAppMask(c.telefone)
              : 'Não informado';
            return (
              <article
                key={c.id}
                className="border border-[#E6E9EF] rounded-2xl p-4 bg-[#FAFBFD] space-y-3 hover:border-[#CBD5E1] transition-colors"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-[#0F172A] truncate">
                      {c.nome}
                    </h3>
                    <p className="text-xs text-[#475569] inline-flex items-center gap-1 mt-0.5 tabular-nums">
                      <Phone className="w-3 h-3 text-[#0052FF] shrink-0" />
                      <span>{formattedPhone}</span>
                    </p>
                  </div>
                  <span className="text-sm font-extrabold text-[#15803D] tabular-nums shrink-0">
                    {formatBRL(c.total_gasto)}
                  </span>
                </div>

                <p className="text-xs text-[#64748B] flex items-start gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                  <span className="line-clamp-2">{c.ultimo_endereco}</span>
                </p>

                <div className="flex items-center justify-between gap-2 pt-2 border-t border-[#E6E9EF] text-[11px] text-[#475569]">
                  <span className="inline-flex items-center gap-1 font-bold">
                    <ShoppingBag className="w-3.5 h-3.5 text-[#64748B]" />
                    <span className="tabular-nums">
                      {c.total_pedidos} {c.total_pedidos === 1 ? 'pedido' : 'pedidos'}
                    </span>
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Calendar className="w-3.5 h-3.5 text-[#64748B]" />
                    <span>Último: {formatDateBR(c.ultimo_pedido_em)}</span>
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => onOpenWhatsApp(c)}
                  className="w-full h-9 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-extrabold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors"
                >
                  <MessageCircle className="w-3.5 h-3.5" />
                  <span>Chamar no WhatsApp</span>
                </button>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
};
