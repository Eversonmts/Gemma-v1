import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  CheckCircle2,
  Clock,
  MapPin,
  Package,
  RefreshCw,
  Truck,
} from 'lucide-react';
import { supabase } from '../lib/supabase';
import { formatarDataBR, formatBRL } from '../lib/format';
import { useBodyScrollLock } from '../lib/scrollLock';
import {
  formatBrazilianWhatsAppMask,
  getTrackedOrderStatusMeta,
  isPositionRecent,
  normalizeBrazilianWhatsApp,
  rastrearPedidosPorTelefone,
  TrackedOrder,
} from '../lib/storefrontTracking';
import { LiveDeliveryMap } from './LiveDeliveryMap';

interface StorefrontOrderTrackerProps {
  open: boolean;
  onClose: () => void;
  empresaSlug: string;
  empresaNome: string;
  telefone: string;
  clienteNome?: string;
}

const PROGRESS_STEPS = ['Em Análise', 'Pendente', 'Em Rota', 'Entregue'] as const;

export const StorefrontOrderTracker: React.FC<StorefrontOrderTrackerProps> = ({
  open,
  onClose,
  empresaSlug,
  empresaNome,
  telefone,
  clienteNome,
}) => {
  const [orders, setOrders] = useState<TrackedOrder[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [lastAttemptAt, setLastAttemptAt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  useBodyScrollLock(open);

  const normalizedPhone = normalizeBrazilianWhatsApp(telefone);

  const loadOrders = useCallback(
    async (isBackground = false) => {
      if (!open || normalizedPhone.length < 10) return;
      if (!isBackground) setLoading(true);
      else setRefreshing(true);

      try {
        const res = await rastrearPedidosPorTelefone(empresaSlug, normalizedPhone);
        if (res.error) {
          if (!isBackground) {
            setErrorMsg(
              res.error?.message ||
                'Não foi possível consultar seus pedidos agora.'
            );
          }
          return;
        }
        setErrorMsg(null);
        setOrders(res.orders);
      } catch {
        if (!isBackground) {
          setErrorMsg('Erro de conexão ao consultar seus pedidos.');
        }
      } finally {
        setLastAttemptAt(
          new Date().toLocaleTimeString('pt-BR', {
            hour: '2-digit',
            minute: '2-digit',
            second: '2-digit',
          })
        );
        setLoading(false);
        setRefreshing(false);
      }
    },
    [open, empresaSlug, normalizedPhone]
  );

  // Carrega ao abrir e rola para o topo
  useEffect(() => {
    if (!open) return;
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    void loadOrders(false);
  }, [open, loadOrders]);

  // Atualização em tempo real (supabase.channel em rota_localizacao_atual e pedidos) + polling 15s
  useEffect(() => {
    if (!open || normalizedPhone.length < 10) return;

    const channelName = `storefront-track-${empresaSlug}-${normalizedPhone.slice(-4)}-${Date.now()}`;
    const channel = supabase
      .channel(channelName)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'rota_localizacao_atual' },
        () => {
          void loadOrders(true);
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'pedidos' },
        () => {
          void loadOrders(true);
        }
      )
      .subscribe();

    const interval = window.setInterval(() => {
      void loadOrders(true);
    }, 15000);

    return () => {
      window.clearInterval(interval);
      void supabase.removeChannel(channel);
    };
  }, [open, empresaSlug, normalizedPhone, loadOrders]);

  if (!open) return null;

  return (
    <div
      ref={containerRef}
      className="fixed inset-0 z-50 bg-[#FAF8F5] text-[#1F2421] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Acompanhar Pedido"
    >
      {/* Header fixo */}
      <header className="sticky top-0 z-20 bg-[#3B184B] text-white border-b border-white/10 shadow-sm">
        <div className="max-w-xl mx-auto px-4 h-14 flex items-center justify-between gap-3">
          <button
            type="button"
            onClick={onClose}
            className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shrink-0 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" />
            <span>Voltar para a Loja</span>
          </button>

          <button
            type="button"
            onClick={() => void loadOrders(true)}
            disabled={loading || refreshing}
            title="Atualizar status"
            aria-label="Atualizar status dos pedidos"
            className="h-9 px-3 rounded-xl bg-white/15 hover:bg-white/25 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60 shrink-0"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${refreshing ? 'animate-spin' : ''}`}
            />
            <span>{refreshing ? 'Atualizando...' : 'Atualizar'}</span>
          </button>
        </div>
      </header>

      <main className="max-w-xl mx-auto px-4 py-4 pb-16 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="space-y-0.5 min-w-0">
            <h1 className="text-lg font-extrabold text-[#1F2421]">
              Acompanhar Pedido
            </h1>
            <p className="text-xs text-[#5C645E]">
              {empresaNome} · WhatsApp{' '}
              <strong className="font-mono text-[#1F2421]">
                {formatBrazilianWhatsAppMask(normalizedPhone)}
              </strong>
              {clienteNome ? ` · ${clienteNome}` : ''}
            </p>
          </div>
          {lastAttemptAt && (
            <span className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-white border border-[#EAE5DC] text-[10px] font-mono font-semibold text-[#5C645E] shrink-0">
              <Clock className="w-3 h-3 text-[#6D28D9]" />
              Última tentativa: {lastAttemptAt}
            </span>
          )}
        </div>

        {errorMsg && (
          <div className="p-3 rounded-2xl border border-rose-300 bg-rose-50 text-rose-700 text-xs font-semibold">
            {errorMsg}
          </div>
        )}

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3">
            <div className="w-8 h-8 border-2 border-[#166534] border-t-transparent rounded-full animate-spin" />
            <p className="text-xs font-semibold text-[#5C645E]">
              Buscando seus pedidos...
            </p>
          </div>
        ) : orders.length === 0 ? (
          <div className="bg-white border border-[#EAE5DC] rounded-3xl p-8 text-center space-y-3 shadow-xs">
            <div className="w-12 h-12 rounded-2xl bg-[#F3ECE0] text-[#8A6A3A] flex items-center justify-center mx-auto">
              <Package className="w-6 h-6" />
            </div>
            <h2 className="text-sm font-extrabold text-[#1F2421]">
              Nenhum pedido encontrado para este WhatsApp
            </h2>
            <p className="text-xs text-[#5C645E] max-w-xs mx-auto leading-relaxed">
              Assim que você finalizar um pedido na loja com este número, ele aparecerá aqui com atualização em tempo real.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="h-10 px-5 rounded-xl bg-[#166534] text-white text-xs font-bold cursor-pointer hover:opacity-95"
            >
              Voltar para a Loja
            </button>
          </div>
        ) : (
          <div className="space-y-4">
            {orders.map((order) => {
              const statusMeta = getTrackedOrderStatusMeta(order.status);
              const isCancelled = order.status === 'cancelado';
              const isDelivered = order.status === 'entregue';
              const hasRecentCoords =
                order.em_rota === true &&
                order.lat != null &&
                order.lng != null &&
                Number.isFinite(order.lat) &&
                Number.isFinite(order.lng) &&
                isPositionRecent(order.posicao_atualizada_em, 30);
              const displayCode = order.codigo_curto
                ? order.codigo_curto.startsWith('#')
                  ? order.codigo_curto
                  : `#${order.codigo_curto}`
                : `#${order.pedido_id.slice(0, 8).toUpperCase()}`;

              return (
                <article
                  key={order.pedido_id}
                  className="bg-white border border-[#EAE5DC] rounded-3xl p-4 sm:p-5 space-y-3.5 shadow-[0_2px_12px_rgba(31,36,33,0.05)]"
                >
                  {/* Cabeçalho do pedido */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <span className="text-xs font-mono font-extrabold text-[#3B184B] bg-[#F4EEF8] px-2 py-0.5 rounded-md">
                          {displayCode}
                        </span>
                        {(order.criado_em || order.created_at) && (
                          <span className="text-[11px] text-[#5C645E]">
                            {formatarDataBR(order.criado_em || order.created_at)}
                          </span>
                        )}
                      </div>
                      <h2 className="text-sm font-extrabold text-[#1F2421] mt-1 truncate">
                        {order.cliente_nome}
                      </h2>
                    </div>

                    <span
                      className={`px-2.5 py-1 rounded-full text-[11px] font-extrabold border shrink-0 ${statusMeta.badgeClass}`}
                    >
                      {statusMeta.label}
                    </span>
                  </div>

                  {/* Barra simples de progresso */}
                  {!isCancelled && (
                    <div className="grid grid-cols-4 gap-1.5 pt-1">
                      {PROGRESS_STEPS.map((label, idx) => {
                        const reached = statusMeta.stepIndex >= idx;
                        return (
                          <div key={label} className="space-y-1 text-center">
                            <div
                              className={`h-1.5 rounded-full transition-colors ${
                                reached ? 'bg-[#16A34A]' : 'bg-[#EAE5DC]'
                              }`}
                            />
                            <span
                              className={`block text-[9px] font-bold leading-tight ${
                                reached ? 'text-[#166534]' : 'text-[#8C938E]'
                              }`}
                            >
                              {label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {/* Mapa ao vivo — exibido APENAS quando em_rota === true e lat/lng != null */}
                  {order.em_rota === true ? (
                    <div className="space-y-2 pt-1">
                      <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#5B21B6]">
                        <Truck className="w-4 h-4 shrink-0" />
                        <span>Seu pedido está a caminho!</span>
                      </div>

                      {hasRecentCoords ? (
                        <LiveDeliveryMap
                          lat={order.lat!}
                          lng={order.lng!}
                          accuracyMeters={order.precisao_m}
                          updatedAt={order.posicao_atualizada_em}
                        />
                      ) : (
                        <div className="p-3 rounded-2xl bg-[#F4EEF8] border border-[#DFD2EA] text-xs text-[#3B184B] flex items-center gap-2">
                          <Clock className="w-4 h-4 shrink-0 text-[#6D28D9]" />
                          <span>
                            {order.lat != null && order.lng != null
                              ? 'Aguardando uma localização mais recente do entregador em tempo real.'
                              : 'Aguardando o sinal de GPS do entregador.'}{' '}
                            Esta tela atualiza automaticamente a cada 15 segundos.
                          </span>
                        </div>
                      )}
                    </div>
                  ) : !isDelivered && !isCancelled ? (
                    <div className="p-3 rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] text-xs text-[#5C645E] flex items-center gap-2">
                      <Clock className="w-4 h-4 shrink-0 text-[#8A6A3A]" />
                      <span>
                        Pedido <strong className="text-[#1F2421]">{statusMeta.label}</strong> — ainda aguardando saída para rota. O mapa ao vivo aparecerá assim que o entregador iniciar a entrega.
                      </span>
                    </div>
                  ) : null}

                  {/* Itens e quantidades */}
                  <div className="rounded-2xl bg-[#FAF8F5] border border-[#EAE5DC] p-3 space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <p className="text-[10px] font-extrabold uppercase tracking-wider text-[#5C645E]">
                        Itens do Pedido
                      </p>
                      {order.quantidade_total !== null && (
                        <span className="text-[10px] font-mono font-bold text-[#166534] bg-[#DCFCE7] px-2 py-0.5 rounded-full">
                          Qtd total: {order.quantidade_total}
                        </span>
                      )}
                    </div>

                    {order.itens_resumo ? (
                      <p className="text-xs font-medium text-[#1F2421] leading-relaxed whitespace-pre-line">
                        {order.itens_resumo}
                      </p>
                    ) : order.itens.length > 0 ? (
                      <ul className="space-y-1">
                        {order.itens.map((item, idx) => (
                          <li
                            key={`${order.pedido_id}-item-${idx}`}
                            className="flex items-center justify-between gap-2 text-xs text-[#1F2421]"
                          >
                            <span className="truncate">
                              <strong className="font-mono text-[#166534]">
                                {item.quantidade}x
                              </strong>{' '}
                              {item.nome}
                            </span>
                            {item.preco_unitario !== null &&
                              item.preco_unitario !== undefined && (
                                <span className="font-mono text-[#5C645E] shrink-0">
                                  {formatBRL(item.preco_unitario * item.quantidade)}
                                </span>
                              )}
                          </li>
                        ))}
                      </ul>
                    ) : (
                      <p className="text-xs text-[#5C645E]">
                        Consulte os detalhes com nossa equipe pelo WhatsApp.
                      </p>
                    )}

                    <div className="pt-2 border-t border-[#EAE5DC] space-y-1 text-xs">
                      <div className="flex items-center justify-between gap-2 text-[#5C645E]">
                        <span>Taxa de entrega</span>
                        <span className="font-mono font-semibold text-[#1F2421]">
                          {order.taxa_entrega === 0
                            ? 'Grátis'
                            : formatBRL(order.taxa_entrega)}
                        </span>
                      </div>
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-extrabold text-[#1F2421]">Total</span>
                        <span className="font-mono text-sm font-extrabold text-[#15803D]">
                          {formatBRL(order.valor_total)}
                        </span>
                      </div>
                    </div>
                  </div>

                  {order.endereco_resumo && (
                    <p className="text-[11px] text-[#5C645E] flex items-start gap-1.5">
                      <MapPin className="w-3.5 h-3.5 shrink-0 mt-0.5 text-[#166534]" />
                      <span>{order.endereco_resumo}</span>
                    </p>
                  )}

                  {isDelivered && (
                    <div className="inline-flex items-center gap-1.5 text-[11px] font-bold text-[#166534]">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      <span>Pedido entregue com sucesso!</span>
                    </div>
                  )}
                </article>
              );
            })}
          </div>
        )}
      </main>
    </div>
  );
};
