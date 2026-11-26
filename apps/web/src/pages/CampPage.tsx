import { CAMP_TYPE_LABEL, SPHERE, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarDays, Camera, Layers, UserCog, Package, Printer, ScanLine, Wallet, Accessibility, Baby, BadgeCheck, CircleAlert, Droplets, FolderKanban, HeartPulse, Map as MapIcon, Phone, ShieldCheck, Tent, Users } from 'lucide-react';
import { can } from '@iwaa/shared';
import { Link, useNavigate, useParams } from 'react-router';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CampDialog } from '../components/camp-dialog';
import { MonthsStrip } from './CampMonthsPage';
import { Polygon, Tooltip as LTooltip } from 'react-leaflet';
import { useSession } from '../lib/session';
import { Pyramid, Ring } from '../components/charts';
import { BaseMap, CampAreas, FitTo, HouseholdDots, LivePings, ringOf } from '../components/maps';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Ico, LevelPill, Pill, Progress, Skeleton, StagePill } from '../components/ui';
import { ago, get, N, pct } from '../lib/api';
import { useLiveDeliveries } from '../lib/live';
import type { Camp } from './CampsPage';

type CampDetail = {
  camp: Camp & { phone: string };
  pyramid: { band: string; sex: string; count: number }[];
  needs: { disability: number; chronic: number; pregnant: number; nursing: number; orphan: number; infants: number };
  top: { id: number; code: string; headName: string; size: number; vulnerability: number; lastAidAt: string | null; shelterUnit: string | null; femaleHeaded: boolean }[];
  points: [number, number, number, number, string, string, number][];
  sections: { id: number; name: string; color: string; households: number; boundary: GeoJSON.Polygon | null }[];
  projects: { id: number; name: string; stage: ProjectStage; quota: number; nominated: number; accepted: number; delivered: number; unit: string }[];
};

