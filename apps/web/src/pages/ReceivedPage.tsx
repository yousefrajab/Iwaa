import { AID_LABEL, AID_TYPES, type AidType } from '@iwaa/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Hourglass, ListChecks, PackageCheck, Search, Users } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { dateAr, get, N, timeAr } from '../lib/api';
import { download } from '../lib/download';

type Row = { id: number; at: string; method: string; camp: string; project: string; projectId: number; aid: string; unit: string; agent: string | null; family: { id: number; code: string; headName: string; nationalId: string; size: number; section: string | null; deleted: boolean } | null };
type Reg = { total: number; families: number; pages: number; page: number; byProject: { id: number; name: string; count: number }[]; projects: { id: number; name: string }[]; camps: { id: number; name: string }[]; rows: Row[] };
type Ben = { noList?: boolean; project: { id: number; name: string; unit: string; aid: string; stage: string }; delivered: number; pending: number; total: number; pages: number; page: number; rows: { id: number; rank: number; camp: string; status: string; slotAt: string | null; receivedAt: string | null; family: { id: number; code: string; headName: string; nationalId: string; size: number; phone: string } }[] };
const METHOD: Record<string, string> = { QR: 'مسح QR', SMS: 'رمز SMS', MANUAL: 'يدوي', SIGNATURE: 'توقيع', PAPER: 'كشف ورقي سابق', ID: 'هوية' };

