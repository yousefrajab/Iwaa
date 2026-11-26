import { AID_LABEL, AID_TYPES, STAGE_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Sparkles, BadgeCheck, Ban, Download, ExternalLink, FileBadge, Printer, ScrollText, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { QrCode } from '../components/qr';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { ago, dateAr, get, N, post } from '../lib/api';
import { Mic, joinText } from '../components/voice';
import { download } from '../lib/download';

type Row = { id: number; code: string; kind: 'PROJECT' | 'PERIOD'; title: string; issuedAt: string; revoked: boolean; by: string };
type Camp = { id: number; name: string; quota: number; accepted?: number; delivered: number; families?: number; pct: number };
type Snap =
  | { kind: 'PROJECT'; generatedAt: string; project: { id: number; name: string; donor: string; aid: string; unit: string; stage: ProjectStage; startsAt: string; endsAt: string; note: string | null }; totals: { quota: number; delivered: number; pct: number; remaining: number; families: number; persons: number; camps: number }; camps: Camp[]; beneficiaries: { families: number; persons: number; femaleHeaded: number; disabled: number; orphans: number; pregnant: number; chronic: number; levels: Record<'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW', number> }; timeline: { weekStart: string; count: number }[]; methods: Record<string, number>; firstDeliveryAt: string | null; lastDeliveryAt: string | null }
  | { kind: 'PERIOD'; generatedAt: string; period: { from: string | null; to: string | null }; camps: { id: number; name: string }[]; totals: { projects: number; quota: number; delivered: number; pct: number; families: number; active: number }; byAid: { name: string; projects: number; quota: number; delivered: number }[]; byDonor: { name: string; projects: number; quota: number; delivered: number }[]; projects: { name: string; donor: string; aid: string; unit: string; stage: ProjectStage; startsAt: string; endsAt: string; quota: number; delivered: number; pct: number }[] };
type ActSnap = { total: number; participants: number; photos: number; truncated: boolean; byKind: { kind: string; count: number }[]; items: { id: number; camp: string; kind: string; title: string; heldOn: string; participants: number | null; notes: string | null; photoCount: number; photos: number[] }[] };
type Full = { id: number; code: string; verifyKey: string; kind: 'PROJECT' | 'PERIOD'; title: string; notes: string | null; issuedAt: string; revoked: boolean; by: { name: string; role: string } | null; snapshot: Snap & { activities?: ActSnap } };
const LEVEL: Record<string, string> = { CRITICAL: 'حرجة', HIGH: 'مرتفعة', MEDIUM: 'متوسطة', LOW: 'منخفضة' };

/** Issue an official, numbered report (one project, or a period across all aid) and see the ones already issued. */
export function OfficialReportsPage() {
  const nav = useNavigate();
  const qc = useQueryClient();
  const list = useQuery({ queryKey: ['official'], queryFn: () => get<{ reports: Row[] }>('/official') });
  const projects = useQuery({ queryKey: ['official', 'projects'], queryFn: () => get<{ projects: { id: number; name: string; aid: string }[] }>('/official/projects') });
  const [kind, setKind] = useState<'PROJECT' | 'PERIOD'>('PROJECT');
  const [f, setF] = useState({ projectId: '', from: '', to: '', aid: '', title: '', notes: '' });
  const [acts, setActs] = useState(true);
  const issue = useMutation({
    mutationFn: () => post<{ id: number }>('/official', { kind, projectId: kind === 'PROJECT' ? Number(f.projectId) : undefined, from: f.from || undefined, to: f.to || undefined, aid: f.aid || undefined, title: f.title || undefined, includeActivities: acts, notes: f.notes || undefined }),
    onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['official'] }); nav(`/print/official/${r.id}`); },
  });
  const draft = useMutation({
    mutationFn: () => post<{ text: string; source: 'ai' | 'template' }>('/ai/draft-notes', { kind, projectId: kind === 'PROJECT' ? Number(f.projectId) : undefined, from: f.from || undefined, to: f.to || undefined, aid: f.aid || undefined }),
    onSuccess: (r) => setF((s) => ({ ...s, notes: r.text })),
  });
  const revoke = useMutation({ mutationFn: (id: number) => post(`/official/${id}/revoke`), onSuccess: () => void qc.invalidateQueries({ queryKey: ['official'] }) });
  if (list.isError) return <ErrorBox error={list.error} />;
  const ready = kind === 'PROJECT' ? !!f.projectId : true;
  return (
    <>
      <Hero title="التقارير الرسمية" sub="تقارير مرقّمة تُسلَّم للجهات المانحة والشركاء: أرقامها تُجمَّد لحظة الإصدار، وتُطبع بتواقيع المسؤولين، ويمكن لأي جهة التحقق من صحتها بمسح رمز QR (دون أسماء أسر)." />
      <Card title="إصدار تقرير جديد" Icon={FileBadge} tone="violet">
        <div className="seg big" style={{ marginBottom: 14 }}>
          <button type="button" className={kind === 'PROJECT' ? 'on' : ''} onClick={() => setKind('PROJECT')}>تقرير مشروع</button>
          <button type="button" className={kind === 'PERIOD' ? 'on' : ''} onClick={() => setKind('PERIOD')}>تقرير فترة (كل المساعدات)</button>
        </div>
        <div className="fgrid2">
          {kind === 'PROJECT' ? (
            <label className="fld" style={{ gridColumn: '1 / -1' }}><span>المشروع *</span><select className="inp" value={f.projectId} onChange={(e) => setF({ ...f, projectId: e.target.value })}><option value="">اختر المشروع…</option>{projects.data?.projects.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.aid}</option>)}</select></label>
          ) : (
            <>
              <label className="fld"><span>من</span><input className="inp" type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
              <label className="fld"><span>إلى</span><input className="inp" type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
              <label className="fld"><span>نوع المساعدة</span><select className="inp" value={f.aid} onChange={(e) => setF({ ...f, aid: e.target.value })}><option value="">كل الأنواع</option>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t as AidType]}</option>)}</select></label>
            </>
          )}
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>عنوان التقرير (اختياري)</span><input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={200} placeholder="يُولَّد تلقائيًا إن تركته فارغًا" /></label>
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>ملاحظات تظهر في التقرير (اختياري) <Mic onText={(t) => setF((s) => ({ ...s, notes: joinText(s.notes, t) }))} /> <button type="button" className="mic" disabled={!ready || draft.isPending} onClick={() => draft.mutate()} title="يكتب مسودة من أرقام التقرير، وتراجعها وتعدّلها قبل الإصدار"><Sparkles size={14} /><span>{draft.isPending ? 'جارٍ الكتابة…' : 'اقتراح صياغة بالذكاء'}</span></button></span><textarea className="inp" rows={3} value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} maxLength={1500} style={{ height: 'auto', padding: 10 }} placeholder="مثال: تحديات التوزيع، توصيات، شكر للجهة المانحة…" /></label>
        </div>
        <label style={{ display: 'flex', gap: 8, alignItems: 'center', marginTop: 12, fontSize: 13.5 }}><input type="checkbox" checked={acts} onChange={(e) => setActs(e.target.checked)} /> تضمين أنشطة المخيمات الموثّقة (مع صورها) خلال فترة التقرير</label>
        <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center' }}>
          <button className="btn pri" disabled={!ready || issue.isPending} onClick={() => issue.mutate()}><BadgeCheck size={16} /> {issue.isPending ? 'جارٍ الإصدار…' : 'إصدار وفتح للطباعة'}</button>
          <small className="muted">تُجمَّد الأرقام عند الإصدار: لو تغيّرت البيانات لاحقًا يبقى التقرير كما صدر.</small>
        </div>
        {draft.isError && <div className="err-line">{(draft.error as Error).message}</div>}
        {issue.isError && <div className="err-line">{(issue.error as Error).message}</div>}
      </Card>

      <Card title="التقارير الصادرة" Icon={ScrollText} tone="teal" flush>
        {!list.data ? <Skeleton h={200} /> : (
          <div className="scroll"><table>
            <thead><tr><th>الرقم</th><th>العنوان</th><th>النوع</th><th>أصدره</th><th>الحالة</th><th /></tr></thead>
            <tbody>
              {list.data.reports.map((r) => (
                <tr key={r.id}>
                  <td><b className="mono">{r.code}</b></td>
                  <td>{r.title}<small className="sub">{dateAr(r.issuedAt)} · {ago(r.issuedAt)}</small></td>
                  <td>{r.kind === 'PROJECT' ? 'مشروع' : 'فترة'}</td><td>{r.by}</td>
                  <td>{r.revoked ? <Pill tone="rose" dot>مُلغى</Pill> : <Pill tone="pri" dot>ساري</Pill>}</td>
                  <td><div className="chips" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <Link className="btn sm" to={`/print/official/${r.id}`}><Printer size={13} /> عرض / طباعة</Link>
                    <button className="btn sm" onClick={() => void download(`/official/${r.id}/export`)}><Download size={13} /> Excel</button>
                    {!r.revoked && <button className="ib sm" title="إلغاء التقرير" onClick={() => { if (confirm(`إلغاء ${r.code}؟ سيظهر «ملغى» عند التحقق منه.`)) revoke.mutate(r.id); }}><Ban size={14} /></button>}
                  </div></td>
                </tr>
              ))}
              {!list.data.reports.length && <tr><td colSpan={6}><div className="empty">لا تقارير صادرة بعد.</div></td></tr>}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}

const Bar = ({ v, c = 'var(--pri)' }: { v: number; c?: string }) => <span className="or-bar"><i style={{ width: `${Math.min(100, v)}%`, background: c }} /></span>;

/** The printable official report: A4, letterhead, figures, tables, signature lines and a QR to verify it. */
export function OfficialReportPrint() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['official', id], queryFn: () => get<Full>(`/official/${id}`) });
  if (q.isError) return <div style={{ padding: 40 }}><ErrorBox error={q.error} /></div>;
  const r = q.data;
  if (!r) return <div style={{ padding: 40 }}><Skeleton h={500} /></div>;
  const s = r.snapshot;
  const verify = `${location.origin}/verify/${r.code}?k=${r.verifyKey}`;
  return (
    <div className="or-wrap">
      <div className="or-bar-top no-print"><Link className="btn" to="/official-reports">← التقارير الرسمية</Link><button className="btn pri" onClick={() => window.print()}><Printer size={16} /> طباعة / حفظ PDF</button><button className="btn" onClick={() => void download(`/official/${r.id}/export`)}><Download size={16} /> Excel</button></div>
      <article className="or-page">
        {r.revoked && <div className="or-revoked">هذا التقرير مُلغى</div>}
        <header className="or-head">
          <img src="/favicon.svg" alt="" width={64} height={64} />
          <div><b>منصة إيواء</b><span>لإدارة مخيمات الإيواء والإغاثة</span></div>
          <div className="or-meta"><span>رقم التقرير</span><b className="mono">{r.code}</b><span>تاريخ الإصدار</span><b>{dateAr(r.issuedAt)}</b></div>
        </header>
        <h1>{r.title}</h1>
        <p className="or-sub">{s.kind === 'PROJECT' ? `${s.project.aid} · الجهة المانحة: ${s.project.donor} · فترة التنفيذ ${dateAr(s.project.startsAt)} – ${dateAr(s.project.endsAt)} · ${STAGE_LABEL[s.project.stage]}` : `المساعدات ${s.period.from ? `من ${s.period.from}` : ''} ${s.period.to ? `إلى ${s.period.to}` : ''} · ${s.camps.length} مخيمات`}</p>

        {s.kind === 'PROJECT' ? (
          <>
            <section className="or-kpis">
              <div><span>الحصة المخصصة</span><b>{N(s.totals.quota)}</b><small>{s.project.unit}</small></div>
              <div><span>المسلَّم فعليًا</span><b>{N(s.totals.delivered)}</b><small>{s.project.unit}</small></div>
              <div><span>نسبة الإنجاز</span><b>{s.totals.pct}%</b><small>من الحصة</small></div>
              <div><span>أسر استفادت</span><b>{N(s.totals.families)}</b><small>{N(s.totals.persons)} فردًا</small></div>
            </section>
            <h2>التوزيع حسب المخيم</h2>
            <table className="or-t"><thead><tr><th>المخيم</th><th>الحصة</th><th>المسلَّم</th><th>أسر</th><th>الإنجاز</th></tr></thead><tbody>
              {s.camps.map((c) => <tr key={c.id}><td>{c.name}</td><td>{N(c.quota)}</td><td>{N(c.delivered)}</td><td>{N(c.families ?? 0)}</td><td><Bar v={c.pct} /> {c.pct}%</td></tr>)}
            </tbody></table>
            <div className="or-cols">
              <div>
                <h2>من استفاد؟ (مجاميع بلا أسماء)</h2>
                <table className="or-t"><tbody>
                  <tr><td>أسر تعيلها نساء</td><td>{N(s.beneficiaries.femaleHeaded)} ({s.beneficiaries.families ? Math.round((s.beneficiaries.femaleHeaded / s.beneficiaries.families) * 100) : 0}%)</td></tr>
                  <tr><td>أسر فيها ذوو إعاقة</td><td>{N(s.beneficiaries.disabled)}</td></tr>
                  <tr><td>أسر فيها أيتام</td><td>{N(s.beneficiaries.orphans)}</td></tr>
                  <tr><td>أسر فيها حوامل</td><td>{N(s.beneficiaries.pregnant)}</td></tr>
                  <tr><td>أسر فيها مرضى مزمنون</td><td>{N(s.beneficiaries.chronic)}</td></tr>
                </tbody></table>
              </div>
              <div>
                <h2>مستوى هشاشة الأسر</h2>
                <table className="or-t"><tbody>{(Object.keys(LEVEL) as (keyof typeof s.beneficiaries.levels)[]).map((l) => <tr key={l}><td>{LEVEL[l]}</td><td><Bar v={s.beneficiaries.families ? (s.beneficiaries.levels[l] / s.beneficiaries.families) * 100 : 0} c={l === 'CRITICAL' ? '#e0344f' : l === 'HIGH' ? '#e8930c' : l === 'MEDIUM' ? '#1683d8' : '#0e9f75'} /> {N(s.beneficiaries.levels[l])}</td></tr>)}</tbody></table>
              </div>
            </div>
            <div className="or-cols">
              <div>
                <h2>الجدول الزمني للتسليم</h2>
                <table className="or-t"><tbody>{s.timeline.map((t) => <tr key={t.weekStart}><td>أسبوع {dateAr(t.weekStart)}</td><td>{N(t.count)}</td></tr>)}{!s.timeline.length && <tr><td colSpan={2}>لا تسليمات.</td></tr>}</tbody></table>
              </div>
            </div>
          </>
        ) : (
          <>
            <section className="or-kpis">
              <div><span>المشاريع</span><b>{N(s.totals.projects)}</b><small>{s.totals.active} في التسليم</small></div>
              <div><span>إجمالي الحصص</span><b>{N(s.totals.quota)}</b></div>
              <div><span>المسلَّم</span><b>{N(s.totals.delivered)}</b><small>{s.totals.pct}% من الحصص</small></div>
              <div><span>أسر استفادت</span><b>{N(s.totals.families)}</b></div>
            </section>
            <h2>المشاريع</h2>
            <table className="or-t"><thead><tr><th>المشروع</th><th>الجهة المانحة</th><th>النوع</th><th>الحصة</th><th>المسلَّم</th><th>الإنجاز</th></tr></thead><tbody>
              {s.projects.map((p, i) => <tr key={i}><td>{p.name}</td><td>{p.donor}</td><td>{p.aid}</td><td>{N(p.quota)}</td><td>{N(p.delivered)}</td><td>{p.pct}%</td></tr>)}
            </tbody></table>
            <div className="or-cols">
              <div><h2>حسب نوع المساعدة</h2><table className="or-t"><tbody>{s.byAid.map((g) => <tr key={g.name}><td>{g.name}</td><td>{N(g.delivered)} من {N(g.quota)}</td></tr>)}</tbody></table></div>
              <div><h2>حسب الجهة المانحة</h2><table className="or-t"><tbody>{s.byDonor.map((g) => <tr key={g.name}><td>{g.name}</td><td>{N(g.delivered)} من {N(g.quota)}</td></tr>)}</tbody></table></div>
            </div>
          </>
        )}

        {s.activities && (
          <section className="or-acts">
            <h2>الأنشطة والفعاليات الموثّقة خلال الفترة</h2>
            <section className="or-kpis">
              <div><span>عدد الأنشطة</span><b>{N(s.activities.total)}</b></div>
              <div><span>المشاركون</span><b>{N(s.activities.participants)}</b><small>مجموع الحضور المسجَّل</small></div>
              <div><span>صور التوثيق</span><b>{N(s.activities.photos)}</b></div>
              <div><span>أكثر الأنواع</span><b style={{ fontSize: 15 }}>{s.activities.byKind[0]?.kind ?? '—'}</b><small>{s.activities.byKind[0] ? `${N(s.activities.byKind[0].count)} نشاط` : ''}</small></div>
            </section>
            <table className="or-t"><thead><tr><th>التاريخ</th><th>النوع</th><th>النشاط</th><th>المخيم</th><th>المشاركون</th></tr></thead><tbody>
              {s.activities.items.map((a) => <tr key={a.id}><td>{dateAr(a.heldOn)}</td><td>{a.kind}</td><td>{a.title}</td><td>{a.camp}</td><td>{a.participants != null ? N(a.participants) : '—'}</td></tr>)}
            </tbody></table>
            {s.activities.truncated && <p className="or-note-small">يعرض الجدول أول {s.activities.items.length} نشاطًا من {N(s.activities.total)}.</p>}
            {s.activities.items.some((a) => a.photos.length) && (
              <div className="or-photos">
                {s.activities.items.filter((a) => a.photos.length).map((a) => (
                  <figure key={a.id}>
                    <div>{a.photos.map((p) => <img key={p} src={`/api/v1/activities/photos/${p}`} alt="" loading="lazy" onError={(e) => { e.currentTarget.style.display = 'none'; }} />)}</div>
                    <figcaption>{a.title} · {dateAr(a.heldOn)}</figcaption>
                  </figure>
                ))}
              </div>
            )}
          </section>
        )}

        {r.notes && <><h2>ملاحظات</h2><p className="or-notes">{r.notes}</p></>}

        <section className="or-sign">
          {['مدير المخيم', 'عضو الرقابة', 'المشرف / الجهة المعتمدة'].map((t) => <div key={t}><span>{t}</span><i /><small>الاسم والتوقيع والتاريخ</small></div>)}
        </section>
        <footer className="or-foot">
          <QrCode text={verify} size={92} />
          <div>
            <b><ShieldCheck size={14} /> للتحقق من صحة هذا التقرير</b>
            <span>امسح الرمز أو افتح: <span dir="ltr" className="mono">{verify.replace(/^https?:\/\//, '')}</span></span>
            <span>أُعدّ آليًا من بيانات منصة إيواء بتاريخ {dateAr(r.snapshot.generatedAt)}{r.by ? ` · أصدره: ${r.by.name}` : ''}. الأرقام مجمّعة ولا تتضمن أسماء أو أرقام هوية.</span>
          </div>
          <b className="mono or-code">{r.code}</b>
        </footer>
      </article>
    </div>
  );
}

/** Public page: is this printed report genuine? Totals only. */
export function VerifyPage() {
  const { code } = useParams();
  const k = new URLSearchParams(location.search).get('k') ?? '';
  const q = useQuery({ queryKey: ['verify', code, k], queryFn: () => get<{ valid: boolean; revoked: boolean; code: string; title: string; kind: string; issuedAt: string; totals: Record<string, number>; project: { name: string; donor: string; aid: string } | null; period: { from: string | null; to: string | null } | null }>(`/public/verify/${code}?k=${encodeURIComponent(k)}`), retry: false });
  const bad = q.isError;
  const d = q.data;
  return (
    <div className="fam"><div className="fam-wrap">
      <div className="fam-brand"><img src="/favicon.svg" width={40} height={40} alt="" /><div><b>إيواء</b><small>التحقق من التقارير</small></div></div>
      {q.isLoading ? <p className="muted">جارٍ التحقق…</p> : bad || !d ? (
        <div className="fam-card" style={{ borderColor: 'var(--rose)' }}><h1 style={{ color: 'var(--rose)' }}>لم يُعثر على التقرير</h1><p className="muted">الرمز أو مفتاح التحقق غير صحيح. تأكد من مسح الرمز المطبوع على التقرير نفسه.</p></div>
      ) : (
        <div className="fam-card" style={{ borderColor: d.revoked ? 'var(--rose)' : 'var(--pri)' }}>
          <h1 style={{ color: d.revoked ? 'var(--rose)' : 'var(--pri)' }}>{d.revoked ? '⚠️ تقرير مُلغى' : '✔ تقرير صحيح'}</h1>
          <p style={{ margin: 0 }}>صدر هذا التقرير عن منصة إيواء برقم <b className="mono">{d.code}</b> بتاريخ {dateAr(d.issuedAt)}.</p>
          <b>{d.title}</b>
          {d.project && <span className="muted">{d.project.aid} · الجهة المانحة: {d.project.donor}</span>}
          <div className="fam-kv">
            {'quota' in d.totals && <div><small>الحصة</small><b>{N(d.totals.quota)}</b></div>}
            {'delivered' in d.totals && <div><small>المسلَّم</small><b>{N(d.totals.delivered)}</b></div>}
            {'pct' in d.totals && <div><small>الإنجاز</small><b>{d.totals.pct}%</b></div>}
            {'families' in d.totals && <div><small>أسر استفادت</small><b>{N(d.totals.families)}</b></div>}
          </div>
          <small className="muted">الصفحة تعرض المجاميع فقط، ولا تحتوي أسماء أو أرقام هوية. قارن هذه الأرقام بالتقرير المطبوع.</small>
          <Link to="/" className="lnk"><ExternalLink size={12} /> صفحة إيواء</Link>
        </div>
      )}
    </div></div>
  );
}
