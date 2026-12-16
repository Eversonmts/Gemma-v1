import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  Check,
  Compass,
  ExternalLink,
  Flag,
  Loader2,
  MapPin,
  Navigation,
  RotateCcw,
  Sparkles,
} from 'lucide-react';
import toast from 'react-hot-toast';
import { formatBRL, formatScheduleLabel, todayISO } from '../lib/format';
import {
  buildGoogleMapsRouteLegs,
  buildOrderDestinationString,
  extractOrderNeighborhoodLabel,
  loadSavedBaseAddress,
  optimizeDeliveryRoute,
  RouteCoordinates,
  RouteOptimizationResult,
  saveBaseAddress,
} from '../lib/routeOptimizer';
import { matchesDispatchDate } from './OrderDispatchModal';
import { Pedido } from '../types/gema';
import { ModalShell } from './ui/Modal';
import { Button } from './ui/Button';

interface RouteOptimizerModalProps {
  open: boolean;
  onClose: () => void;
  orders: Pedido[];
  onApplyRouteOrder: (orderedIds: string[]) => Promise<boolean>;
}

const PAYMENT_SHORT_LABEL: Record<string, string> = {
  pix: 'Pix',
  dinheiro: 'Dinheiro',
  cartao: 'Cartão',
  fiado: 'Fiado',
  nao_informado: 'A definir',
};

