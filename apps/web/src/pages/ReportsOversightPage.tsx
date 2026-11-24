import { REPORT_KINDS, REPORT_LABEL, type ReportStatus } from '@iwaa/shared';
import { Mic, joinText } from '../components/voice';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCheck, FileText, Pencil, Plus, Printer, Send, Trash2 } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { PrintBack } from '../components/back';
import { Card, cx, ErrorBox, Hero, Pill, Skeleton, type Tone } from '../components/ui';
import { ApiError, dateAr, get, N, post } from '../lib/api';
import { useSession } from '../lib/session';

const TONE: Record<ReportStatus, Tone> = { DRAFT: 'amber', SUBMITTED: 'sky', REVIEWED: 'pri' };
type Row = { id: number; title: string; kind: string; status: ReportStatus; camp: string; periodFrom: string; periodTo: string; author: string; mine: boolean; submittedAt: string | null; updatedAt: string };
type List = { total: number; pages: number; page: number; counts: Partial<Record<ReportStatus, number>>; canWrite: boolean; canReview: boolean; rows: Row[] };
export type Stats = { camp?: string; capacity: number; households: number; persons: number; pending: number; rejected: number; newFamilies: number; money: { currency: string; in: number; out: number }[]; intakes: number; deliveries: number; complaintsOpened: number; complaintsClosed: number };
export type Report = { id: number; title: string; kind: string; status: ReportStatus; campId: number | null; camp: string | null; periodFrom: string; periodTo: string; summary: string; findings: string; recommendations: string; stats: Stats | Record<string, never> | null; reviewNote: string | null; reviewedBy: string | null; reviewedAt: string | null; submittedAt: string | null; createdAt: string; author: { name: string; role: string }; mine: boolean };
const send = (method: string, path: string, body?: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ'); return d; });

/** Oversight reports: written by camp oversight members, reviewed by higher oversight, printable. */
export function OversightReportsPage() {
  const nav = useNavigate();
  const [status, setStatus] = useState<ReportStatus | ''>('');
  const [page, setPage] = useState(1);
  const q = useQuery({ queryKey: ['oreports', status, page], queryFn: () => get<List>(`/oversight/reports?${new URLSearchParams({ page: String(page), ...(status ? { status } : {}) })}`), placeholderData: keepPreviousData });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <>
      <Hero title="التقارير الرقابية" sub="تقارير دورية وزيارات ميدانية يكتبها أعضاء الرقابة عن مخيماتهم، تُجمَّد فيها أرقام المخيم عند رفعها، وتراجعها الرقابة العليا. كل تقرير قابل للطباعة."
        crumbs={[{ to: '/oversight', label: 'الرقابة' }, { label: 'التقارير' }]}
        actions={d?.canWrite && <button className="hbtn pri" onClick={() => nav('/oversight/reports/new')}><Plus size={17} /> تقرير جديد</button>} />
      <div className="tabs-bar">
        {(['', 'DRAFT', 'SUBMITTED', 'REVIEWED'] as const).map((s) => <button key={s} className={cx('tab', status === s && 'on')} onClick={() => { setStatus(s); setPage(1); }}>{s ? REPORT_LABEL[s] : 'الكل'}{s && d?.counts[s] ? <em className="badge-n static">{d.counts[s]}</em> : null}</button>)}
      </div>
      {!d ? <Skeleton h={300} /> : (
        <div className="complaints">
          {d.rows.map((r) => (
            <Link key={r.id} to={`/oversight/reports/${r.id}`} className="complaint">
              <span className={`ico ${TONE[r.status]} sm`}><FileText size={17} /></span>
              <div className="c-b"><b>{r.title}</b><small>{r.kind} · {r.camp} · {dateAr(r.periodFrom)} – {dateAr(r.periodTo)} · {r.author}</small></div>
              <div className="c-tags"><Pill tone={TONE[r.status]} dot>{REPORT_LABEL[r.status]}</Pill></div>
            </Link>
          ))}
          {!d.rows.length && <div className="card"><div className="empty">لا تقارير هنا.</div></div>}
          {d.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button><span>صفحة {page} من {d.pages} · {N(d.total)}</span><button className="btn sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>التالي</button></div>}
        </div>
      )}
    </>
  );
}

/** Write or edit a draft report. */
export function ReportEditPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const { user } = useSession();
  const editing = id && id !== 'new';
  const existing = useQuery({ queryKey: ['oreport', id], queryFn: () => get<{ report: Report }>(`/oversight/reports/${id}`), enabled: !!editing });
  const camps = useQuery({ queryKey: ['camps'], queryFn: () => get<{ camps: { id: number; name: string }[] }>('/camps'), enabled: user?.role !== 'CAMP_MONITOR' && user?.role !== 'CAMP_MANAGER' });
  const weekAgo = new Date(Date.now() - 6 * 86400000).toISOString().slice(0, 10), today = new Date().toISOString().slice(0, 10);
  const [f, setF] = useState<null | { campId: string; kind: string; title: string; periodFrom: string; periodTo: string; summary: string; findings: string; recommendations: string; includeStats: boolean }>(editing ? null : { campId: '', kind: REPORT_KINDS[0], title: '', periodFrom: weekAgo, periodTo: today, summary: '', findings: '', recommendations: '', includeStats: true });
  if (editing && !f && existing.data) { const r = existing.data.report; setF({ campId: String(r.campId ?? ''), kind: r.kind, title: r.title, periodFrom: r.periodFrom, periodTo: r.periodTo, summary: r.summary, findings: r.findings, recommendations: r.recommendations, includeStats: r.stats !== null }); }
  const save = useMutation({
    mutationFn: async (andSubmit: boolean) => {
      const body = { ...f!, campId: f!.campId ? Number(f!.campId) : null };
      const rid = editing ? Number(id) : (await post<{ id: number }>('/oversight/reports', body)).id;
      if (editing) await send('PUT', `/oversight/reports/${rid}`, body);
      if (andSubmit) await post(`/oversight/reports/${rid}/submit`);
      return rid;
    },
    onSuccess: (rid) => { void qc.invalidateQueries({ queryKey: ['oreports'] }); void qc.invalidateQueries({ queryKey: ['oreport'] }); nav(`/oversight/reports/${rid}`); },
  });
  if (existing.isError) return <ErrorBox error={existing.error} />;
  if (!f) return <Skeleton h={400} />;
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v });
  return (
    <form onSubmit={(e) => { e.preventDefault(); save.mutate(false); }} style={{ display: 'contents' }}>
      <Hero title={editing ? 'تعديل التقرير' : 'تقرير رقابي جديد'} sub={user?.role === 'CAMP_MONITOR' || user?.role === 'CAMP_MANAGER' ? `عن ${user.camp?.name} — يُرفع للرقابة العليا` : 'اختر المخيم أو اتركه لتقرير عام'} crumbs={[{ to: '/oversight/reports', label: 'التقارير' }, { label: editing ? 'تعديل' : 'جديد' }]}
        actions={<><button type="submit" className="hbtn" disabled={save.isPending}>حفظ كمسودة</button><button type="button" className="hbtn pri" disabled={save.isPending} onClick={() => { if (confirm('رفع التقرير للرقابة العليا؟ لن يمكن تعديله بعد الرفع.')) save.mutate(true); }}><Send size={16} /> رفع للرقابة العليا</button></>} />
      {save.isError && <div className="err-line">{save.error.message}</div>}
      <Card title="بيانات التقرير" Icon={FileText}>
        <div className="fgrid2">
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>العنوان *</span><input className="inp" value={f.title} onChange={(e) => set('title', e.target.value)} required maxLength={160} /></label>
          <label className="fld"><span>النوع</span><select className="inp" value={f.kind} onChange={(e) => set('kind', e.target.value)}>{REPORT_KINDS.map((k) => <option key={k}>{k}</option>)}</select></label>
          {user?.role !== 'CAMP_MONITOR' && user?.role !== 'CAMP_MANAGER' && <label className="fld"><span>المخيم</span><select className="inp" value={f.campId} onChange={(e) => set('campId', e.target.value)}><option value="">تقرير عام (كل المخيمات)</option>{camps.data?.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
          <label className="fld"><span>من</span><input className="inp" type="date" value={f.periodFrom} onChange={(e) => set('periodFrom', e.target.value)} required /></label>
          <label className="fld"><span>إلى</span><input className="inp" type="date" value={f.periodTo} onChange={(e) => set('periodTo', e.target.value)} required /></label>
          <label className="check" style={{ gridColumn: '1 / -1' }}><input type="checkbox" checked={f.includeStats} onChange={(e) => set('includeStats', e.target.checked)} /> إرفاق أرقام المخيم للفترة تلقائيًا (الأسر، الصادر والوارد، المساعدات، الشكاوى) عند الرفع</label>
        </div>
      </Card>
      <Card title="المحتوى" Icon={Pencil}>
        <div className="report-fields">
          <label className="fld"><span>الملخص * <Mic onText={(t) => set('summary', joinText(f.summary, t))} /></span><textarea className="inp" rows={5} value={f.summary} onChange={(e) => set('summary', e.target.value)} required /></label>
          <label className="fld"><span>الملاحظات والمخالفات <Mic onText={(t) => set('findings', joinText(f.findings, t))} /></span><textarea className="inp" rows={7} value={f.findings} onChange={(e) => set('findings', e.target.value)} placeholder="- ملاحظة في كل سطر" /></label>
          <label className="fld"><span>التوصيات <Mic onText={(t) => set('recommendations', joinText(f.recommendations, t))} /></span><textarea className="inp" rows={6} value={f.recommendations} onChange={(e) => set('recommendations', e.target.value)} placeholder="- توصية في كل سطر" /></label>
        </div>
      </Card>
    </form>
  );
}

export function ReportPage() {
  const { id } = useParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['oreport', id], queryFn: () => get<{ report: Report; canReview: boolean }>(`/oversight/reports/${id}`) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['oreport', id] }); void qc.invalidateQueries({ queryKey: ['oreports'] }); };
  const submit = useMutation({ mutationFn: () => post(`/oversight/reports/${id}/submit`), onSuccess: refresh });
  const review = useMutation({ mutationFn: (note: string) => post(`/oversight/reports/${id}/review`, { note }), onSuccess: refresh });
  const del = useMutation({ mutationFn: () => send('DELETE', `/oversight/reports/${id}`), onSuccess: () => nav('/oversight/reports') });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={400} />;
  const { report: r, canReview } = q.data;
  return (
    <>
      <Hero title={r.title} sub={`${r.kind} · ${r.camp ?? 'كل المخيمات'} · ${dateAr(r.periodFrom)} – ${dateAr(r.periodTo)} · ${r.author.name}`} crumbs={[{ to: '/oversight/reports', label: 'التقارير' }, { label: `#${r.id}` }]}
        actions={<>
          <Link className="hbtn" to={`/print/reports/${r.id}`} target="_blank"><Printer size={16} /> طباعة</Link>
          {r.mine && r.status === 'DRAFT' && <><Link className="hbtn" to={`/oversight/reports/${r.id}/edit`}><Pencil size={16} /> تعديل</Link><button className="hbtn" onClick={() => { if (confirm('حذف المسودة؟')) del.mutate(); }}><Trash2 size={16} /></button><button className="hbtn pri" disabled={submit.isPending} onClick={() => { if (confirm('رفع التقرير للرقابة العليا؟')) submit.mutate(); }}><Send size={16} /> رفع</button></>}
          {canReview && <button className="hbtn pri" disabled={review.isPending} onClick={() => { const n = prompt('ملاحظة الرقابة العليا (اختيارية):'); if (n !== null) review.mutate(n); }}><CheckCheck size={16} /> تمّ الاطلاع</button>}
        </>} />
      {(submit.isError || review.isError || del.isError) && <div className="err-line">{(submit.error ?? review.error ?? del.error)?.message}</div>}
      <ReportBody r={r} />
    </>
  );
}

