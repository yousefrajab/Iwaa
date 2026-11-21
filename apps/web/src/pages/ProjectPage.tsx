import { AID_LABEL, PROJECT_STAGES, STAGE_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, Eye, HandCoins, Lock, Map as MapIcon, ShieldCheck, Star, Tent, Truck } from 'lucide-react';
import { CircleMarker, Tooltip } from 'react-leaflet';
import { Link, useNavigate, useParams } from 'react-router';
import { AreaChart } from '../components/charts';
import { BaseMap, FitTo } from '../components/maps';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Ico, Pill, Progress, Skeleton } from '../components/ui';
import { dateAr, get, N, pct } from '../lib/api';

type Detail = { project: { id: number; name: string; stage: ProjectStage; aidType: AidType; org: string; donor: string; target: number; unit: string; budget: number; startsAt: string; endsAt: string; rules: { text: string; kind: 'BLOCK' | 'WARN' }[];
  quotas: { campId: number; camp: string; latitude: number; longitude: number; quota: number; nominated: number; accepted: number; delivered: number }[]; daily: { day: string; count: number }[] } };

export function ProjectPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['projects', id], queryFn: () => get<Detail>(`/projects/${id}`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={400} />;
  const p = q.data.project;
  const stageIdx = PROJECT_STAGES.indexOf(p.stage);
  const sum = (k: 'quota' | 'nominated' | 'accepted' | 'delivered') => p.quotas.reduce((a, x) => a + x[k], 0);
  const delivering = p.stage === 'DELIVERY' || p.stage === 'CLOSED';

  return (
    <>
      <Hero title={p.name} sub={`${p.org} · الممول: ${p.donor} · ${AID_LABEL[p.aidType]} · ${dateAr(p.startsAt)} – ${dateAr(p.endsAt)}`} crumbs={[{ to: '/projects', label: 'المشاريع' }, { label: p.name }]}
        actions={p.stage === 'DELIVERY' ? <Link className="hbtn pri" to={`/distribute?project=${p.id}`}><Truck size={17} />فتح التسليم الميداني</Link> : undefined}>
        <div style={{ display: 'flex', overflowX: 'auto', padding: '4px 0' }}>
          {PROJECT_STAGES.map((s, i) => (
            <div key={s} style={{ flex: 1, minWidth: 96, display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8, position: 'relative', fontSize: 12.5, color: i <= stageIdx ? '#fff' : 'rgb(255 255 255 / .5)', fontWeight: i === stageIdx ? 700 : 400 }}>
              {i > 0 && <span style={{ position: 'absolute', top: 16, right: '50%', width: '100%', height: 3, borderRadius: 3, background: i <= stageIdx ? '#2BD199' : 'rgb(255 255 255 / .15)' }} />}
              <i style={{ width: 34, height: 34, borderRadius: '50%', display: 'grid', placeItems: 'center', fontStyle: 'normal', fontWeight: 700, zIndex: 1, background: i < stageIdx ? '#2BD199' : i === stageIdx ? '#fff' : 'rgb(255 255 255 / .08)', color: i <= stageIdx ? 'var(--h1)' : undefined, border: i > stageIdx ? '2px solid rgb(255 255 255 / .2)' : 0, boxShadow: i === stageIdx ? '0 0 0 6px rgb(255 255 255 / .18)' : undefined }}>{i < stageIdx ? '✓' : i + 1}</i>
              <span>{STAGE_LABEL[s]}</span>
            </div>
          ))}
        </div>
        <Glass>
          <GlassKpi label="المستهدف" Icon={Star} value={N(p.target)} note={p.unit} />
          <GlassKpi label="الميزانية" Icon={HandCoins} value={`$${N(p.budget)}`} note={p.target ? `$${(p.budget / p.target).toFixed(1)} لكل ${p.unit}` : ''} />
          <GlassKpi label="مقبولة" Icon={CircleCheck} value={N(sum('accepted'))} note={`من ${N(sum('nominated'))} مرشحة`} />
          <GlassKpi label="مسلّمة" Icon={Truck} value={N(sum('delivered'))} note={delivering ? `${pct(sum('delivered'), sum('accepted') || sum('quota'))}% من المقبول` : 'لم يبدأ التسليم'} tone="up" />
        </Glass>
      </Hero>

      <div className="grid g-21">
        <Card title="الحصص حسب المخيم" Icon={Tent} tone="violet" flush>
          <div className="scroll"><table><thead><tr><th>المخيم</th><th>الحصة</th><th>مرشحة</th><th>مقبولة</th><th>مسلّمة</th><th>التقدم</th></tr></thead><tbody>
            {p.quotas.map((x) => { const v = pct(delivering ? x.delivered : x.nominated, delivering ? x.accepted || x.quota : x.quota); return <tr key={x.campId} className="click" onClick={() => nav(`/camps/${x.campId}`)}><td><b>{x.camp}</b></td><td><b>{N(x.quota)}</b></td><td>{N(x.nominated)}</td><td>{N(x.accepted)}</td><td>{N(x.delivered)}</td><td style={{ minWidth: 150 }}><Progress value={v} /></td></tr>; })}
          </tbody></table></div>
        </Card>
        <Card title="شروط الاستحقاق" Icon={ShieldCheck}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {p.rules.map((r) => <div key={r.text} style={{ display: 'flex', gap: 12, alignItems: 'center', padding: '12px 14px', border: '1px solid var(--line)', borderRadius: 12, fontSize: 13.5 }}><Ico Icon={r.kind === 'BLOCK' ? Lock : Eye} tone={r.kind === 'BLOCK' ? 'rose' : 'amber'} size={15} small /><span style={{ flex: 1 }}>{r.text}</span><Pill tone={r.kind === 'BLOCK' ? 'rose' : 'amber'}>{r.kind === 'BLOCK' ? 'شرط مانع' : 'تنبيه'}</Pill></div>)}
            <p className="muted" style={{ fontSize: 12, margin: 0 }}>تجاوز شرط مانع يتطلب سببًا مكتوبًا يظهر للمراجع.</p>
          </div>
        </Card>
      </div>

      <div className="grid g-11">
        <Card title="التسليم اليومي" hint="عدد العمليات في كل يوم" Icon={Truck} tone="teal">
          {p.daily.length ? <AreaChart points={p.daily.slice(-14).map((d) => ({ label: d.day.slice(8), value: d.count }))} /> : <div className="empty">لم يبدأ التسليم بعد.</div>}
        </Card>
        <Card title="المخيمات المستفيدة" hint="حجم الدائرة = الحصة · اللون = نسبة الإنجاز" Icon={MapIcon} tone="sky">
          <BaseMap height={300}>
            {p.quotas.map((x) => { const v = delivering ? x.delivered / Math.max(1, x.accepted || x.quota) : x.nominated / Math.max(1, x.quota); return (
              <CircleMarker key={x.campId} center={[x.latitude, x.longitude]} radius={8 + Math.sqrt(x.quota) / 2.5} pathOptions={{ color: '#fff', weight: 2, fillColor: v > 0.75 ? '#2BD199' : v > 0.4 ? '#F6B144' : '#E0344F', fillOpacity: 0.85 }} eventHandlers={{ click: () => nav(`/camps/${x.campId}`) }}>
                <Tooltip permanent direction="top" className="camp-label">{x.camp} · {Math.round(v * 100)}%</Tooltip>
              </CircleMarker>
            ); })}
            <FitTo bounds={p.quotas.map((x) => [x.latitude, x.longitude])} padding={60} />
          </BaseMap>
        </Card>
      </div>
    </>
  );
}
