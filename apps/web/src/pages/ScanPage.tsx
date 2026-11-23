import { can, distanceM, LEVEL_LABEL, levelOf, pointInPolygon } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Crosshair, ExternalLink, MapPin, Navigation, QrCode as QrIcon, ScanLine, Search, Tent, UserRound } from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';
import { Circle, CircleMarker, Polygon, Polyline, Tooltip } from 'react-leaflet';
import { Link, useSearchParams } from 'react-router';
import { BaseMap, FitTo, ringOf } from '../components/maps';
import { QrScanner } from '../components/qr';
import { Card, Hero, Pill, levelTone } from '../components/ui';
import { ago, ApiError, get } from '../lib/api';
import { useSession } from '../lib/session';

type Found = {
  household: { headPhoto?: string | null; id: number; code: string; headName: string; size: number; phone: string; vulnerability: number; verification: string; shelterUnit: string | null; latitude: number; longitude: number; lastAidAt: string | null; section: { id: number; name: string; color: string } | null };
  camp: { id: number; name: string; boundary: GeoJSON.Polygon; sections: { id: number; name: string; color: string; boundary: GeoJSON.Polygon | null }[] };
};
type Fix = { p: [number, number]; acc: number };

const bearing = (a: [number, number], b: [number, number]) => {
  const r = Math.PI / 180, y = Math.sin((b[1] - a[1]) * r) * Math.cos(b[0] * r), x = Math.cos(a[0] * r) * Math.sin(b[0] * r) - Math.sin(a[0] * r) * Math.cos(b[0] * r) * Math.cos((b[1] - a[1]) * r);
  const deg = (Math.atan2(y, x) / r + 360) % 360;
  return ['الشمال', 'الشمال الشرقي', 'الشرق', 'الجنوب الشرقي', 'الجنوب', 'الجنوب الغربي', 'الغرب', 'الشمال الغربي'][Math.round(deg / 45) % 8];
};

/**
 * Scan a tent's QR (or type its code): the family opens with its tent on the map, its section, how far
 * and which way it is from you — and, standing at the tent, one tap saves the tent's exact position.
 */
