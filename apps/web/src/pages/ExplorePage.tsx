import { AID_LABEL, CAMP_TYPE_LABEL, SPHERE, type AidType, type CampType } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import L from 'leaflet';
import { Accessibility, ArrowRight, Baby, Building2, CircleAlert, Droplets, FolderKanban, HandHeart, HeartPulse, LayoutDashboard, LogIn, Moon, PersonStanding, Search, ShieldCheck, Sun, Tent, Users } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { CircleMarker, GeoJSON, Tooltip, useMap } from 'react-leaflet';
import { Link, Navigate, useSearchParams } from 'react-router';
import { BaseMap, FitTo, LocateMe, occColor, ringOf } from '../components/maps';
import { Ico, occTone, Pill, Progress, Skeleton, type Tone } from '../components/ui';
import { get, N, pct } from '../lib/api';
import { useSession } from '../lib/session';

type PubCamp = {
  id: number; name: string; type: CampType; region: string; governorate: string; org: { name: string; color: string };
  latitude: number; longitude: number; boundary: GeoJSON.Polygon; capacity: number; households: number; persons: number; critical: number; delivered30: number;
};
type Overview = { totals: { camps: number; orgs: number; persons: number; households: number; capacity: number; critical: number; delivered30: number }; camps: PubCamp[] };
type Detail = {
  camp: { id: number; name: string; type: CampType; region: string; governorate: string; org: { name: string; color: string }; capacity: number; areaSqm: number; waterPoints: number; latrines: number };
  population: { households: number; persons: number; males: number; females: number; children: number; under5: number; infants: number; elderly: number; disability: number; chronic: number; pregnant: number; orphan: number };
  households: { femaleHeaded: number; noIncome: number; critical: number; high: number; medium: number; low: number; withoutAid30: number };
  aid30: { aidType: AidType; count: number }[];
  activeProjects: number;
};
const AID_COLOR: Record<AidType, string> = { FOOD: 'var(--pri)', SHELTER: 'var(--sky)', WATER: 'var(--teal)', HYGIENE: 'var(--violet)', BABY: 'var(--rose)', CLOTHES: 'var(--amber)', CASH: '#B5469B' , OTHER: '#64748b'};

/**
 * The front door: a full-screen map of every displacement site, open to everyone (donors, partner
 * organizations). A camp's panel shows only aggregated numbers — never names or household positions.
 */
