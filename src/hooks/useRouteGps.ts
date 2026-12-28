import { useCallback, useEffect, useRef, useState } from 'react';
import toast from 'react-hot-toast';
import { supabase } from '../lib/supabase';
import { getActiveEmpresaId } from '../lib/empresaTenant';

export type GpsStatus = 'off' | 'on' | 'error';

export const GPS_MAX_ACCURACY_METERS = 100;
export const ROUTE_ORDER_STARTED_EVENT = 'gema:order-entered-route';

export function notifyOrderEnteredRoute(detail?: {
  orderId?: string;
  clienteNome?: string;
}) {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent(ROUTE_ORDER_STARTED_EVENT, { detail }));
}

function formatSupabaseWriteError(res: { error?: any; status?: number }): string {
  const status = res?.status;
  const err = res?.error;
  const message =
    err?.message ||
    (typeof err === 'string' ? err : null) ||
    'Falha ao gravar localização no Supabase.';
  const parts: string[] = [];
  if (status) parts.push(`HTTP ${status}`);
  if (err?.code) parts.push(`código ${err.code}`);
  return parts.length > 0 ? `[${parts.join(' · ')}] ${message}` : message;
}

async function resolveTargetPedidoIds(
  empresaId: string | null,
  preferredIds: string[],
  userId?: string | null
): Promise<string[]> {
  const uniquePreferred = Array.from(new Set(preferredIds.filter(Boolean)));
  if (uniquePreferred.length > 0) return uniquePreferred;

  try {
    let query = supabase
      .from('pedidos')
      .select('id')
      .in('status', ['em_rota', 'proxima'])
      .limit(20);
    if (empresaId) {
      query = query.eq('empresa_id', empresaId);
    }
    if (userId) {
      query = query.eq('entregador_id', userId);
    }
    const res = await query;
    if (!res.error && Array.isArray(res.data) && res.data.length > 0) {
      return res.data.map((r: any) => String(r.id)).filter(Boolean);
    }
    // Se entregador não tiver pedidos filtrados pelo próprio ID, tenta buscar pela empresa
    if (userId) {
      let retryQuery = supabase
        .from('pedidos')
        .select('id')
        .in('status', ['em_rota', 'proxima'])
        .limit(20);
      if (empresaId) {
        retryQuery = retryQuery.eq('empresa_id', empresaId);
      }
      const retry = await retryQuery;
      if (!retry.error && Array.isArray(retry.data) && retry.data.length > 0) {
        return retry.data.map((r: any) => String(r.id)).filter(Boolean);
      }
    }
  } catch {
    // ignore lookup errors
  }

  return [];
}

async function persistRouteLocation(params: {
  empresaId: string | null;
  pedidoIds: string[];
  lat: number;
  lng: number;
  accuracy: number;
}): Promise<{ ok: boolean; error?: string; status?: number }> {
  const atualizadoEm = new Date().toISOString();
  const precisaoM = Math.round(params.accuracy);

  if (!params.empresaId) {
    return { ok: false, error: 'Empresa ativa não identificada (empresa_id ausente).' };
  }

  const targetIds = params.pedidoIds.length > 0 ? params.pedidoIds : [null];

  try {
    for (const pedidoId of targetIds) {
      const payload: Record<string, any> = {
        empresa_id: params.empresaId,
        ...(pedidoId ? { pedido_id: pedidoId } : {}),
        latitude: params.lat,
        longitude: params.lng,
        precisao_m: precisaoM,
        atualizado_em: atualizadoEm,
      };

      let res = pedidoId
        ? await supabase
            .from('rota_localizacao_atual')
            .upsert(payload, { onConflict: 'empresa_id,pedido_id' })
        : await supabase.from('rota_localizacao_atual').insert([payload]);

      // Fallback para insert caso não exista constraint única em (empresa_id, pedido_id)
      if (
        res.error &&
        pedidoId &&
        (String(res.error.code) === '42P10' ||
          String(res.error.message || '')
            .toLowerCase()
            .includes('no unique or exclusion constraint'))
      ) {
        const existing = await supabase
          .from('rota_localizacao_atual')
          .select('id')
          .eq('empresa_id', params.empresaId)
          .eq('pedido_id', pedidoId)
          .limit(1)
          .maybeSingle();

        if (!existing.error && existing.data?.id) {
          res = await supabase
            .from('rota_localizacao_atual')
            .update({
              latitude: params.lat,
              longitude: params.lng,
              precisao_m: precisaoM,
              atualizado_em: atualizadoEm,
            })
            .eq('id', existing.data.id);
        } else {
          res = await supabase.from('rota_localizacao_atual').insert([payload]);
        }
      }

      if (res.error) {
        return {
          ok: false,
          status: res.status,
          error: formatSupabaseWriteError(res),
        };
      }
    }

    return { ok: true };
  } catch (err: any) {
    return {
      ok: false,
      error: err?.message || 'Erro inesperado ao gravar localização GPS.',
    };
  }
}

export interface UseRouteGpsOptions {
  enabled: boolean;
  userId?: string | null;
  activePedidoIds?: string[];
  restrictToDriver?: boolean;
}