export function ScanPage() {
  const { user } = useSession();
  const qc = useQueryClient();
  const [params, setParams] = useSearchParams();
  const code = params.get('code') ?? '';
  const [typed, setTyped] = useState(code);
  const [fix, setFix] = useState<Fix | null>(null);
  const q = useQuery({ queryKey: ['scan', code], queryFn: () => get<Found>(`/households/by-code/${code}`), enabled: /^(IW-\d{4,6}|\d{9})$/.test(code), retry: false });
  const open = useCallback((c: string) => { const m = c.toUpperCase().match(/IW-\d{4,6}|\b\d{9}\b/); if (m) { setTyped(m[0]); setParams({ code: m[0] }, { replace: true }); navigator.vibrate?.(60); } }, [setParams]);

  // Where am I? (for distance, direction and placing the tent)
  useEffect(() => {
    if (!('geolocation' in navigator)) return;
    const w = navigator.geolocation.watchPosition((p) => setFix({ p: [p.coords.latitude, p.coords.longitude], acc: p.coords.accuracy }), () => {}, { enableHighAccuracy: true, maximumAge: 2000, timeout: 20000 });
    return () => navigator.geolocation.clearWatch(w);
  }, []);

  const place = useMutation({
    mutationFn: async (force: boolean) => {
      const r = await fetch(`/api/v1/households/${q.data!.household.id}/location`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ latitude: fix!.p[0], longitude: fix!.p[1], accuracy: fix!.acc, force }) });
      const d = await r.json(); if (!r.ok) throw new ApiError(r.status, d.error); return d as { section: { name: string } | null };
    },
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['scan', code] }); void qc.invalidateQueries({ queryKey: ['camp'] }); },
  });

  const h = q.data?.household;
  const tent: [number, number] | null = h ? [h.latitude, h.longitude] : null;
  const dist = tent && fix ? distanceM(fix.p, tent) : null;
  const canPlace = can(user?.role, 'tents.place');
  const inside = fix && q.data ? pointInPolygon(fix.p, q.data.camp.boundary as unknown as Parameters<typeof pointInPolygon>[1]) : null;

  return (
    <>
      <Hero title="قارئ الخيام" sub="امسح رمز QR على الخيمة أو اكتب رمز الأسرة: تظهر الأسرة ومكان خيمتها على الخريطة وقاطعها، وكم تبعد عنك وفي أي اتجاه. وعند الخيمة يمكنك تثبيت مكانها بدقة بلمسة.">
        <form className="scan-form" onSubmit={(e) => { e.preventDefault(); open(typed); }}>
          <Search size={18} /><input className="mono" value={typed} onChange={(e) => setTyped(e.target.value.toUpperCase())} placeholder="رقم الهوية أو رمز الأسرة" aria-label="رمز الأسرة" />
          <button className="hbtn pri">عرض</button>
        </form>
      </Hero>

      <div className={`scan-grid${code ? ' has-code' : ''}`}>
        <Card title="امسح رمز الخيمة" Icon={ScanLine} tone="violet">
          <div className="scan-cam"><QrScanner onCode={open} paused={q.isFetching} /></div>
          <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>وجّه الكاميرا الخلفية نحو الملصق. يعمل أيضًا مع بطاقة الاستلام.</p>
        </Card>

        <div style={{ minWidth: 0, display: 'flex', flexDirection: 'column', gap: 16 }}>
          {!code && <div className="card scan-empty"><QrIcon size={42} /><h3>بانتظار رمز</h3><p className="muted">امسح ملصق QR على أي خيمة، أو اكتب الرمز في الأعلى.</p></div>}
          {q.isError && <div className="card scan-empty warn"><Tent size={42} /><h3>تعذّر فتح الرمز {code}</h3><p className="muted">{(q.error as Error).message}</p></div>}
          {h && q.data && (
            <>
              <div className="card scan-family">
                <div className="sf-h">
                  {h.headPhoto ? <img src={h.headPhoto} alt={h.headName} style={{ width: 64, height: 64, borderRadius: 18, objectFit: 'cover' }} /> : <span className="av" style={{ width: 52, height: 52, borderRadius: 16, background: '#0E9F75', fontSize: 18 }}>{h.headName.slice(0, 1)}</span>}
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <b>{h.headName}</b>
                    <small className="mono">{h.code} · {h.size} أفراد · {h.phone}</small>
                  </div>
                  <Link className="btn sm" to={`/households/${h.id}`}><UserRound size={14} /> الملف</Link>
                </div>
                <div className="sf-facts">
                  <span><Tent size={14} /> {q.data.camp.name}</span>
                  {h.section ? <span className="sec-chip" style={{ background: h.section.color }}>القاطع {h.section.name}</span> : <span className="muted">بلا قاطع</span>}
                  {h.shelterUnit && <span>{h.shelterUnit}</span>}
                  <Pill tone={levelTone(h.vulnerability)} dot>{LEVEL_LABEL[levelOf(h.vulnerability)]} · {h.vulnerability}</Pill>
                  {h.verification !== 'VERIFIED' && <Pill tone={h.verification === 'REJECTED' ? 'rose' : 'amber'}>{h.verification === 'REJECTED' ? 'مرفوضة' : 'بانتظار الاعتماد'}</Pill>}
                  <span className="muted">آخر مساعدة: {ago(h.lastAidAt)}</span>
                </div>
                {dist !== null && (
                  <div className="sf-dist">
                    <Navigation size={18} />
                    <b>{dist < 8 ? 'أنت عند الخيمة تقريبًا' : `الخيمة على بعد ${dist < 1000 ? `${Math.round(dist)} م` : `${(dist / 1000).toFixed(1)} كم`} باتجاه ${bearing(fix!.p, tent!)}`}</b>
                    <a className="btn sm" href={`https://www.google.com/maps/dir/?api=1&destination=${h.latitude},${h.longitude}&travelmode=walking`} target="_blank" rel="noreferrer"><ExternalLink size={13} /> اتجاهات</a>
                  </div>
                )}
              </div>

              <Card title="مكان الخيمة" hint={fix ? `موقعك بدقة ±${Math.round(fix.acc)} م${inside === false ? ' · أنت خارج حدود المخيم' : ''}` : 'جارٍ تحديد موقعك…'} Icon={MapPin} tone="sky" flush>
                <BaseMap height={420} center={tent!} zoom={19}>
                  <Polygon positions={ringOf(q.data.camp.boundary)} pathOptions={{ color: '#fff', weight: 2, dashArray: '6 6', fillOpacity: 0.03 }} />
                  {q.data.camp.sections.filter((s) => s.boundary).map((s) => (
                    <Polygon key={s.id} positions={ringOf(s.boundary!)} pathOptions={{ color: s.color, weight: s.id === h.section?.id ? 3 : 1, fillColor: s.color, fillOpacity: s.id === h.section?.id ? 0.2 : 0.06 }}>
                      <Tooltip permanent direction="center" className="sec-label">{s.name}</Tooltip>
                    </Polygon>
                  ))}
                  {fix && tent && <Polyline positions={[fix.p, tent]} pathOptions={{ color: '#FFD54A', weight: 3, dashArray: '4 8' }} />}
                  {fix && <Circle center={fix.p} radius={fix.acc} pathOptions={{ color: '#1683D8', weight: 1, fillOpacity: 0.1 }} />}
                  {fix && <CircleMarker center={fix.p} radius={7} pathOptions={{ color: '#fff', weight: 3, fillColor: '#1683D8', fillOpacity: 1 }}><Tooltip direction="top">أنت هنا</Tooltip></CircleMarker>}
                  <CircleMarker center={tent!} radius={13} pathOptions={{ color: '#fff', weight: 3, fillColor: '#E0344F', fillOpacity: 1 }} className="tent-pulse"><Tooltip permanent direction="top" className="camp-label">{h.headName.split(' ')[0]} · {h.code}</Tooltip></CircleMarker>
                  <FitTo bounds={fix && dist !== null && dist < 1500 ? [fix.p, tent!] : [tent!]} padding={70} />
                </BaseMap>
                {canPlace && (
                  <div className="place-bar">
                    <Crosshair size={18} />
                    <span style={{ flex: 1 }}>{fix ? (fix.acc > 15 ? `دقة الموقع ±${Math.round(fix.acc)} م — اقترب من مكان مفتوح لدقة أفضل` : 'قف عند باب الخيمة ثم ثبّت مكانها') : 'بانتظار الـ GPS…'}</span>
                    <button className="btn pri" disabled={!fix || place.isPending} onClick={() => place.mutate(false)}>{place.isPending ? 'جارٍ…' : 'ثبّت الخيمة هنا'}</button>
                  </div>
                )}
                {place.isSuccess && <div className="ok-line" style={{ padding: '0 16px 12px' }}>✓ حُفظ مكان الخيمة{place.data.section ? ` · القاطع ${place.data.section.name}` : ''}.</div>}
                {place.isError && (
                  <div className="warn-line" style={{ padding: '0 16px 12px' }}>{place.error.message} {(place.error as ApiError).status === 409 && <button className="lnk" onClick={() => place.mutate(true)}>احفظ رغم ذلك</button>}</div>
                )}
              </Card>
            </>
          )}
        </div>
      </div>
    </>
  );
}
