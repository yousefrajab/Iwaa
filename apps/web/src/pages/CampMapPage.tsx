import { areaSqm, distanceM, simplifyPath, toPolygon } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, Footprints, Layers, MapPin, MousePointerClick, Pause, Pencil, Play, Plus, Printer, RefreshCw, Trash2, Undo2, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Circle, CircleMarker, Polygon, Polyline, Tooltip, useMap, useMapEvents } from 'react-leaflet';
import { Link, useParams } from 'react-router';
import { BaseMap, FitTo, ringOf } from '../components/maps';
import { Card, cx, ErrorBox, Hero, Skeleton } from '../components/ui';
import { ApiError, get, N, post } from '../lib/api';

type Section = { id: number; name: string; color: string; boundary: GeoJSON.Polygon | null; households: number; areaSqm: number | null };
type Geo = { camp: { id: number; name: string; boundary: GeoJSON.Polygon; areaSqm: number; latitude: number; longitude: number }; sections: Section[]; tents: [number, number, number, number][]; canEdit: boolean };
type Target = { kind: 'camp' } | { kind: 'section'; id: number } | { kind: 'new'; name: string; color: string };
type Pt = [number, number];
const COLORS = ['#2BD199', '#1683D8', '#F6B144', '#A28BFF', '#FF6B81', '#3FC9DB', '#E8930C', '#0E9F75'];
const send = (method: string, path: string, body: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ'); return d; });

/**
 * Draws a camp's outline and its sections (قواطع). Two ways: tap the corners on the satellite map, or
 * walk the edge with a phone — its GPS traces the line, and «انتهيت» closes and smooths the shape.
 */
export function CampMapPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['camp-geo', id], queryFn: () => get<Geo>(`/camps/${id}/geo`) });
  const [target, setTarget] = useState<Target>({ kind: 'camp' });
  const [mode, setMode] = useState<'view' | 'draw' | 'walk'>('view');
  const [pts, setPts] = useState<Pt[]>([]);
  const [result, setResult] = useState<string | null>(null);
  const done = () => { setPts([]); setMode('view'); void qc.invalidateQueries({ queryKey: ['camp-geo', id] }); void qc.invalidateQueries({ queryKey: ['camp', id] }); };
  const save = useMutation({
    mutationFn: async () => {
      const shape = mode === 'walk' ? simplifyPath(pts, 1.2) : pts;
      if (shape.length < 3) throw new Error('ارسم 3 نقاط على الأقل.');
      const boundary = toPolygon(shape);
      if (target.kind === 'camp') { const r = await send('PUT', `/camps/${id}/boundary`, { boundary, method: mode === 'walk' ? 'walk' : 'draw' }); return `حُفظت حدود المخيم: ${N(r.areaSqm)} م² (${r.points} نقطة)${r.outside ? ` · ${N(r.outside)} خيمة تقع خارج الحدود الجديدة` : ''}.`; }
      if (target.kind === 'section') { const r = await send('PUT', `/camps/${id}/sections/${target.id}`, { boundary }); return `حُفظت حدود القاطع. نُقلت ${N(r.moved ?? 0)} خيمة إلى قواطعها.`; }
      const r = await post<{ moved?: number }>(`/camps/${id}/sections`, { name: target.name, color: target.color, boundary });
      return `أُنشئ القاطع «${target.name}» وضُمّت إليه ${N(r.moved ?? 0)} خيمة.`;
    },
    onSuccess: (msg) => { setResult(msg); done(); },
  });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={600} />;
  const g = q.data;
  const targetName = target.kind === 'camp' ? `حدود ${g.camp.name}` : target.kind === 'section' ? `القاطع ${g.sections.find((s) => s.id === target.id)?.name}` : `القاطع الجديد ${target.name || '…'}`;
  const colorOf = (sid: number) => g.sections.find((s) => s.id === sid)?.color ?? '#94a3b8';
  const editing = mode !== 'view';
  const preview = mode === 'walk' && pts.length > 2 ? simplifyPath(pts, 1.2) : pts;

  return (
    <>
      <Hero title={`خريطة ${g.camp.name} وقواطعه`} sub="حدّد حدود المخيم وقواطعه بدقة: بالنقر على صور الأقمار الصناعية، أو بالمشي على الحدود بالجوال فيرسمها الـ GPS تلقائيًا. تُوزَّع الخيام على القواطع حسب مكانها."
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { to: `/camps/${g.camp.id}`, label: g.camp.name }, { label: 'الخريطة والقواطع' }]}
        actions={<Link className="hbtn" to={`/print/camps/${g.camp.id}/labels`} target="_blank"><Printer size={16} /> ملصقات QR للخيام</Link>} />

      <div className="geo-wrap">
        <Card title="الخريطة" Icon={Layers} tone="sky" flush>
          <div className="geo-map">
            <BaseMap height="100%" center={[g.camp.latitude, g.camp.longitude]} zoom={18}>
              <Polygon positions={ringOf(g.camp.boundary)} pathOptions={{ color: '#fff', weight: target.kind === 'camp' && editing ? 1 : 3, dashArray: '6 6', fillOpacity: 0.04 }} />
              {g.sections.filter((s) => s.boundary).map((s) => (
                <Polygon key={s.id} positions={ringOf(s.boundary!)} pathOptions={{ color: s.color, weight: 2, fillColor: s.color, fillOpacity: target.kind === 'section' && target.id === s.id && editing ? 0.05 : 0.16 }}>
                  <Tooltip permanent direction="center" className="sec-label">{s.name}</Tooltip>
                </Polygon>
              ))}
              {g.tents.map(([tid, la, ln, sid]) => <CircleMarker key={tid} center={[la, ln]} radius={2.6} pathOptions={{ color: colorOf(sid), weight: 0, fillOpacity: 0.95 }} />)}
              {preview.length > 1 && <Polyline positions={preview} pathOptions={{ color: '#FFD54A', weight: 4 }} />}
              {preview.length > 2 && <Polygon positions={preview} pathOptions={{ color: '#FFD54A', weight: 0, fillOpacity: 0.18 }} />}
              {mode === 'draw' && pts.map((p, i) => <CircleMarker key={i} center={p} radius={6} pathOptions={{ color: '#fff', weight: 2, fillColor: '#FFD54A', fillOpacity: 1 }} />)}
              {mode === 'draw' && <ClickToAdd onAdd={(p) => setPts((x) => [...x, p])} />}
              {mode === 'walk' && <Walker onPoint={(p) => setPts((x) => [...x, p])} />}
              <FitTo bounds={ringOf(g.camp.boundary)} padding={30} />
            </BaseMap>
          </div>
        </Card>

        <div className="geo-side">
          {g.canEdit ? (
            <Card title="ماذا تريد أن ترسم؟" Icon={MapPin}>
              <TargetPicker sections={g.sections} value={target} onChange={(t) => { setTarget(t); setPts([]); setMode('view'); setResult(null); }} disabled={editing} />
              {!editing ? (
                <div className="geo-modes">
                  <button className="mode-btn" onClick={() => { setPts([]); setMode('walk'); setResult(null); }} disabled={target.kind === 'new' && !target.name}>
                    <Footprints size={22} /><b>المشي على الحدود</b><small>امشِ حول {targetName} والجوال بيدك؛ يُرسم المسار تلقائيًا من الـ GPS.</small>
                  </button>
                  <button className="mode-btn" onClick={() => { setPts([]); setMode('draw'); setResult(null); }} disabled={target.kind === 'new' && !target.name}>
                    <MousePointerClick size={22} /><b>الرسم على الخريطة</b><small>انقر على زوايا {targetName} على صور الأقمار الصناعية بالترتيب.</small>
                  </button>
                </div>
              ) : (
                <div className="geo-live">
                  <div className="geo-stats">
                    <div><span>النقاط</span><b>{N(pts.length)}</b></div>
                    <div><span>المساحة</span><b>{preview.length > 2 ? `${N(Math.round(areaSqm(preview)))} م²` : '—'}</b></div>
                    <div><span>المحيط</span><b>{pts.length > 1 ? `${N(Math.round(pts.reduce((a, p, i) => (i ? a + distanceM(pts[i - 1]!, p) : 0), 0)))} م` : '—'}</b></div>
                  </div>
                  {mode === 'draw' && <p className="muted">انقر على الخريطة لإضافة زاوية. تُغلق الحدود تلقائيًا بين آخر نقطة وأولها.</p>}
                  <div className="row-tools">
                    <button className="btn" disabled={!pts.length} onClick={() => setPts((x) => x.slice(0, -1))}><Undo2 size={15} /> تراجع</button>
                    <button className="btn" onClick={() => { setPts([]); setMode('view'); }}><X size={15} /> إلغاء</button>
                    <button className="btn pri" disabled={pts.length < 3 || save.isPending} onClick={() => save.mutate()}><Check size={15} /> {save.isPending ? 'جارٍ الحفظ…' : mode === 'walk' ? 'انتهيت — احفظ الحدود' : 'احفظ الحدود'}</button>
                  </div>
                  {save.isError && <div className="err-line">{save.error.message}</div>}
                </div>
              )}
              {result && <div className="ok-line" style={{ marginTop: 10 }}>✓ {result}</div>}
            </Card>
          ) : <div className="card"><div className="empty">عرض فقط — تعديل الحدود لمدير المخيم والمؤسسة والمنصة.</div></div>}
          <Sections campId={g.camp.id} sections={g.sections} canEdit={g.canEdit} edit={(sid) => { setTarget({ kind: 'section', id: sid }); setResult(null); }} changed={done} />
        </div>
      </div>
    </>
  );
}

