/** Leaflet building blocks. Maps render left-to-right (Leaflet's controls assume LTR) inside the RTL page. */
import L from 'leaflet';
import 'leaflet.heat';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Circle, GeoJSON, LayerGroup, LayersControl, MapContainer, Marker, TileLayer, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import MarkerClusterGroup from 'react-leaflet-cluster';
import { useNavigate } from 'react-router';
import type { DeliveryEvent } from '../lib/live';

const MAX = 20;
// Esri World Imagery: aerial photos detailed enough to see tents. Labels come from Esri's reference layer.
const SAT = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
const LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Reference/World_Boundaries_and_Places/MapServer/tile/{z}/{y}/{x}';
const STREETS = 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';
// CARTO's dark tiles now need an API key; Esri's dark grey canvas (+ its own labels) needs none.
const DARK = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Base/MapServer/tile/{z}/{y}/{x}';
const DARK_LABELS = 'https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Dark_Gray_Reference/MapServer/tile/{z}/{y}/{x}';

export const GAZA_CENTER: [number, number] = [31.405, 34.345];

export function BaseMap({ center = GAZA_CENTER, zoom = 12, height, children, base = 'satellite' }: { center?: [number, number]; zoom?: number; height: number | string; children?: ReactNode; base?: 'satellite' | 'streets' | 'dark' }) {
  return (
    <div className="map-shell" dir="ltr" style={{ height }}>
      <MapContainer center={center} zoom={zoom} maxZoom={MAX} scrollWheelZoom zoomControl attributionControl>
        <LayersControl position="topright">
          <LayersControl.BaseLayer checked={base === 'satellite'} name="قمر صناعي">
            <TileLayer url={SAT} maxZoom={MAX} maxNativeZoom={19} attribution="Imagery © Esri, Maxar, Earthstar Geographics" />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={base === 'streets'} name="خريطة الشوارع">
            <TileLayer url={STREETS} maxZoom={MAX} maxNativeZoom={19} attribution="© OpenStreetMap" />
          </LayersControl.BaseLayer>
          <LayersControl.BaseLayer checked={base === 'dark'} name="خريطة داكنة">
            <LayerGroup>
              <TileLayer url={DARK} maxZoom={MAX} maxNativeZoom={16} attribution="Tiles © Esri, HERE, Garmin, OpenStreetMap" />
              <TileLayer url={DARK_LABELS} maxZoom={MAX} maxNativeZoom={16} />
            </LayerGroup>
          </LayersControl.BaseLayer>
          <LayersControl.Overlay checked name="أسماء الأماكن">
            <TileLayer url={LABELS} maxZoom={MAX} maxNativeZoom={19} />
          </LayersControl.Overlay>
        </LayersControl>
        {children}
      </MapContainer>
    </div>
  );
}

export type MapCamp = { id: number; name: string; capacity: number; persons: number; households: number; critical: number; boundary: GeoJSON.Polygon; latitude: number; longitude: number };

export const occColor = (persons: number, capacity: number) => {
  const p = persons / capacity;
  return p > 1 ? '#E0344F' : p >= 0.9 ? '#E8930C' : '#2BD199';
};

/** Camp boundaries coloured by occupancy, with a permanent name label; a click opens the camp. */
export function CampAreas({ camps, labels = true }: { camps: MapCamp[]; labels?: boolean }) {
  const nav = useNavigate();
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useEffect(() => { const f = () => setZoom(map.getZoom()); map.on('zoomend', f); return () => { map.off('zoomend', f); }; }, [map]);
  // Names only once camps stop overlapping; zoomed out, the outline colours tell the story.
  const showLabels = labels && zoom >= 14;
  return (
    <>
      {camps.map((c) => {
        const col = occColor(c.persons, c.capacity);
        return (
          <GeoJSON key={`${c.id}-${col}`} data={{ type: 'Feature', properties: {}, geometry: c.boundary } as GeoJSON.Feature}
            style={{ color: col, weight: 2.5, fillColor: col, fillOpacity: 0.16, dashArray: c.persons > c.capacity ? '6 4' : undefined }}
            eventHandlers={{ click: () => nav(`/camps/${c.id}`), mouseover: (e) => (e.target as L.Path).setStyle({ fillOpacity: 0.32 }), mouseout: (e) => (e.target as L.Path).setStyle({ fillOpacity: 0.16 }) }}>
            {showLabels && (
              <Tooltip permanent direction="center" className="camp-label" opacity={1}>
                {c.name} · {Math.round((c.persons / c.capacity) * 100)}%
              </Tooltip>
            )}
          </GeoJSON>
        );
      })}
    </>
  );
}