export function CampPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const live = useLiveDeliveries();
  const { user } = useSession();
  const qc = useQueryClient();
  const [editing, setEditing] = useState(false);
  const q = useQuery({ queryKey: ['camp', id], queryFn: () => get<CampDetail>(`/camps/${id}`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <><Skeleton h={260} /><Skeleton h={480} /></>;
  const { camp: c, pyramid, needs, top, points, projects, sections } = q.data;
  const o = pct(c.persons, c.capacity);
  const sqm = c.areaSqm / Math.max(1, c.persons), perTap = c.persons / Math.max(1, c.waterPoints), perLatrine = c.persons / Math.max(1, c.latrines);
  const mine = live.filter((e) => e.campId === c.id);

  return (
    <>
      <Hero title={c.name} sub={`${CAMP_TYPE_LABEL[c.type]} · ${c.region}، ${c.governorate} · المدير: ${c.managerName}`}
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { label: c.name }]}
        actions={<>{can(user?.role, 'camps.manage') && <button className="hbtn" onClick={() => setEditing(true)}>تعديل بيانات المخيم</button>}<span className="tag"><Phone size={14} /><span className="mono" style={{ color: 'inherit' }}>{c.phone}</span></span><span className="tag"><span className="pulse" />{mine.length ? `${mine.length} تسليم مباشر` : 'البث الحيّ'}</span></>}>
        <Glass>
          <GlassKpi label="المقيمون" Icon={Users} value={N(c.persons)} note={`من سعة ${N(c.capacity)}`} />
          <GlassKpi label="الإشغال" Icon={Tent} value={`${o}%`} note={o > 100 ? `فوق السعة بـ ${N(c.persons - c.capacity)} فرد` : `متاح ${N(c.capacity - c.persons)} فرد`} tone={o > 100 ? 'dn' : 'up'} />
          <GlassKpi label="الأسر" Icon={Users} value={N(c.households)} note={`${N(c.pending)} بانتظار التحقق`} />
          <GlassKpi label="أسر حرجة" Icon={CircleAlert} value={N(c.critical)} note={`${pct(c.critical, c.households)}% من أسر الموقع`} tone="dn" />
        </Glass>
      </Hero>

      {editing && <CampDialog camp={c} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); void qc.invalidateQueries({ queryKey: ['camp', id] }); void qc.invalidateQueries({ queryKey: ['camps'] }); }} />}
      <div className="camp-actions">
        <Link className="ca" to={`/camps/${c.id}/map`}><Layers size={20} /><b>الخريطة والقواطع</b><small>{sections.length ? `${sections.length} قواطع: ${sections.map((s) => s.name).join('، ')}` : 'حدّد الحدود والقواطع'}</small></Link>
        {can(user?.role, 'activities.view') && <Link className="ca" to={`/activities?camp=${c.id}`}><Camera size={20} /><b>أنشطة المخيم</b><small>توثيق بالصور والملاحظات</small></Link>}
        <Link className="ca" to={`/camps/${c.id}/months`}><CalendarDays size={20} /><b>الحصيلة الشهرية</b><small>كل ما جرى في المخيم شهرًا بشهر</small></Link>
        <Link className="ca" to={`/print/camps/${c.id}/labels`} target="_blank"><Printer size={20} /><b>ملصقات QR للخيام</b><small>رمز واسم لكل أسرة للطباعة</small></Link>
        {can(user?.role, 'tents.scan') && <Link className="ca" to="/scan"><ScanLine size={20} /><b>قارئ الخيام</b><small>امسح الرمز لتحديد مكان الخيمة</small></Link>}
        {can(user?.role, 'staff.view') && <Link className="ca" to={`/camps/${c.id}/staff`}><UserCog size={20} /><b>طاقم المخيم</b><small>القائمون عليه ومن يقيم خارجه</small></Link>}
        {can(user?.role, 'intake.view') && <Link className="ca" to={`/camps/${c.id}/aid`}><Package size={20} /><b>المساعدات الداخلة</b><small>ما استلمه المخيم وما سُلّم</small></Link>}
        {can(user?.role, 'finance.view') && <Link className="ca" to={`/camps/${c.id}/finance`}><Wallet size={20} /><b>الصادر والوارد</b><small>الحركة المالية للمخيم</small></Link>}
      </div>

      <MonthsStrip campId={c.id} />

      <Card title="الموقع على صور الأقمار الصناعية" hint="كل نقطة أسرة في مكان خيمتها، ولونها حسب هشاشتها · اضغط النقطة لفتح ملف الأسرة" Icon={MapIcon} tone="sky">
        <BaseMap height={520} center={[c.latitude, c.longitude]} zoom={17}>
          <CampAreas camps={[c]} labels={false} />
          {sections.filter((s) => s.boundary).map((s) => <Polygon key={s.id} positions={ringOf(s.boundary!)} pathOptions={{ color: s.color, weight: 2, fillOpacity: 0.06 }}><LTooltip permanent direction="center" className="sec-label">{s.name} · {s.households}</LTooltip></Polygon>)}
          <HouseholdDots points={points} onOpen={(hid) => nav(`/households/${hid}`)} />
          <LivePings events={mine} />
          <FitTo bounds={ringOf(c.boundary)} padding={20} />
        </BaseMap>
      </Card>

      <div className="grid g-111">
        <Card title="معايير اسفير" hint="الحدود الدنيا الإنسانية للإيواء والمياه والصرف" Icon={ShieldCheck}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3,minmax(0,1fr))', gap: 10, textAlign: 'center' }}>
            {[
              [sqm.toFixed(1), 'م² لكل فرد', sqm >= SPHERE.sqmPerPerson, `الحد الأدنى ${SPHERE.sqmPerPerson}`, sqm / SPHERE.sqmPerPerson],
              [Math.round(perTap), 'فرد لكل حنفية', perTap <= SPHERE.personsPerTap, `الحد الأقصى ${SPHERE.personsPerTap}`, SPHERE.personsPerTap / perTap],
              [Math.round(perLatrine), 'فرد لكل مرحاض', perLatrine <= SPHERE.personsPerLatrine, `الحد الأقصى ${SPHERE.personsPerLatrine}`, SPHERE.personsPerLatrine / perLatrine],
            ].map(([v, l, ok, t, p], i) => (
              <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
                <Ring value={p as number} label={String(v)} ok={ok as boolean} />
                <b style={{ fontSize: 12.5 }}>{l as string}</b><Pill tone={ok ? 'pri' : 'rose'}>{ok ? 'ضمن المعيار' : 'دون المعيار'}</Pill><small className="muted" style={{ fontSize: 11 }}>{t as string}</small>
              </div>
            ))}
          </div>
        </Card>
        <Card title="الهرم السكاني" hint="من سجلات أفراد الأسر" Icon={Users} tone="sky"><Pyramid rows={pyramid} /></Card>
        <Card title="احتياجات خاصة" hint="أفراد يحتاجون متابعة" Icon={HeartPulse} tone="rose">
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 10 }}>
            {[[Accessibility, 'violet', 'أشخاص بإعاقة', needs.disability], [HeartPulse, 'rose', 'أمراض مزمنة', needs.chronic], [Baby, 'teal', 'رضّع دون سنتين', needs.infants], [Baby, 'amber', 'حوامل', needs.pregnant], [Baby, 'violet', 'مرضعات', needs.nursing], [Users, 'sky', 'أيتام', needs.orphan], [Droplets, 'pri', 'نقاط مياه', c.waterPoints]].map(([I, t, l, v], i) => (
              <div key={i} style={{ display: 'flex', gap: 10, alignItems: 'center', padding: 10, borderRadius: 12, background: 'var(--surface-2)' }}>
                <Ico Icon={I as typeof Baby} tone={t as 'pri'} size={17} small /><div><span className="muted" style={{ fontSize: 11.5, display: 'block' }}>{l as string}</span><b className="num">{N(v as number)}</b></div>
              </div>
            ))}
          </div>
        </Card>
      </div>

      <div className="grid g-21">
        <Card title="الأسر الأعلى هشاشة" hint="مرتّبة حسب المؤشر" Icon={CircleAlert} tone="rose" flush>
          <div className="scroll"><table><thead><tr><th>رب الأسرة</th><th>السكن</th><th>الأفراد</th><th>الهشاشة</th><th>آخر مساعدة</th></tr></thead><tbody>
            {top.map((h) => <tr key={h.id} className="click" onClick={() => nav(`/households/${h.id}`)}><td><div className="who"><b>{h.headName}</b>{h.femaleHeaded && <Pill tone="violet">تعيلها امرأة</Pill>}</div><small className="mono muted">{h.code}</small></td><td>{h.shelterUnit ?? '—'}</td><td><b>{h.size}</b></td><td><LevelPill score={h.vulnerability} /></td><td><span className={!h.lastAidAt || Date.now() - new Date(h.lastAidAt).getTime() > 30 * 86400000 ? 'pill rose' : 'muted'}>{ago(h.lastAidAt)}</span></td></tr>)}
          </tbody></table></div>
        </Card>
        <Card title="مشاريع في هذا الموقع" Icon={FolderKanban} tone="sky">
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            {projects.map((p) => (
              <button key={p.id} onClick={() => nav(`/projects/${p.id}`)} className="alert" style={{ border: 0, cursor: 'pointer', textAlign: 'start', flexDirection: 'column', alignItems: 'stretch', gap: 8 }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><b>{p.name}</b><StagePill stage={p.stage} /></div>
                <Progress value={pct(p.stage === 'DELIVERY' ? p.delivered : p.nominated, p.quota)} />
                <span>{p.stage === 'DELIVERY' ? `سُلّم ${N(p.delivered)}` : `رُشّح ${N(p.nominated)}`} من حصة {N(p.quota)} {p.unit}</span>
              </button>
            ))}
            {!projects.length && <div className="empty">لا مشاريع جارية في هذا الموقع.</div>}
            <div className="kv"><div><span>تسليمات هذا الشهر</span><b>{N(c.deliveredMonth)}</b></div><div><span>تغطية الأسر</span><b>{pct(c.deliveredMonth, c.households)}%</b></div><div><span>مراحيض</span><b>{c.latrines}</b></div><div><span>التحقق</span><b><BadgeCheck size={14} style={{ verticalAlign: -2, color: 'var(--pri)' }} /> {pct(c.households - c.pending, c.households)}%</b></div></div>
          </div>
        </Card>
      </div>
    </>
  );
}
