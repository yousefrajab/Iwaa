import { AID_LABEL, AID_TYPES, PROJECT_STAGES, STAGE_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { ChevronDown, Download, FileText, HandHeart, Package, PackageCheck, Printer, Users } from 'lucide-react';
import { Fragment, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { dateAr, get, N } from '../lib/api';
import { download } from '../lib/download';

type Camp = { id: number; name: string; quota: number; accepted: number; delivered: number; pct: number };
type R = {
  totals: { projects: number; quota: number; delivered: number; pct: number; families: number; active: number };
  byAid: { name: string; projects: number; quota: number; delivered: number }[]; byDonor: { name: string; projects: number; quota: number; delivered: number }[];
  rows: { id: number; name: string; org: string; donor: string; aid: string; aidType: AidType; unit: string; stage: ProjectStage; initiative: boolean; startsAt: string; endsAt: string; quota: number; accepted: number; delivered: number; remaining: number; pct: number; camps: Camp[] }[];
  camps: { id: number; name: string }[];
};

const Bar = ({ v }: { v: number }) => <span className="ar-bar" aria-label={`${v}%`}><i style={{ width: `${v}%` }} /><b>{v}%</b></span>;

/** The aid report: every project's share, delivery and completion, by camp, donor and aid type — with Excel and print-to-PDF. */
export function AidReportsPage() {
  const [f, setF] = useState({ camp: '', aid: '', stage: '', from: '', to: '' });
  const [open, setOpen] = useState<number | null>(null);
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v) as [string, string][]).toString();
  const q = useQuery({ queryKey: ['aid-report', qs], queryFn: () => get<R>(`/received/report?${qs}`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const r = q.data;
  const exp = async () => { setBusy(true); try { await download(`/received/report/export?${qs}`); } catch (e) { alert((e as Error).message); } finally { setBusy(false); } };

  return (
    <>
      <Hero title="تقارير الإغاثات" sub="كل مشروع: حصته وما سُلّم منه ونسبة إنجازه، وتفصيل كل مخيم، وحسب الجهة المانحة ونوع المساعدة. تصدير Excel أو طباعة PDF."
        actions={<><button className="hbtn no-print" onClick={() => window.print()}><Printer size={17} /> طباعة / PDF</button><button className="hbtn pri no-print" disabled={busy} onClick={() => void exp()}><Download size={17} /> {busy ? 'جارٍ التجهيز…' : 'تصدير Excel'}</button></>}>
        {r && (
          <Glass>
            <GlassKpi label="المشاريع" Icon={Package} value={N(r.totals.projects)} note={`${r.totals.active} في مرحلة التسليم`} />
            <GlassKpi label="إجمالي الحصص" Icon={FileText} value={N(r.totals.quota)} note="طرود / وحدات" />
            <GlassKpi label="المسلَّم" Icon={PackageCheck} value={N(r.totals.delivered)} note={`${r.totals.pct}% من الحصص`} tone="up" />
            <GlassKpi label="أسر استفادت" Icon={Users} value={N(r.totals.families)} note="أسر مختلفة" />
          </Glass>
        )}
      </Hero>

      <div className="proj-tools no-print">
        <div className="row-tools" style={{ flexWrap: 'wrap' }}>
          {(r?.camps.length ?? 0) > 1 && <select className="inp" value={f.camp} onChange={(e) => setF({ ...f, camp: e.target.value })} aria-label="المخيم"><option value="">كل المخيمات</option>{r?.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <select className="inp" value={f.aid} onChange={(e) => setF({ ...f, aid: e.target.value })} aria-label="النوع"><option value="">كل الأنواع</option>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select>
          <select className="inp" value={f.stage} onChange={(e) => setF({ ...f, stage: e.target.value })} aria-label="المرحلة"><option value="">كل المراحل</option>{PROJECT_STAGES.map((s) => <option key={s} value={s}>{STAGE_LABEL[s]}</option>)}</select>
          <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>من<input className="inp" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>إلى<input className="inp" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        </div>
      </div>

      {!r ? <Skeleton h={400} /> : (
        <>
          <Card title="المشاريع" hint="اضغط المشروع لتفصيل مخيماته" Icon={PackageCheck} tone="teal" flush>
            <div className="scroll"><table>
              <thead><tr><th>المشروع</th><th>الجهة المانحة</th><th>المرحلة</th><th>الحصة</th><th>المعتمدون</th><th>المسلَّم</th><th>المتبقي</th><th>الإنجاز</th><th /></tr></thead>
              <tbody>
                {r.rows.map((p) => (
                  <Fragment key={p.id}>
                    <tr className="click" onClick={() => setOpen(open === p.id ? null : p.id)}>
                      <td><Link to={`/projects/${p.id}`} onClick={(e) => e.stopPropagation()}><b>{p.name}</b></Link>{p.initiative && <span className="init-tag">مبادرة</span>}<small className="sub">{p.org} · {p.aid} · {dateAr(p.startsAt)} ← {dateAr(p.endsAt)}</small></td>
                      <td>{p.donor}</td><td><Pill tone="sky">{STAGE_LABEL[p.stage]}</Pill></td>
                      <td className="num">{N(p.quota)}</td><td className="num">{N(p.accepted)}</td><td className="num"><b>{N(p.delivered)}</b></td><td className="num">{N(p.remaining)}</td><td><Bar v={p.pct} /></td>
                      <td className="no-print"><ChevronDown size={15} style={{ transform: open === p.id ? 'rotate(180deg)' : undefined }} /></td>
                    </tr>
                    {open === p.id && <tr className="ar-sub"><td colSpan={9} className="muted">الفرق بين الحصة والمسلَّم: <b>{N(Math.max(0, p.quota - p.delivered))}</b>. اضغط على أي مخيم لتفتح صفحته: من استلم ومن لم يستلم وسبب الفرق.</td></tr>}
                    {open === p.id && p.camps.map((c) => (
                      <tr key={`${p.id}-${c.id}`} className="ar-sub click" onClick={() => nav(`/aid-reports/${p.id}/${c.id}`)}>
                        <td colSpan={3}>◂ <b>{c.name}</b> <small className="muted">— اضغط للتفاصيل</small></td><td className="num">{N(c.quota)}</td><td className="num">{N(c.accepted)}</td><td className="num">{N(c.delivered)}</td><td className="num">{N(Math.max(0, Math.max(c.accepted, c.quota) - c.delivered))}</td><td><Bar v={c.pct} /></td><td />
                      </tr>
                    ))}
                  </Fragment>
                ))}
                {!r.rows.length && <tr><td colSpan={9}><div className="empty">لا مشاريع تطابق الفلاتر.</div></td></tr>}
              </tbody>
            </table></div>
          </Card>

          <div className="grid g-2">
            <Card title="حسب نوع المساعدة" Icon={Package} tone="amber" flush>
              <div className="scroll"><table><thead><tr><th>النوع</th><th>المشاريع</th><th>الحصص</th><th>المسلَّم</th></tr></thead><tbody>{r.byAid.map((g) => <tr key={g.name}><td>{g.name}</td><td className="num">{g.projects}</td><td className="num">{N(g.quota)}</td><td className="num"><b>{N(g.delivered)}</b></td></tr>)}</tbody></table></div>
            </Card>
            <Card title="حسب الجهة المانحة" Icon={HandHeart} tone="violet" flush>
              <div className="scroll"><table><thead><tr><th>الجهة</th><th>المشاريع</th><th>الحصص</th><th>المسلَّم</th></tr></thead><tbody>{r.byDonor.map((g) => <tr key={g.name}><td>{g.name}</td><td className="num">{g.projects}</td><td className="num">{N(g.quota)}</td><td className="num"><b>{N(g.delivered)}</b></td></tr>)}</tbody></table></div>
            </Card>
          </div>
        </>
      )}
    </>
  );
}

type Fam = { id: number; code: string; headName: string; nationalId: string; phone: string; size: number; deleted: boolean; movedOut?: boolean; verification?: string };
type Detail = {
  project: { name: string; unit: string }; camp: { name: string }; quota: number; delivered: number; gap: number; outsideList: number; hasList: boolean; parts: { n: number; text: string }[];
  families: { total: number; receivedHere: number; movedOut: number; deliveries: number; notReceivedVerified: number; notReceivedOther: number };
  received: (Fam & { receivedAt: string; method: string; inList: boolean })[]; notReceived: (Fam & { rank: number; slotAt: string | null })[]; waiting: (Fam & { rank: number })[]; excluded: (Fam & { reason: string })[];
};

/** One camp in one project, on its own page: the numbers, a plain explanation of the gap, and every family (not yet / received / waiting / excluded). */
export function AidCampPage() {
  const { project, camp } = useParams();
  const q = useQuery({ queryKey: ['aid-report-camp', project, camp], queryFn: () => get<Detail & { notReached: number }>(`/received/report/camp?project=${project}&camp=${camp}`) });
  const [tab, setTab] = useState<'not' | 'got' | 'wait' | 'ex'>('not');
  const [busy, setBusy] = useState(false);
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const exp = async () => { setBusy(true); try { await download(`/received/export?kind=beneficiaries&project=${project}&camp=${camp}`); } catch (e) { alert((e as Error).message); } finally { setBusy(false); } };
  const tabs = d ? [{ k: 'not' as const, label: 'لم يستلموا بعد', n: d.notReceived.length }, { k: 'got' as const, label: 'استلموا', n: d.received.length }, { k: 'wait' as const, label: 'بانتظار الاعتماد', n: d.waiting.length }, { k: 'ex' as const, label: 'مستبعدون', n: d.excluded.length }] : [];
  const list: (Fam & { extra?: string })[] = !d ? [] : tab === 'not' ? d.notReceived.map((x) => ({ ...x, extra: x.slotAt ? `موعده ${dateAr(x.slotAt)}` : 'بلا موعد' }))
    : tab === 'got' ? d.received.map((x) => ({ ...x, extra: `${dateAr(x.receivedAt)}${x.movedOut ? ' · انتقلت لمخيم آخر بعد الاستلام' : x.deleted ? ' · حُذفت من النظام' : x.verification === 'REJECTED' ? ' · مرفوضة حاليًا' : x.verification && x.verification !== 'VERIFIED' ? ' · بانتظار الاعتماد' : ''}` })) : tab === 'wait' ? d.waiting.map((x) => ({ ...x, extra: `ترتيب ${x.rank}` })) : d.excluded.map((x) => ({ ...x, extra: x.reason }));
  const u = d?.project.unit ?? '';
  return (
    <>
      <Hero title={d ? `${d.camp.name}` : 'تفاصيل المخيم'} sub={d?.project.name} crumbs={[{ to: '/aid-reports', label: 'تقارير الإغاثات' }, { label: d?.camp.name ?? '…' }]}
        actions={<button className="hbtn pri no-print" disabled={busy || !d} onClick={() => void exp()}><Download size={17} /> {busy ? 'جارٍ التجهيز…' : 'تصدير Excel'}</button>}>
        {d && (
          <Glass>
            <GlassKpi label="الحصة المخصصة" Icon={Package} value={N(d.quota)} note={u} />
            <GlassKpi label="سُلّم فعلًا" Icon={PackageCheck} value={N(d.delivered)} note={`${d.quota ? Math.min(100, Math.round((d.delivered / d.quota) * 100)) : 0}% من الحصة`} tone="up" />
            <GlassKpi label="لم يُسلَّم من الحصة" Icon={FileText} value={N(d.gap)} note={u} />
            {d.notReached > 0 && <GlassKpi label="أسر لم يصلها المشروع" Icon={Users} value={N(d.notReached)} note="معتمدة في المخيم" />}
          </Glass>
        )}
      </Hero>

      {!d ? <Skeleton h={300} /> : (
        <>
          <Card title="ما الذي حصل في هذا المخيم؟" Icon={FileText} tone="amber">
            <div className="ar-plain">
              {d.gap === 0 ? <p>اكتملت الحصة: سُلّمت كاملة ({N(d.quota)} {u}).</p> : (
                <>
                  <p>خُصّص لهذا المخيم <b>{N(d.quota)} {u}</b>، وسُلّم منها <b>{N(d.delivered)}</b>، وبقي <b>{N(d.gap)}</b> لم يُسلَّم.</p>
                  {!d.hasList ? (
                    <>
                      <p>هذا المشروع وُزّع مباشرة بدون كشف أسماء معتمد مسبقًا، ولذلك لا يوجد «معتمدون ينتظرون».</p>
                      {d.notReached > 0 && <p>في المخيم <b>{N(d.notReached)}</b> أسرة معتمدة لم يصلها المشروع بعد. أسماؤها في تبويب «لم يستلموا بعد» بالأسفل، والأشد هشاشة أولًا.</p>}
                    </>
                  ) : (
                    <ul>{d.parts.map((x) => <li key={x.text}><b>{N(x.n)}</b> {x.text}</li>)}</ul>
                  )}
                </>
              )}
              {d.hasList && d.outsideList > 0 && <p className="muted">وهناك {N(d.outsideList)} أسرة استلمت وهي ليست في الكشف المعتمد (سُلّمت مباشرة).</p>}
            </div>
          </Card>

          <Card title="حساب أسر المخيم" hint="كيف تتوزع أسر المخيم اليوم بين من استلم ومن لم يستلم" Icon={Users} tone="sky">
            <table className="ar-recon"><tbody>
              <tr><td>أسر المخيم الآن</td><td className="num"><b>{N(d.families.total)}</b></td></tr>
              <tr><td>استلمت من أسر المخيم</td><td className="num"><b>{N(d.families.receivedHere)}</b></td></tr>
              <tr><td>لم تستلم (معتمدة)</td><td className="num"><b>{N(d.families.notReceivedVerified)}</b></td></tr>
              <tr><td>لم تستلم (غير معتمدة: مرفوضة أو بانتظار الاعتماد)</td><td className="num"><b>{N(d.families.notReceivedOther)}</b></td></tr>
              <tr className="sum"><td>المجموع</td><td className="num"><b>{N(d.families.receivedHere + d.families.notReceivedVerified + d.families.notReceivedOther)}</b></td></tr>
            </tbody></table>
            <p className="muted" style={{ margin: '10px 0 0', fontSize: 13.5, lineHeight: 1.9 }}>
              عدد عمليات التسليم المسجّلة للمشروع في هذا المخيم: <b>{N(d.families.deliveries)}</b>.
              {d.families.movedOut > 0 ? <> منها <b>{N(d.families.movedOut)}</b> لأسرة استلمت ثم انتقلت لمخيم آخر أو حُذفت من المخيم، فلا تُحسب ضمن أسره الحاليين، ولذلك قد يختلف هذا العدد عن عدد التسليمات.</> : ' وكلها لأسر ما زالت في المخيم.'}
            </p>
          </Card>

          <div className="tabs-bar no-print">{tabs.map((t) => <button key={t.k} className={`tab${tab === t.k ? ' on' : ''}`} onClick={() => setTab(t.k)}>{t.label}<em className="badge-n static">{t.n}</em></button>)}</div>
          <Card title={tabs.find((t) => t.k === tab)?.label} hint={`${N(list.length)} أسرة`} Icon={Users} tone="teal" flush>
            <div className="scroll"><table>
              <thead><tr><th>الأسرة</th><th>الهوية</th><th>الجوال</th><th>الأفراد</th><th>{tab === 'ex' ? 'سبب الاستبعاد' : tab === 'got' ? 'تاريخ الاستلام' : 'التفاصيل'}</th></tr></thead>
              <tbody>
                {list.slice(0, 300).map((x, i) => <tr key={`${x.id}-${i}`} className={x.movedOut || x.deleted || (x.verification && x.verification !== 'VERIFIED') ? 'ar-flag' : ''}><td>{x.deleted && !x.code ? <span className="muted">{x.headName}</span> : <Link to={`/households/${x.id}`}><b>{x.headName}</b></Link>}<small className="sub mono">{x.code}{x.deleted && x.code ? ' · محذوفة' : ''}</small></td><td className="mono">{x.nationalId}</td><td className="mono">{x.phone}</td><td className="num">{x.size || ''}</td><td>{x.extra}</td></tr>)}
                {!list.length && <tr><td colSpan={5}><div className="empty">لا أسر في هذه الفئة.</div></td></tr>}
              </tbody>
            </table></div>
            {list.length > 300 && <small className="muted" style={{ padding: 12, display: 'block' }}>يعرض أول 300 من {N(list.length)}. الباقي في ملف Excel.</small>}
          </Card>
        </>
      )}
    </>
  );
}
