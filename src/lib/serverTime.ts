import { supabase } from './supabase';

export const SERVER_TIME_TIMEZONE = 'America/Sao_Paulo';
export const SERVER_TIME_SYNC_INTERVAL_MS = 10 * 60 * 1000;
export const SERVER_TIME_EVENT = 'gema-server-time-synced';

const PUBLIC_TIME_ENDPOINTS = [
  'https://timeapi.io/api/time/current/zone?timeZone=America/Sao_Paulo',
  'https://worldtimeapi.org/api/timezone/America/Sao_Paulo',
] as const;

const OBJECT_TIME_KEYS = [
  'agora',
  'hora_servidor',
  'data_hora',
  'hora_oficial',
  'timestamp',
  'epoch_ms',
  'server_time',
  'iso',
  'now',
  'utc_datetime',
  'datetime',
  'dateTime',
] as const;

export type ServerTimeSource = 'supabase' | 'public_api' | 'local';

export interface ServerTimeSyncResult {
  ok: boolean;
  source: ServerTimeSource;
  offsetMs: number;
  serverEpochMs: number;
  syncedAt: number;
}

let offsetMs = 0;
let lastSyncedAt = 0;
let lastSource: ServerTimeSource = 'local';
let inFlightSync: Promise<ServerTimeSyncResult> | null = null;
const listeners = new Set<(result: ServerTimeSyncResult) => void>();

const isoPartsFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: SERVER_TIME_TIMEZONE,
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

const headerPartsFormatter = new Intl.DateTimeFormat('pt-BR', {
  timeZone: SERVER_TIME_TIMEZONE,
  weekday: 'long',
  day: 'numeric',
  month: 'long',
});

function capitalizeWord(word: string): string {
  if (!word) return '';
  return word.charAt(0).toUpperCase() + word.slice(1);
}

function parseNaiveBrazilTimestamp(value: string): number | null {
  const normalized = value.trim().replace(' ', 'T');
  if (!normalized) return null;

  // Date only (YYYY-MM-DD) -> noon in America/Sao_Paulo
  if (/^\d{4}-\d{2}-\d{2}$/.test(normalized)) {
    const parsed = Date.parse(`${normalized}T12:00:00-03:00`);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Already includes timezone designator (Z or +/-HH:MM or +/-HHMM)
  if (/(?:Z|[+-]\d{2}:?\d{2})$/i.test(normalized)) {
    // Truncate fractional seconds > 3 digits for consistent JS parsing
    const safe = normalized.replace(/(\.\d{3})\d+/, '$1');
    const parsed = Date.parse(safe);
    return Number.isFinite(parsed) ? parsed : null;
  }

  // Timestamp without timezone -> treat as America/Sao_Paulo (-03:00)
  const safe = normalized.replace(/(\.\d{3})\d+/, '$1');
  const parsed = Date.parse(`${safe}-03:00`);
  return Number.isFinite(parsed) ? parsed : null;
}

export function parseServerTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;

  if (raw instanceof Date) {
    const ms = raw.getTime();
    return Number.isFinite(ms) ? ms : null;
  }

  if (typeof raw === 'number') {
    if (!Number.isFinite(raw) || raw <= 0) return null;
    return raw < 1e12 ? Math.round(raw * 1000) : Math.round(raw);
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+(?:\.\d+)?$/.test(trimmed)) {
      const numeric = Number(trimmed);
      if (Number.isFinite(numeric) && numeric > 0) {
        return numeric < 1e12 ? Math.round(numeric * 1000) : Math.round(numeric);
      }
    }
    return parseNaiveBrazilTimestamp(trimmed);
  }

  if (Array.isArray(raw)) {
    return raw.length > 0 ? parseServerTimestampMs(raw[0]) : null;
  }

  if (typeof raw === 'object') {
    const record = raw as Record<string, unknown>;

    if (typeof record.unixtime === 'number' && Number.isFinite(record.unixtime)) {
      return Math.round(record.unixtime * 1000);
    }

    for (const key of OBJECT_TIME_KEYS) {
      if (key in record && record[key] != null) {
        const parsed = parseServerTimestampMs(record[key]);
        if (parsed !== null) return parsed;
      }
    }

    // Fallback: inspect first primitive value in RPC object response
    for (const val of Object.values(record)) {
      if (typeof val === 'string' || typeof val === 'number') {
        const parsed = parseServerTimestampMs(val);
        if (parsed !== null) return parsed;
      }
    }
  }

  return null;
}

