import { useQuery } from '@tanstack/react-query';
import { Activity, ChevronDown, CircleAlert, CircleCheck, Gauge, TriangleAlert } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Skeleton } from '../components/ui';
import { ago, get, N } from '../lib/api';

type Ind = { key: string; label: string; value: number; display: string; status: 'green' | 'amber' | 'red'; hint: string; link?: string };
type C = { campId: number; camp: string; score: number; status: 'green' | 'amber' | 'red'; indicators: Ind[]; families: number; delivered7d: number; registered7d: number };
type R = { camps: C[]; totals: Record<'green' | 'amber' | 'red', number>; at: string };
const DOT = { green: 'استقرار', amber: 'يحتاج متابعة', red: 'يحتاج تدخّلًا' } as const;

/** Every camp as a traffic light: a score and nine indicators (green / amber / red), worst camps first. */
export function HealthPage() {
  const q = useQuery({ queryKey: ['health'], queryFn: () => get<R>('/camp-health'), refetchInterval: 120_000 });
  const [open, setOpen] = useState<number | null>(null);
  const [only, setOnly] = useState<'all' | 'red' | 'amber' | 'green'>('all');
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const list = (d?.camps ?? []).filter((c) => only === 'all' || c.status === only);
  return (
    <>
      <Hero title="مؤشرات المخيمات" sub="لوحة إشارات مرور: كل مخيم بدرجة من 100 وتسعة مؤشرات (جودة البيانات، الاعتماد، الشكاوى، التدقيق، تأخر الكشوف…). الأسوأ أولًا، لتعرف أين تنظر أولًا.">
        {d && (
          <Glass>
            <GlassKpi label="مستقرة" Icon={CircleCheck} value={d.totals.green} note="درجة 85 فأكثر" tone="up" />
            <GlassKpi label="تحتاج متابعة" Icon={TriangleAlert} value={d.totals.amber} note="درجة 60–84" />
            <GlassKpi label="تحتاج تدخّلًا" Icon={CircleAlert} value={d.totals.red} note="أقل من 60" />
            <GlassKpi label="آخر تحديث" Icon={Activity} value={ago(d.at)} note="يتجدد تلقائيًا" />
          </Glass>
        )}
      </Hero>
      <div className="chips">
        {([['all', 'الكل'], ['red', 'تحتاج تدخّلًا'], ['amber', 'تحتاج متابعة'], ['green', 'مستقرة']] as const).map(([k, l]) => <button key={k} className={`chipbtn${only === k ? ' on' : ''}`} onClick={() => setOnly(k)}>{l}{d && k !== 'all' && <b> {d.totals[k]}</b>}</button>)}
      </div>
      {!d ? <Skeleton h={400} /> : (
        <div className="health-grid">
          {list.map((c) => {
            const bad = c.indicators.filter((i) => i.status !== 'green');
            return (
              <article key={c.campId} className={`health s-${c.status}`}>
                <button type="button" className="health-top" onClick={() => setOpen(open === c.campId ? null : c.campId)} aria-expanded={open === c.campId}>
                  <span className="health-score"><b>{c.score}</b><small>/100</small></span>
                  <span style={{ flex: 1, textAlign: 'start', minWidth: 0 }}>
                    <b>{c.camp}</b>
                    <small className="muted" style={{ display: 'block' }}>{DOT[c.status]} · {N(c.families)} أسرة · {N(c.delivered7d)} تسليم و{N(c.registered7d)} تسجيل هذا الأسبوع</small>
                  </span>
                  <span className="health-dots" aria-hidden>{c.indicators.map((i) => <i key={i.key} className={`d-${i.status}`} title={`${i.label}: ${i.display}`} />)}</span>
                  <ChevronDown size={16} style={{ transform: open === c.campId ? 'rotate(180deg)' : undefined }} />
                </button>
                {bad.length > 0 && open !== c.campId && <div className="health-bad">{bad.slice(0, 3).map((i) => <span key={i.key} className={`hb-${i.status}`}>{i.label}: {i.display}</span>)}{bad.length > 3 && <span className="muted">+{bad.length - 3}</span>}</div>}
                {open === c.campId && (
                  <div className="health-list">
                    {c.indicators.map((i) => (
                      <div key={i.key} className={`h-row hr-${i.status}`}>
                        <i className={`d-${i.status}`} />
                        <div style={{ flex: 1, minWidth: 0 }}><b>{i.label}</b><small className="muted" style={{ display: 'block' }}>{i.hint}</small></div>
                        <span className="h-val">{i.display}</span>
                        {i.link && i.status !== 'green' && <Link className="btn sm" to={i.link}>افتح</Link>}
                      </div>
                    ))}
                    <Link className="lnk" to={`/camps/${c.campId}`}>صفحة المخيم ←</Link>
                  </div>
                )}
              </article>
            );
          })}
          {!list.length && <Card title="لا مخيمات" Icon={Gauge} tone="teal"><div className="empty">لا مخيمات في هذه الفئة.</div></Card>}
        </div>
      )}
    </>
  );
}
