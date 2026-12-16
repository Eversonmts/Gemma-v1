import { Pedido } from '../types/gema';

export const BASE_ADDRESS_STORAGE_KEY = 'gema_endereco_base';

export interface RouteCoordinates {
  lat: number;
  lng: number;
}

export interface RouteOptimizationResult {
  ordem_ids: string[];
  resumo_trajeto: string;
  alertas_horario: string[];
  engine: 'gemini' | 'offline';
}

export interface GoogleMapsRouteLeg {
  legIndex: number;
  label: string;
  stopRangeLabel: string;
  url: string;
  includesReturn: boolean;
}

export function loadSavedBaseAddress(): string {
  try {
    return localStorage.getItem(BASE_ADDRESS_STORAGE_KEY) || '';
  } catch {
    return '';
  }
}

export function saveBaseAddress(address: string): void {
  try {
    const trimmed = address.trim();
    if (trimmed) {
      localStorage.setItem(BASE_ADDRESS_STORAGE_KEY, trimmed);
    } else {
      localStorage.removeItem(BASE_ADDRESS_STORAGE_KEY);
    }
  } catch {
    // Ignore storage quota/private mode errors
  }
}

function normalizeForMatch(value: string): string {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function extractOrderNeighborhoodLabel(order: Pedido): string {
  const bairro = order.clientes?.bairro?.trim();
  if (bairro) return bairro;

  const addr = order.clientes?.endereco?.trim();
  if (addr) {
    const dashParts = addr.split(/\s+[-–—]\s+/);
    if (dashParts.length > 1) {
      const last = dashParts[dashParts.length - 1].trim();
      if (last.length >= 2 && last.length <= 45 && !/^\d+$/.test(last)) {
        return last;
      }
    }
    const commaParts = addr.split(',').map((p) => p.trim());
    if (commaParts.length >= 3) {
      const tail = commaParts[commaParts.length - 1].split(/\s+[-–—]\s+/)[0].trim();
      if (tail.length >= 2 && tail.length <= 45 && !/^\d+$/.test(tail)) {
        return tail;
      }
    }
  }

  return 'Outros Bairros';
}

export function buildOrderDestinationString(order: Pedido): string {
  const endereco = order.clientes?.endereco?.trim() || '';
  const bairro = order.clientes?.bairro?.trim() || '';

  if (endereco && bairro) {
    const normEnd = normalizeForMatch(endereco);
    const normBairro = normalizeForMatch(bairro);
    if (normEnd.includes(normBairro)) {
      return endereco;
    }
    return `${endereco}, ${bairro}`;
  }

  if (endereco) return endereco;
  if (bairro) return bairro;
  return order.cliente_nome || 'Destino';
}

interface TimeConstraintInfo {
  bucket: 0 | 1 | 2 | 3; // 0 = manhã, 1 = flexível, 2 = tarde, 3 = final do dia / após 17h
  reason: string | null;
}

function detectTimeConstraint(observacoes?: string | null): TimeConstraintInfo {
  const raw = (observacoes || '').trim();
  if (!raw) return { bucket: 1, reason: null };

  const norm = normalizeForMatch(raw);

  // Late afternoon / evening patterns (e.g., "após 17h", "depois das 17:30", "18h", "noite", "fim da tarde")
  const lateHourMatch = norm.match(/(?:apos|depois(?:\s+das?)?|a\s+partir\s+das?|somente\s+as?)\s*(1[6-9]|2[0-3])(?:h|:(\d{2}))?/);
  if (
    lateHourMatch ||
    /\b(?:final\s+do\s+dia|fim\s+da\s+tarde|noite|17h30|18h|19h|20h)\b/.test(norm)
  ) {
    return {
      bucket: 3,
      reason: raw,
    };
  }

  // Generic afternoon
  if (/\b(?:a\s+tarde|de\s+tarde|periodo\s+da\s+tarde|horario\s+da\s+tarde)\b/.test(norm)) {
    return {
      bucket: 2,
      reason: raw,
    };
  }

  // Morning / early delivery
  const morningMatch = norm.match(/(?:antes\s+das?|ate\s+as?|cedinho|manha|periodo\s+da\s+manha)/);
  if (morningMatch) {
    return {
      bucket: 0,
      reason: raw,
    };
  }

  return { bucket: 1, reason: null };
}

export function optimizeRouteOffline(params: {
  orders: Pedido[];
  originLabel: string;
  includeReturn: boolean;
}): RouteOptimizationResult {
  const { orders, originLabel, includeReturn } = params;

  const annotated = orders.map((order) => {
    const bairro = extractOrderNeighborhoodLabel(order);
    const timeInfo = detectTimeConstraint(order.observacoes);
    return {
      order,
      bairro,
      bairroNorm: normalizeForMatch(bairro),
      timeInfo,
    };
  });

  // Sort by time bucket first, then group by neighborhood, then street name
  const sorted = [...annotated].sort((a, b) => {
    if (a.timeInfo.bucket !== b.timeInfo.bucket) {
      return a.timeInfo.bucket - b.timeInfo.bucket;
    }
    const bairroCmp = a.bairroNorm.localeCompare(b.bairroNorm, 'pt-BR');
    if (bairroCmp !== 0) return bairroCmp;
    return buildOrderDestinationString(a.order).localeCompare(
      buildOrderDestinationString(b.order),
      'pt-BR'
    );
  });

  const uniqueNeighborhoods: string[] = [];
  for (const item of sorted) {
    if (!uniqueNeighborhoods.includes(item.bairro)) {
      uniqueNeighborhoods.push(item.bairro);
    }
  }

  const alertasHorario: string[] = [];
  for (const item of sorted) {
    if (item.timeInfo.bucket === 3 && item.timeInfo.reason) {
      alertasHorario.push(
        `${item.order.cliente_nome} posicionado no trecho final (${item.timeInfo.reason}).`
      );
    } else if (item.timeInfo.bucket === 2 && item.timeInfo.reason) {
      alertasHorario.push(
        `${item.order.cliente_nome} priorizado para o período da tarde (${item.timeInfo.reason}).`
      );
    } else if (item.timeInfo.bucket === 0 && item.timeInfo.reason) {
      alertasHorario.push(
        `${item.order.cliente_nome} priorizado no início da rota (${item.timeInfo.reason}).`
      );
    }
  }

  const originText = originLabel.trim() || 'Base';
  const trailParts = [
    originText,
    ...uniqueNeighborhoods.slice(0, 5),
    ...(uniqueNeighborhoods.length > 5 ? [`+${uniqueNeighborhoods.length - 5} regiões`] : []),
    ...(includeReturn ? ['Retorno à Base'] : []),
  ];

  return {
    ordem_ids: sorted.map((s) => s.order.id),
    resumo_trajeto: `Agrupamento por bairro: ${trailParts.join(' → ')}`,
    alertas_horario: alertasHorario,
    engine: 'offline',
  };
}

export async function optimizeDeliveryRoute(params: {
  orders: Pedido[];
  originLabel: string;
  originCoords: RouteCoordinates | null;
  includeReturn: boolean;
}): Promise<RouteOptimizationResult> {
  const { orders, originLabel, originCoords, includeReturn } = params;

  const fallback = optimizeRouteOffline({ orders, originLabel, includeReturn });
  if (orders.length <= 1) {
    return fallback;
  }

  try {
    const response = await fetch('/api/gemini/optimize-route', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        originLabel,
        originCoords,
        includeReturn,
        orders: orders.map((o) => ({
          id: o.id,
          cliente_nome: o.cliente_nome,
          endereco: o.clientes?.endereco || '',
          bairro: extractOrderNeighborhoodLabel(o),
          observacoes: o.observacoes || '',
          data_entrega: o.data_entrega || '',
          status: o.status,
        })),
      }),
    });

    if (!response.ok) {
      return fallback;
    }

    const json = await response.json();
    const rawResult =
      json?.result && typeof json.result === 'object' ? json.result : null;

    if (!rawResult || !Array.isArray(rawResult.ordem_ids)) {
      return fallback;
    }

    const validIds = new Set(orders.map((o) => o.id));
    const seen = new Set<string>();
    const orderedIds: string[] = [];

    for (const candidate of rawResult.ordem_ids) {
      const id = String(candidate || '').trim();
      if (validIds.has(id) && !seen.has(id)) {
        seen.add(id);
        orderedIds.push(id);
      }
    }

    // Guarantee no selected order is lost if Gemini omitted an ID
    for (const fallbackId of fallback.ordem_ids) {
      if (!seen.has(fallbackId)) {
        seen.add(fallbackId);
        orderedIds.push(fallbackId);
      }
    }

    if (orderedIds.length === 0) {
      return fallback;
    }

    const resumoTrajeto =
      typeof rawResult.resumo_trajeto === 'string' && rawResult.resumo_trajeto.trim()
        ? rawResult.resumo_trajeto.trim()
        : fallback.resumo_trajeto;

    const alertasHorario = Array.isArray(rawResult.alertas_horario)
      ? rawResult.alertas_horario
          .map((a: unknown) => String(a || '').trim())
          .filter(Boolean)
      : fallback.alertas_horario;

    return {
      ordem_ids: orderedIds,
      resumo_trajeto: resumoTrajeto,
      alertas_horario: alertasHorario,
      engine: 'gemini',
    };
  } catch {
    return fallback;
  }
}