function notifyListeners(result: ServerTimeSyncResult): void {
  listeners.forEach((listener) => {
    try {
      listener(result);
    } catch {
      // ignore listener errors
    }
  });

  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
    try {
      window.dispatchEvent(new CustomEvent(SERVER_TIME_EVENT, { detail: result }));
    } catch {
      // ignore dispatch errors
    }
  }
}

async function fetchFromSupabaseRpc(): Promise<{
  serverEpochMs: number;
  offsetMs: number;
} | null> {
  try {
    const tStart = Date.now();
    const { data, error } = await supabase.rpc('get_hora_servidor_br');
    const tEnd = Date.now();
    if (error) return null;

    const serverEpochMs = parseServerTimestampMs(data);
    if (serverEpochMs === null) return null;

    const midpoint = tStart + (tEnd - tStart) / 2;
    return {
      serverEpochMs,
      offsetMs: Math.round(serverEpochMs - midpoint),
    };
  } catch {
    return null;
  }
}

async function fetchJsonWithTimeout(url: string, timeoutMs = 4000): Promise<unknown> {
  const controller =
    typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, {
      cache: 'no-store',
      signal: controller?.signal,
    });
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  } finally {
    if (timer !== null) clearTimeout(timer);
  }
}

async function fetchFromPublicApi(): Promise<{
  serverEpochMs: number;
  offsetMs: number;
} | null> {
  for (const url of PUBLIC_TIME_ENDPOINTS) {
    const tStart = Date.now();
    const payload = await fetchJsonWithTimeout(url);
    const tEnd = Date.now();
    if (!payload) continue;

    const serverEpochMs = parseServerTimestampMs(payload);
    if (serverEpochMs === null) continue;

    const midpoint = tStart + (tEnd - tStart) / 2;
    return {
      serverEpochMs,
      offsetMs: Math.round(serverEpochMs - midpoint),
    };
  }
  return null;
}

/**
 * Sincroniza o deslocamento de relógio com a hora oficial do servidor (Supabase)
 * no fuso America/Sao_Paulo. Em caso de falha momentânea, tenta uma API pública
 * e, por último, mantém o relógio local sem quebrar o aplicativo.
 */
export async function sincronizarHoraServidor(): Promise<ServerTimeSyncResult> {
  if (inFlightSync) return inFlightSync;

  inFlightSync = (async (): Promise<ServerTimeSyncResult> => {
    const rpcSync = await fetchFromSupabaseRpc();
    if (rpcSync) {
      offsetMs = rpcSync.offsetMs;
      lastSource = 'supabase';
      lastSyncedAt = Date.now();
      const result: ServerTimeSyncResult = {
        ok: true,
        source: 'supabase',
        offsetMs,
        serverEpochMs: rpcSync.serverEpochMs,
        syncedAt: lastSyncedAt,
      };
      notifyListeners(result);
      return result;
    }

    const publicSync = await fetchFromPublicApi();
    if (publicSync) {
      offsetMs = publicSync.offsetMs;
      lastSource = 'public_api';
      lastSyncedAt = Date.now();
      const result: ServerTimeSyncResult = {
        ok: true,
        source: 'public_api',
        offsetMs,
        serverEpochMs: publicSync.serverEpochMs,
        syncedAt: lastSyncedAt,
      };
      notifyListeners(result);
      return result;
    }

    const nowLocal = Date.now();
    const result: ServerTimeSyncResult = {
      ok: false,
      source: lastSource === 'local' ? 'local' : lastSource,
      offsetMs,
      serverEpochMs: nowLocal + offsetMs,
      syncedAt: nowLocal,
    };
    notifyListeners(result);
    return result;
  })();

  try {
    return await inFlightSync;
  } finally {
    inFlightSync = null;
  }
}

