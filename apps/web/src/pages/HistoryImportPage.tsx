import { AID_LABEL, AID_TYPES, type AidType } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Clock3, Download, FileSpreadsheet, History, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { Link } from 'react-router';
import { Card, Hero, Pill } from '../components/ui';
import { ApiError, dateAr, get, N, post } from '../lib/api';
import { download, fileToBase64 } from '../lib/download';

type Sample = { row: number; id: string; name: string; why: string; at: string | null; family?: { id: number; code: string; headName: string } };
type Preview = { fileName: string; columns: { id: string; name: string | null; date: string | null }; project: { name: string; unit: string; isNew: boolean }; total: number; summary: Record<'ok' | 'already' | 'notFound' | 'deleted' | 'outOfScope' | 'duplicate' | 'invalid', number>; samples: Record<string, Sample[]> };
type Done = { projectId: number; delivered: number; skippedAlready: number; waiting: number; deleted: number; outOfScope: number; duplicate: number; invalid: number };
const UNITS: Record<AidType, string> = { FOOD: 'سلة', SHELTER: 'خيمة', WATER: 'قسيمة', HYGIENE: 'طرد', BABY: 'طرد', CLOTHES: 'كسوة', CASH: 'مبلغ', OTHER: 'وحدة' };
const today = () => new Date().toISOString().slice(0, 10);

const LABEL: Record<string, { t: string; tone: 'pri' | 'amber' | 'rose' | 'sky' | 'violet' }> = {
  ok: { t: 'سيُسجَّل لهم الاستلام', tone: 'pri' }, notFound: { t: 'أسرهم غير مسجّلة (يُحفظون بانتظار التسجيل)', tone: 'amber' }, already: { t: 'مسجّل لهم من قبل', tone: 'sky' },
  outOfScope: { t: 'خارج نطاقك', tone: 'rose' }, deleted: { t: 'أسر محذوفة', tone: 'rose' }, duplicate: { t: 'مكررون في الملف', tone: 'violet' }, invalid: { t: 'بيانات غير صالحة', tone: 'rose' },
};