function TargetPicker({ sections, value, onChange, disabled }: { sections: Section[]; value: Target; onChange: (t: Target) => void; disabled: boolean }) {
  const [name, setName] = useState('');
  const key = value.kind === 'camp' ? 'camp' : value.kind === 'section' ? `s${value.id}` : 'new';
  return (
    <div className="target">
      <select className="inp" value={key} disabled={disabled} onChange={(e) => {
        const v = e.target.value;
        if (v === 'camp') onChange({ kind: 'camp' });
        else if (v === 'new') onChange({ kind: 'new', name, color: COLORS[sections.length % COLORS.length]! });
        else onChange({ kind: 'section', id: Number(v.slice(1)) });
      }}>
        <option value="camp">حدود المخيم الخارجية</option>
        {sections.map((s) => <option key={s.id} value={`s${s.id}`}>القاطع {s.name}{s.boundary ? '' : ' (بلا حدود بعد)'}</option>)}
        <option value="new">+ قاطع جديد…</option>
      </select>
      {value.kind === 'new' && (
        <div className="row-tools">
          <input className="inp" style={{ flex: 1 }} value={name} maxLength={20} placeholder="اسم القاطع: A، B1، C…" disabled={disabled} onChange={(e) => { setName(e.target.value); onChange({ ...value, name: e.target.value.trim() }); }} />
          <div className="swatches">{COLORS.map((c) => <button key={c} type="button" disabled={disabled} className={cx('sw', value.color === c && 'on')} style={{ background: c }} onClick={() => onChange({ ...value, color: c })} aria-label={c} />)}</div>
        </div>
      )}
    </div>
  );
}