export function iniciarSincronizacaoHoraServidor(): () => void {
  void sincronizarHoraServidor();

  const intervalId = setInterval(() => {
    void sincronizarHoraServidor();
  }, SERVER_TIME_SYNC_INTERVAL_MS);

  const handleVisibility = () => {
    if (
      typeof document !== 'undefined' &&
      document.visibilityState === 'visible' &&
      Date.now() - lastSyncedAt >= SERVER_TIME_SYNC_INTERVAL_MS
    ) {
      void sincronizarHoraServidor();
    }
  };

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', handleVisibility);
  }

  return () => {
    clearInterval(intervalId);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', handleVisibility);
    }
  };
}

export function subscribeServerTimeSync(
  listener: (result: ServerTimeSyncResult) => void
): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getServerTimeStatus(): {
  offsetMs: number;
  lastSyncedAt: number;
  source: ServerTimeSource;
} {
  return { offsetMs, lastSyncedAt, source: lastSource };
}

/**
 * Apenas para testes automatizados ou calibração controlada em memória.
 */
export function setServerTimeOffsetMsForTest(nextOffsetMs: number): void {
  offsetMs = Number.isFinite(nextOffsetMs) ? Math.round(nextOffsetMs) : 0;
}

/**
 * Retorna um objeto Date ajustado pela diferença oficial do servidor.
 */
export function getAgoraServidor(): Date {
  return new Date(Date.now() + offsetMs);
}

/**
 * Converte um Date para YYYY-MM-DD no fuso oficial America/Sao_Paulo.
 */
export function formatDateToServerISO(date: Date): string {
  const parts = isoPartsFormatter.formatToParts(date);
  const year = parts.find((p) => p.type === 'year')?.value;
  const month = parts.find((p) => p.type === 'month')?.value;
  const day = parts.find((p) => p.type === 'day')?.value;
  if (year && month && day) {
    return `${year}-${month}-${day}`;
  }
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/**
 * Retorna a data atual oficial do servidor no formato YYYY-MM-DD (America/Sao_Paulo).
 */
export function getHojeServidorISO(): string {
  return formatDateToServerISO(getAgoraServidor());
}

/**
 * Retorna a data formatada para o cabeçalho no padrão "Sábado, 19 de Dezembro"
 * usando o fuso America/Sao_Paulo e o relógio sincronizado com o servidor.
 */
export function getDataFormatadaHeader(
  input?: Date | string | null
): string {
  let targetDate: Date;

  if (typeof input === 'string') {
    const trimmed = input.trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
      targetDate = new Date(`${trimmed}T15:00:00Z`);
    } else {
      const parsed = parseServerTimestampMs(trimmed);
      targetDate = parsed !== null ? new Date(parsed) : getAgoraServidor();
    }
  } else if (input instanceof Date && !Number.isNaN(input.getTime())) {
    targetDate = input;
  } else {
    targetDate = getAgoraServidor();
  }

  const parts = headerPartsFormatter.formatToParts(targetDate);
  const rawWeekday = parts.find((p) => p.type === 'weekday')?.value || '';
  const day = parts.find((p) => p.type === 'day')?.value || '';
  const rawMonth = parts.find((p) => p.type === 'month')?.value || '';

  if (rawWeekday && day && rawMonth) {
    return `${capitalizeWord(rawWeekday)}, ${day} de ${capitalizeWord(rawMonth)}`;
  }

  const iso = formatDateToServerISO(targetDate);
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}
