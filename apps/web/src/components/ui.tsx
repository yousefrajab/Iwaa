import { LEVEL_LABEL, levelOf, STAGE_LABEL, type ProjectStage } from '@iwaa/shared';
import type { LucideIcon } from 'lucide-react';
import type { ReactNode } from 'react';
import { Link } from 'react-router';

export type Tone = 'pri' | 'amber' | 'rose' | 'sky' | 'violet' | 'teal';
export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ');

export function Hero({ title, sub, crumbs, actions, children }: { title: ReactNode; sub?: ReactNode; crumbs?: { to?: string; label: string }[]; actions?: ReactNode; children?: ReactNode }) {
  return (
    <section className="hero">
      {crumbs && (
        <div className="crumbs">{crumbs.map((c, i) => <span key={i} style={{ display: 'contents' }}>{i > 0 && <span>/</span>}{c.to ? <Link to={c.to}>{c.label}</Link> : <span>{c.label}</span>}</span>)}</div>
      )}
      <div className="hero-head">
        <div><h1>{title}</h1>{sub && <p>{sub}</p>}</div>
        {actions && <div className="acts">{actions}</div>}
      </div>
      {children}
    </section>
  );
}

export function Glass({ children }: { children: ReactNode }) { return <div className="glass">{children}</div>; }

export function GlassKpi({ label, Icon, value, note, tone, spark }: { label: string; Icon: LucideIcon; value: ReactNode; note?: ReactNode; tone?: 'up' | 'dn'; spark?: number[] }) {
  return (
    <div className="gk">
      <div className="l"><i><Icon size={15} /></i>{label}</div>
      <b>{value}</b>
      <div className="f"><small className={tone}>{note}</small>{spark && spark.length > 1 && <Spark values={spark} />}</div>
    </div>
  );
}