/** The register of who received what, and each project's beneficiary list (received / not yet). For oversight, managers and admins within their own scope. */
export function ReceivedPage() {
  const [tab, setTab] = useState<'received' | 'list'>('received');
  const [f, setF] = useState({ camp: '', project: '', aid: '', from: '', to: '', q: '', status: 'all', page: 1 });
  const set = (patch: Partial<typeof f>) => setF((x) => ({ ...x, page: 1, ...patch }));
  const qs = (extra: Record<string, string> = {}) => new URLSearchParams(Object.entries({ ...f, ...extra }).filter(([, v]) => v !== '' && v !== 'all') as [string, string][]).toString();
  const reg = useQuery({ queryKey: ['received', qs()], queryFn: () => get<Reg>(`/received?${qs()}`), placeholderData: keepPreviousData, enabled: tab === 'received' });
  const projects = reg.data?.projects ?? [];
  const listProject = f.project || String(reg.data?.byProject[0]?.id ?? projects[0]?.id ?? '');
  const ben = useQuery({ queryKey: ['beneficiaries', qs({ project: listProject })], queryFn: () => get<Ben>(`/received/beneficiaries?${qs({ project: listProject })}`), placeholderData: keepPreviousData, enabled: tab === 'list' && !!listProject });
  // The project and camp pickers need the lists even on the beneficiary tab.
  useQuery({ queryKey: ['received', 'lists'], queryFn: () => get<Reg>('/received?page=1'), enabled: tab === 'list' && !reg.data });
  const [busy, setBusy] = useState(false);
  const exp = async () => { setBusy(true); try { await download(`/received/export?${qs({ kind: tab === 'list' ? 'beneficiaries' : 'received', project: tab === 'list' ? listProject : f.project })}`); } catch (e) { alert((e as Error).message || 'تعذّر تنزيل الملف.'); } finally { setBusy(false); } };
  const d = reg.data, b = ben.data;
  const pageNow = tab === 'received' ? d : b;

  return (
    <>
      <Hero title="سجل المستلمين وكشف المستفيدين" sub="من استلم أي مساعدة ومتى وعلى يد من، وكشف مستفيدي كل مشروع: من استلم ومن لم يستلم بعد."
        actions={<button className="hbtn pri" disabled={busy} onClick={() => void exp()}><Download size={17} /> {busy ? 'جارٍ التجهيز…' : 'تصدير Excel'}</button>}>
        {tab === 'received' && d && (
          <Glass>
            <GlassKpi label="عمليات التسليم" Icon={PackageCheck} value={N(d.total)} note="حسب الفلاتر الحالية" />
            <GlassKpi label="أسر استلمت" Icon={Users} value={N(d.families)} note="أسر مختلفة" />
            <GlassKpi label="أكثر مشروع تسليمًا" Icon={ListChecks} value={d.byProject[0] ? N(d.byProject[0].count) : 0} note={d.byProject[0]?.name ?? '—'} />
          </Glass>
        )}
        {tab === 'list' && b && (
          <Glass>
            <GlassKpi label="في الكشف" Icon={ListChecks} value={N(b.delivered + b.pending)} note={b.project.name} />
            <GlassKpi label="استلموا" Icon={CheckCircle2} value={N(b.delivered)} note={`${b.delivered + b.pending ? Math.round((b.delivered / (b.delivered + b.pending)) * 100) : 0}% من الكشف`} tone="up" />
            <GlassKpi label="لم يستلموا بعد" Icon={Hourglass} value={N(b.pending)} note={b.project.unit} />
          </Glass>
        )}
      </Hero>

      <div className="tabs-bar">
        <button className={`tab${tab === 'received' ? ' on' : ''}`} onClick={() => setTab('received')}>سجل الاستلام</button>
        <button className={`tab${tab === 'list' ? ' on' : ''}`} onClick={() => setTab('list')}>كشف المستفيدين</button>
      </div>

      <div className="proj-tools">
        <div className="row-tools" style={{ flexWrap: 'wrap' }}>
          <label className="search sm"><Search size={15} /><input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="اسم أو رقم هوية أو رمز الأسرة" /></label>
          {(d?.camps.length ?? 0) > 1 && <select className="inp" value={f.camp} onChange={(e) => set({ camp: e.target.value })} aria-label="المخيم"><option value="">كل المخيمات</option>{d?.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <select className="inp" value={tab === 'list' ? listProject : f.project} onChange={(e) => set({ project: e.target.value })} aria-label="المشروع">{tab === 'received' && <option value="">كل المشاريع</option>}{projects.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select>
          {tab === 'received' ? (
            <>
              <select className="inp" value={f.aid} onChange={(e) => set({ aid: e.target.value })} aria-label="نوع المساعدة"><option value="">كل الأنواع</option>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t as AidType]}</option>)}</select>
              <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>من<input className="inp" type="date" value={f.from} onChange={(e) => set({ from: e.target.value })} /></label>
              <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>إلى<input className="inp" type="date" value={f.to} onChange={(e) => set({ to: e.target.value })} /></label>
            </>
          ) : (
            <select className="inp" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="الحالة"><option value="all">الكل</option><option value="delivered">استلموا</option><option value="pending">لم يستلموا بعد</option></select>
          )}
        </div>
      </div>

      {(reg.isError || ben.isError) && <ErrorBox error={reg.error ?? ben.error} />}

      {tab === 'received' ? (
        <Card title="سجل الاستلام" hint={d ? `${N(d.total)} عملية` : undefined} Icon={PackageCheck} tone="teal" flush right={<Pager d={d} set={(p) => setF({ ...f, page: p })} />}>
          {!d ? <Skeleton h={300} /> : (
            <div className="scroll"><table>
              <thead><tr><th>التاريخ</th><th>الأسرة</th><th>الهوية</th><th>المخيم</th><th>المشروع</th><th>النوع</th><th>الإثبات</th><th>المندوب</th></tr></thead>
              <tbody>
                {d.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="muted">{dateAr(r.at)}<small className="sub">{timeAr(r.at)}</small></td>
                    <td>{r.family ? <Link to={`/households/${r.family.id}`}><b>{r.family.headName}</b></Link> : <span className="muted">أسرة محذوفة</span>}{r.family && <small className="sub mono">{r.family.code}{r.family.section ? ` · ${r.family.section}` : ''}</small>}</td>
                    <td className="mono">{r.family?.nationalId ?? '—'}</td><td>{r.camp}</td><td>{r.project}</td><td><Pill tone="sky">{r.aid}</Pill></td><td>{METHOD[r.method] ?? r.method}</td><td>{r.agent ?? '—'}</td>
                  </tr>
                ))}
                {!d.rows.length && <tr><td colSpan={8}><div className="empty">لا عمليات تسليم تطابق الفلاتر.</div></td></tr>}
              </tbody>
            </table></div>
          )}
        </Card>
      ) : (
        <Card title={b ? `كشف المستفيدين — ${b.project.name}` : 'كشف المستفيدين'} hint={b ? `${N(b.total)} أسرة` : undefined} Icon={ListChecks} tone="violet" flush right={<Pager d={b} set={(p) => setF({ ...f, page: p })} />}>
          {b?.noList && <div className="fam-note" style={{ margin: 14 }}>سُلّم هذا المشروع بدون كشف مسبق: القائمة أدناه هي الأسر التي استلمت فعلًا.</div>}
          {!listProject ? <div className="empty">لا مشاريع ضمن نطاقك.</div> : !b ? <Skeleton h={300} /> : (
            <div className="scroll"><table>
              <thead><tr><th>#</th><th>الأسرة</th><th>الهوية</th><th>الجوال</th><th>الأفراد</th><th>المخيم</th><th>الحالة</th></tr></thead>
              <tbody>
                {b.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="num">{r.rank}</td>
                    <td><Link to={`/households/${r.family.id}`}><b>{r.family.headName}</b></Link><small className="sub mono">{r.family.code}</small></td>
                    <td className="mono">{r.family.nationalId}</td><td className="mono">{r.family.phone}</td><td className="num">{r.family.size}</td><td>{r.camp}</td>
                    <td>{r.status === 'DELIVERED' ? <Pill tone="pri" dot>استلم{r.receivedAt ? ` · ${dateAr(r.receivedAt)}` : ''}</Pill> : <Pill tone="amber" dot>لم يستلم بعد</Pill>}</td>
                  </tr>
                ))}
                {!b.rows.length && <tr><td colSpan={7}><div className="empty">لا أسر في الكشف تطابق الفلاتر.</div></td></tr>}
              </tbody>
            </table></div>
          )}
        </Card>
      )}
      {pageNow && null}
    </>
  );
}

function Pager({ d, set }: { d?: { page: number; pages: number }; set: (p: number) => void }) {
  if (!d) return null;
  return (
    <div className="chips">
      <button className="ib" disabled={d.page <= 1} onClick={() => set(d.page - 1)} aria-label="الصفحة السابقة"><ChevronRight size={18} /></button>
      <span className="muted" style={{ fontSize: 13 }}>{d.page} / {d.pages}</span>
      <button className="ib" disabled={d.page >= d.pages} onClick={() => set(d.page + 1)} aria-label="الصفحة التالية"><ChevronLeft size={18} /></button>
    </div>
  );
}