const SCORE_COLOR = (s: number) => (s >= 70 ? '#E0344F' : s >= 50 ? '#E8930C' : s >= 30 ? '#1683D8' : '#0E9F75');
const icons = new Map<string, L.DivIcon>();
function dot(color: string, size: number) {
  const k = `${color}${size}`;
  if (!icons.has(k)) icons.set(k, L.divIcon({ className: '', iconSize: [size, size], iconAnchor: [size / 2, size / 2], html: `<span style="display:block;width:${size}px;height:${size}px;border-radius:50%;background:${color};border:2px solid #fff;box-shadow:0 1px 4px rgba(0,0,0,.45)"></span>` }));
  return icons.get(k)!;
}

/** Every household as a dot coloured by its vulnerability, clustered when zoomed out. */
export function HouseholdDots({ points, onOpen }: { points: [number, number, number, number, ...unknown[]][]; onOpen: (id: number) => void }) {
  return (
    <MarkerClusterGroup chunkedLoading showCoverageOnHover={false} maxClusterRadius={45} disableClusteringAtZoom={18}>
      {points.map((p) => (
        <Marker key={p[0]} position={[p[1], p[2]]} icon={dot(SCORE_COLOR(p[3]), p[3] >= 70 ? 13 : 10)} eventHandlers={{ click: () => onOpen(p[0]) }}>
          {p.length > 4 && <Tooltip direction="top" offset={[0, -6]}>{String(p[5])} · {String(p[4])}</Tooltip>}
        </Marker>
      ))}
    </MarkerClusterGroup>
  );
}

/** Where the most vulnerable households are concentrated (weight = score). */
export function VulnerabilityHeat({ points }: { points: [number, number, number, number][] }) {
  const map = useMap();
  useEffect(() => {
    const layer = L.heatLayer(points.map((p) => [p[1], p[2], Math.max(0.05, (p[3] / 100) ** 2)] as L.HeatLatLngTuple), {
      radius: 22, blur: 18, maxZoom: 17, max: 0.6, minOpacity: 0.25,
      gradient: { 0.2: '#1683D8', 0.45: '#2BD199', 0.65: '#F6B144', 0.85: '#F97316', 1: '#E0344F' },
    }).addTo(map);
    return () => { layer.remove(); };
  }, [map, points]);
  return null;
}

const pingIcon = L.divIcon({ className: '', iconSize: [14, 14], iconAnchor: [7, 7], html: '<div class="ping"><span></span></div>' });

/** Live deliveries: a pulsing marker at each household that just received aid. */
export function LivePings({ events, max = 25 }: { events: (DeliveryEvent | (Omit<DeliveryEvent, 'type' | 'at'> & { at: string | Date }))[]; max?: number }) {
  return (
    <>
      {events.slice(0, max).map((e) => (
        <Marker key={e.id} position={[e.latitude, e.longitude]} icon={pingIcon} zIndexOffset={1000}>
          <Tooltip direction="top" offset={[0, -8]}>{e.headName} · {e.projectName}</Tooltip>
        </Marker>
      ))}
    </>
  );
}

/** Follows the newest live delivery with a short flight (only when `follow` is on). */
export function FollowLive({ event, follow }: { event?: DeliveryEvent; follow: boolean }) {
  const map = useMap();
  const last = useRef<number | null>(null);
  useEffect(() => {
    if (!follow || !event || last.current === event.id) return;
    last.current = event.id;
    map.flyTo([event.latitude, event.longitude], Math.max(map.getZoom(), 16), { duration: 1.2 });
  }, [event, follow, map]);
  return null;
}

export function FitTo({ bounds, padding = 30 }: { bounds: [number, number][]; padding?: number }) {
  const map = useMap();
  const key = useMemo(() => bounds.map((b) => b.join()).join('|'), [bounds]);
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!bounds.length || done.current === key) return;
    done.current = key;
    if ((map as L.Map & { iwaaLocated?: boolean }).iwaaLocated) return; // the map already flew to the user
    map.fitBounds(L.latLngBounds(bounds), { padding: [padding, padding], maxZoom: 18 });
  }, [key, bounds, map, padding]);
  return null;
}

// ───────── My location ─────────

const ME = '#1683D8';
const meIcon = L.divIcon({
  className: '', iconSize: [22, 22], iconAnchor: [11, 11],
  html: `<span style="display:block;width:22px;height:22px;border-radius:50%;background:${ME};border:4px solid #fff;box-shadow:0 0 0 6px rgba(22,131,216,.25),0 2px 8px rgba(0,0,0,.4)"></span>`,
});

/**
 * Finds where the user is as soon as the map opens (the browser asks for permission the first time),
 * keeps the most accurate GPS reading for a few seconds and shows a blue dot with its accuracy circle,
 * without moving the map. Only the button under the zoom control zooms to the position.
 */
