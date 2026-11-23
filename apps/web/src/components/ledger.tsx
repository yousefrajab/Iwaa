import { AID_LABEL, AID_TYPES, can, CURRENCIES, CURRENCY_LABEL, FIN_IN, FIN_OUT, PAY_METHODS, REVIEW_LABEL, type AidType, type ReviewStatus } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowDownLeft, ArrowUpRight, CircleCheck, Download, MessageCircleQuestion, Package, Pencil, Plus, RotateCcw, Search, Trash2, Wallet, X } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { ApiError, dateAr, get, N, post } from '../lib/api';
import { download } from '../lib/download';
import { useSession } from '../lib/session';
import { Card, cx, Pill, type Tone } from './ui';

const STATUS_TONE: Record<ReviewStatus, Tone> = { RECORDED: 'sky', REVIEWED: 'pri', QUERIED: 'rose' };
const today = () => new Date().toISOString().slice(0, 10);
const send = (method: string, path: string, body?: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ', d.fields); return d; });
const money = (n: number, c: string) => `${n.toLocaleString('en-US', { maximumFractionDigits: 2 })} ${CURRENCY_LABEL[c as keyof typeof CURRENCY_LABEL]?.split(' ')[0] ?? c}`;
export type CampOpt = { id: number; name: string };

type Tx = { id: number; campId: number; camp: string; kind: 'IN' | 'OUT'; amount: number; currency: string; category: string; party: string; method: string; date: string; receiptNo: string | null; note: string | null; status: ReviewStatus; reviewNote: string | null; by: string | null; reviewedBy: string | null };
type TxList = { total: number; pages: number; page: number; balances: { currency: string; in: number; out: number; balance: number }[]; categories: { kind: 'IN' | 'OUT'; category: string; currency: string; amount: number; count: number }[]; status: Partial<Record<ReviewStatus, number>>; rows: Tx[] };
type In = { id: number; campId: number; camp: string; receivedAt: string; source: string; aidType: AidType; item: string; quantity: number; unit: string; projectId: number | null; note: string | null; status: ReviewStatus; reviewNote: string | null; by: string | null; reviewedBy: string | null };
type InList = { total: number; pages: number; page: number; byType: { aidType: AidType; label: string; count: number }[]; bySource: { source: string; count: number }[]; status: Partial<Record<ReviewStatus, number>>; rows: In[] };

/** Review controls for oversight: mark checked, raise a query, or reopen. */
function Review({ path, status, done }: { path: string; status: ReviewStatus; done: () => void }) {
  const m = useMutation({ mutationFn: (b: { status: ReviewStatus; note?: string }) => post(`${path}/review`, b), onSuccess: done });
  return (
    <span className="rev">
      {status !== 'REVIEWED' && <button className="ib sm ok" title="تدقيق: سليم" disabled={m.isPending} onClick={() => m.mutate({ status: 'REVIEWED' })}><CircleCheck size={15} /></button>}
      {status !== 'QUERIED' && <button className="ib sm q" title="استفسار" disabled={m.isPending} onClick={() => { const note = prompt('اكتب الاستفسار ليصل إلى المخيم:'); if (note?.trim()) m.mutate({ status: 'QUERIED', note }); }}><MessageCircleQuestion size={15} /></button>}
      {status === 'REVIEWED' && <button className="ib sm" title="إعادة فتح للتصحيح" disabled={m.isPending} onClick={() => { if (confirm('إعادة فتح السجل ليتمكن المخيم من تعديله؟')) m.mutate({ status: 'RECORDED' }); }}><RotateCcw size={15} /></button>}
    </span>
  );
}

function Filters({ children }: { children: ReactNode }) { return <div className="ledger-filters">{children}</div>; }

// ───────────── Money ─────────────

export function FinanceLedger({ campId, camps, initialCamp }: { campId?: number; camps?: CampOpt[]; initialCamp?: number }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const write = can(user?.role, 'finance.write'), review = can(user?.role, 'oversight.review');
  const [f, setF] = useState({ camp: String(campId ?? initialCamp ?? ''), kind: '', status: '', from: '', to: '', q: '', page: 1 });
  const [edit, setEdit] = useState<Tx | 'new' | null>(null);
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v !== 1 || false).map(([k, v]) => [k, String(v)]));
  if (f.page > 1) qs.set('page', String(f.page));
  const q = useQuery({ queryKey: ['finance', qs.toString()], queryFn: () => get<TxList>(`/finance?${qs}`), placeholderData: keepPreviousData });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['finance'] });
  const del = useMutation({ mutationFn: (id: number) => send('DELETE', `/finance/${id}`), onSuccess: refresh });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v, page: 1 });
  const d = q.data;
  const maxCat = Math.max(1, ...(d?.categories.map((c) => c.amount) ?? [1]));

  return (
    <>
      <div className="bal-grid">
        {(d?.balances.length ? d.balances : [{ currency: 'ILS', in: 0, out: 0, balance: 0 }]).map((b) => (
          <div key={b.currency} className="bal">
            <span className="cur">{CURRENCY_LABEL[b.currency as keyof typeof CURRENCY_LABEL] ?? b.currency}</span>
            <div className="bal-row"><ArrowDownLeft size={16} className="in" /><small>وارد</small><b>{money(b.in, b.currency)}</b></div>
            <div className="bal-row"><ArrowUpRight size={16} className="out" /><small>صادر</small><b>{money(b.out, b.currency)}</b></div>
            <div className={cx('bal-total', b.balance < 0 && 'neg')}><small>الرصيد</small><b>{money(b.balance, b.currency)}</b></div>
          </div>
        ))}
        <div className="bal status-box">
          <span className="cur">حالة التدقيق</span>
          {(['REVIEWED', 'RECORDED', 'QUERIED'] as const).map((s) => <button key={s} className={cx('st-row', f.status === s && 'on')} onClick={() => set('status', f.status === s ? '' : s)}><Pill tone={STATUS_TONE[s]} dot>{REVIEW_LABEL[s]}</Pill><b>{N(d?.status[s] ?? 0)}</b></button>)}
        </div>
      </div>

      <div className="grid g-21">
        <Card title="القيود" hint={d ? `${N(d.total)} قيد` : undefined} Icon={Wallet} tone="teal" flush
          right={<div className="row-tools">
            <button className="btn sm" onClick={() => void download(`/finance/export.xlsx?${new URLSearchParams({ ...(f.camp ? { camp: f.camp } : {}), ...(f.from ? { from: f.from } : {}), ...(f.to ? { to: f.to } : {}) })}`)}><Download size={14} /> Excel</button>
            {write && (campId || camps?.length) && <button className="btn pri sm" onClick={() => setEdit('new')}><Plus size={14} /> قيد جديد</button>}
          </div>}>
          <Filters>
            {camps && !campId && <select className="inp" value={f.camp} onChange={(e) => set('camp', e.target.value)}><option value="">كل المخيمات</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
            <div className="seg">{[['', 'الكل'], ['IN', 'وارد'], ['OUT', 'صادر']].map(([k, l]) => <button key={k} className={f.kind === k ? 'on' : ''} onClick={() => set('kind', k!)}>{l}</button>)}</div>
            <input className="inp" type="date" value={f.from} onChange={(e) => set('from', e.target.value)} title="من" />
            <input className="inp" type="date" value={f.to} onChange={(e) => set('to', e.target.value)} title="إلى" />
            <label className="search sm"><Search size={15} /><input value={f.q} onChange={(e) => set('q', e.target.value)} placeholder="جهة، بند، إيصال" /></label>
          </Filters>
          <div className="scroll">
            <table className="ledger">
              <thead><tr><th>التاريخ</th>{!campId && <th>المخيم</th>}<th>البند والجهة</th><th>المبلغ</th><th>الطريقة</th><th>التدقيق</th><th /></tr></thead>
              <tbody>
                {d?.rows.map((r) => (
                  <tr key={r.id}>
                    <td className="nowrap">{dateAr(r.date)}</td>
                    {!campId && <td>{r.camp}</td>}
                    <td><b>{r.category}</b><small className="sub">{r.party}{r.receiptNo ? ` · إيصال ${r.receiptNo}` : ''}{r.note ? ` · ${r.note}` : ''}</small></td>
                    <td className={cx('amt', r.kind === 'IN' ? 'in' : 'out')}>{r.kind === 'IN' ? '+' : '−'}{money(r.amount, r.currency)}</td>
                    <td className="muted">{r.method}</td>
                    <td><Pill tone={STATUS_TONE[r.status]} dot>{REVIEW_LABEL[r.status]}</Pill>{r.reviewNote && <small className="sub q-note" title={r.reviewNote}>{r.reviewNote}</small>}{r.reviewedBy && r.status !== 'RECORDED' && <small className="sub">{r.reviewedBy}</small>}</td>
                    <td className="acts">
                      {review && <Review path={`/finance/${r.id}`} status={r.status} done={refresh} />}
                      {write && r.status !== 'REVIEWED' && <><button className="ib sm" title="تعديل" onClick={() => setEdit(r)}><Pencil size={14} /></button><button className="ib sm" title="حذف" onClick={() => { if (confirm('حذف القيد؟ يبقى أثره في سجل التدقيق.')) del.mutate(r.id); }}><Trash2 size={14} /></button></>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {d && !d.rows.length && <div className="empty">لا قيود مطابقة.</div>}
          </div>
          {d && d.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>السابق</button><span>صفحة {f.page} من {d.pages}</span><button className="btn sm" disabled={f.page >= d.pages} onClick={() => setF({ ...f, page: f.page + 1 })}>التالي</button></div>}
          {del.isError && <div className="err-line" style={{ padding: '0 16px 12px' }}>{del.error.message}</div>}
        </Card>
        <Card title="حسب البند" Icon={ArrowUpRight} tone="amber">
          <div className="cat-bars">
            {d?.categories.slice(0, 12).map((c) => (
              <div key={c.kind + c.category + c.currency}>
                <span>{c.category}<small> · {c.count}</small></span>
                <i className={c.kind === 'IN' ? 'in' : 'out'} style={{ width: `${(c.amount / maxCat) * 100}%` }} />
                <b>{money(c.amount, c.currency)}</b>
              </div>
            ))}
            {d && !d.categories.length && <div className="empty">لا بيانات.</div>}
          </div>
        </Card>
      </div>
      {edit && <TxForm tx={edit === 'new' ? null : edit} campId={campId} camps={camps} close={() => setEdit(null)} saved={() => { setEdit(null); refresh(); }} />}
    </>
  );
}

function TxForm({ tx, campId, camps, close, saved }: { tx: Tx | null; campId?: number; camps?: CampOpt[]; close: () => void; saved: () => void }) {
  const [f, setF] = useState({ campId: String(tx?.campId ?? campId ?? ''), kind: tx?.kind ?? 'OUT', amount: tx ? String(tx.amount) : '', currency: tx?.currency ?? 'ILS', category: tx?.category ?? '', party: tx?.party ?? '', method: tx?.method ?? 'نقدًا', date: tx?.date ?? today(), receiptNo: tx?.receiptNo ?? '', note: tx?.note ?? '' });
  const m = useMutation({ mutationFn: () => (tx ? send('PUT', `/finance/${tx.id}`, f) : post('/finance', f)), onSuccess: saved });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v, ...(k === 'kind' ? { category: '' } : {}) });
  const cats = f.kind === 'IN' ? FIN_IN : FIN_OUT;
  return (
    <Modal title={tx ? 'تعديل قيد' : 'قيد مالي جديد'} close={close} onSubmit={() => m.mutate()} busy={m.isPending} error={m.error?.message}>
      <div className="seg big">{(['IN', 'OUT'] as const).map((k) => <button type="button" key={k} className={f.kind === k ? `on ${k === 'IN' ? 'in' : 'out'}` : ''} onClick={() => set('kind', k)}>{k === 'IN' ? <><ArrowDownLeft size={16} /> وارد (دخل)</> : <><ArrowUpRight size={16} /> صادر (مصروف)</>}</button>)}</div>
      <div className="fgrid2">
        {!campId && camps && <Fld label="المخيم *"><select className="inp" value={f.campId} onChange={(e) => set('campId', e.target.value)} required><option value="">اختر</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Fld>}
        <Fld label="المبلغ *"><input className="inp num" inputMode="decimal" value={f.amount} onChange={(e) => set('amount', e.target.value.replace(/[^\d.]/g, ''))} required /></Fld>
        <Fld label="العملة"><select className="inp" value={f.currency} onChange={(e) => set('currency', e.target.value)}>{CURRENCIES.map((c) => <option key={c} value={c}>{CURRENCY_LABEL[c]}</option>)}</select></Fld>
        <Fld label="البند *"><input className="inp" list="fin-cats" value={f.category} onChange={(e) => set('category', e.target.value)} required placeholder="اختر أو اكتب" /><datalist id="fin-cats">{cats.map((c) => <option key={c} value={c} />)}</datalist></Fld>
        <Fld label={f.kind === 'IN' ? 'من (الجهة المانحة) *' : 'إلى (المستفيد/المورّد) *'}><input className="inp" value={f.party} onChange={(e) => set('party', e.target.value)} required /></Fld>
        <Fld label="طريقة الدفع"><select className="inp" value={f.method} onChange={(e) => set('method', e.target.value)}>{PAY_METHODS.map((c) => <option key={c}>{c}</option>)}</select></Fld>
        <Fld label="التاريخ *"><input className="inp" type="date" value={f.date} max={today()} onChange={(e) => set('date', e.target.value)} required /></Fld>
        <Fld label="رقم الإيصال"><input className="inp mono" value={f.receiptNo} onChange={(e) => set('receiptNo', e.target.value)} /></Fld>
        <Fld label="ملاحظة"><input className="inp" value={f.note} onChange={(e) => set('note', e.target.value)} /></Fld>
      </div>
      {tx?.reviewNote && <div className="warn-line">استفسار الرقابة: {tx.reviewNote}</div>}
    </Modal>
  );
}

// ───────────── Aid received ─────────────

export function IntakeLedger({ campId, camps, initialCamp }: { campId?: number; camps?: CampOpt[]; initialCamp?: number }) {
  const { user } = useSession();
  const qc = useQueryClient();
  const write = can(user?.role, 'intake.write'), review = can(user?.role, 'oversight.review');
  const [f, setF] = useState({ camp: String(campId ?? initialCamp ?? ''), aidType: '', status: '', q: '', page: 1 });
  const [edit, setEdit] = useState<In | 'new' | null>(null);
  const qs = new URLSearchParams({ ...(f.camp ? { camp: f.camp } : {}), ...(f.aidType ? { aidType: f.aidType } : {}), ...(f.status ? { status: f.status } : {}), ...(f.q ? { q: f.q } : {}), ...(f.page > 1 ? { page: String(f.page) } : {}) });
  const q = useQuery({ queryKey: ['intake', qs.toString()], queryFn: () => get<InList>(`/intake?${qs}`), placeholderData: keepPreviousData });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['intake'] });
  const del = useMutation({ mutationFn: (id: number) => send('DELETE', `/intake/${id}`), onSuccess: refresh });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v, page: 1 });
  const d = q.data;
  return (
    <>
      <div className="bal-grid">
        <div className="bal"><span className="cur">الشحنات الواردة</span><div className="bal-total"><small>العدد</small><b>{N(d?.total ?? 0)}</b></div></div>
        <div className="bal wide"><span className="cur">حسب النوع</span><div className="type-chips">{d?.byType.map((t) => <button key={t.aidType} className={cx('chipbtn', f.aidType === t.aidType && 'on')} onClick={() => set('aidType', f.aidType === t.aidType ? '' : t.aidType)}>{t.label} <em>{t.count}</em></button>)}</div></div>
        <div className="bal wide"><span className="cur">أكبر الجهات المانحة</span>{d?.bySource.slice(0, 4).map((s) => <div key={s.source} className="src-row"><span>{s.source}</span><b>{s.count} شحنة</b></div>)}</div>
        <div className="bal status-box"><span className="cur">حالة التدقيق</span>{(['REVIEWED', 'RECORDED', 'QUERIED'] as const).map((s) => <button key={s} className={cx('st-row', f.status === s && 'on')} onClick={() => set('status', f.status === s ? '' : s)}><Pill tone={STATUS_TONE[s]} dot>{REVIEW_LABEL[s]}</Pill><b>{N(d?.status[s] ?? 0)}</b></button>)}</div>
      </div>
      <Card title="سجل المساعدات الواردة" hint="كل ما يدخل المخيم عينيًا: من أي جهة، وما هو، وكم" Icon={Package} tone="violet" flush
        right={<div className="row-tools">
          <button className="btn sm" onClick={() => void download(`/intake/export.xlsx${f.camp ? `?camp=${f.camp}` : ''}`)}><Download size={14} /> Excel</button>
          {write && (campId || camps?.length) && <button className="btn pri sm" onClick={() => setEdit('new')}><Plus size={14} /> تسجيل مساعدة واردة</button>}
        </div>}>
        <Filters>
          {camps && !campId && <select className="inp" value={f.camp} onChange={(e) => set('camp', e.target.value)}><option value="">كل المخيمات</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <label className="search sm"><Search size={15} /><input value={f.q} onChange={(e) => set('q', e.target.value)} placeholder="جهة أو صنف" /></label>
        </Filters>
        <div className="scroll">
          <table className="ledger">
            <thead><tr><th>التاريخ</th>{!campId && <th>المخيم</th>}<th>الصنف</th><th>الكمية</th><th>من</th><th>التدقيق</th><th /></tr></thead>
            <tbody>
              {d?.rows.map((r) => (
                <tr key={r.id}>
                  <td className="nowrap">{dateAr(r.receivedAt)}</td>
                  {!campId && <td>{r.camp}</td>}
                  <td><b>{r.item}</b><small className="sub">{AID_LABEL[r.aidType]}{r.note ? ` · ${r.note}` : ''}</small></td>
                  <td className="num"><b>{N(r.quantity)}</b> {r.unit}</td>
                  <td>{r.source}</td>
                  <td><Pill tone={STATUS_TONE[r.status]} dot>{REVIEW_LABEL[r.status]}</Pill>{r.reviewNote && <small className="sub q-note" title={r.reviewNote}>{r.reviewNote}</small>}</td>
                  <td className="acts">
                    {review && <Review path={`/intake/${r.id}`} status={r.status} done={refresh} />}
                    {write && r.status !== 'REVIEWED' && <><button className="ib sm" title="تعديل" onClick={() => setEdit(r)}><Pencil size={14} /></button><button className="ib sm" title="حذف" onClick={() => { if (confirm('حذف السجل؟')) del.mutate(r.id); }}><Trash2 size={14} /></button></>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {d && !d.rows.length && <div className="empty">لا مساعدات واردة مسجّلة.</div>}
        </div>
        {d && d.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={f.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })}>السابق</button><span>صفحة {f.page} من {d.pages}</span><button className="btn sm" disabled={f.page >= d.pages} onClick={() => setF({ ...f, page: f.page + 1 })}>التالي</button></div>}
      </Card>
      {edit && <IntakeForm row={edit === 'new' ? null : edit} campId={campId} camps={camps} close={() => setEdit(null)} saved={() => { setEdit(null); refresh(); }} />}
    </>
  );
}

function IntakeForm({ row, campId, camps, close, saved }: { row: In | null; campId?: number; camps?: CampOpt[]; close: () => void; saved: () => void }) {
  const [f, setF] = useState({ campId: String(row?.campId ?? campId ?? ''), receivedAt: row?.receivedAt ?? today(), source: row?.source ?? '', aidType: row?.aidType ?? 'FOOD', item: row?.item ?? '', quantity: row ? String(row.quantity) : '', unit: row?.unit ?? '', note: row?.note ?? '' });
  const m = useMutation({ mutationFn: () => { const body = { ...f }; return row ? send('PUT', `/intake/${row.id}`, body) : post('/intake', body); }, onSuccess: saved });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: v });
  return (
    <Modal title={row ? 'تعديل مساعدة واردة' : 'تسجيل مساعدة واردة إلى المخيم'} close={close} onSubmit={() => m.mutate()} busy={m.isPending} error={m.error?.message}>
      <div className="fgrid2">
        {!campId && camps && <Fld label="المخيم *"><select className="inp" value={f.campId} onChange={(e) => set('campId', e.target.value)} required><option value="">اختر</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Fld>}
        <Fld label="تاريخ الاستلام *"><input className="inp" type="date" max={today()} value={f.receivedAt} onChange={(e) => set('receivedAt', e.target.value)} required /></Fld>
        <Fld label="الجهة المانحة *"><input className="inp" value={f.source} onChange={(e) => set('source', e.target.value)} required /></Fld>
        <Fld label="النوع"><select className="inp" value={f.aidType} onChange={(e) => set('aidType', e.target.value)}>{AID_TYPES.map((t) => <option key={t} value={t}>{AID_LABEL[t]}</option>)}</select></Fld>
        <Fld label="الصنف *"><input className="inp" value={f.item} onChange={(e) => set('item', e.target.value)} required placeholder="مثال: سلال غذائية" /></Fld>
        <Fld label="الكمية *"><input className="inp num" inputMode="decimal" value={f.quantity} onChange={(e) => set('quantity', e.target.value.replace(/[^\d.]/g, ''))} required /></Fld>
        <Fld label="الوحدة *"><input className="inp" value={f.unit} onChange={(e) => set('unit', e.target.value)} required placeholder="سلة، كيس، كرتونة…" /></Fld>
        <Fld label="ملاحظة"><input className="inp" value={f.note} onChange={(e) => set('note', e.target.value)} /></Fld>
      </div>
      {row?.reviewNote && <div className="warn-line">استفسار الرقابة: {row.reviewNote}</div>}
    </Modal>
  );
}

function Fld({ label, children }: { label: string; children: ReactNode }) { return <label className="fld"><span>{label}</span>{children}</label>; }
function Modal({ title, close, onSubmit, busy, error, children }: { title: string; close: () => void; onSubmit: () => void; busy: boolean; error?: string; children: ReactNode }) {
  return (
    <div className="modal-bg" onClick={close}>
      <form className="modal wide-modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); onSubmit(); }}>
        <div className="modal-h"><b>{title}</b><button type="button" className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        {children}
        {error && <div className="err-line">{error}</div>}
        <div className="modal-f"><button type="button" className="btn" onClick={close}>إلغاء</button><button className="btn pri" disabled={busy}>{busy ? 'جارٍ الحفظ…' : 'حفظ'}</button></div>
      </form>
    </div>
  );
}