export function ExplorePage() {
  const { user, loading } = useSession();
  const [params, setParams] = useSearchParams();
  const selected = Number(params.get('camp')) || null;
  const select = (id: number | null) => { const n = new URLSearchParams(params); if (id) n.set('camp', String(id)); else n.delete('camp'); setParams(n, { replace: true }); };
  const [term, setTerm] = useState('');
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const q = useQuery({ queryKey: ['public', 'camps'], queryFn: () => get<Overview>('/public/camps'), staleTime: 60_000 });
  const camps = q.data?.camps ?? [];
  const shown = useMemo(() => camps.filter((c) => !term || c.name.includes(term) || c.region.includes(term)), [camps, term]);
  const regions = useMemo(() => [...new Set(shown.map((c) => c.governorate))], [shown]);
  const t = q.data?.totals;
  const toggleTheme = () => { const d = !dark; setDark(d); document.documentElement.classList.toggle('dark', d); try { localStorage.setItem('iwaa-theme', d ? 'dark' : 'light'); } catch { /* private mode */ } };
  // Staff who open the site land straight on the working (live) map; visitors stay on this public one.
  // Wait for the session before drawing the map: a signed-in user is sent on to the app, and a map torn down mid-start can throw.
  if (loading) return <div style={{ padding: 40, textAlign: 'center' }} className="muted">جارٍ التحميل…</div>;
  if (!loading && user && !params.get('public')) return <Navigate to={user.role === 'DATA_ADMIN' ? '/registry' : '/map'} replace />;

  return (
    <div className="ex">
      <header className="ex-top">
        <Link to="/" style={{ display: 'flex', alignItems: 'center', gap: 9 }}>
          <img src="/favicon.svg" width={32} height={32} alt="" />
          <b className="font-display" style={{ fontSize: 20, color: 'var(--pri)' }}>إيواء</b>
        </Link>
        <span className="muted ex-tagline">مواقع الإيواء في قطاع غزة واحتياجاتها</span>
        <div style={{ marginInlineStart: 'auto', display: 'flex', gap: 8, alignItems: 'center' }}>
          <button className="ib" style={{ width: 36, height: 36 }} onClick={toggleTheme} aria-label="تبديل الوضع الليلي">{dark ? <Sun size={17} /> : <Moon size={17} />}</button>
          {user ? <Link className="btn pri" to="/dashboard"><LayoutDashboard size={15} />لوحة التحكم</Link> : <Link className="btn pri" to="/login"><LogIn size={15} />دخول الموظفين</Link>}
        </div>
      </header>

      <div className="ex-body">
        <aside className="ex-side">
          {selected ? <CampPanel id={selected} onBack={() => select(null)} /> : (
            <>
              <div>
                <h1 className="font-display" style={{ margin: 0, fontSize: 19, lineHeight: 1.4 }}>أين يعيش النازحون، وماذا ينقصهم؟</h1>
                <p className="muted" style={{ margin: '4px 0 0', fontSize: 12.5 }}>اضغط على أي موقع لترى أعداده واحتياجاته.</p>
                <p style={{ margin: '4px 0 0', fontSize: 12, color: 'var(--pri)', display: 'flex', alignItems: 'center', gap: 5 }}><ShieldCheck size={13} />أرقام مجمّعة فقط، بلا أسماء ولا بيانات شخصية</p>
              </div>
              <div className="ex-stats">
                {([[Tent, 'pri', 'موقع إيواء', t?.camps], [Users, 'sky', 'فرد نازح', t?.persons], [CircleAlert, 'rose', 'أسرة حرجة', t?.critical], [HandHeart, 'teal', 'تسليم / 30 يومًا', t?.delivered30]] as const).map(([I, tone, l, v]) => (
                  <div key={l}><Ico Icon={I} tone={tone} size={15} small /><div><b className="font-display num">{v == null ? '—' : N(v)}</b><span>{l}</span></div></div>
                ))}
              </div>
              <label className="search" style={{ maxWidth: 'none', padding: '7px 12px' }}><Search size={16} /><input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="ابحث باسم الموقع أو المنطقة" /></label>
              <div className="ex-list">
                {!q.data && <Skeleton h={300} />}
                {regions.map((g) => (
                  <div key={g} style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                    <h6 className="muted" style={{ margin: '4px 2px 0', fontSize: 11.5 }}>{g}</h6>
                    {shown.filter((c) => c.governorate === g).map((c) => { const o = pct(c.persons, c.capacity); return (
                      <button key={c.id} onClick={() => select(c.id)} className="ex-item">
                        <i style={{ background: occColor(c.persons, c.capacity) }} />
                        <div style={{ flex: 1, minWidth: 0 }}><b>{c.name}</b><span>{c.region} · {N(c.persons)} فرد</span></div>
                        <Pill tone={occTone(o)}>{o}%</Pill>
                      </button>
                    ); })}
                  </div>
                ))}
                {q.data && !shown.length && <div className="empty">لا يوجد موقع بهذا الاسم.</div>}
              </div>
            </>
          )}
        </aside>

        <div className="ex-map">
          {q.data ? (
            <BaseMap height="100%">
              <CampMarkers camps={shown} selected={selected} onSelect={select} />
              <FitTo bounds={shown.flatMap((c) => ringOf(c.boundary))} />
              <LocateMe zoom={15} />
            </BaseMap>
          ) : <Skeleton h={400} />}
          <div className="map-overlay" style={{ bottom: 22, left: 10, padding: '8px 12px', fontSize: 12 }}>
            {[['#2BD199', 'ضمن السعة'], ['#E8930C', 'فوق 90%'], ['#E0344F', 'تجاوز السعة']].map(([c, l]) => <span key={l} style={{ display: 'inline-flex', alignItems: 'center', gap: 6, marginInlineEnd: 10 }}><i style={{ width: 9, height: 9, borderRadius: '50%', background: c }} />{l}</span>)}
          </div>
        </div>
      </div>
    </div>
  );
}

/** Each camp as a circle sized by its population; the real outline appears once zoomed in. */
function CampMarkers({ camps, selected, onSelect }: { camps: PubCamp[]; selected: number | null; onSelect: (id: number) => void }) {
  const map = useMap();
  const [zoom, setZoom] = useState(map.getZoom());
  useEffect(() => { const f = () => setZoom(map.getZoom()); map.on('zoomend', f); return () => { map.off('zoomend', f); }; }, [map]);
  useEffect(() => {
    const c = camps.find((x) => x.id === selected);
    if (c) map.flyToBounds(L.latLngBounds(ringOf(c.boundary)), { padding: [60, 60], maxZoom: 17, duration: 1 });
  }, [selected, camps, map]);
  return (
    <>
      {camps.map((c) => {
        const col = occColor(c.persons, c.capacity), on = c.id === selected;
        return zoom >= 15 ? (
          <GeoJSON key={`b${c.id}${on}`} data={{ type: 'Feature', properties: {}, geometry: c.boundary } as GeoJSON.Feature} style={{ color: col, weight: on ? 3 : 2, fillColor: col, fillOpacity: on ? 0.25 : 0.12 }} eventHandlers={{ click: () => onSelect(c.id) }}>
            <Tooltip direction="center" className="camp-label" permanent>{c.name}</Tooltip>
          </GeoJSON>
        ) : (
          <CircleMarker key={c.id} center={[c.latitude, c.longitude]} radius={(on ? 4 : 0) + 7 + Math.sqrt(c.persons) / 8} pathOptions={{ color: on ? '#ffffff' : col, weight: on ? 4 : 2, fillColor: col, fillOpacity: 0.75 }} eventHandlers={{ click: () => onSelect(c.id) }}>
            <Tooltip direction="top" offset={[0, -10]} className="camp-label" permanent={zoom >= 13 || on}>{c.name}</Tooltip>
          </CircleMarker>
        );
      })}
    </>
  );
}