function Spark({ values }: { values: number[] }) {
  const w = 84, h = 30, mx = Math.max(...values), mn = Math.min(...values);
  const pts = values.map((v, i) => [(i / (values.length - 1)) * w, h - 3 - ((v - mn) / (mx - mn || 1)) * (h - 8)] as const);
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${p[0].toFixed(1)} ${p[1].toFixed(1)}`).join(' ');
  const last = pts[pts.length - 1]!;
  return (
    <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} aria-hidden="true" style={{ flex: 'none' }}>
      <defs><linearGradient id="spk" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#8EF5CF" stopOpacity=".45" /><stop offset="1" stopColor="#8EF5CF" stopOpacity="0" /></linearGradient></defs>
      <path d={`${d} L${w} ${h} L0 ${h}Z`} fill="url(#spk)" />
      <path d={d} fill="none" stroke="#8EF5CF" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
      <circle cx={last[0]} cy={last[1]} r="3" fill="#fff" />
    </svg>
  );
}

export function Ico({ Icon, tone, size = 20, small }: { Icon: LucideIcon; tone: Tone; size?: number; small?: boolean }) {
  return <span className={cx('ico', tone, small && 'sm')}><Icon size={size} /></span>;
}

export function Tile({ label, value, Icon, tone, note, noteTone }: { label: string; value: ReactNode; Icon: LucideIcon; tone: Tone; note?: ReactNode; noteTone?: Tone }) {
  return (
    <div className="tile">
      <Ico Icon={Icon} tone={tone} size={22} />
      <div><span>{label}</span><b>{value}</b>{note && <small style={{ color: noteTone ? `var(--${noteTone})` : 'var(--muted)' }}>{note}</small>}</div>
    </div>
  );
}

export function Card({ title, hint, Icon, tone = 'pri', right, flush, children }: { title: ReactNode; hint?: ReactNode; Icon?: LucideIcon; tone?: Tone; right?: ReactNode; flush?: boolean; children: ReactNode }) {
  return (
    <section className="card">
      <header>
        {Icon && <Ico Icon={Icon} tone={tone} size={18} small />}
        <h2>{title}{hint && <span className="hint">{hint}</span>}</h2>
        {right && <div className="r">{right}</div>}
      </header>
      {flush ? <div style={{ paddingTop: 12 }}>{children}</div> : <div className="cb">{children}</div>}
    </section>
  );
}

export function Pill({ tone, dot, children }: { tone?: Tone; dot?: boolean; children: ReactNode }) {
  return <span className={cx('pill', tone)}>{dot && <i />}{children}</span>;
}

const LEVEL_TONE = { CRITICAL: 'rose', HIGH: 'amber', MEDIUM: 'sky', LOW: 'pri' } as const;
export const levelTone = (s: number): Tone => LEVEL_TONE[levelOf(s)];
export const LevelPill = ({ score }: { score: number }) => <Pill tone={levelTone(score)} dot>{LEVEL_LABEL[levelOf(score)]} · {score}</Pill>;

const STAGE_TONE: Record<ProjectStage, Tone | undefined> = { DRAFT: undefined, APPROVAL: 'amber', ASSIGNED: 'violet', NOMINATION: 'sky', REVIEW: 'violet', DELIVERY: 'teal', CLOSED: 'pri' };
export const StagePill = ({ stage }: { stage: ProjectStage }) => <Pill tone={STAGE_TONE[stage]} dot>{STAGE_LABEL[stage]}</Pill>;

export const occTone = (p: number): Tone => (p > 100 ? 'rose' : p >= 90 ? 'amber' : 'pri');
export function Progress({ value, tone }: { value: number; tone?: Tone }) {
  return <div className="prog"><div className={cx('track', tone === 'rose' && 'rose', tone === 'amber' && 'amber')}><i style={{ width: `${Math.min(100, Math.max(0, value))}%` }} /></div><b>{value}%</b></div>;
}

const PAL = ['#0E9F75', '#1683D8', '#6D4AE0', '#E8930C', '#E0344F', '#0A93A6', '#B5469B', '#4F6D7A'];
const hash = (s: string) => { let h = 0; for (const ch of s) h = (h * 31 + ch.charCodeAt(0)) >>> 0; return h; };
/** The person's photo when there is one, otherwise their initials; `online` adds the green «active» dot. */
export function Avatar({ name, color, small = true, photo, online }: { name: string; color?: string; small?: boolean; photo?: string | null; online?: boolean }) {
  const p = name.replace(/^(أ\.|م\.)\s*/, '').split(' ');
  const face = photo
    ? <span className={cx('av', small && 'sm')} style={{ background: 'var(--surface-2)', padding: 0, overflow: 'hidden' }}><img src={photo} alt="" loading="lazy" style={{ width: '100%', height: '100%', objectFit: 'cover' }} /></span>
    : <span className={cx('av', small && 'sm')} style={{ background: color ?? PAL[hash(name) % PAL.length] }}>{(p[0] ?? '').slice(0, 1)}{(p[1] ?? '').slice(0, 1)}</span>;
  return online === undefined ? face : <span className="av-wrap">{face}{online && <i className="av-on" aria-label="نشط الآن" />}</span>;
}

export function Skeleton({ h = 120 }: { h?: number }) { return <div className="skeleton" style={{ height: h }} />; }
export function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : 'تعذّر تحميل البيانات.';
  const denied = (error as { status?: number } | null)?.status === 403 || msg.includes('لا تملك صلاحية');
  return (
    <div className="card">
      <div className="empty" style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, padding: '36px 16px' }}>
        <span style={{ fontSize: 34 }}>{denied ? '🔒' : '⚠️'}</span>
        <b style={{ fontSize: 16 }}>{denied ? 'هذه الصفحة ليست من صلاحياتك' : 'تعذّر تحميل البيانات'}</b>
        <span className="muted">{denied ? 'دورك لا يتيح فتحها. إن كنت تحتاجها اطلب من أدمن المنصة.' : msg}</span>
        <a className="btn" href="/" style={{ marginTop: 4 }}>العودة للرئيسية</a>
      </div>
    </div>
  );
}