function formatGoogleMapsDirectionsUrl(params: {
  origin?: string;
  destination: string;
  waypoints?: string[];
}): string {
  const { origin, destination, waypoints = [] } = params;
  const queryParts: string[] = ['api=1'];

  if (origin && origin.trim()) {
    queryParts.push(`origin=${encodeURIComponent(origin.trim())}`);
  }

  queryParts.push(`destination=${encodeURIComponent(destination.trim())}`);

  if (waypoints.length > 0) {
    const waypointsEncoded = waypoints
      .map((w) => encodeURIComponent(w.trim()))
      .join('%7C');
    queryParts.push(`waypoints=${waypointsEncoded}`);
  }

  queryParts.push('travelmode=driving');

  return `https://www.google.com/maps/dir/?${queryParts.join('&')}`;
}

/**
 * Builds official Google Maps multi-stop URLs.
 * Automatically splits routes with more than 9 stops into sequential legs
 * ("Trecho 1 (Paradas 1 a 9)", "Trecho 2 (Restante + Retorno)", etc.).
 */
export function buildGoogleMapsRouteLegs(params: {
  orderedOrders: Pedido[];
  originValue: string;
  includeReturn: boolean;
}): GoogleMapsRouteLeg[] {
  const { orderedOrders, originValue, includeReturn } = params;
  if (orderedOrders.length === 0) return [];

  const stops = orderedOrders.map(buildOrderDestinationString);
  const origin = originValue.trim();

  // Single leg when total stops <= 9 (Google Maps free URL waypoint limit)
  if (stops.length <= 9) {
    if (includeReturn && origin) {
      return [
        {
          legIndex: 1,
          label: '🗺️ Abrir Rota Completa no Google Maps',
          stopRangeLabel: `${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'} + Retorno`,
          url: formatGoogleMapsDirectionsUrl({
            origin,
            destination: origin,
            waypoints: stops,
          }),
          includesReturn: true,
        },
      ];
    }

    if (origin) {
      const destination = stops[stops.length - 1];
      const waypoints = stops.slice(0, stops.length - 1);
      return [
        {
          legIndex: 1,
          label: '🗺️ Abrir Rota Completa no Google Maps',
          stopRangeLabel: `${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'}`,
          url: formatGoogleMapsDirectionsUrl({
            origin,
            destination,
            waypoints,
          }),
          includesReturn: false,
        },
      ];
    }

    // No explicit origin and no return: let Google Maps use device location as origin
    const destination = stops[stops.length - 1];
    const waypoints = stops.slice(0, stops.length - 1);
    return [
      {
        legIndex: 1,
        label: '🗺️ Abrir Rota Completa no Google Maps',
        stopRangeLabel: `${stops.length} ${stops.length === 1 ? 'parada' : 'paradas'}`,
        url: formatGoogleMapsDirectionsUrl({
          destination,
          waypoints,
        }),
        includesReturn: false,
      },
    ];
  }

  // More than 9 stops -> split into chunks of 9 stops max
  const legs: GoogleMapsRouteLeg[] = [];
  const firstNine = stops.slice(0, 9);

  legs.push({
    legIndex: 1,
    label: '🗺️ Trecho 1 (Paradas 1 a 9)',
    stopRangeLabel: 'Paradas #1 até #9',
    url: formatGoogleMapsDirectionsUrl({
      origin: origin || undefined,
      waypoints: firstNine.slice(0, 8),
      destination: firstNine[8],
    }),
    includesReturn: false,
  });

  let cursor = 9;
  let legNumber = 2;
  let prevAnchor = firstNine[8];

  while (cursor < stops.length) {
    const remainingCount = stops.length - cursor;

    if (remainingCount <= 9) {
      const rest = stops.slice(cursor);
      const isSecondLeg = legNumber === 2;

      if (includeReturn && origin) {
        legs.push({
          legIndex: legNumber,
          label: isSecondLeg
            ? '🗺️ Trecho 2 (Restante + Retorno)'
            : `🗺️ Trecho ${legNumber} (Restante + Retorno)`,
          stopRangeLabel: `Paradas #${cursor + 1} até #${stops.length} + Retorno`,
          url: formatGoogleMapsDirectionsUrl({
            origin: prevAnchor,
            waypoints: rest,
            destination: origin,
          }),
          includesReturn: true,
        });
      } else {
        legs.push({
          legIndex: legNumber,
          label: isSecondLeg
            ? `🗺️ Trecho 2 (Paradas ${cursor + 1} a ${stops.length})`
            : `🗺️ Trecho ${legNumber} (Paradas ${cursor + 1} a ${stops.length})`,
          stopRangeLabel: `Paradas #${cursor + 1} até #${stops.length}`,
          url: formatGoogleMapsDirectionsUrl({
            origin: prevAnchor,
            waypoints: rest.slice(0, rest.length - 1),
            destination: rest[rest.length - 1],
          }),
          includesReturn: false,
        });
      }
      break;
    }

    const chunk = stops.slice(cursor, cursor + 9);
    legs.push({
      legIndex: legNumber,
      label: `🗺️ Trecho ${legNumber} (Paradas ${cursor + 1} a ${cursor + 9})`,
      stopRangeLabel: `Paradas #${cursor + 1} até #${cursor + 9}`,
      url: formatGoogleMapsDirectionsUrl({
        origin: prevAnchor,
        waypoints: chunk.slice(0, 8),
        destination: chunk[8],
      }),
      includesReturn: false,
    });

    prevAnchor = chunk[8];
    cursor += 9;
    legNumber += 1;
  }

  return legs;
}
