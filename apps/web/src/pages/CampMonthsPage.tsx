import { useQuery } from '@tanstack/react-query';
import { Activity, ArrowDownToLine, ArrowUpFromLine, CalendarDays, ChevronLeft, ChevronRight, ClipboardList, Download, HandHeart, Landmark, MessageSquareWarning, Package, Printer, Tent, Users } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { Link, Navigate, useNavigate, useParams } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { dateAr, get, N } from '../lib/api';
import { download } from '../lib/download';

export type MonthRow = { ym: string; current: boolean; deliveries: number; families: number; newFamilies: number; activities: number | null; intakes: number | null; money: { currency: string; in: number; out: number }[] | null; complaints: number | null };
type Month = {
  camp: { id: number; name: string; capacity: number }; ym: string; label: { year: number; month: number }; from: string; to: string; isCurrent: boolean;
  population: { newFamilies: number; newPersons: number; verified: number; pending: number; rejected: number; arrivals: number; departures: number; start: { families: number; persons: number }; end: { families: number; persons: number } };
  distribution: { deliveries: number; families: number; agents: number; byProject: { projectId: number; name: string; aid: string; unit: string; delivered: number; families: number }[]; byDay: { day: number; count: number }[] };
  intake: { count: number; valueUsd: number; byType: { type: string; label: string; count: number }[]; items: { id: number; date: string; source: string; item: string; quantity: number; unit: string; status: string }[] } | null;
  finance: { count: number; queried: number; balances: { currency: string; label: string; in: number; out: number; net: number }[]; categories: { kind: 'IN' | 'OUT'; category: string; currency: string; amount: number; count: number }[]; items: { id: number; date: string; kind: 'IN' | 'OUT'; category: string; party: string; amount: number; currency: string; status: string }[] } | null;
  activities: { total: number; participants: number; photos: number; truncated: boolean; byKind: { kind: string; count: number }[]; items: { id: number; kind: string; title: string; heldOn: string; participants: number | null; photoCount: number; photos: number[] }[] } | null;
  follow: { opened: number; resolved: number; urgent: number; openNow: number; oversightReports: number; posts: number | null } | null;
};