const lines = (t: string) => t.split('\n').map((l) => l.replace(/^\s*[-•]\s*/, '').trim()).filter(Boolean);
function Section({ title, children }: { title: string; children: ReactNode }) { return <section className="rep-sec"><h3>{title}</h3>{children}</section>; }

/** The report's content, shared by the screen and the printed page. */
export function ReportBody({ r }: { r: Report }) {
  const s = r.stats && 'households' in r.stats ? (r.stats as Stats) : null;
  return (
    <div className="report">
      <div className="rep-meta">
        <div><span>الحالة</span><b><Pill tone={TONE[r.status]} dot>{REPORT_LABEL[r.status]}</Pill></b></div>
        <div><span>كتبه</span><b>{r.author.name}<small> · {r.author.role}</small></b></div>
        <div><span>رُفع</span><b>{r.submittedAt ? dateAr(r.submittedAt) : '—'}</b></div>
        <div><span>المخيم</span><b>{r.camp ?? 'كل المخيمات'}</b></div>
      </div>
      <Section title="الملخص"><p className="pre">{r.summary}</p></Section>
      {s && (
        <Section title={`أرقام المخيم للفترة ${dateAr(r.periodFrom)} – ${dateAr(r.periodTo)}`}>
          <div className="rep-stats">
            <div><span>الأسر</span><b>{N(s.households)}</b><small>{N(s.persons)} فردًا</small></div>
            <div><span>أسر جديدة في الفترة</span><b>{N(s.newFamilies)}</b><small>{N(s.pending)} بانتظار الاعتماد · {N(s.rejected)} مرفوضة</small></div>
            <div><span>مساعدات واردة</span><b>{N(s.intakes)}</b><small>شحنات عينية</small></div>
            <div><span>تسليمات للأسر</span><b>{N(s.deliveries)}</b></div>
            <div><span>الشكاوى</span><b>{N(s.complaintsOpened)}</b><small>جديدة · {N(s.complaintsClosed)} أُغلقت</small></div>
            {s.money.map((m) => <div key={m.currency}><span>المال ({m.currency})</span><b>{N(Math.round(m.in - m.out))}</b><small>وارد {N(Math.round(m.in))} · صادر {N(Math.round(m.out))}</small></div>)}
          </div>
        </Section>
      )}
      {r.findings && <Section title="الملاحظات والمخالفات"><ol>{lines(r.findings).map((l, i) => <li key={i}>{l}</li>)}</ol></Section>}
      {r.recommendations && <Section title="التوصيات"><ol>{lines(r.recommendations).map((l, i) => <li key={i}>{l}</li>)}</ol></Section>}
      {r.status === 'REVIEWED' && <Section title="ملاحظة الرقابة العليا"><p className="pre">{r.reviewNote || 'تمّ الاطلاع دون ملاحظات.'}</p><small className="muted">{r.reviewedBy} · {r.reviewedAt && dateAr(r.reviewedAt)}</small></Section>}
    </div>
  );
}