/** Upload who received an aid before the platform (paper lists): matched by ID number, recorded with the real date; unregistered ones wait for their family. */
export function HistoryImportPage() {
  const qc = useQueryClient();
  const [mode, setMode] = useState<'new' | 'existing'>('new');
  const [existingId, setExistingId] = useState('');
  const [f, setF] = useState({ name: '', donorName: '', aidType: 'FOOD' as AidType, aidLabel: '', unit: 'سلة', date: '' });
  const [defaultDate, setDefaultDate] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const [tab, setTab] = useState('ok');
  const [done, setDone] = useState<Done | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const projects = useQuery({ queryKey: ['history', 'projects'], queryFn: () => get<{ projects: { id: number; name: string; aid: string; stage: string }[] }>('/history/projects') });
  const pending = useQuery({ queryKey: ['history', 'pending'], queryFn: () => get<{ total: number; rows: { id: number; nationalId: string; name: string | null; receivedAt: string; project: string }[] }>('/history/pending') });

  const payload = async () => ({
    fileName: file!.name, data: await fileToBase64(file!), defaultDate: defaultDate || undefined,
    project: mode === 'existing' ? { existingId: Number(existingId) } : { ...f, aidLabel: f.aidType === 'OTHER' ? f.aidLabel.trim() : undefined, name: f.name.trim(), donorName: f.donorName.trim(), date: f.date },
  });
  const preview = useMutation({ mutationFn: async () => post<Preview>('/history/preview', await payload()), onSuccess: () => setDone(null) });
  const commit = useMutation({ mutationFn: async () => post<Done>('/history/commit', await payload()), onSuccess: (r) => { setDone(r); preview.reset(); setFile(null); void qc.invalidateQueries({ queryKey: ['history'] }); } });
  const del = useMutation({ mutationFn: (id: number) => fetch(`/api/v1/history/pending/${id}`, { method: 'DELETE', credentials: 'include' }), onSuccess: () => void qc.invalidateQueries({ queryKey: ['history', 'pending'] }) });

  const projectOk = mode === 'existing' ? !!existingId : f.name.trim().length >= 4 && f.donorName.trim().length >= 2 && !!f.date && (f.aidType !== 'OTHER' || f.aidLabel.trim().length >= 2);
  const ready = !!file && projectOk;
  const p = preview.data;
  const err = (preview.error ?? commit.error) as ApiError | null;

  return (
    <>
      <Hero title="رفع مستلمين سابقين" sub="أسر استلمت مساعدات قبل بناء الموقع؟ ارفع كشفهم (أرقام الهويات) فيُسجَّل لهم الاستلام بتاريخه الحقيقي ويظهر في ملف كل أسرة وفي التقارير. ومن لم تُسجَّل أسرته بعد يُحفظ اسمه ويُربط تلقائيًا لحظة تسجيل أسرته." />

      {done && (
        <div className="signup-ok" role="status" style={{ fontSize: 15 }}>
          <b><CheckCircle2 size={16} /> تم الرفع:</b> سُجّل استلام <b>{N(done.delivered)}</b> أسرة{done.waiting ? `، وحُفظ ${N(done.waiting)} بانتظار تسجيل أسرهم` : ''}{done.skippedAlready ? `، وتُجوهل ${N(done.skippedAlready)} (مسجّل لهم من قبل)` : ''}{done.outOfScope + done.deleted + done.duplicate + done.invalid ? `، و${N(done.outOfScope + done.deleted + done.duplicate + done.invalid)} صفوف لم تُسجَّل (خارج النطاق/محذوفة/مكررة/غير صالحة)` : ''}.
          {' '}<Link to="/aid-reports">افتح تقارير الإغاثات</Link>
        </div>
      )}

      <Card title="1) أي مساعدة؟" Icon={History} tone="amber">
        <div className="seg big" style={{ marginBottom: 14 }}>
          <button type="button" className={mode === 'new' ? 'on' : ''} onClick={() => setMode('new')}>مساعدة سابقة جديدة</button>
          <button type="button" className={mode === 'existing' ? 'on' : ''} onClick={() => setMode('existing')}>مشروع موجود في الموقع</button>
        </div>
        {mode === 'new' ? (
          <div className="fgrid2">
            <label className="fld" style={{ gridColumn: '1 / -1' }}><span>اسم المساعدة *</span><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="مثال: سلة غذائية — توزيع أكتوبر" maxLength={160} /></label>
            <label className="fld"><span>الجهة المانحة *</span><input className="inp" value={f.donorName} onChange={(e) => setF({ ...f, donorName: e.target.value })} placeholder="مثال: إغاثة غزة" /></label>
            <label className="fld"><span>النوع</span><select className="inp" value={f.aidType} onChange={(e) => setF({ ...f, aidType: e.target.value as AidType, unit: UNITS[e.target.value as AidType] })}>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select></label>
            {f.aidType === 'OTHER' && <label className="fld"><span>اكتب نوع المساعدة *</span><input className="inp" value={f.aidLabel} onChange={(e) => setF({ ...f, aidLabel: e.target.value })} placeholder="مثال: أدوية، بطانيات، وقود…" maxLength={40} autoFocus /></label>}
            <label className="fld"><span>الوحدة</span><input className="inp" value={f.unit} onChange={(e) => setF({ ...f, unit: e.target.value })} /></label>
            <label className="fld"><span>تاريخ التسليم (الافتراضي) *</span><input className="inp" type="date" max={today()} value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
          </div>
        ) : (
          <label className="fld"><span>المشروع</span><select className="inp" value={existingId} onChange={(e) => setExistingId(e.target.value)}><option value="">اختر…</option>{projects.data?.projects.map((x) => <option key={x.id} value={x.id}>{x.name} — {x.aid}</option>)}</select></label>
        )}
      </Card>

      <Card title="2) الملف" Icon={FileSpreadsheet} tone="sky"
        right={<button className="btn sm" onClick={() => void download('/history/template.xlsx')}><Download size={14} /> تنزيل القالب</button>}>
        <p className="muted" style={{ margin: '0 0 10px', fontSize: 13.5, lineHeight: 1.9 }}>ملف Excel أو CSV فيه عمود <b>رقم الهوية</b> (الإجباري)، وعمود <b>الاسم</b> وعمود <b>تاريخ الاستلام</b> (اختياريان). يمكن أن يكون رقم الهوية لرب الأسرة أو لأي فرد منها. من لا تاريخ له يأخذ التاريخ الافتراضي.</p>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <input ref={input} type="file" accept=".xlsx,.csv" hidden onChange={(e) => { setFile(e.target.files?.[0] ?? null); preview.reset(); setDone(null); e.target.value = ''; }} />
          <button className="btn" onClick={() => input.current?.click()}><Upload size={15} /> {file ? 'تغيير الملف' : 'اختيار الملف'}</button>
          {file && <b>{file.name}</b>}
          <label className="fld" style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginInlineStart: 'auto' }}>تاريخ افتراضي<input className="inp" type="date" max={today()} value={defaultDate} onChange={(e) => setDefaultDate(e.target.value)} /></label>
        </div>
        <div style={{ marginTop: 14 }}><button className="btn pri" disabled={!ready || preview.isPending} onClick={() => preview.mutate()}>{preview.isPending ? 'جارٍ الفحص…' : 'فحص الملف قبل الرفع'}</button></div>
        {err && <div role="alert" className="err-line" style={{ marginTop: 10 }}>{err.message}</div>}
      </Card>

      {p && (
        <Card title="3) نتيجة الفحص" hint={`${N(p.total)} صف · عمود الهوية: «${p.columns.id}»${p.columns.date ? ` · التاريخ: «${p.columns.date}»` : ''}`} Icon={CheckCircle2} tone="teal">
          <div className="chips" style={{ marginBottom: 12 }}>
            {Object.entries(LABEL).map(([k, v]) => <button key={k} type="button" className={`chipbtn${tab === k ? ' on' : ''}`} onClick={() => setTab(k)} disabled={!p.summary[k as keyof typeof p.summary]}>{v.t} <b>{N(p.summary[k as keyof typeof p.summary])}</b></button>)}
          </div>
          <div className="scroll"><table>
            <thead><tr><th>الصف</th><th>رقم الهوية</th><th>الاسم / الأسرة</th><th>التاريخ</th><th>ملاحظة</th></tr></thead>
            <tbody>
              {(p.samples[tab] ?? []).map((s) => <tr key={`${s.row}-${s.id}`}><td className="num">{s.row}</td><td className="mono">{s.id || '—'}</td><td>{s.family ? <Link to={`/households/${s.family.id}`}><b>{s.family.headName}</b></Link> : s.name || '—'}</td><td>{s.at ? dateAr(s.at) : '—'}</td><td className="muted">{s.why}</td></tr>)}
              {!(p.samples[tab] ?? []).length && <tr><td colSpan={5}><div className="empty">لا صفوف.</div></td></tr>}
            </tbody>
          </table></div>
          <div style={{ marginTop: 14, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
            <button className="btn pri" disabled={commit.isPending || p.summary.ok + p.summary.notFound === 0} onClick={() => { if (confirm(`تأكيد الرفع؟ سيُسجَّل استلام ${N(p.summary.ok)} أسرة${p.summary.notFound ? ` ويُحفظ ${N(p.summary.notFound)} بانتظار التسجيل` : ''}.`)) commit.mutate(); }}>
              {commit.isPending ? 'جارٍ الرفع…' : `تأكيد الرفع (${N(p.summary.ok + p.summary.notFound)})`}
            </button>
            <span className="muted" style={{ fontSize: 13 }}>الصفوف غير الصالحة والمكررة والخارجة عن نطاقك لا تُرفع.</span>
          </div>
        </Card>
      )}

      <Card title="بانتظار تسجيل أسرهم" hint="استلموا سابقًا ولم تُسجَّل أسرهم بعد: يُربطون تلقائيًا عند تسجيل أسرهم" Icon={Clock3} tone="violet" flush
        right={<button className="btn sm" disabled={!pending.data?.total} onClick={() => void download('/history/pending?format=xlsx')}><Download size={14} /> تصدير Excel</button>}>
        <div className="scroll"><table>
          <thead><tr><th>رقم الهوية</th><th>الاسم في الكشف</th><th>المساعدة</th><th>التاريخ</th><th /></tr></thead>
          <tbody>
            {pending.data?.rows.slice(0, 200).map((r) => <tr key={r.id}><td className="mono"><Link to={`/households/new?nid=${r.nationalId}`} title="تسجيل أسرته الآن">{r.nationalId}</Link></td><td>{r.name ?? '—'}</td><td>{r.project}</td><td>{dateAr(r.receivedAt)}</td><td><button className="ib sm" title="حذف من الانتظار" onClick={() => { if (confirm('حذف هذا السجل؟')) del.mutate(r.id); }}><Trash2 size={14} /></button></td></tr>)}
            {!pending.data?.rows.length && <tr><td colSpan={5}><div className="empty">لا أحد بانتظار التسجيل.</div></td></tr>}
          </tbody>
        </table></div>
        {(pending.data?.total ?? 0) > 200 && <small className="muted" style={{ padding: 12, display: 'block' }}>يعرض أول 200 من {N(pending.data!.total)}. الباقي في Excel.</small>}
      </Card>
      <Pill tone="sky">نصيحة: بعد رفع الكشف افتح «تقارير الإغاثات» لترى المشروع وأسماءه.</Pill>
    </>
  );
}