/** "نوفمبر 2026" for 2026-11. */
export const monthName = (ym: string) => new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1, 1)).toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const shiftYm = (ym: string, by: number) => { const d = new Date(Date.UTC(Number(ym.slice(0, 4)), Number(ym.slice(5)) - 1 + by, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`; };
const nowYm = () => new Date().toISOString().slice(0, 7);
const delta = (a: number, b: number) => (a === b ? 'ثابت' : a > b ? `+${N(a - b)}` : `−${N(b - a)}`);

function DayBars({ days, last }: { days: { day: number; count: number }[]; last: number }) {
  const max = Math.max(1, ...days.map((d) => d.count));
  const by = new Map(days.map((d) => [d.day, d.count]));
  return (
    <div className="mo-days" role="img" aria-label="التسليمات حسب أيام الشهر">
      {Array.from({ length: last }, (_, i) => i + 1).map((d) => { const c = by.get(d) ?? 0; return <div key={d} title={`${d}: ${N(c)} تسليم`}><i style={{ height: `${Math.max(c ? 6 : 2, (c / max) * 100)}%` }} className={c ? '' : 'z'} /><small>{d % 5 === 1 || d === last ? d : ''}</small></div>; })}
    </div>
  );
}

/** One camp, one month: everything that happened, in one page (and an Excel file of it). */
export function CampMonthPage() {
  const { id, ym } = useParams();
  const nav = useNavigate();
  const rail = useRef<HTMLDivElement>(null);
  const list = useQuery({ queryKey: ['camp-months', id], queryFn: () => get<{ camp: { id: number; name: string }; months: MonthRow[] }>(`/camps/${id}/months`) });
  const q = useQuery({ queryKey: ['camp-month', id, ym], queryFn: () => get<Month>(`/camps/${id}/months/${ym}`), enabled: !!ym });
  useEffect(() => { rail.current?.querySelector('.on')?.scrollIntoView({ inline: 'center', block: 'nearest' }); }, [ym, list.data]);
  if (!ym) return <Navigate to={`/camps/${id}/months/${nowYm()}`} replace />;
  if (q.isError) return <ErrorBox error={q.error} />;
  const m = q.data;
  const lastDay = m ? Number(m.to.slice(8)) : 30;
  const prev = shiftYm(ym, -1), next = shiftYm(ym, 1);
  const canNext = next <= nowYm();
  const firstYm = list.data?.months[list.data.months.length - 1]?.ym ?? ym;

  return (
    <>
      <Hero title={m ? `حصيلة ${monthName(ym)}` : 'حصيلة الشهر'} sub={m ? `${m.camp.name} · كل ما جرى في المخيم خلال الشهر: السكان والتسليم والمساعدات والمالية والأنشطة.` : undefined}
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { to: `/camps/${id}`, label: m?.camp.name ?? 'المخيم' }, { label: 'الحصيلة الشهرية' }]}
        actions={<><button className="hbtn" onClick={() => window.print()}><Printer size={16} />طباعة</button><button className="hbtn" onClick={() => void download(`/camps/${id}/months/${ym}/export`)}><Download size={16} />Excel</button></>}>
        {m && (
          <Glass>
            <GlassKpi label="تسليمات الشهر" Icon={HandHeart} value={N(m.distribution.deliveries)} note={`${N(m.distribution.families)} أسرة استلمت`} />
            <GlassKpi label="أسر جديدة" Icon={Users} value={N(m.population.newFamilies)} note={`${N(m.population.newPersons)} فردًا`} />
            <GlassKpi label="الأنشطة" Icon={Activity} value={m.activities ? N(m.activities.total) : '—'} note={m.activities ? `${N(m.activities.participants)} مشارك` : 'غير متاحة لدورك'} />
            <GlassKpi label="الصافي المالي" Icon={Landmark} value={m.finance ? (m.finance.balances[0] ? `${m.finance.balances[0].label.split(' ')[0]} ${N(Math.round(m.finance.balances[0].net))}` : '0') : '—'} note={m.finance ? (m.finance.balances.map((b) => `${b.label}: ${N(Math.round(b.net))}`).join(' · ') || 'لا حركة مالية') : 'غير متاح لدورك'} tone={m.finance?.balances[0] && m.finance.balances[0].net < 0 ? 'dn' : undefined} />
          </Glass>
        )}
      </Hero>

      <div className="mo-nav no-print">
        <button className="ib" onClick={() => nav(`/camps/${id}/months/${prev}`)} disabled={ym <= firstYm} aria-label="الشهر السابق"><ChevronRight size={18} /></button>
        <div className="mo-rail" ref={rail}>
          {list.data?.months.slice().reverse().map((x) => <Link key={x.ym} to={`/camps/${id}/months/${x.ym}`} className={x.ym === ym ? 'on' : ''}><b>{monthName(x.ym)}</b><small>{N(x.deliveries)} تسليم</small></Link>)}
        </div>
        <button className="ib" onClick={() => nav(`/camps/${id}/months/${next}`)} disabled={!canNext} aria-label="الشهر التالي"><ChevronLeft size={18} /></button>
      </div>

      {!m ? <Skeleton h={420} /> : (
        <>
          {m.isCurrent && <div className="mo-note"><CalendarDays size={15} />هذا الشهر لم ينتهِ بعد، وأرقامه تتحدّث مع كل عملية جديدة.</div>}

          <div className="grid g-21">
            <Card title="السكان والحركة" hint="عدد الأسر المقيمة وحركتها خلال الشهر" Icon={Tent} tone="teal">
              <div className="mo-flow">
                <div><small>أول الشهر</small><b>{N(m.population.start.families)}</b><span>{N(m.population.start.persons)} فرد</span></div>
                <i>←</i>
                <div className="end"><small>آخر الشهر</small><b>{N(m.population.end.families)}</b><span>{N(m.population.end.persons)} فرد</span></div>
                <div className="d"><small>التغيّر</small><b>{delta(m.population.end.families, m.population.start.families)}</b><span>أسرة</span></div>
              </div>
              <div className="mo-stats">
                <div><b>{N(m.population.arrivals)}</b><span>أسر وصلت إلى المخيم</span></div>
                <div><b>{N(m.population.departures)}</b><span>أسر غادرته</span></div>
                <div><b>{N(m.population.newFamilies)}</b><span>سُجّلت حديثًا</span></div>
                <div><b>{N(m.population.verified)}</b><span>اعتُمدت</span></div>
                <div><b>{N(m.population.pending)}</b><span>بانتظار الاعتماد</span></div>
                <div><b>{N(m.population.rejected)}</b><span>رُفضت</span></div>
              </div>
              <small className="muted">أعداد الأفراد تُحسب من حجم الأسرة الحالي، فقد تختلف قليلًا عن الواقع التاريخي لو تغيّرت أسرة لاحقًا.</small>
            </Card>
            <Card title="التسليم حسب الأيام" hint={`${N(m.distribution.agents)} مندوبًا شاركوا`} Icon={HandHeart} tone="pri">
              {m.distribution.deliveries ? <DayBars days={m.distribution.byDay} last={lastDay} /> : <div className="empty">لا تسليمات في هذا الشهر.</div>}
            </Card>
          </div>

          <Card title="المساعدات الموزّعة" hint={`${N(m.distribution.deliveries)} تسليم في ${m.distribution.byProject.length} مشروع`} Icon={HandHeart} tone="pri" flush>
            <div className="scroll"><table>
              <thead><tr><th>المشروع</th><th>نوع المساعدة</th><th>التسليمات</th><th>أسر استلمت</th><th>حصتها من الشهر</th></tr></thead>
              <tbody>
                {m.distribution.byProject.map((p) => <tr key={p.projectId}><td><Link to={`/projects/${p.projectId}`}><b>{p.name}</b></Link></td><td><Pill tone="sky">{p.aid}</Pill></td><td>{N(p.delivered)} <small className="muted">{p.unit}</small></td><td>{N(p.families)}</td>
                  <td><span className="or-bar" style={{ display: 'inline-block', width: 90 }}><i style={{ width: `${m.distribution.deliveries ? (p.delivered / m.distribution.deliveries) * 100 : 0}%`, background: 'var(--pri)' }} /></span></td></tr>)}
                {!m.distribution.byProject.length && <tr><td colSpan={5}><div className="empty">لا مساعدات وُزّعت في هذا الشهر.</div></td></tr>}
              </tbody>
            </table></div>
          </Card>

          {m.intake && (
            <Card title="المساعدات الواردة إلى المخيم" hint={`${N(m.intake.count)} إدخال${m.intake.valueUsd ? ` · قيمتها ≈ $${N(Math.round(m.intake.valueUsd))}` : ''}`} Icon={Package} tone="amber" flush>
              <div className="scroll"><table>
                <thead><tr><th>التاريخ</th><th>الجهة</th><th>الصنف</th><th>الكمية</th></tr></thead>
                <tbody>
                  {m.intake.items.map((r) => <tr key={r.id}><td>{dateAr(r.date)}</td><td>{r.source}</td><td>{r.item}</td><td>{N(r.quantity)} <small className="muted">{r.unit}</small></td></tr>)}
                  {!m.intake.items.length && <tr><td colSpan={4}><div className="empty">لم تصل مساعدات إلى المخيم هذا الشهر.</div></td></tr>}
                </tbody>
              </table></div>
            </Card>
          )}

          {m.finance && (
            <Card title="الصادر والوارد" hint={`${N(m.finance.count)} حركة${m.finance.queried ? ` · ${m.finance.queried} عليها استفسار` : ''}`} Icon={Landmark} tone="violet">
              {m.finance.balances.length ? (
                <div className="mo-money">{m.finance.balances.map((b) => (
                  <div key={b.currency}>
                    <h4>{b.label}</h4>
                    <div className="r in"><ArrowDownToLine size={15} /><span>وارد</span><b>{N(Math.round(b.in))}</b></div>
                    <div className="r out"><ArrowUpFromLine size={15} /><span>صادر</span><b>{N(Math.round(b.out))}</b></div>
                    <div className={`r net${b.net < 0 ? ' neg' : ''}`}><span>الصافي</span><b>{b.net < 0 ? '−' : ''}{N(Math.abs(Math.round(b.net)))}</b></div>
                  </div>))}</div>
              ) : <div className="empty">لا حركة مالية في هذا الشهر.</div>}
              {m.finance.items.length > 0 && (
                <div className="scroll" style={{ marginTop: 14 }}><table>
                  <thead><tr><th>التاريخ</th><th>النوع</th><th>البند</th><th>الجهة</th><th>المبلغ</th></tr></thead>
                  <tbody>{m.finance.items.map((t) => <tr key={t.id}><td>{dateAr(t.date)}</td><td><Pill tone={t.kind === 'IN' ? 'pri' : 'rose'}>{t.kind === 'IN' ? 'وارد' : 'صادر'}</Pill></td><td>{t.category}</td><td>{t.party}</td><td><b>{N(t.amount)}</b> <small className="muted">{t.currency}</small></td></tr>)}</tbody>
                </table></div>
              )}
            </Card>
          )}

          {m.activities && (
            <Card title="الأنشطة والفعاليات" hint={`${N(m.activities.total)} نشاط · ${N(m.activities.participants)} مشارك · ${N(m.activities.photos)} صورة`} Icon={Activity} tone="sky"
              right={<Link className="btn sm" to={`/activities?camp=${id}&month=${ym}`}>عرض الكل</Link>}>
              {m.activities.items.length ? (
                <div className="mo-acts">{m.activities.items.map((a) => (
                  <Link key={a.id} to={`/activities/${a.id}`} className="mo-act">
                    <div className="c">{a.photos[0] ? <img src={`/api/v1/activities/photos/${a.photos[0]}`} alt="" loading="lazy" /> : <Activity size={22} />}</div>
                    <div><b>{a.title}</b><small>{a.kind} · {dateAr(a.heldOn)}{a.participants != null ? ` · ${N(a.participants)} مشارك` : ''}</small></div>
                  </Link>))}</div>
              ) : <div className="empty">لا أنشطة موثّقة في هذا الشهر.</div>}
            </Card>
          )}

          {m.follow && (
            <Card title="المتابعة والرقابة" Icon={MessageSquareWarning} tone="rose">
              <div className="mo-stats">
                <div><b>{N(m.follow.opened)}</b><span>شكوى رُفعت</span></div>
                <div><b>{N(m.follow.urgent)}</b><span>منها عاجلة</span></div>
                <div><b>{N(m.follow.resolved)}</b><span>شكوى حُلّت</span></div>
                <div><b>{N(m.follow.openNow)}</b><span>مفتوحة الآن</span></div>
                <div><b>{N(m.follow.oversightReports)}</b><span>تقرير رقابي</span></div>
                {m.follow.posts != null && <div><b>{N(m.follow.posts)}</b><span>إعلان للأسر</span></div>}
              </div>
            </Card>
          )}
        </>
      )}
      <p className="muted no-print" style={{ fontSize: 12.5, margin: 0 }}><ClipboardList size={13} style={{ verticalAlign: -2 }} /> الأرقام محسوبة مباشرة من سجلات المخيم، وتتغير إن عُدّلت السجلات. لتقرير رسمي مجمّد بتوقيعات استخدم «التقارير الرسمية».</p>
    </>
  );
}

/** The camp page's strip of recent months, each a link to its month. */
export function MonthsStrip({ campId, limit = 6 }: { campId: number | string; limit?: number }) {
  const q = useQuery({ queryKey: ['camp-months', String(campId)], queryFn: () => get<{ months: MonthRow[] }>(`/camps/${campId}/months`) });
  if (q.isError) return null;
  const rows = q.data?.months.slice(0, limit) ?? [];
  return (
    <Card title="حصيلة المخيم الشهرية" hint="اختر شهرًا لترى كل ما جرى فيه" Icon={CalendarDays} tone="teal" right={<Link className="btn sm" to={`/camps/${campId}/months/${rows[0]?.ym ?? nowYm()}`}>كل الأشهر</Link>}>
      {!q.data ? <Skeleton h={110} /> : (
        <div className="mo-tiles">{rows.map((x) => (
          <Link key={x.ym} to={`/camps/${campId}/months/${x.ym}`} className={x.current ? 'cur' : ''}>
            <b>{monthName(x.ym)}</b>{x.current && <em>جارٍ</em>}
            <div><span><HandHeart size={13} />{N(x.deliveries)} تسليم</span><span><Users size={13} />{N(x.newFamilies)} أسرة جديدة</span>{x.activities != null && <span><Activity size={13} />{N(x.activities)} نشاط</span>}</div>
          </Link>))}</div>
      )}
    </Card>
  );
}