function Sections({ campId, sections, canEdit, edit, changed }: { campId: number; sections: Section[]; canEdit: boolean; edit: (id: number) => void; changed: () => void }) {
  const del = useMutation({ mutationFn: (sid: number) => send('DELETE', `/camps/${campId}/sections/${sid}`, {}), onSuccess: changed });
  const assign = useMutation({ mutationFn: () => post<{ moved: number; outside: number }>(`/camps/${campId}/sections/assign`), onSuccess: changed });
  const rename = useMutation({ mutationFn: ({ sid, name }: { sid: number; name: string }) => send('PUT', `/camps/${campId}/sections/${sid}`, { name }), onSuccess: changed });
  const total = sections.reduce((a, s) => a + s.households, 0);
  return (
    <Card title="القواطع" hint={`${sections.length} قواطع · ${N(total)} خيمة موزّعة`} Icon={Layers} tone="violet"
      right={canEdit && <button className="btn sm" disabled={assign.isPending} onClick={() => assign.mutate()} title="إعادة توزيع كل الخيام على القواطع حسب مكانها"><RefreshCw size={14} /> إعادة التوزيع</button>}>
      {assign.data && <div className="ok-line">نُقلت {N(assign.data.moved)} خيمة · {N(assign.data.outside)} خارج كل القواطع</div>}
      <div className="sec-list">
        {sections.map((s) => (
          <div key={s.id} className="sec-row">
            <i style={{ background: s.color }} />
            <div style={{ flex: 1, minWidth: 0 }}><b>القاطع {s.name}</b><small>{N(s.households)} خيمة{s.areaSqm ? ` · ${N(s.areaSqm)} م²` : ' · بلا حدود'}</small></div>
            <Link className="ib sm" to={`/print/camps/${campId}/labels?section=${s.id}`} target="_blank" title="ملصقات QR لهذا القاطع"><Printer size={14} /></Link>
            {canEdit && <>
              <button className="ib sm" title="رسم حدوده" onClick={() => edit(s.id)}><MapPin size={14} /></button>
              <button className="ib sm" title="إعادة التسمية" onClick={() => { const n = prompt('الاسم الجديد للقاطع:', s.name); if (n?.trim() && n.trim() !== s.name) rename.mutate({ sid: s.id, name: n.trim() }); }}><Pencil size={14} /></button>
              <button className="ib sm" title="حذف" onClick={() => { if (confirm(`حذف القاطع ${s.name}؟ تبقى خيامه (${s.households}) في المخيم بلا قاطع.`)) del.mutate(s.id); }}><Trash2 size={14} /></button>
            </>}
          </div>
        ))}
        {!sections.length && <div className="empty">لا قواطع بعد. اختر «قاطع جديد» وارسم حدوده.</div>}
      </div>
      {(del.isError || rename.isError) && <div className="err-line">{(del.error ?? rename.error)?.message}</div>}
      {canEdit && <p className="muted" style={{ fontSize: 12, margin: '8px 0 0' }}><Plus size={12} /> لإضافة قاطع: اختر «قاطع جديد» في الأعلى، اكتب اسمه، ثم امشِ حوله أو ارسمه.</p>}
    </Card>
  );
}