export const RouteOptimizerModal: React.FC<RouteOptimizerModalProps> = ({
  open,
  onClose,
  orders,
  onApplyRouteOrder,
}) => {
  const today = todayISO();

  const activeOrders = useMemo(
    () =>
      orders.filter(
        (o) => o.status === 'pendente' || o.status === 'em_rota'
      ),
    [orders]
  );

  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [fixedAddress, setFixedAddress] = useState<string>(() => loadSavedBaseAddress());
  const [gpsCoords, setGpsCoords] = useState<RouteCoordinates | null>(null);
  const [originMode, setOriginMode] = useState<'gps' | 'address'>('address');
  const [locatingGps, setLocatingGps] = useState(false);
  const [gpsError, setGpsError] = useState<string | null>(null);
  const [includeReturn, setIncludeReturn] = useState<boolean>(true);

  const [calculating, setCalculating] = useState(false);
  const [applyingOrder, setApplyingOrder] = useState(false);
  const [routeResult, setRouteResult] = useState<RouteOptimizationResult | null>(null);
  const wasOpenRef = useRef(false);

  // Initialize default selection only when modal opens
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;

    const todayPending = activeOrders.filter(
      (o) => o.status === 'pendente' && matchesDispatchDate(o, 'hoje', today, today)
    );
    const todayActive = activeOrders.filter((o) =>
      matchesDispatchDate(o, 'hoje', today, today)
    );
    const allPending = activeOrders.filter((o) => o.status === 'pendente');

    const initialSelection =
      todayPending.length > 0
        ? todayPending
        : todayActive.length > 0
          ? todayActive
          : allPending.length > 0
            ? allPending
            : activeOrders;

    setSelectedIds(initialSelection.map((o) => o.id));
    setRouteResult(null);
    setGpsError(null);
    setFixedAddress(loadSavedBaseAddress());
  }, [open, activeOrders, today]);

  const selectedSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const selectedOrders = useMemo(
    () => activeOrders.filter((o) => selectedSet.has(o.id)),
    [activeOrders, selectedSet]
  );

  const orderById = useMemo(() => {
    const map = new Map<string, Pedido>();
    for (const o of activeOrders) {
      map.set(o.id, o);
    }
    return map;
  }, [activeOrders]);

  const orderedRouteOrders = useMemo(() => {
    if (!routeResult) return [];
    const list: Pedido[] = [];
    for (const id of routeResult.ordem_ids) {
      const ord = orderById.get(id);
      if (ord) list.push(ord);
    }
    return list;
  }, [routeResult, orderById]);

  const activeOriginValue = useMemo(() => {
    if (originMode === 'gps' && gpsCoords) {
      return `${gpsCoords.lat.toFixed(6)},${gpsCoords.lng.toFixed(6)}`;
    }
    return fixedAddress.trim();
  }, [originMode, gpsCoords, fixedAddress]);

  const activeOriginDisplay = useMemo(() => {
    if (originMode === 'gps' && gpsCoords) {
      return `GPS Atual (${gpsCoords.lat.toFixed(5)}, ${gpsCoords.lng.toFixed(5)})`;
    }
    if (fixedAddress.trim()) {
      return fixedAddress.trim();
    }
    return '';
  }, [originMode, gpsCoords, fixedAddress]);

  const mapsLegs = useMemo(() => {
    if (orderedRouteOrders.length === 0) return [];
    return buildGoogleMapsRouteLegs({
      orderedOrders: orderedRouteOrders,
      originValue: activeOriginValue,
      includeReturn,
    });
  }, [orderedRouteOrders, activeOriginValue, includeReturn]);

  const needsOriginForReturn = includeReturn && !activeOriginValue;

  const handleToggleOrder = (orderId: string) => {
    setSelectedIds((prev) =>
      prev.includes(orderId) ? prev.filter((id) => id !== orderId) : [...prev, orderId]
    );
    setRouteResult(null);
  };

  const applySelectionPreset = (preset: 'hoje_pendentes' | 'todos_pendentes' | 'todos_ativos' | 'limpar') => {
    setRouteResult(null);
    if (preset === 'limpar') {
      setSelectedIds([]);
      return;
    }
    if (preset === 'hoje_pendentes') {
      const list = activeOrders.filter(
        (o) => o.status === 'pendente' && matchesDispatchDate(o, 'hoje', today, today)
      );
      setSelectedIds(list.map((o) => o.id));
      return;
    }
    if (preset === 'todos_pendentes') {
      setSelectedIds(
        activeOrders.filter((o) => o.status === 'pendente').map((o) => o.id)
      );
      return;
    }
    setSelectedIds(activeOrders.map((o) => o.id));
  };

  const handleFixedAddressChange = (value: string) => {
    setFixedAddress(value);
    saveBaseAddress(value);
    if (originMode === 'gps' && value.trim()) {
      // Keep GPS if already captured unless user clears GPS explicitly
    } else if (value.trim()) {
      setOriginMode('address');
    }
  };

  const handleCaptureGps = () => {
    if (!navigator.geolocation) {
      setGpsError('Geolocalização não suportada neste navegador.');
      toast.error('Seu aparelho não suporta GPS pelo navegador.');
      return;
    }

    setLocatingGps(true);
    setGpsError(null);

    navigator.geolocation.getCurrentPosition(
      (position) => {
        const coords: RouteCoordinates = {
          lat: position.coords.latitude,
          lng: position.coords.longitude,
        };
        setGpsCoords(coords);
        setOriginMode('gps');
        setLocatingGps(false);
        toast.success('Localização GPS capturada!');
      },
      (err) => {
        setLocatingGps(false);
        let msg = 'Não foi possível capturar sua localização.';
        if (err.code === err.PERMISSION_DENIED) {
          msg = 'Permissão de localização negada. Libere o GPS ou digite o endereço fixo.';
        } else if (err.code === err.POSITION_UNAVAILABLE) {
          msg = 'Sinal de GPS indisponível no momento. Use o endereço fixo abaixo.';
        } else if (err.code === err.TIMEOUT) {
          msg = 'Tempo esgotado ao buscar GPS. Tente novamente ou use o endereço fixo.';
        }
        setGpsError(msg);
        toast.error(msg);
      },
      {
        enableHighAccuracy: true,
        timeout: 10000,
        maximumAge: 60000,
      }
    );
  };

  const handleCalculateRoute = async () => {
    if (selectedOrders.length === 0) {
      toast.error('Selecione pelo menos 1 pedido para montar a rota.');
      return;
    }

    setCalculating(true);
    try {
      const originLabel =
        activeOriginDisplay || 'Ponto de partida atual do entregador';
      const result = await optimizeDeliveryRoute({
        orders: selectedOrders,
        originLabel,
        originCoords: originMode === 'gps' ? gpsCoords : null,
        includeReturn,
      });

      setRouteResult(result);
      if (result.engine === 'gemini') {
        toast.success('Melhor rota calculada com IA!');
      } else {
        toast.success('Rota agrupada por bairro/horário!');
      }
    } finally {
      setCalculating(false);
    }
  };

  const handleMoveStop = (index: number, direction: -1 | 1) => {
    if (!routeResult) return;
    const targetIdx = index + direction;
    if (targetIdx < 0 || targetIdx >= routeResult.ordem_ids.length) return;

    const nextIds = [...routeResult.ordem_ids];
    const [moved] = nextIds.splice(index, 1);
    nextIds.splice(targetIdx, 0, moved);

    setRouteResult({
      ...routeResult,
      ordem_ids: nextIds,
    });
  };

  const handleApplyToOrdersView = async () => {
    if (!routeResult || routeResult.ordem_ids.length === 0) return;
    setApplyingOrder(true);
    try {
      const ok = await onApplyRouteOrder(routeResult.ordem_ids);
      if (ok) {
        onClose();
      }
    } finally {
      setApplyingOrder(false);
    }
  };

  const totalToCollect = useMemo(
    () =>
      orderedRouteOrders.reduce((acc, o) => acc + (Number(o.valor_total) || 0), 0),
    [orderedRouteOrders]
  );

  return (
    <ModalShell
      open={open}
      onClose={onClose}
      title="Roteirizador Automático de Entregas"
      subtitle="GPS + IA geográfica + Google Maps multi-paradas"
      maxWidth="xl"
      headerTone="gradient"
      icon={<Compass className="w-5 h-5" />}
      footer={
        routeResult && orderedRouteOrders.length > 0 ? (
          <div className="space-y-2">
            {needsOriginForReturn && (
              <div className="p-2 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-[11px] text-amber-800 dark:text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Informe o GPS ou um Endereço Fixo acima para incluir o retorno à base no Google Maps.
                </span>
              </div>
            )}

            <div className="space-y-1.5">
              {mapsLegs.map((leg) =>
                needsOriginForReturn ? (
                  <button
                    key={leg.legIndex}
                    type="button"
                    onClick={() =>
                      toast.error(
                        'Capture o GPS atual ou preencha o endereço fixo para gerar o retorno à base.'
                      )
                    }
                    className="w-full h-10 px-3 rounded-xl bg-surface-2 border border-border text-muted text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-not-allowed"
                  >
                    <span>{leg.label}</span>
                  </button>
                ) : (
                  <a
                    key={leg.legIndex}
                    href={leg.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="w-full min-h-[40px] px-3 py-2 rounded-xl gema-gradient text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 shadow-sm hover:opacity-95 transition-opacity"
                  >
                    <span className="truncate">{leg.label}</span>
                    <span className="text-[10px] font-semibold bg-white/20 px-1.5 py-0.5 rounded-md shrink-0">
                      {leg.stopRangeLabel}
                    </span>
                    <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                  </a>
                )
              )}
            </div>

            <div className="flex items-center gap-2">
              <Button
                type="button"
                variant="secondary"
                size="sm"
                onClick={onClose}
                className="h-9 px-3"
              >
                Fechar
              </Button>
              <Button
                type="button"
                variant="outline"
                size="sm"
                loading={applyingOrder}
                onClick={handleApplyToOrdersView}
                leftIcon={<Check className="w-3.5 h-3.5 text-emerald-600" />}
                className="flex-1 h-9 text-xs font-bold border-emerald-500/40 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-50 dark:hover:bg-emerald-950/30"
              >
                ✅ Aplicar Esta Ordem na Minha Tela de Pedidos
              </Button>
            </div>
          </div>
        ) : (
          <div className="flex items-center gap-2">
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={onClose}
              className="h-10 px-3"
            >
              Fechar
            </Button>
            <Button
              type="button"
              variant="gradient"
              size="sm"
              loading={calculating}
              disabled={selectedOrders.length === 0}
              onClick={handleCalculateRoute}
              leftIcon={<Sparkles className="w-4 h-4" />}
              className="flex-1 h-10 text-xs font-bold"
            >
              {calculating
                ? 'Calculando Melhor Rota...'
                : `✨ Calcular Melhor Rota (${selectedOrders.length})`}
            </Button>
          </div>
        )
      }
    >
      <div className="p-3 sm:p-4 space-y-3">
        {/* 1. Ponto de Partida e Retorno (Base) */}
        <section className="rounded-xl border border-border bg-surface-2/50 p-2.5 space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink inline-flex items-center gap-1.5">
              <Navigation className="w-3.5 h-3.5 text-primary shrink-0" />
              Ponto de Partida e Retorno (Base)
            </span>
            {activeOriginDisplay && (
              <span className="text-[10px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 dark:bg-emerald-950/50 text-emerald-700 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800/60 truncate max-w-[55%]">
                {originMode === 'gps' && gpsCoords ? 'GPS ativo' : 'Base salva'}
              </span>
            )}
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-1.5">
            <button
              type="button"
              onClick={handleCaptureGps}
              disabled={locatingGps}
              className={`h-9 px-3 rounded-lg border text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer transition-colors shrink-0 ${
                originMode === 'gps' && gpsCoords
                  ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs'
                  : 'bg-surface border-border text-ink hover:border-primary/50'
              }`}
            >
              {locatingGps ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              ) : (
                <MapPin className="w-3.5 h-3.5 shrink-0" />
              )}
              <span>
                {locatingGps
                  ? 'Buscando GPS...'
                  : originMode === 'gps' && gpsCoords
                    ? '📍 GPS Capturado'
                    : '📍 Usar Meu GPS Atual'}
              </span>
            </button>

            <input
              type="text"
              value={fixedAddress}
              onChange={(e) => handleFixedAddressChange(e.target.value)}
              onFocus={() => {
                if (!gpsCoords || fixedAddress.trim()) {
                  setOriginMode('address');
                }
              }}
              placeholder="Endereço fixo de saída/retorno (ex: Rua X, 100 - Pinhais)"
              className="flex-1 min-w-0 h-9 px-2.5 rounded-lg border border-border bg-surface text-base sm:text-xs text-ink placeholder:text-muted/70 outline-none focus:border-primary"
            />
          </div>

          {gpsCoords && (
            <div className="flex items-center justify-between gap-2 text-[11px] px-2 py-1 rounded-lg bg-surface border border-border">
              <span className="text-ink truncate">
                {originMode === 'gps' ? (
                  <>
                    <strong className="text-emerald-700 dark:text-emerald-300">
                      Saída/Retorno via GPS:
                    </strong>{' '}
                    <span className="font-mono-num">
                      {gpsCoords.lat.toFixed(5)}, {gpsCoords.lng.toFixed(5)}
                    </span>
                  </>
                ) : (
                  <>
                    <strong>GPS disponível:</strong>{' '}
                    <span className="font-mono-num">
                      {gpsCoords.lat.toFixed(5)}, {gpsCoords.lng.toFixed(5)}
                    </span>
                  </>
                )}
              </span>
              <div className="flex items-center gap-1.5 shrink-0">
                {originMode !== 'gps' && (
                  <button
                    type="button"
                    onClick={() => setOriginMode('gps')}
                    className="font-bold text-primary hover:underline cursor-pointer"
                  >
                    Usar GPS
                  </button>
                )}
                {fixedAddress.trim() && originMode === 'gps' && (
                  <button
                    type="button"
                    onClick={() => setOriginMode('address')}
                    className="font-bold text-primary hover:underline cursor-pointer"
                  >
                    Usar Endereço Fixo
                  </button>
                )}
              </div>
            </div>
          )}

          {gpsError && (
            <p className="text-[11px] text-rose-600 dark:text-rose-400 font-medium">
              {gpsError}
            </p>
          )}

          <label className="flex items-center gap-2 pt-0.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={includeReturn}
              onChange={(e) => setIncludeReturn(e.target.checked)}
              className="w-4 h-4 rounded accent-primary cursor-pointer"
            />
            <span className="text-xs font-semibold text-ink">
              🔄 Incluir retorno ao ponto de partida no final da rota
            </span>
          </label>
        </section>

        {/* 2. Filtro e Checklist de Pedidos */}
        <section className="rounded-xl border border-border bg-surface overflow-hidden">
          <div className="px-2.5 py-2 border-b border-border bg-surface-2/60 space-y-1.5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-bold text-ink">
                Pedidos da Rota ({selectedOrders.length}/{activeOrders.length})
              </span>
              <div className="flex items-center gap-1 flex-wrap justify-end">
                <button
                  type="button"
                  onClick={() => applySelectionPreset('hoje_pendentes')}
                  className="h-6 px-2 rounded-md border border-border bg-surface text-[10px] font-bold text-ink hover:border-primary/40 cursor-pointer"
                >
                  Hoje / Pendentes
                </button>
                <button
                  type="button"
                  onClick={() => applySelectionPreset('todos_pendentes')}
                  className="h-6 px-2 rounded-md border border-border bg-surface text-[10px] font-bold text-ink hover:border-primary/40 cursor-pointer"
                >
                  Todos Pendentes
                </button>
                <button
                  type="button"
                  onClick={() =>
                    applySelectionPreset(
                      selectedOrders.length === activeOrders.length
                        ? 'limpar'
                        : 'todos_ativos'
                    )
                  }
                  className="h-6 px-2 rounded-md border border-border bg-surface text-[10px] font-bold text-primary hover:border-primary/40 cursor-pointer"
                >
                  {selectedOrders.length === activeOrders.length
                    ? 'Desmarcar'
                    : 'Marcar Todos'}
                </button>
              </div>
            </div>
          </div>

          {activeOrders.length === 0 ? (
            <div className="p-4 text-center text-xs text-muted">
              Nenhum pedido ativo (Pendente ou Em Rota) disponível para roteirizar.
            </div>
          ) : (
            <ul className="max-h-48 overflow-y-auto divide-y divide-border">
              {activeOrders.map((order) => {
                const checked = selectedSet.has(order.id);
                const bairro = extractOrderNeighborhoodLabel(order);
                const endereco = order.clientes?.endereco?.trim() || 'Sem endereço cadastrado';
                return (
                  <li key={order.id}>
                    <label className="px-2.5 py-2 flex items-start gap-2 hover:bg-surface-2/40 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => handleToggleOrder(order.id)}
                        className="w-4 h-4 mt-0.5 rounded accent-primary cursor-pointer shrink-0"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-ink truncate">
                            {order.cliente_nome}
                          </span>
                          <div className="flex items-center gap-1 shrink-0">
                            <span
                              className={`text-[10px] font-bold px-1.5 py-0.2 rounded ${
                                order.status === 'em_rota'
                                  ? 'bg-sky-50 text-sky-700 dark:bg-sky-950/50 dark:text-sky-300'
                                  : 'bg-amber-50 text-amber-700 dark:bg-amber-950/50 dark:text-amber-300'
                              }`}
                            >
                              {order.status === 'em_rota' ? 'Em Rota' : 'Pendente'}
                            </span>
                            <span className="font-mono-num text-[11px] font-bold text-ink">
                              {formatBRL(order.valor_total)}
                            </span>
                          </div>
                        </div>
                        <p className="text-[11px] text-muted truncate">
                          <strong className="text-ink/80">{bairro}</strong> · {endereco}
                        </p>
                        {(order.observacoes || order.data_entrega) && (
                          <p className="text-[10px] text-primary font-medium truncate mt-0.5">
                            {[
                              order.data_entrega
                                ? formatScheduleLabel(order.data_entrega)
                                : null,
                              order.observacoes?.trim() || null,
                            ]
                              .filter(Boolean)
                              .join(' · ')}
                          </p>
                        )}
                      </div>
                    </label>
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        {/* 3. Resultado da Rota Otimizada */}
        {routeResult && orderedRouteOrders.length > 0 && (
          <section className="rounded-xl border border-primary/30 bg-surface overflow-hidden space-y-0">
            <div className="px-3 py-2 bg-primary-soft/60 border-b border-primary/20 flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <span className="text-xs font-extrabold text-primary">
                    Sequência Otimizada ({orderedRouteOrders.length} paradas)
                  </span>
                  <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-surface border border-border text-ink shrink-0">
                    {routeResult.engine === 'gemini' ? '✨ IA Gemini' : '📍 Por Bairro'}
                  </span>
                </div>
                <p className="text-[11px] text-ink mt-0.5 leading-snug">
                  {routeResult.resumo_trajeto}
                </p>
              </div>
              <button
                type="button"
                onClick={handleCalculateRoute}
                disabled={calculating}
                title="Recalcular rota"
                className="h-8 px-2.5 rounded-lg bg-surface border border-border text-[11px] font-bold text-ink hover:border-primary/40 inline-flex items-center gap-1 cursor-pointer shrink-0"
              >
                {calculating ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RotateCcw className="w-3.5 h-3.5 text-primary" />
                )}
                <span className="hidden sm:inline">Recalcular</span>
              </button>
            </div>

            {routeResult.alertas_horario.length > 0 && (
              <div className="px-3 py-2 bg-amber-50/90 dark:bg-amber-950/35 border-b border-amber-200 dark:border-amber-800/50 space-y-0.5">
                {routeResult.alertas_horario.map((alerta, i) => (
                  <p
                    key={i}
                    className="text-[11px] font-semibold text-amber-800 dark:text-amber-200 flex items-start gap-1.5"
                  >
                    <AlertTriangle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                    <span>{alerta}</span>
                  </p>
                ))}
              </div>
            )}

            <ul className="divide-y divide-border">
              {orderedRouteOrders.map((order, idx) => {
                const bairro = extractOrderNeighborhoodLabel(order);
                const destino = buildOrderDestinationString(order);
                const payLabel =
                  PAYMENT_SHORT_LABEL[order.forma_pagamento || 'nao_informado'] ||
                  'A definir';

                return (
                  <li
                    key={order.id}
                    className="px-2.5 py-2 flex items-center gap-2 hover:bg-surface-2/40"
                  >
                    <span className="w-6 h-6 rounded-lg gema-gradient text-white font-mono-num text-[11px] font-extrabold inline-flex items-center justify-center shrink-0">
                      #{idx + 1}
                    </span>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-bold text-ink truncate">
                          {order.cliente_nome}
                        </span>
                        <span className="font-mono-num text-xs font-extrabold text-emerald-700 dark:text-emerald-300 shrink-0">
                          {formatBRL(order.valor_total)}{' '}
                          <span className="text-[10px] font-semibold text-muted">
                            ({payLabel})
                          </span>
                        </span>
                      </div>
                      <p className="text-[11px] text-muted truncate">
                        <strong className="text-ink/80">{bairro}</strong> · {destino}
                      </p>
                      {order.observacoes && (
                        <p className="text-[10px] text-amber-700 dark:text-amber-300 font-semibold truncate mt-0.5">
                          ⏰ {order.observacoes}
                        </p>
                      )}
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => handleMoveStop(idx, -1)}
                        aria-label={`Subir parada ${idx + 1}`}
                        className="w-7 h-7 rounded-lg border border-border bg-surface-2 text-ink inline-flex items-center justify-center hover:border-primary/40 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <ArrowUp className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === orderedRouteOrders.length - 1}
                        onClick={() => handleMoveStop(idx, 1)}
                        aria-label={`Descer parada ${idx + 1}`}
                        className="w-7 h-7 rounded-lg border border-border bg-surface-2 text-ink inline-flex items-center justify-center hover:border-primary/40 disabled:opacity-35 cursor-pointer disabled:cursor-not-allowed"
                      >
                        <ArrowDown className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}

              {includeReturn && (
                <li className="px-2.5 py-2 bg-surface-2/60 flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <span className="w-6 h-6 rounded-lg bg-emerald-600 text-white inline-flex items-center justify-center shrink-0">
                      <Flag className="w-3.5 h-3.5" />
                    </span>
                    <div className="min-w-0">
                      <p className="text-xs font-bold text-ink">
                        🏁 Retorno à Base
                      </p>
                      <p className="text-[11px] text-muted truncate">
                        {activeOriginDisplay || 'Defina o GPS ou endereço fixo acima'}
                      </p>
                    </div>
                  </div>
                  <span className="font-mono-num text-[11px] font-bold text-ink shrink-0">
                    Total: {formatBRL(totalToCollect)}
                  </span>
                </li>
              )}
            </ul>
          </section>
        )}
      </div>
    </ModalShell>
  );
};