export function useRouteGps({
  enabled,
  userId,
  activePedidoIds = [],
  restrictToDriver = false,
}: UseRouteGpsOptions) {
  const [status, setStatus] = useState<GpsStatus>('off');
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [waitingPrecision, setWaitingPrecision] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const lastWriteTsRef = useRef<number>(0);
  const statusRef = useRef<GpsStatus>('off');
  const activePedidoIdsRef = useRef<string[]>(activePedidoIds);
  const lastErrorToastTsRef = useRef<number>(0);
  statusRef.current = status;
  activePedidoIdsRef.current = activePedidoIds;

  const stop = useCallback((options?: { silent?: boolean; reason?: string }) => {
    if (
      watchIdRef.current !== null &&
      typeof navigator !== 'undefined' &&
      navigator.geolocation
    ) {
      try {
        navigator.geolocation.clearWatch(watchIdRef.current);
      } catch {
        // ignore clearWatch errors
      }
      watchIdRef.current = null;
    }

    const wasActive = statusRef.current !== 'off';
    setStatus('off');
    setAccuracyMeters(null);
    setErrorMsg(null);
    setErrorStatus(null);
    setWaitingPrecision(false);
    lastWriteTsRef.current = 0;

    if (wasActive && !options?.silent) {
      toast(options?.reason || 'GPS em operação desligado.', { icon: '📍' });
    }
  }, []);

  const start = useCallback(
    (explicitPedidoId?: string | null) => {
      if (!enabled) return;
      if (typeof navigator === 'undefined' || !navigator.geolocation) {
        setStatus('error');
        setErrorMsg('Este navegador não suporta geolocalização GPS.');
        setErrorStatus(null);
        toast.error('Seu navegador não suporta GPS.');
        return;
      }

      if (watchIdRef.current !== null) {
        navigator.geolocation.clearWatch(watchIdRef.current);
        watchIdRef.current = null;
      }

      if (explicitPedidoId && !activePedidoIdsRef.current.includes(explicitPedidoId)) {
        activePedidoIdsRef.current = [explicitPedidoId, ...activePedidoIdsRef.current];
      }

      setStatus('on');
      setErrorMsg(null);
      setErrorStatus(null);
      setWaitingPrecision(false);

      watchIdRef.current = navigator.geolocation.watchPosition(
        (position) => {
          const { latitude, longitude, accuracy } = position.coords;
          const acc = Number.isFinite(accuracy) ? Math.round(accuracy) : 9999;
          setAccuracyMeters(acc);

          if (acc > GPS_MAX_ACCURACY_METERS) {
            setWaitingPrecision(true);
            return;
          }

          setWaitingPrecision(false);
          const now = Date.now();
          if (now - lastWriteTsRef.current < 5000) return;
          lastWriteTsRef.current = now;

          const empresaId = getActiveEmpresaId();
          void resolveTargetPedidoIds(
            empresaId,
            activePedidoIdsRef.current,
            restrictToDriver ? userId : null
          ).then((pedidoIds) =>
            persistRouteLocation({
              empresaId,
              pedidoIds,
              lat: latitude,
              lng: longitude,
              accuracy: acc,
            })
          ).then((res) => {
            if (!res.ok) {
              const msg = res.error || 'Falha ao enviar localização.';
              setStatus('error');
              setErrorMsg(msg);
              setErrorStatus(res.status ?? null);
              if (Date.now() - lastErrorToastTsRef.current > 10000) {
                lastErrorToastTsRef.current = Date.now();
                toast.error(`Erro GPS: ${msg}`);
              }
              return;
            }
            setStatus('on');
            setErrorMsg(null);
            setErrorStatus(null);
            setLastSentAt(new Date().toISOString());
          });
        },
        (geoErr) => {
          let msg = 'Não foi possível obter a localização GPS.';
          if (geoErr.code === 1) {
            msg = 'Permissão de localização negada no navegador.';
          } else if (geoErr.code === 2) {
            msg = 'Sinal de GPS indisponível no momento.';
          } else if (geoErr.code === 3) {
            msg = 'Tempo esgotado ao aguardar o sinal GPS.';
          }
          setStatus('error');
          setErrorMsg(msg);
          setErrorStatus(null);
          toast.error(msg);
        },
        {
          enableHighAccuracy: true,
          maximumAge: 0,
          timeout: 15000,
        }
      );

      toast.success('GPS Em Operação ativado!');
    },
    [enabled, userId, restrictToDriver]
  );

  const toggle = useCallback(() => {
    if (statusRef.current === 'on') {
      stop();
    } else {
      start();
    }
  }, [start, stop]);

  // Garante clearWatch ao sair da tela
  useEffect(() => {
    return () => {
      if (
        watchIdRef.current !== null &&
        typeof navigator !== 'undefined' &&
        navigator.geolocation
      ) {
        try {
          navigator.geolocation.clearWatch(watchIdRef.current);
        } catch {
          // ignore
        }
        watchIdRef.current = null;
      }
    };
  }, []);

  return {
    status,
    accuracyMeters,
    lastSentAt,
    errorMsg,
    errorStatus,
    waitingPrecision,
    start,
    stop,
    toggle,
  };
}