function ClickToAdd({ onAdd }: { onAdd: (p: Pt) => void }) {
  useMapEvents({ click: (e) => onAdd([+e.latlng.lat.toFixed(7), +e.latlng.lng.toFixed(7)]) });
  return null;
}

/**
 * Follows the phone's GPS while walking: keeps a point every few metres when the fix is accurate enough,
 * shows the accuracy circle, keeps the screen awake and can pause (e.g. to go around an obstacle).
 */
function Walker({ onPoint }: { onPoint: (p: Pt) => void }) {
  const map = useMap();
  const [fix, setFix] = useState<{ p: Pt; acc: number } | null>(null);
  const [paused, setPaused] = useState(false);
  const [maxAcc, setMaxAcc] = useState(12);
  const [err, setErr] = useState<string | null>(null);
  const last = useRef<Pt | null>(null);
  const pausedRef = useRef(paused); pausedRef.current = paused;
  const accRef = useRef(maxAcc); accRef.current = maxAcc;
  const add = useRef(onPoint); add.current = onPoint;
  useEffect(() => {
    if (!('geolocation' in navigator)) { setErr('هذا الجهاز لا يدعم تحديد الموقع.'); return; }
    let lock: { release: () => Promise<void> } | null = null;
    void (navigator as Navigator & { wakeLock?: { request: (t: 'screen') => Promise<{ release: () => Promise<void> }> } }).wakeLock?.request('screen').then((l) => { lock = l; }).catch(() => {});
    const w = navigator.geolocation.watchPosition((pos) => {
      const p: Pt = [+pos.coords.latitude.toFixed(7), +pos.coords.longitude.toFixed(7)];
      setFix({ p, acc: pos.coords.accuracy }); setErr(null);
      map.panTo(p, { animate: true });
      if (pausedRef.current || pos.coords.accuracy > accRef.current) return;
      if (!last.current || distanceM(last.current, p) >= 2.5) { last.current = p; add.current(p); }
    }, (e) => setErr(e.code === 1 ? 'اسمح للموقع باستخدام GPS من إعدادات المتصفح.' : 'تعذّر الحصول على الموقع. اخرج إلى مكان مفتوح.'), { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
    return () => { navigator.geolocation.clearWatch(w); void lock?.release(); };
  }, [map]);
  const good = fix && fix.acc <= maxAcc;
  return (
    <>
      {fix && <Circle center={fix.p} radius={fix.acc} pathOptions={{ color: good ? '#2BD199' : '#F6B144', weight: 1, fillOpacity: 0.12 }} />}
      {fix && <CircleMarker center={fix.p} radius={8} pathOptions={{ color: '#fff', weight: 3, fillColor: good ? '#1683D8' : '#F6B144', fillOpacity: 1 }} />}
      <div className="walk-hud leaflet-top leaflet-right" onClick={(e) => e.stopPropagation()}>
        <div className="leaflet-control walk-box">
          <b>{err ?? (fix ? (paused ? 'متوقف مؤقتًا' : good ? 'يسجّل المسار…' : 'بانتظار دقة أفضل…') : 'جارٍ تحديد موقعك…')}</b>
          {fix && <small>الدقة ±{Math.round(fix.acc)} م (المقبول ≤ {maxAcc} م)</small>}
          <div className="row-tools">
            <button className="btn sm" onClick={() => setPaused(!paused)}>{paused ? <><Play size={13} /> استئناف</> : <><Pause size={13} /> إيقاف مؤقت</>}</button>
            <select className="inp sm" value={maxAcc} onChange={(e) => setMaxAcc(Number(e.target.value))} title="أقصى خطأ مقبول">{[6, 8, 12, 20, 35].map((a) => <option key={a} value={a}>±{a} م</option>)}</select>
          </div>
        </div>
      </div>
    </>
  );
}