export function LocateMe({ fly = false, zoom = 16 }: { fly?: boolean; zoom?: number }) {
  const map = useMap();
  const [pos, setPos] = useState<{ lat: number; lng: number; acc: number } | null>(null);
  const [state, setState] = useState<'idle' | 'locating' | 'done' | 'denied' | 'error'>('idle');
  const watch = useRef<number | null>(null);
  const best = useRef<number>(Infinity);
  const flown = useRef(false);
  const btn = useRef<HTMLDivElement>(null);

  function stop() { if (watch.current !== null) navigator.geolocation.clearWatch(watch.current); watch.current = null; }
  function start(recenter: boolean) {
    if (!navigator.geolocation || !window.isSecureContext) { setState('error'); return; }
    stop();
    best.current = Infinity;
    flown.current = !recenter && !fly;
    setState('locating');
    watch.current = navigator.geolocation.watchPosition(
      (p) => {
        const acc = p.coords.accuracy;
        if (acc >= best.current) return;
        best.current = acc;
        setPos({ lat: p.coords.latitude, lng: p.coords.longitude, acc });
        if (!flown.current) { flown.current = true; (map as L.Map & { iwaaLocated?: boolean }).iwaaLocated = true; map.flyTo([p.coords.latitude, p.coords.longitude], acc > 500 ? 13 : zoom, { duration: 1.4 }); }
        if (acc <= 15) { stop(); setState('done'); }
      },
      (e) => { stop(); setState(e.code === e.PERMISSION_DENIED ? 'denied' : best.current < Infinity ? 'done' : 'error'); },
      { enableHighAccuracy: true, maximumAge: 0, timeout: 25_000 },
    );
    window.setTimeout(() => { if (watch.current !== null) { stop(); setState(best.current < Infinity ? 'done' : 'error'); } }, 25_000);
  }

  useEffect(() => {
    start(false);
    return stop;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { if (btn.current) { L.DomEvent.disableClickPropagation(btn.current); L.DomEvent.disableScrollPropagation(btn.current); } }, []);

  const title = state === 'locating' ? 'جارٍ تحديد موقعك…' : state === 'denied' ? 'لم تسمح بالوصول لموقعك — فعّله من إعدادات المتصفح' : state === 'error' ? 'تعذّر تحديد موقعك' : 'موقعي';
  return (
    <>
      {pos && (
        <>
          <Circle center={[pos.lat, pos.lng]} radius={pos.acc} pathOptions={{ color: ME, weight: 1, fillColor: ME, fillOpacity: 0.12 }} interactive={false} />
          <Marker position={[pos.lat, pos.lng]} icon={meIcon} zIndexOffset={2000}>
            <Tooltip direction="top" offset={[0, -12]} permanent className="camp-label">أنت · ±{Math.round(pos.acc)} م</Tooltip>
          </Marker>
        </>
      )}
      <div ref={btn} className="leaflet-top leaflet-left" style={{ top: 82 }}>
        <div className="leaflet-control leaflet-bar">
          <a href="#" role="button" title={title} aria-label={title}
            onClick={(e) => { e.preventDefault(); if (pos && state !== 'locating') map.flyTo([pos.lat, pos.lng], Math.max(map.getZoom(), zoom)); start(true); }}
            style={{ display: 'grid', placeItems: 'center', width: 30, height: 30, color: state === 'denied' || state === 'error' ? '#E0344F' : ME }}>
            <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" style={state === 'locating' ? { animation: 'spin 1.2s linear infinite' } : undefined}>
              <circle cx="12" cy="12" r="7" /><circle cx="12" cy="12" r="2.5" fill="currentColor" /><path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
            </svg>
          </a>
        </div>
      </div>
    </>
  );
}

/** Click the map (or drag the pin) to place a household's tent; shows the camp outline it belongs to. */
export function TentPicker({ boundary, value, onChange }: { boundary?: GeoJSON.Polygon; value: [number, number] | null; onChange: (p: [number, number]) => void }) {
  useMapEvents({ click: (e) => onChange([e.latlng.lat, e.latlng.lng]) });
  return (
    <>
      {boundary && <GeoJSON key={JSON.stringify(boundary.coordinates[0]?.[0])} data={{ type: 'Feature', properties: {}, geometry: boundary } as GeoJSON.Feature} style={{ color: '#2BD199', weight: 2.5, fillOpacity: 0.12, dashArray: '6 4' }} interactive={false} />}
      {value && <Marker position={value} icon={dot('#E8930C', 18)} draggable eventHandlers={{ dragend: (e) => { const p = (e.target as L.Marker).getLatLng(); onChange([p.lat, p.lng]); } }} />}
    </>
  );
}

export const ringOf = (b: GeoJSON.Polygon) => b.coordinates[0]!.map(([lng, lat]) => [lat, lng] as [number, number]);
