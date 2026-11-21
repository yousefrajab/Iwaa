import { AID_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { Activity, BadgeCheck, Building2, ChartSpline, CircleAlert, FolderKanban, HeartHandshake, Map as MapIcon, Radio, Tent, Truck, Users } from 'lucide-react';
import { Link, Navigate, useNavigate } from 'react-router';
import { AreaChart, Donut, monthName } from '../components/charts';
import { BaseMap, CampAreas, FitTo, LivePings, ringOf, type MapCamp } from '../components/maps';
import { Avatar, Card, ErrorBox, Glass, GlassKpi, Hero, Ico, occTone, Pill, Progress, Skeleton, StagePill, Tile, type Tone } from '../components/ui';
import { ago, dateAr, get, N, pct, timeAr } from '../lib/api';
import { useLiveDeliveries } from '../lib/live';
import { useSession } from '../lib/session';

type Dash = {
  kpis: { persons: number; households: number; capacity: number; critical: number; pending: number; deliveredMonth: number; deliveredLastMonth: number; overCapacity: number; activeProjects: number };
  monthly: { month: string; count: number }[];
  byType: { aidType: AidType; count: number }[];
  alerts: { tone: Tone; icon: string; title: string; text: string; to: string }[];
  camps: { id: number; name: string; type: string; org: string; region: string; capacity: number; households: number; persons: number; critical: number; deliveredMonth: number }[];
  orgs: { id: number; name: string; short: string; color: string; camps: number; capacity: number; households: number; persons: number; deliveredMonth: number; activeProjects: number }[];
  projects: { id: number; name: string; stage: ProjectStage; org: string; donor: string; target: number; unit: string; endsAt: string; delivered: number; nominated: number; accepted: number }[];
  recent: { id: number; at: string; method: string; household: { id: number; code: string; headName: string }; camp: string; project: string }[];
};
const TYPE_COLOR: Record<AidType, string> = { FOOD: 'var(--pri)', SHELTER: 'var(--sky)', WATER: 'var(--teal)', HYGIENE: 'var(--violet)', BABY: 'var(--rose)', CLOTHES: 'var(--amber)', CASH: '#B5469B' };
const ALERT_ICON = { tent: Tent, users: Users, project: FolderKanban, check: BadgeCheck } as const;

export function DashboardPage() {
  const { user } = useSession();
  const nav = useNavigate();
  const live = useLiveDeliveries();
  const q = useQuery({ queryKey: ['dashboard'], queryFn: () => get<Dash>('/dashboard'), enabled: !!user && !user.camp });
  const map = useQuery({ queryKey: ['map'], queryFn: () => get<{ camps: MapCamp[] }>('/map'), enabled: !!user && !user.camp, staleTime: 60_000 });
  if (user?.camp) return <Navigate to={user.role === 'FIELD_AGENT' ? '/distribute' : `/camps/${user.camp.id}`} replace />;
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const isPlatform = user?.role === 'PLATFORM_ADMIN';
  const hour = new Date().getHours();

  return (
    <>
      <Hero
        title={`${hour < 12 ? 'صباح الخير' : 'مساء الخير'}، ${user?.name}`}
        sub={`${isPlatform ? 'صورة حيّة لكل المؤسسات ومواقع الإيواء على المنصة' : `لوحة ${user?.org?.name}`} · ${new Date().toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}`}
        actions={<><span className="tag"><span className="pulse" />{live.length ? `${live.length} تسليم مباشر الآن` : 'البث الحيّ يعمل'}</span><Link className="hbtn" to="/map"><MapIcon size={17} />الخريطة الحيّة</Link><Link className="hbtn pri" to="/distribute"><Truck size={17} />تسليم ميداني</Link></>}
      >
        {d ? (
          <Glass>
            <GlassKpi label="الأفراد في الإيواء" Icon={Users} value={N(d.kpis.persons)} note={`في ${N(d.kpis.households)} أسرة`} spark={d.monthly.map((_m, i) => d.kpis.persons * (0.86 + i * 0.012))} />
            <GlassKpi label="نسبة الإشغال" Icon={Tent} value={`${pct(d.kpis.persons, d.kpis.capacity)}%`} note={d.kpis.overCapacity ? `${d.kpis.overCapacity} موقع تجاوز السعة` : 'كل المواقع ضمن السعة'} tone={d.kpis.overCapacity ? 'dn' : 'up'} />
            <GlassKpi label="تسليمات هذا الشهر" Icon={Truck} value={N(d.kpis.deliveredMonth + live.length)} note={`الشهر الماضي ${N(d.kpis.deliveredLastMonth)}`} tone="up" spark={d.monthly.slice(-8).map((m) => m.count)} />
            <GlassKpi label="أسر في وضع حرج" Icon={CircleAlert} value={N(d.kpis.critical)} note={`${pct(d.kpis.critical, d.kpis.households)}% من الأسر · هشاشة 70+`} tone="dn" />
          </Glass>
        ) : <Glass>{[0, 1, 2, 3].map((i) => <div key={i} className="gk" style={{ height: 118 }} />)}</Glass>}
      </Hero>

      {!d ? <Skeleton h={420} /> : (
        <>
          <div className="tiles">
            {isPlatform ? <Tile label="المؤسسات العاملة" value={d.orgs.length} Icon={Building2} tone="violet" note="جميعها نشطة" noteTone="pri" /> : <Tile label="الأسر المسجّلة" value={N(d.kpis.households)} Icon={Users} tone="violet" note={`${N(d.kpis.persons)} فرد`} />}
            <Tile label="مواقع الإيواء" value={d.camps.length} Icon={Tent} tone="teal" note={`سعة ${N(d.kpis.capacity)} فرد`} />
            <Tile label="مشاريع نشطة" value={d.kpis.activeProjects} Icon={FolderKanban} tone="sky" note={`${d.projects.filter((p) => p.stage === 'DELIVERY').length} في مرحلة التسليم`} noteTone="sky" />
            <Tile label="بانتظار التحقق" value={N(d.kpis.pending)} Icon={BadgeCheck} tone="amber" note="مطابقة مع السجل المدني" noteTone="amber" />
            <Tile label="تغطية هذا الشهر" value={`${pct(d.kpis.deliveredMonth, d.kpis.households)}%`} Icon={HeartHandshake} tone="rose" note="من الأسر استلمت مساعدة" />
          </div>

          <div className="grid g-21">
            <Card title="حركة المساعدات" hint="آخر 12 شهرًا · وحدات مسلّمة بإثبات استلام" Icon={ChartSpline}>
              <AreaChart points={d.monthly.map((m) => ({ label: monthName(m.month), value: m.count }))} />
            </Card>
            <Card title="المساعدات حسب النوع" hint="آخر 90 يومًا" Icon={HeartHandshake} tone="amber">
              <Donut segments={d.byType.map((t) => ({ label: AID_LABEL[t.aidType], value: t.count, color: TYPE_COLOR[t.aidType] }))} center={N(d.byType.reduce((a, t) => a + t.count, 0))} sub="وحدة مسلّمة" />
            </Card>
          </div>

          <div className="grid g-21">
            <Card title="مواقع الإيواء على الأرض" hint="صور أقمار صناعية · حدود كل موقع ملوّنة حسب الإشغال" Icon={MapIcon} tone="sky" right={<Link className="link" to="/map">افتح الخريطة الحيّة ←</Link>}>
              {map.data ? (
                <BaseMap height={440}>
                  <CampAreas camps={map.data.camps} />
                  <LivePings events={live} />
                  <FitTo bounds={map.data.camps.flatMap((c) => ringOf(c.boundary))} />
                </BaseMap>
              ) : <Skeleton h={440} />}
            </Card>
            <Card title="تحتاج انتباهك" Icon={CircleAlert} tone="rose" right={<Pill tone="rose">{d.alerts.length}</Pill>}>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                {d.alerts.map((a, i) => { const I = ALERT_ICON[a.icon as keyof typeof ALERT_ICON] ?? CircleAlert; return (
                  <Link key={i} to={a.to} className="alert"><Ico Icon={I} tone={a.tone} size={18} small /><div style={{ flex: 1, minWidth: 0 }}><b>{a.title}</b><span>{a.text}</span></div><span className="link">←</span></Link>
                ); })}
                {!d.alerts.length && <div className="empty">لا شيء يحتاج تدخلك الآن.</div>}
              </div>
            </Card>
          </div>

          <div className="grid g-12">
            <Card title="آخر عمليات التسليم" hint="تتحدث لحظيًا" Icon={Radio} tone="teal">
              <div className="feed">
                {live.slice(0, 5).map((e) => <Link key={`l${e.id}`} to={`/households/${e.householdId}`} className="new"><Avatar name={e.headName} /><div style={{ minWidth: 0, flex: 1 }}><b style={{ display: 'block' }}>{e.headName}</b><small className="muted">{e.campName} · {e.projectName}</small></div><Pill tone="pri">مباشر</Pill></Link>)}
                {d.recent.slice(0, Math.max(0, 7 - Math.min(5, live.length))).map((r) => <Link key={r.id} to={`/households/${r.household.id}`}><Avatar name={r.household.headName} /><div style={{ minWidth: 0, flex: 1 }}><b style={{ display: 'block' }}>{r.household.headName}</b><small className="muted">{r.camp} · {r.project}</small></div><small className="muted num">{timeAr(r.at)}</small></Link>)}
              </div>
            </Card>
            <Card title="الأعلى إشغالًا" Icon={Activity} tone="violet" right={<Link className="link" to="/camps">كل المواقع</Link>} flush>
              <div className="scroll"><table><thead><tr><th>الموقع</th><th>الأسر</th><th>الأفراد / السعة</th><th>الإشغال</th><th>حرجة</th><th>تسليمات الشهر</th></tr></thead><tbody>
                {[...d.camps].sort((a, b) => b.persons / b.capacity - a.persons / a.capacity).slice(0, 7).map((c) => { const o = pct(c.persons, c.capacity); return (
                  <tr key={c.id} className="click" onClick={() => nav(`/camps/${c.id}`)}><td><div className="who"><Ico Icon={Tent} tone={occTone(o)} size={16} small /><div><b>{c.name}</b><small>{c.region} · {c.org}</small></div></div></td><td>{N(c.households)}</td><td>{N(c.persons)} / {N(c.capacity)}</td><td style={{ minWidth: 150 }}><Progress value={o} tone={occTone(o)} /></td><td><Pill tone="rose">{N(c.critical)}</Pill></td><td>{N(c.deliveredMonth)}</td></tr>
                ); })}
              </tbody></table></div>
            </Card>
          </div>

          {isPlatform && (
            <Card title="المؤسسات على المنصة" Icon={Building2} tone="violet" flush>
              <div className="scroll"><table><thead><tr><th>المؤسسة</th><th>المواقع</th><th>الأسر</th><th>الأفراد</th><th>الإشغال</th><th>مشاريع نشطة</th><th>تغطية الشهر</th></tr></thead><tbody>
                {d.orgs.map((o) => <tr key={o.id}><td><div className="who"><Avatar name={o.name} color={o.color} /><b>{o.name}</b></div></td><td>{o.camps}</td><td>{N(o.households)}</td><td>{N(o.persons)}</td><td style={{ minWidth: 150 }}><Progress value={pct(o.persons, o.capacity)} tone={occTone(pct(o.persons, o.capacity))} /></td><td><Pill tone="sky">{o.activeProjects}</Pill></td><td style={{ minWidth: 150 }}><Progress value={pct(o.deliveredMonth, o.households)} /></td></tr>)}
              </tbody></table></div>
            </Card>
          )}

          <Card title="مشاريع جارية" Icon={FolderKanban} tone="sky" right={<Link className="link" to="/projects">كل المشاريع</Link>} flush>
            <div className="scroll"><table><thead><tr><th>المشروع</th>{isPlatform && <th>المؤسسة</th>}<th>المرحلة</th><th>المستهدف</th><th>التقدم</th><th>آخر موعد</th></tr></thead><tbody>
              {d.projects.map((p) => { const [v, t, l] = p.stage === 'DELIVERY' ? [p.delivered, p.accepted || p.target, 'سُلّم'] : ['NOMINATION', 'REVIEW'].includes(p.stage) ? [p.nominated, p.target, 'رُشّح'] : [0, p.target, 'لم يبدأ']; return (
                <tr key={p.id} className="click" onClick={() => nav(`/projects/${p.id}`)}><td><div className="who"><Ico Icon={FolderKanban} tone="sky" size={16} small /><div><b>{p.name}</b><small>{p.donor}</small></div></div></td>{isPlatform && <td>{p.org}</td>}<td><StagePill stage={p.stage} /></td><td>{N(p.target)} {p.unit}</td><td style={{ minWidth: 170 }}><Progress value={pct(v, t)} /><small className="muted">{l} {N(v)} من {N(t)}</small></td><td className="num">{dateAr(p.endsAt)}</td></tr>
              ); })}
            </tbody></table></div>
          </Card>
          <p className="muted" style={{ fontSize: 12, textAlign: 'center', margin: 0 }}>بيانات تجريبية · آخر تحديث {ago(new Date())}</p>
        </>
      )}
    </>
  );
}
