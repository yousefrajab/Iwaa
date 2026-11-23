import { AID_LABEL, AID_TYPES, can, PROJECT_STAGES, STAGE_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { CalendarClock, ChevronDown, HandHeart, Megaphone, CircleCheck, FolderKanban, Search, Tent, Truck, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ErrorBox, Glass, GlassKpi, Hero, Skeleton, cx } from '../components/ui';
import { dateAr, get, N, pct } from '../lib/api';
import { useSession } from '../lib/session';
import { AID_ICON } from './DistributePage';

type P = { id: number; name: string; stage: ProjectStage; aidType: AidType; org: { name: string; color: string }; donor: string; target: number; unit: string; startsAt: string; endsAt: string; quota: number; nominated: number; accepted: number; delivered: number; camps: string[]; announced?: boolean; initiative?: boolean; deadline?: string | null; mine?: { campId: number; camp: string; stage: string; reviewNote: string | null }[] };

export const progressOf = (p: { stage: ProjectStage; delivered: number; accepted: number; nominated: number; quota: number }) =>
  p.stage === 'DELIVERY' || p.stage === 'CLOSED' ? { v: Math.min(100, pct(p.delivered, Math.max(p.accepted, p.quota))), t: `سُلّم ${N(p.delivered)} من ${N(Math.max(p.accepted, p.quota))}` }
    : p.stage === 'NOMINATION' || p.stage === 'REVIEW' ? { v: Math.min(100, pct(p.nominated, p.quota)), t: `رُشّح ${N(p.nominated)} من ${N(p.quota)}` } : { v: 0, t: 'لم يبدأ الترشيح' };

const GROUPS: { key: string; label: string; stages: ProjectStage[] }[] = [
  { key: 'live', label: 'الجارية', stages: ['DRAFT', 'APPROVAL', 'ASSIGNED', 'NOMINATION', 'REVIEW', 'DELIVERY'] },
  { key: 'delivery', label: 'في التسليم', stages: ['DELIVERY'] },
  { key: 'nomination', label: 'ترشيح ومراجعة', stages: ['NOMINATION', 'REVIEW'] },
  { key: 'prep', label: 'قيد الإعداد', stages: ['DRAFT', 'APPROVAL', 'ASSIGNED'] },
  { key: 'closed', label: 'المغلقة', stages: ['CLOSED'] },
];
const STAGE_COLOR: Record<ProjectStage, string> = { DRAFT: '#94a3b8', APPROVAL: '#e8930c', ASSIGNED: '#6d4ae0', NOMINATION: '#1683d8', REVIEW: '#e0344f', DELIVERY: '#0e9f75', CLOSED: '#64748b' };

/** Days left until the project ends (negative = ended). */
const daysLeft = (d: string) => Math.ceil((new Date(d).getTime() - Date.now()) / 86400000);

/** Every aid project as a clear card: its parcel, where it stands in its stages, and how far delivery has gone. */
export function ProjectsPage() {
  const { user } = useSession();
  const q = useQuery({ queryKey: ['projects'], queryFn: () => get<{ projects: P[] }>('/projects') });
  const [group, setGroup] = useState('live');
  const [aid, setAid] = useState<AidType | ''>('');
  const [term, setTerm] = useState('');
  if (q.isError) return <ErrorBox error={q.error} />;
  const ps = q.data?.projects ?? [];
  const active = ps.filter((p) => p.stage !== 'CLOSED');
  const g = GROUPS.find((x) => x.key === group)!;
  const shown = ps.filter((p) => g.stages.includes(p.stage) && (!aid || p.aidType === aid) && (!term || p.name.includes(term) || p.org.name.includes(term) || p.donor.includes(term)))
    .sort((a, b) => PROJECT_STAGES.indexOf(b.stage) - PROJECT_STAGES.indexOf(a.stage) || +new Date(a.endsAt) - +new Date(b.endsAt));
  const byStage = (s: ProjectStage) => ps.filter((p) => p.stage === s).length;

  return (
    <>
      <Hero title="المشاريع" sub="من الشروط إلى باب الخيمة: كل مشروع بطرده ومرحلته وكم وصل منه للأسر."
        actions={<>{can(user?.role, 'projects.create') && <Link className="hbtn pri" to="/projects/new"><Megaphone size={17} /> إعلان مساعدة جديدة</Link>}{can(user?.role, 'initiative.create') && <Link className="hbtn pri" to="/projects/initiative"><HandHeart size={17} /> إضافة مبادرة لمخيمي</Link>}</>}>
        {q.data && (
          <Glass>
            <GlassKpi label="مشاريع جارية" Icon={FolderKanban} value={active.length} note={`${byStage('DELIVERY')} في مرحلة التسليم`} />
            <GlassKpi label="أسر مرشحة" Icon={Users} value={N(active.reduce((a, p) => a + p.nominated, 0))} note="في المشاريع الجارية" />
            <GlassKpi label="أسر معتمدة" Icon={CircleCheck} value={N(active.reduce((a, p) => a + p.accepted, 0))} note="بعد المراجعة" />
            <GlassKpi label="طرود سُلّمت" Icon={Truck} value={N(active.reduce((a, p) => a + p.delivered, 0))} note="بإثبات استلام" tone="up" />
          </Glass>
        )}
      </Hero>

      {q.data && (
        <div className="pipe">
          {PROJECT_STAGES.map((s, i) => (
            <div key={s} className={cx('pipe-step', byStage(s) > 0 && 'has')} style={{ ['--c' as string]: STAGE_COLOR[s] }}>
              <b>{byStage(s)}</b><span>{STAGE_LABEL[s]}</span>{i < PROJECT_STAGES.length - 1 && <i />}
            </div>
          ))}
        </div>
      )}

      <div className="proj-tools">
        <div className="tabs-bar">
          {GROUPS.map((x) => <button key={x.key} className={cx('tab', group === x.key && 'on')} onClick={() => setGroup(x.key)}>{x.label}<em className="badge-n static">{ps.filter((p) => x.stages.includes(p.stage)).length}</em></button>)}
        </div>
        <div className="row-tools">
          <label className="search sm"><Search size={15} /><input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="مشروع، مؤسسة، ممول" /></label>
          <select className="inp" value={aid} onChange={(e) => setAid(e.target.value as AidType | '')} aria-label="نوع المساعدة"><option value="">كل الأنواع</option>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select>
        </div>
      </div>

      {!q.data ? <Skeleton h={500} /> : (
        <div className="proj-grid">
          {shown.map((p) => <ProjectCard key={p.id} p={p} canDeliver={can(user?.role, 'deliveries.record')} canAct={user?.role === 'CAMP_MANAGER'} />)}
          {!shown.length && <div className="card"><div className="empty">لا مشاريع هنا.</div></div>}
        </div>
      )}
    </>
  );
}

function ProjectCard({ p, canDeliver, canAct }: { p: P; canDeliver: boolean; canAct: boolean }) {
  const todo = canAct && p.announced && p.stage === 'NOMINATION' ? p.mine?.find((m) => ['PENDING', 'PREPARING', 'RETURNED'].includes(m.stage)) : undefined;
  const [open, setOpen] = useState(false);
  const Icon = AID_ICON[p.aidType];
  const prog = progressOf(p);
  const stageIdx = PROJECT_STAGES.indexOf(p.stage);
  const left = daysLeft(p.endsAt);
  const r = 34, C = 2 * Math.PI * r;
  return (
    <article className={cx('proj', p.stage === 'CLOSED' && 'closed')} style={{ ['--c' as string]: STAGE_COLOR[p.stage] }}>
      {todo && <div className="proj-todo"><Megaphone size={14} /> {todo.stage === 'RETURNED' ? 'أُعيد كشفك للتعديل' : 'مطلوب منك: جهّز الأسماء'}{p.deadline ? ` · قبل ${dateAr(p.deadline)}` : ''}</div>}
      <Link to={`/projects/${p.id}`} className="proj-main">
        <div className="proj-top">
          <span className={`parcel-ico ${p.aidType.toLowerCase()}`}><Icon size={24} /></span>
          <div style={{ minWidth: 0, flex: 1 }}>
            <span className="proj-stage">{STAGE_LABEL[p.stage]}{p.initiative && <em className="init-tag">مبادرة المخيم</em>}</span>
            <h3>{p.name}</h3>
            <small><i style={{ background: p.org.color }} />{p.org.name} · الممول: {p.donor}</small>
          </div>
          <svg viewBox="0 0 84 84" className="proj-ring" role="img" aria-label={prog.t}>
            <circle cx="42" cy="42" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="8" />
            <circle cx="42" cy="42" r={r} fill="none" stroke="var(--c)" strokeWidth="8" strokeLinecap="round" strokeDasharray={`${(C * prog.v) / 100} ${C}`} transform="rotate(-90 42 42)" />
            <text x="42" y="47" textAnchor="middle" fontSize="17" fontWeight="800" fill="var(--ink)">{prog.v}%</text>
          </svg>
        </div>
        <div className="proj-dots" aria-label={`المرحلة ${stageIdx + 1} من ${PROJECT_STAGES.length}`}>
          {PROJECT_STAGES.map((s, i) => <i key={s} className={i < stageIdx ? 'done' : i === stageIdx ? 'now' : ''} title={STAGE_LABEL[s]} />)}
        </div>
        <div className="proj-nums">
          <div><span>الحصة</span><b>{N(p.quota || p.target)}</b></div>
          <div><span>مرشحة</span><b>{N(p.nominated)}</b></div>
          <div><span>معتمدة</span><b>{N(p.accepted)}</b></div>
          <div><span>سُلّمت</span><b className="ok-t">{N(p.delivered)}</b></div>
        </div>
        <div className="proj-foot">
          <span><CalendarClock size={13} /> {p.stage === 'CLOSED' ? `انتهى ${dateAr(p.endsAt)}` : left < 0 ? `تجاوز موعده بـ ${-left} يوم` : left === 0 ? 'ينتهي اليوم' : `ينتهي بعد ${left} ${left > 10 ? 'يومًا' : 'أيام'}`}</span>
          <span>{N(p.target)} {p.unit}</span>
        </div>
      </Link>
      <div className="proj-actions">
        <button className="lnk" onClick={() => setOpen(!open)}><Tent size={13} /> {p.camps.length} {p.camps.length > 2 ? 'مخيمات' : 'مخيم'} <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} /></button>
        {p.stage === 'DELIVERY' && canDeliver && <Link className="btn pri sm" to={`/distribute?project=${p.id}`}><Truck size={14} /> تسليم {p.unit}</Link>}
      </div>
      {open && <div className="proj-camps">{p.camps.map((c) => <span key={c}>{c}</span>)}</div>}
    </article>
  );
}
