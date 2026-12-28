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

function isMissingColError(err: any): boolean {
  const code = String(err?.code || '');
  const msg = String(err?.message || '').toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    msg.includes('column') ||
    msg.includes('schema cache')
  );
}

async function persistRouteLocation(params: {
  empresaId: string | null;
  entregadorId: string | null;
  lat: number;
  lng: number;
  accuracy: number;
}): Promise<{ ok: boolean; error?: string }> {
  const nowIso = new Date().toISOString();
  const roundedAcc = Math.round(params.accuracy);

  const basePayload: Record<string, any> = {
    lat: params.lat,
    lng: params.lng,
    precisao_m: roundedAcc,
    ativo: true,
    updated_at: nowIso,
    ...(params.empresaId ? { empresa_id: params.empresaId } : {}),
    ...(params.entregadorId ? { entregador_id: params.entregadorId } : {}),
  };

  try {
    let existingId: string | null = null;
    if (params.empresaId) {
      const lookup = await supabase
        .from('rota_localizacao_atual')
        .select('id')
        .eq('empresa_id', params.empresaId)
        .limit(1)
        .maybeSingle();

      if (!lookup.error && lookup.data?.id) {
        existingId = String(lookup.data.id);
      } else if (lookup.error && isMissingColError(lookup.error)) {
        const fallbackLookup = await supabase
          .from('rota_localizacao_atual')
          .select('empresa_id')
          .eq('empresa_id', params.empresaId)
          .limit(1)
          .maybeSingle();
        if (!fallbackLookup.error && fallbackLookup.data?.empresa_id) {
          existingId = '__by_empresa__';
        }
      }
    }

    const executeWrite = async (payload: Record<string, any>) => {
      if (existingId === '__by_empresa__' && params.empresaId) {
        return supabase
          .from('rota_localizacao_atual')
          .update(payload)
          .eq('empresa_id', params.empresaId);
      }
      if (existingId) {
        return supabase
          .from('rota_localizacao_atual')
          .update(payload)
          .eq('id', existingId);
      }
      return supabase.from('rota_localizacao_atual').insert([payload]);
    };

    let res = await executeWrite(basePayload);
    if (res.error && isMissingColError(res.error)) {
      const retryPayload: Record<string, any> = { ...basePayload };
      const msg = String(res.error.message || '').toLowerCase();
      if (msg.includes('precisao_m')) {
        delete retryPayload.precisao_m;
      }
      if (msg.includes('ativo')) delete retryPayload.ativo;
      if (msg.includes('entregador_id')) delete retryPayload.entregador_id;
      if (msg.includes('updated_at')) {
        delete retryPayload.updated_at;
        retryPayload.atualizado_em = nowIso;
      }
      res = await executeWrite(retryPayload);
    }

    if (res.error && isMissingColError(res.error)) {
      const minimalPayload: Record<string, any> = {
        lat: params.lat,
        lng: params.lng,
        ...(params.empresaId ? { empresa_id: params.empresaId } : {}),
      };
      res = await executeWrite(minimalPayload);
    }

    if (res.error) {
      return { ok: false, error: res.error.message || 'Erro ao gravar GPS' };
    }
    return { ok: true };
  } catch (err: any) {
    return { ok: false, error: err?.message || 'Erro ao gravar GPS' };
  }
}

async function markRouteLocationInactive(empresaId: string | null) {
  if (!empresaId) return;
  try {
    await supabase
      .from('rota_localizacao_atual')
      .update({ ativo: false, updated_at: new Date().toISOString() })
      .eq('empresa_id', empresaId);
  } catch {
    // silently ignore optional column/permission errors on stop
  }
}

export interface UseRouteGpsOptions {
  enabled: boolean;
  userId?: string | null;
}

export function useRouteGps({ enabled, userId }: UseRouteGpsOptions) {
  const [status, setStatus] = useState<GpsStatus>('off');
  const [accuracyMeters, setAccuracyMeters] = useState<number | null>(null);
  const [lastSentAt, setLastSentAt] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [waitingPrecision, setWaitingPrecision] = useState(false);

  const watchIdRef = useRef<number | null>(null);
  const lastWriteTsRef = useRef<number>(0);
  const statusRef = useRef<GpsStatus>('off');
  statusRef.current = status;

  const stop = useCallback((options?: { silent?: boolean; reason?: string }) => {
    if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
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
    setWaitingPrecision(false);
    lastWriteTsRef.current = 0;

    if (wasActive) {
      void markRouteLocationInactive(getActiveEmpresaId());
      if (!options?.silent) {
        toast(
          options?.reason || 'GPS em operação desligado.',
          { icon: '📍' }
        );
      }
    }
  }, []);

  const start = useCallback(() => {
    if (!enabled) return;
    if (typeof navigator === 'undefined' || !navigator.geolocation) {
      setStatus('error');
      setErrorMsg('Este navegador não suporta geolocalização GPS.');
      toast.error('Seu navegador não suporta GPS.');
      return;
    }

    if (watchIdRef.current !== null) {
      navigator.geolocation.clearWatch(watchIdRef.current);
      watchIdRef.current = null;
    }

    setStatus('on');
    setErrorMsg(null);
    setWaitingPrecision(false);

    watchIdRef.current = navigator.geolocation.watchPosition(
      (position) => {
        const { latitude, longitude, accuracy } = position.coords;
        const acc = Number.isFinite(accuracy) ? Math.round(accuracy) : 9999;
        setAccuracyMeters(acc);
        setErrorMsg(null);

        if (acc > GPS_MAX_ACCURACY_METERS) {
          setWaitingPrecision(true);
          return;
        }

        setWaitingPrecision(false);
        const now = Date.now();
        // Throttle writes gently (at most every 5 seconds)
        if (now - lastWriteTsRef.current < 5000) return;
        lastWriteTsRef.current = now;

        void persistRouteLocation({
          empresaId: getActiveEmpresaId(),
          entregadorId: userId || null,
          lat: latitude,
          lng: longitude,
          accuracy: acc,
        }).then((res) => {
          if (!res.ok) {
            setStatus('error');
            setErrorMsg(res.error || 'Falha ao enviar localização.');
            return;
          }
          setStatus('on');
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
        toast.error(msg);
      },
      {
        enableHighAccuracy: true,
        maximumAge: 0,
        timeout: 15000,
      }
    );

    toast.success('GPS Em Operação ativado!');
  }, [enabled, userId]);

  const toggle = useCallback(() => {
    if (statusRef.current === 'on') {
      stop();
    } else {
      start();
    }
  }, [start, stop]);

  // Garante clearWatch ao sair da tela ou desativar o hook
  useEffect(() => {
    return () => {
      if (watchIdRef.current !== null && typeof navigator !== 'undefined' && navigator.geolocation) {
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
    waitingPrecision,
    start,
    stop,
    toggle,
  };
}
