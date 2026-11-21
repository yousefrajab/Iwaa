import { useQuery } from '@tanstack/react-query';
import { Crosshair, Flame, Layers, MapPin, Radio, Tent } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { BaseMap, CampAreas, FitTo, FollowLive, HouseholdDots, LivePings, LocateMe, ringOf, VulnerabilityHeat, type MapCamp } from '../components/maps';
import { Avatar, ErrorBox, Pill, Skeleton } from '../components/ui';
import { get, N, pct, timeAr } from '../lib/api';
import { useLiveConnected, useLiveDeliveries } from '../lib/live';

type MapData = {
  camps: (MapCamp & { type: string; color: string })[];
  households: [number, number, number, number][];
  deliveries: { id: number; campId: number; campName: string; householdId: number; householdCode: string; headName: string; projectName: string; latitude: number; longitude: number; at: string }[];
};

/** The operations map: real aerial imagery, camp boundaries, every household, a vulnerability heat map and live deliveries. */
export function LiveMapPage() {
  const nav = useNavigate();
  const live = useLiveDeliveries();
  const connected = useLiveConnected();
  const [layer, setLayer] = useState<'camps' | 'households' | 'heat'>('households');
  const [follow, setFollow] = useState(false);
  const q = useQuery({ queryKey: ['map'], queryFn: () => get<MapData>('/map'), staleTime: 60_000 });
  const bounds = useMemo(() => q.data?.camps.flatMap((c) => ringOf(c.boundary)) ?? [], [q.data]);
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const pings = [...live, ...(d?.deliveries ?? []).map((x) => ({ ...x, type: 'delivery' as const }))];
  const persons = d?.camps.reduce((a, c) => a + c.persons, 0) ?? 0, cap = d?.camps.reduce((a, c) => a + c.capacity, 0) ?? 0;
  const critical = d?.households.filter((h) => h[3] >= 70).length ?? 0;

  return (
    <>
      <div className="chips" style={{ gap: 8, margin: '-8px 0 -10px' }}>
        <h1 className="font-display" style={{ margin: 0, fontSize: 20, marginInlineEnd: 8 }}>الخريطة الحيّة</h1>
        <Pill tone="pri"><span className={`pulse${connected ? '' : ' off'}`} />{connected ? 'البث الحيّ متصل' : 'جارٍ الاتصال بالبث'}</Pill>
        {d && (
          <>
            <Pill tone="teal"><Tent size={13} />{d.camps.length} موقع · إشغال {pct(persons, cap)}%</Pill>
            <Pill tone="sky"><MapPin size={13} />{N(d.households.length)} أسرة</Pill>
            <Pill tone="rose"><Flame size={13} />{N(critical)} أسرة حرجة</Pill>
            <Pill tone="violet"><Radio size={13} />{N(d.deliveries.length + live.length)} تسليم خلال 24 ساعة</Pill>
          </>
        )}
      </div>

      {!d ? <Skeleton h={640} /> : (
        <div style={{ position: 'relative' }}>
          <BaseMap height="calc(100vh - 150px)">
            <CampAreas camps={d.camps} labels={layer !== 'households'} />
            {layer === 'households' && <HouseholdDots points={d.households} onOpen={(id) => nav(`/households/${id}`)} />}
            {layer === 'heat' && <VulnerabilityHeat points={d.households} />}
            <LivePings events={pings} max={40} />
            <FollowLive event={live[0]} follow={follow} />
            <FitTo bounds={bounds} />
            <LocateMe />
          </BaseMap>

          <div className="map-overlay" style={{ top: 12, left: 56, display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div className="seg" role="tablist" aria-label="طبقة العرض">
              <button className={layer === 'camps' ? 'on' : ''} onClick={() => setLayer('camps')}><Tent size={15} />المواقع</button>
              <button className={layer === 'households' ? 'on' : ''} onClick={() => setLayer('households')}><MapPin size={15} />الأسر</button>
              <button className={layer === 'heat' ? 'on' : ''} onClick={() => setLayer('heat')}><Flame size={15} />الهشاشة</button>
            </div>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer' }}><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /><Crosshair size={15} />تتبّع آخر تسليم على الخريطة</label>
          </div>

          <div className="map-overlay" style={{ bottom: 24, left: 12, minWidth: 190 }}>
            <b style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 8 }}><Layers size={15} />دليل الألوان</b>
            {layer === 'heat' ? (
              <div><div style={{ height: 8, width: 170, borderRadius: 8, background: 'linear-gradient(to left,#E0344F,#F97316,#F6B144,#2BD199,#1683D8)' }} /><div className="muted" style={{ display: 'flex', justifyContent: 'space-between', marginTop: 4 }}><span>أشد هشاشة</span><span>أقل</span></div></div>
            ) : layer === 'households' ? (
              <div style={{ display: 'grid', gap: 5 }}>{[['#E0344F', 'حرجة 70+'], ['#E8930C', 'عالية 50–69'], ['#1683D8', 'متوسطة 30–49'], ['#0E9F75', 'منخفضة']].map(([c, t]) => <span key={t} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><i style={{ width: 10, height: 10, borderRadius: '50%', background: c }} />{t}</span>)}</div>
            ) : (
              <div style={{ display: 'grid', gap: 5 }}>{[['#2BD199', 'إشغال طبيعي'], ['#E8930C', 'فوق 90%'], ['#E0344F', 'تجاوز السعة']].map(([c, t]) => <span key={t} style={{ display: 'flex', gap: 8, alignItems: 'center' }}><i style={{ width: 14, height: 10, borderRadius: 3, border: `2px solid ${c}`, background: `${c}33` }} />{t}</span>)}</div>
            )}
            <span style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 8 }}><span className="pulse" />تسليم مباشر</span>
          </div>

          <div className="map-overlay" style={{ top: 12, right: 56, width: 300, maxHeight: 'calc(100% - 24px)', overflow: 'auto' }} dir="rtl">
            <b style={{ display: 'flex', gap: 6, alignItems: 'center', marginBottom: 10 }}><Radio size={15} />البث المباشر <Pill tone="pri">{live.length}</Pill></b>
            <div className="feed">
              {pings.slice(0, 12).map((e, i) => (
                <Link key={`${e.id}`} to={`/households/${e.householdId}`} className={i < live.length ? 'new' : ''} style={{ padding: '8px 10px' }}>
                  <Avatar name={e.headName} />
                  <div style={{ minWidth: 0, flex: 1, lineHeight: 1.35 }}><b style={{ display: 'block', fontSize: 12.5 }}>{e.headName}</b><small className="muted" style={{ fontSize: 11 }}>{e.campName} · {e.projectName}</small></div>
                  <small className="muted num">{timeAr(e.at)}</small>
                </Link>
              ))}
              {!pings.length && <span className="muted">بانتظار أول عملية تسليم…</span>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
