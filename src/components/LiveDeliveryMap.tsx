import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Clock, Navigation } from 'lucide-react';
import { formatPosicaoAtualizada } from '../lib/storefrontTracking';

interface LiveDeliveryMapProps {
  lat: number;
  lng: number;
  accuracyMeters?: number | null;
  updatedAt?: string | null;
  idadeSegundos?: number | null;
}

export const LiveDeliveryMap: React.FC<LiveDeliveryMapProps> = ({
  lat,
  lng,
  accuracyMeters = null,
  updatedAt = null,
  idadeSegundos = null,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const markerRef = useRef<L.Marker | null>(null);
  const circleRef = useRef<L.Circle | null>(null);

  const circleRadius =
    accuracyMeters !== null && Number.isFinite(accuracyMeters) && accuracyMeters > 0
      ? Math.max(40, Math.min(300, Math.round(accuracyMeters)))
      : 120;

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [lat, lng],
      zoom: 15,
      zoomControl: true,
      scrollWheelZoom: false,
      attributionControl: true,
    });

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; OpenStreetMap',
      maxZoom: 19,
    }).addTo(map);

    const icon = L.divIcon({
      className: 'gema-delivery-pin',
      html: `
        <div style="position:relative;width:32px;height:32px;display:flex;align-items:center;justify-content:center;">
          <span style="position:absolute;inset:0;border-radius:9999px;background:rgba(124,58,237,0.28);animation:ping 1.8s cubic-bezier(0,0,0.2,1) infinite;"></span>
          <span style="position:relative;width:20px;height:20px;border-radius:9999px;background:#6D28D9;border:3px solid #ffffff;box-shadow:0 2px 8px rgba(0,0,0,0.35);"></span>
        </div>
      `,
      iconSize: [32, 32],
      iconAnchor: [16, 16],
    });

    const circle = L.circle([lat, lng], {
      radius: circleRadius,
      color: '#7C3AED',
      fillColor: '#7C3AED',
      fillOpacity: 0.12,
      weight: 1.5,
    }).addTo(map);

    const marker = L.marker([lat, lng], { icon }).addTo(map);
    marker.bindPopup('Posição aproximada do entregador');

    mapRef.current = map;
    markerRef.current = marker;
    circleRef.current = circle;

    // Garante cálculo correto de dimensão dentro de modal recém-aberto
    const timer = window.setTimeout(() => {
      map.invalidateSize();
    }, 180);

    return () => {
      window.clearTimeout(timer);
      map.remove();
      mapRef.current = null;
      markerRef.current = null;
      circleRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    const nextLatLng: L.LatLngExpression = [lat, lng];
    markerRef.current?.setLatLng(nextLatLng);
    circleRef.current?.setLatLng(nextLatLng);
    circleRef.current?.setRadius(circleRadius);
    map.panTo(nextLatLng, { animate: true, duration: 0.6 });
  }, [lat, lng, circleRadius]);

  return (
    <div className="rounded-2xl overflow-hidden border border-[#DDD6C9] bg-white shadow-xs">
      <div className="px-3.5 py-2 bg-[#F4EEF8] border-b border-[#DFD2EA] flex flex-wrap items-center justify-between gap-2 text-[11px] font-semibold text-[#3B184B]">
        <span className="inline-flex flex-wrap items-center gap-1.5">
          <Navigation className="w-3.5 h-3.5 text-[#6D28D9] shrink-0" />
          <span>Localização aproximada em tempo real</span>
          {accuracyMeters !== null && Number.isFinite(accuracyMeters) && (
            <span className="px-1.5 py-0.5 rounded bg-white/80 border border-[#DFD2EA] font-mono text-[10px] font-bold text-[#5B21B6]">
              ±{Math.round(accuracyMeters)}m
            </span>
          )}
        </span>
        <span className="inline-flex items-center gap-1 text-[#5B4570]">
          <Clock className="w-3 h-3" />
          Posição atualizada em: {formatPosicaoAtualizada(updatedAt)}
        </span>
      </div>
      {idadeSegundos != null && Number.isFinite(idadeSegundos) && idadeSegundos > 900 && (
        <div className="px-3.5 py-1.5 bg-amber-50 border-b border-amber-200 text-[11px] font-semibold text-amber-800">
          Sinal antigo (última posição recebida há mais de 15 min) — aguardando nova atualização do entregador.
        </div>
      )}
      <div ref={containerRef} className="w-full h-56 sm:h-64 z-0" />
    </div>
  );
};
