import { AID_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { CircleCheck, FolderKanban, Truck, Users } from 'lucide-react';
import { Link } from 'react-router';
import { ErrorBox, Glass, GlassKpi, Hero, Pill, Progress, Skeleton, StagePill } from '../components/ui';
import { dateAr, get, N, pct } from '../lib/api';

type P = { id: number; name: string; stage: ProjectStage; aidType: AidType; org: { name: string; color: string }; donor: string; target: number; unit: string; budget: number; startsAt: string; endsAt: string; quota: number; nominated: number; accepted: number; delivered: number; camps: string[] };
const COLS: { stages: ProjectStage[]; title: string; color: string }[] = [
  { stages: ['DRAFT', 'APPROVAL'], title: 'مسودة واعتماد', color: 'var(--amber)' },
  { stages: ['ASSIGNED'], title: 'إسناد للمخيمات', color: 'var(--violet)' },
  { stages: ['NOMINATION'], title: 'ترشيح الأسر', color: 'var(--sky)' },
  { stages: ['REVIEW'], title: 'مراجعة', color: 'var(--rose)' },
  { stages: ['DELIVERY', 'CLOSED'], title: 'تسليم ومغلق', color: 'var(--pri)' },
];

export const progressOf = (p: { stage: ProjectStage; delivered: number; accepted: number; nominated: number; quota: number }) =>
  p.stage === 'DELIVERY' || p.stage === 'CLOSED' ? { v: pct(p.delivered, p.accepted || p.quota), t: `سُلّم ${N(p.delivered)} من ${N(p.accepted || p.quota)}` }
    : p.stage === 'NOMINATION' || p.stage === 'REVIEW' ? { v: pct(p.nominated, p.quota), t: `رُشّح ${N(p.nominated)} من ${N(p.quota)}` } : { v: 0, t: 'لم يبدأ الترشيح' };

export function ProjectsPage() {
  const q = useQuery({ queryKey: ['projects'], queryFn: () => get<{ projects: P[] }>('/projects') });
  if (q.isError) return <ErrorBox error={q.error} />;
  const ps = q.data?.projects ?? [];
  const active = ps.filter((p) => p.stage !== 'CLOSED');
  return (
    <>
      <Hero title="المشاريع" sub="من التمويل إلى باب الخيمة: شروط استحقاق، حصص للمخيمات، ترشيح ومراجعة، ثم تسليم موثّق لكل أسرة.">
        {q.data && (
          <Glass>
            <GlassKpi label="مشاريع جارية" Icon={FolderKanban} value={active.length} note={`${ps.filter((p) => p.stage === 'DELIVERY').length} في مرحلة التسليم`} />
            <GlassKpi label="أسر مرشحة" Icon={Users} value={N(active.reduce((a, p) => a + p.nominated, 0))} note="في المشاريع الجارية" />
            <GlassKpi label="أسر مقبولة" Icon={CircleCheck} value={N(active.reduce((a, p) => a + p.accepted, 0))} note="بعد المراجعة" />
            <GlassKpi label="تسليمات" Icon={Truck} value={N(active.reduce((a, p) => a + p.delivered, 0))} note="بإثبات استلام" tone="up" />
          </Glass>
        )}
      </Hero>
      {!q.data ? <Skeleton h={500} /> : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5,minmax(250px,1fr))', gap: 14, overflowX: 'auto', paddingBottom: 8 }}>
          {COLS.map((c) => { const items = ps.filter((p) => c.stages.includes(p.stage)).slice(0, c.stages.includes('CLOSED') ? 8 : 20); return (
            <div key={c.title} style={{ borderRadius: 18, padding: 12, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 12, minWidth: 250 }}>
              <h4 style={{ margin: '2px 4px 0', fontSize: 13.5, display: 'flex', alignItems: 'center', gap: 8 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: c.color }} />{c.title}<span style={{ marginInlineStart: 'auto', fontSize: 12, background: 'var(--surface)', borderRadius: 20, padding: '0 9px', color: 'var(--muted)' }}>{items.length}</span></h4>
              {items.map((p) => { const g = progressOf(p); return (
                <Link key={p.id} to={`/projects/${p.id}`} className="card" style={{ padding: 14, gap: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 6, alignItems: 'center' }}><StagePill stage={p.stage} /><span className="muted num" style={{ fontSize: 12 }}>{dateAr(p.endsAt)}</span></div>
                  <b style={{ fontSize: 14, lineHeight: 1.45 }}>{p.name}</b>
                  <div className="muted" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between', gap: 6, flexWrap: 'wrap' }}><span><i style={{ display: 'inline-block', width: 8, height: 8, borderRadius: 2, background: p.org.color, marginInlineEnd: 5 }} />{p.org.name}</span><Pill>{AID_LABEL[p.aidType]}</Pill></div>
                  <Progress value={g.v} /><small className="muted">{g.t}</small>
                  <div className="muted" style={{ fontSize: 12, display: 'flex', justifyContent: 'space-between' }}><span>{N(p.target)} {p.unit}</span><span>{p.budget ? `$${N(p.budget)}` : ''}</span></div>
                </Link>
              ); })}
              {!items.length && <span className="muted" style={{ fontSize: 12.5, padding: 6 }}>لا مشاريع</span>}
            </div>
          ); })}
        </div>
      )}
    </>
  );
}