/** The printable report: letterhead, content and signatures. */
export function ReportPrintPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['oreport', id], queryFn: () => get<{ report: Report }>(`/oversight/reports/${id}`) });
  if (q.isError) return <div style={{ padding: 24 }}><ErrorBox error={q.error} /></div>;
  if (!q.data) return <div className="empty" style={{ paddingTop: 80 }}>جارٍ تجهيز التقرير…</div>;
  const r = q.data.report;
  return (
    <div className="sheet report-print">
      <div className="sheet-tools no-print"><b>{r.title}</b><PrintBack /><button className="btn pri" onClick={() => window.print()}><Printer size={16} /> طباعة / PDF</button></div>
      <article className="sheet-page">
        <header className="sheet-h">
          <img src="/icon-192.png" width={50} height={50} alt="" />
          <div><h1>{r.title}</h1><p>إيواء · الرقابة والتدقيق · {r.kind} · {r.camp ?? 'كل المخيمات'}</p></div>
          <div className="sheet-day"><b>تقرير رقم {r.id}</b><small>{dateAr(r.periodFrom)} – {dateAr(r.periodTo)}</small></div>
        </header>
        <ReportBody r={r} />
        <footer className="rep-sign">
          <div><span>كاتب التقرير</span><b>{r.author.name}</b><i>التوقيع: ................................</i></div>
          <div><span>الرقابة العليا</span><b>{r.reviewedBy ?? ''}</b><i>التوقيع: ................................</i></div>
        </footer>
        <p className="sheet-f"><span>طُبع من إيواء · {new Date().toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' })}</span></p>
      </article>
    </div>
  );
}