function CampPanel({ id, onBack }: { id: number; onBack: () => void }) {
  const q = useQuery({ queryKey: ['public', 'camp', id], queryFn: () => get<Detail>(`/public/camps/${id}`) });
  const d = q.data;
  if (q.isError) return <div className="empty">تعذّر تحميل هذا الموقع. <button className="link" onClick={onBack} style={{ border: 0, background: 'none', cursor: 'pointer' }}>العودة للقائمة</button></div>;
  if (!d) return <Skeleton h={420} />;
  const p = d.population, h = d.households, c = d.camp, o = pct(p.persons, c.capacity);
  const sqm = c.areaSqm / Math.max(1, p.persons), tap = p.persons / c.waterPoints, lat = p.persons / c.latrines;
  const totalAid = d.aid30.reduce((a, x) => a + x.count, 0);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }} aria-live="polite">
      <button onClick={onBack} className="link" style={{ border: 0, background: 'none', cursor: 'pointer', display: 'inline-flex', alignItems: 'center', gap: 6, padding: 0, alignSelf: 'flex-start' }}><ArrowRight size={15} />كل المواقع</button>
      <div style={{ borderRadius: 16, padding: 14, color: '#fff', background: 'radial-gradient(70% 160% at 0% 0%, rgb(43 209 153 / .4), transparent 60%), linear-gradient(135deg, var(--h1), var(--h2))' }}>
        <span className="tag" style={{ fontSize: 11 }}>{CAMP_TYPE_LABEL[c.type]}</span>
        <h2 className="font-display" style={{ margin: '6px 0 0', fontSize: 19 }}>{c.name}</h2>
        <div style={{ fontSize: 12, opacity: 0.8 }}>{c.region}، {c.governorate}</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 6, marginTop: 12 }}>
          {[[N(p.persons), 'فرد'], [N(p.households), 'أسرة'], [`${o}%`, 'إشغال']].map(([v, l]) => <div key={l} style={{ background: 'rgb(255 255 255 / .1)', borderRadius: 10, padding: '6px 8px' }}><b className="font-display num" style={{ fontSize: 17, display: 'block' }}>{v}</b><small style={{ opacity: 0.75, fontSize: 11 }}>{l}</small></div>)}
        </div>
      </div>
      <div><div className="muted" style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, marginBottom: 4 }}><span>{N(p.persons)} من سعة {N(c.capacity)}</span><span>{p.persons > c.capacity ? `فوق السعة بـ ${N(p.persons - c.capacity)}` : `متاح ${N(c.capacity - p.persons)}`}</span></div><Progress value={o} tone={occTone(o)} /></div>

      <Section title="السكان">
        <div style={{ display: 'flex', height: 10, borderRadius: 8, overflow: 'hidden' }}><span style={{ width: `${pct(p.males, p.persons)}%`, background: 'var(--sky)' }} /><span style={{ flex: 1, background: 'var(--rose)' }} /></div>
        <div className="legend" style={{ justifyContent: 'space-between', fontSize: 12 }}><span><i style={{ background: 'var(--sky)' }} />ذكور {N(p.males)}</span><span><i style={{ background: 'var(--rose)' }} />إناث {N(p.females)}</span></div>
        <Grid items={[[PersonStanding, 'sky', 'أطفال دون 18', p.children], [Baby, 'teal', 'دون 5 سنوات', p.under5], [Baby, 'pri', 'رضّع دون سنتين', p.infants], [Users, 'violet', 'كبار سن 60+', p.elderly]]} />
      </Section>
      <Section title="فئات تحتاج رعاية خاصة">
        <Grid items={[[Accessibility, 'violet', 'أشخاص بإعاقة', p.disability], [HeartPulse, 'rose', 'أمراض مزمنة', p.chronic], [Baby, 'amber', 'نساء حوامل', p.pregnant], [Users, 'sky', 'أيتام', p.orphan]]} />
      </Section>
      <Section title="أوضاع الأسر">
        <Grid items={[[Users, 'violet', 'تعيلها نساء', h.femaleHeaded], [CircleAlert, 'amber', 'بلا مصدر دخل', h.noIncome]]} />
        <div style={{ display: 'flex', height: 10, borderRadius: 8, overflow: 'hidden' }}>{([['rose', h.critical], ['amber', h.high], ['sky', h.medium], ['pri', h.low]] as const).map(([k, v]) => <span key={k} style={{ width: `${pct(v, p.households)}%`, background: `var(--${k})` }} />)}</div>
        <div className="legend" style={{ fontSize: 12, gap: 10 }}><span><i style={{ background: 'var(--rose)' }} />حرجة {N(h.critical)}</span><span><i style={{ background: 'var(--amber)' }} />عالية {N(h.high)}</span><span><i style={{ background: 'var(--sky)' }} />متوسطة {N(h.medium)}</span><span><i style={{ background: 'var(--pri)' }} />منخفضة {N(h.low)}</span></div>
      </Section>
      <Section title="المساعدات خلال آخر 30 يومًا">
        {totalAid ? (
          <>
            <div style={{ display: 'flex', height: 10, borderRadius: 8, overflow: 'hidden' }}>{d.aid30.map((a) => <span key={a.aidType} style={{ width: `${pct(a.count, totalAid)}%`, background: AID_COLOR[a.aidType] }} />)}</div>
            <div className="legend" style={{ fontSize: 12, gap: 10 }}>{d.aid30.map((a) => <span key={a.aidType}><i style={{ background: AID_COLOR[a.aidType] }} />{AID_LABEL[a.aidType]} {N(a.count)}</span>)}</div>
          </>
        ) : <span className="muted" style={{ fontSize: 12.5 }}>لم تُسجَّل مساعدات خلال هذه الفترة.</span>}
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 10, borderRadius: 12, background: 'var(--rose-soft)', color: 'var(--rose)', fontSize: 12.5 }}>
          <CircleAlert size={16} style={{ flex: 'none' }} /><span><b className="num">{N(h.withoutAid30)}</b> أسرة ({pct(h.withoutAid30, p.households)}%) لم تصلها مساعدة منذ 30 يومًا</span>
        </div>
      </Section>
      <Section title="الخدمات ومعايير اسفير">
        {([[Tent, 'م² لكل فرد', sqm.toFixed(1), sqm >= SPHERE.sqmPerPerson, `الحد الأدنى ${SPHERE.sqmPerPerson}`], [Droplets, 'فرد لكل حنفية', Math.round(tap), tap <= SPHERE.personsPerTap, `الحد الأقصى ${SPHERE.personsPerTap}`], [Building2, 'فرد لكل مرحاض', Math.round(lat), lat <= SPHERE.personsPerLatrine, `الحد الأقصى ${SPHERE.personsPerLatrine}`]] as const).map(([I, l, v, ok, note]) => (
          <div key={l} style={{ display: 'flex', gap: 8, alignItems: 'center', fontSize: 12.5 }}>
            <Ico Icon={I} tone={ok ? 'pri' : 'rose'} size={15} small /><span style={{ flex: 1 }}><b className="num">{v}</b> {l}<small className="muted" style={{ display: 'block', fontSize: 11 }}>{note}</small></span><Pill tone={ok ? 'pri' : 'rose'}>{ok ? 'ضمن المعيار' : 'دون المعيار'}</Pill>
          </div>
        ))}
      </Section>
      <div style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 10, borderRadius: 12, background: 'var(--surface-2)', fontSize: 12.5 }}>
        <Ico Icon={FolderKanban} tone="sky" size={15} small /><span>{d.activeProjects ? `${d.activeProjects} مشاريع إغاثة جارية في هذا الموقع` : 'لا مشاريع جارية الآن في هذا الموقع'}</span>
      </div>
      <Link to="/login" className="btn pri" style={{ justifyContent: 'center' }}><HandHeart size={15} />تريدون دعم هذا الموقع؟</Link>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return <section style={{ display: 'flex', flexDirection: 'column', gap: 7 }}><h3 className="font-display" style={{ margin: 0, fontSize: 13.5, fontWeight: 600 }}>{title}</h3>{children}</section>;
}

function Grid({ items }: { items: (readonly [typeof Users, Tone, string, number])[] }) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 6 }}>
      {items.map(([I, tone, l, v]) => (
        <div key={l} style={{ display: 'flex', gap: 8, alignItems: 'center', padding: 8, borderRadius: 10, background: 'var(--surface-2)' }}>
          <Ico Icon={I} tone={tone} size={15} small /><div><span className="muted" style={{ fontSize: 11, display: 'block' }}>{l}</span><b className="num font-display" style={{ fontSize: 15 }}>{N(v)}</b></div>
        </div>
      ))}
    </div>
  );
}
