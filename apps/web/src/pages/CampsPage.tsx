import { CAMP_TYPE_LABEL, can, type CampType } from '@iwaa/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { CircleAlert, Map as MapIcon, Plus, Tent, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { CampDialog } from '../components/camp-dialog';
import { useSession } from '../lib/session';
import { BaseMap, CampAreas, FitTo, ringOf } from '../components/maps';
import { ErrorBox, Glass, GlassKpi, Hero, occTone, Pill, Progress, Skeleton } from '../components/ui';
import { get, N, pct } from '../lib/api';

export type Camp = {
  id: number; name: string; type: CampType; org: { id: number; name: string; color: string }; region: string; governorate: string; capacity: number; areaSqm: number;
  waterPoints: number; latrines: number; latitude: number; longitude: number; boundary: GeoJSON.Polygon; managerName: string;
  households: number; persons: number; critical: number; pending: number; deliveredMonth: number;
};

export function CampsPage() {
  const q = useQuery({ queryKey: ['camps'], queryFn: () => get<{ camps: Camp[] }>('/camps') });
  const [filter, setFilter] = useState<'ALL' | CampType | 'CROWDED'>('ALL');
  const { user } = useSession();
  const qc = useQueryClient();
  const nav = useNavigate();
  const [adding, setAdding] = useState(false);
  const all = q.data?.camps ?? [];
  const shown = useMemo(() => all.filter((c) => filter === 'ALL' || (filter === 'CROWDED' ? c.persons / c.capacity >= 0.9 : c.type === filter)), [all, filter]);
  if (q.isError) return <ErrorBox error={q.error} />;
  const persons = all.reduce((a, c) => a + c.persons, 0), cap = all.reduce((a, c) => a + c.capacity, 0);
  const count = (f: typeof filter) => all.filter((c) => f === 'ALL' || (f === 'CROWDED' ? c.persons / c.capacity >= 0.9 : c.type === f)).length;

  return (
    <>
      <Hero title="المخيمات ومراكز الإيواء" sub="كل موقع بحدوده على صور الأقمار الصناعية، مع السعة والإشغال ومعايير اسفير الإنسانية محسوبة من بياناته."
        actions={can(user?.role, 'camps.manage') ? <button className="hbtn pri" onClick={() => setAdding(true)}><Plus size={17} />إضافة مخيم</button> : undefined}>
        {q.data && (
          <Glass>
            <GlassKpi label="المواقع" Icon={Tent} value={all.length} note={`${new Set(all.map((c) => c.governorate)).size} محافظات`} />
            <GlassKpi label="السعة الكلية" Icon={Users} value={N(cap)} note="فرد" />
            <GlassKpi label="المقيمون الآن" Icon={Users} value={N(persons)} note={`${pct(persons, cap)}% إشغال`} />
            <GlassKpi label="مواقع مكتظة" Icon={CircleAlert} value={count('CROWDED')} note="إشغال 90% فأكثر" tone="dn" />
          </Glass>
        )}
      </Hero>
      {adding && <CampDialog onClose={() => setAdding(false)} onSaved={(id) => { void qc.invalidateQueries({ queryKey: ['camps'] }); nav(`/camps/${id}/map`); }} />}
      {q.data && all.length === 0 ? (
        <section className="card"><div className="cb" style={{ textAlign: 'center', padding: '48px 16px' }}>
          <Tent size={36} style={{ opacity: 0.5 }} /><h2 className="font-display" style={{ margin: '12px 0 6px' }}>لا توجد مخيمات بعد</h2>
          <p className="muted" style={{ margin: '0 0 16px' }}>{can(user?.role, 'camps.manage') ? 'ابدأ بإضافة أول مخيم، ثم ارسم حدوده على الخريطة وأضف مستخدميه.' : 'لم يُضَف أي مخيم ضمن صلاحياتك بعد.'}</p>
          {can(user?.role, 'camps.manage') && <button className="btn pri" onClick={() => setAdding(true)}><Plus size={16} />إضافة أول مخيم</button>}
        </div></section>
      ) : !q.data ? <Skeleton h={500} /> : (
        <>
          <div className="chips">
            {(['ALL', 'TENT_CAMP', 'SCHOOL', 'SHELTER_CENTER', 'CROWDED'] as const).map((f) => (
              <button key={f} className={`chipbtn${filter === f ? ' on' : ''}`} onClick={() => setFilter(f)}>{f === 'ALL' ? 'الكل' : f === 'CROWDED' ? 'مكتظة' : CAMP_TYPE_LABEL[f]} <em>{count(f)}</em></button>
            ))}
          </div>
          <section className="card" style={{ overflow: 'hidden' }}>
            <header><span className="ico sm sky"><MapIcon size={18} /></span><h2>المواقع على الخريطة<span className="hint">اضغط على أي موقع لفتحه</span></h2></header>
            <div className="cb"><BaseMap height={380}><CampAreas camps={shown} /><FitTo bounds={shown.flatMap((c) => ringOf(c.boundary))} /></BaseMap></div>
          </section>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(310px,1fr))', gap: 18 }}>
            {shown.map((c) => { const o = pct(c.persons, c.capacity); return (
              <Link key={c.id} to={`/camps/${c.id}`} className="card" style={{ overflow: 'hidden', transition: 'transform .18s, box-shadow .18s' }}
                onMouseEnter={(e) => { e.currentTarget.style.transform = 'translateY(-3px)'; e.currentTarget.style.boxShadow = 'var(--shadow)'; }} onMouseLeave={(e) => { e.currentTarget.style.transform = ''; e.currentTarget.style.boxShadow = ''; }}>
                <img alt="" loading="lazy" src={tileUrl(c.latitude, c.longitude)} style={{ height: 120, width: '100%', objectFit: 'cover', display: 'block', filter: 'saturate(1.1)' }} />
                <div style={{ padding: '14px 16px 16px', display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, alignItems: 'flex-start' }}>
                    <div><h3 className="font-display" style={{ margin: 0, fontSize: 17, fontWeight: 600 }}>{c.name}</h3><div className="muted" style={{ fontSize: 12.5 }}>{CAMP_TYPE_LABEL[c.type]} · {c.region}</div></div>
                    <Pill tone={occTone(o)}>{o}%</Pill>
                  </div>
                  <div><div className="muted" style={{ fontSize: 12.5, display: 'flex', justifyContent: 'space-between', marginBottom: 6 }}><span>{N(c.persons)} من {N(c.capacity)} فرد</span><span>{c.persons > c.capacity ? `فوق السعة بـ ${N(c.persons - c.capacity)}` : `متاح ${N(c.capacity - c.persons)}`}</span></div><Progress value={o} tone={occTone(o)} /></div>
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,1fr)', gap: 8, paddingTop: 12, borderTop: '1px solid var(--line)' }}>
                    {[[N(c.households), 'أسرة'], [(c.areaSqm / Math.max(1, c.persons)).toFixed(1), 'م² للفرد'], [N(c.critical), 'حرجة']].map(([v, l], i) => <div key={i}><b className="font-display num" style={{ fontSize: 18, color: i === 2 ? 'var(--rose)' : undefined }}>{v}</b><div className="muted" style={{ fontSize: 11.5 }}>{l}</div></div>)}
                  </div>
                </div>
              </Link>
            ); })}
          </div>
        </>
      )}
    </>
  );
}

/** The aerial photo tile that contains the camp (zoom 17), used as the card cover. */
export function tileUrl(lat: number, lng: number, z = 17) {
  const n = 2 ** z;
  const x = Math.floor(((lng + 180) / 360) * n);
  const r = (lat * Math.PI) / 180;
  const y = Math.floor(((1 - Math.log(Math.tan(r) + 1 / Math.cos(r)) / Math.PI) / 2) * n);
  return `https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/${z}/${y}/${x}`;
}
