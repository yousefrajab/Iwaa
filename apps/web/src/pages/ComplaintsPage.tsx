import { COMPLAINT_CATEGORIES, COMPLAINT_LABEL, type ComplaintStatus } from '@iwaa/shared';
import { Mic, joinText } from '../components/voice';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowUpCircle, CheckCircle2, MessageSquareWarning, Plus, Send, ShieldAlert, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Card, cx, ErrorBox, Hero, Pill, Skeleton, type Tone } from '../components/ui';
import { ago, dateAr, get, N, post, timeAr } from '../lib/api';

const TONE: Record<ComplaintStatus, Tone> = { OPEN: 'amber', IN_REVIEW: 'sky', RESOLVED: 'pri', REJECTED: 'rose' };
type Row = { id: number; subject: string; category: string; priority: 'NORMAL' | 'URGENT'; status: ComplaintStatus; escalated: boolean; camp: string; by: string; replies: number; createdAt: string; updatedAt: string };
type List = { total: number; pages: number; page: number; counts: Partial<Record<ComplaintStatus, number>>; canFile: boolean; canHandle: boolean; rows: Row[] };
type Person = { id: number; name: string; role: string };
type Detail = {
  complaint: { id: number; subject: string; category: string; priority: string; body: string; status: ComplaintStatus; statusLabel: string; escalated: boolean; resolution: string | null; camp: string; campId: number; by: Person; closedBy: Person | null; closedAt: string | null; createdAt: string };
  replies: { id: number; body: string; at: string; by: Person; mine: boolean }[];
  canHandle: boolean; canEscalate: boolean;
};

/** Complaints: camp managers raise them to oversight; oversight follows them up and closes them. */
export function ComplaintsPage() {
  const nav = useNavigate();
  const [status, setStatus] = useState<ComplaintStatus | ''>('');
  const [page, setPage] = useState(1);
  const [form, setForm] = useState(false);
  const q = useQuery({ queryKey: ['complaints', status, page], queryFn: () => get<List>(`/complaints?${new URLSearchParams({ page: String(page), ...(status ? { status } : {}) })}`), placeholderData: keepPreviousData });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <>
      <Hero title="الشكاوى" sub={d?.canFile ? 'ارفع أي شكوى عن المخيم إلى الرقابة: تصل فورًا لعضو رقابة المخيم وللرقابة العليا، وتتابع الرد عليها هنا حتى تُغلق.' : 'الشكاوى المرفوعة من مدراء المخيمات: تابعها، ردّ عليها، ارفعها للرقابة العليا عند الحاجة، وأغلقها بنتيجة مكتوبة.'}
        actions={d?.canFile && <button className="hbtn pri" onClick={() => setForm(true)}><Plus size={17} /> شكوى جديدة</button>} />
      <div className="tabs-bar">
        {(['', 'OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED'] as const).map((s) => (
          <button key={s} className={cx('tab', status === s && 'on')} onClick={() => { setStatus(s); setPage(1); }}>{s ? COMPLAINT_LABEL[s] : 'الكل'}{s && d?.counts[s] ? <em className="badge-n static">{d.counts[s]}</em> : null}</button>
        ))}
      </div>
      {!d ? <Skeleton h={300} /> : (
        <div className="complaints">
          {d.rows.map((r) => (
            <Link key={r.id} to={`/complaints/${r.id}`} className={cx('complaint', r.priority === 'URGENT' && 'urgent')}>
              <span className={`ico ${TONE[r.status]} sm`}><MessageSquareWarning size={17} /></span>
              <div className="c-b">
                <b>{r.subject}</b>
                <small>{r.camp} · {r.category} · {r.by} · {ago(r.createdAt)}</small>
              </div>
              <div className="c-tags">
                {r.priority === 'URGENT' && <Pill tone="rose">عاجلة</Pill>}
                {r.escalated && <Pill tone="violet">لدى الرقابة العليا</Pill>}
                <Pill tone={TONE[r.status]} dot>{COMPLAINT_LABEL[r.status]}</Pill>
                {r.replies > 0 && <small className="muted">{r.replies} رد</small>}
              </div>
            </Link>
          ))}
          {!d.rows.length && <div className="card"><div className="empty">لا شكاوى هنا.</div></div>}
          {d.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button><span>صفحة {page} من {d.pages} · {N(d.total)}</span><button className="btn sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>التالي</button></div>}
        </div>
      )}
      {form && <NewComplaint close={() => setForm(false)} done={(id) => nav(`/complaints/${id}`)} />}
    </>
  );
}

function NewComplaint({ close, done }: { close: () => void; done: (id: number) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ subject: '', category: COMPLAINT_CATEGORIES[0] as string, priority: 'NORMAL', body: '' });
  const m = useMutation({ mutationFn: () => post<{ id: number }>('/complaints', f), onSuccess: (r) => { void qc.invalidateQueries({ queryKey: ['complaints'] }); done(r.id); } });
  return (
    <div className="modal-bg" onClick={close}>
      <form className="modal wide-modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <div className="modal-h"><b>شكوى جديدة إلى الرقابة</b><button type="button" className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        <div className="fgrid2">
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>العنوان *</span><input className="inp" value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} required maxLength={160} /></label>
          <label className="fld"><span>التصنيف</span><select className="inp" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>{COMPLAINT_CATEGORIES.map((c) => <option key={c}>{c}</option>)}</select></label>
          <label className="fld"><span>الأولوية</span><div className="seg"><button type="button" className={f.priority === 'NORMAL' ? 'on' : ''} onClick={() => setF({ ...f, priority: 'NORMAL' })}>عادية</button><button type="button" className={f.priority === 'URGENT' ? 'on' : ''} onClick={() => setF({ ...f, priority: 'URGENT' })}>عاجلة</button></div></label>
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>التفاصيل * <Mic onText={(t) => setF((s) => ({ ...s, body: joinText(s.body, t) }))} /></span><textarea className="inp" rows={6} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} required placeholder="ماذا حدث، ومتى، ومن المتأثر، وما المطلوب؟" /></label>
        </div>
        {m.isError && <div className="err-line">{m.error.message}</div>}
        <div className="modal-f"><button type="button" className="btn" onClick={close}>إلغاء</button><button className="btn pri" disabled={m.isPending}><Send size={15} /> {m.isPending ? 'جارٍ الإرسال…' : 'إرسال للرقابة'}</button></div>
      </form>
    </div>
  );
}

export function ComplaintPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['complaint', id], queryFn: () => get<Detail>(`/complaints/${id}`) });
  const [reply, setReply] = useState('');
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['complaint', id] }); void qc.invalidateQueries({ queryKey: ['complaints'] }); };
  const send = useMutation({ mutationFn: () => post(`/complaints/${id}/replies`, { body: reply }), onSuccess: () => { setReply(''); refresh(); } });
  const setStatus = useMutation({ mutationFn: (b: { status: ComplaintStatus; resolution?: string }) => post(`/complaints/${id}/status`, b), onSuccess: refresh });
  const escalate = useMutation({ mutationFn: (note: string) => post(`/complaints/${id}/escalate`, { note }), onSuccess: refresh });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={400} />;
  const { complaint: c, replies, canHandle, canEscalate } = q.data;
  const closed = c.status === 'RESOLVED' || c.status === 'REJECTED';
  const close = (status: 'RESOLVED' | 'REJECTED') => { const t = prompt(status === 'RESOLVED' ? 'كيف عولجت الشكوى؟' : 'سبب رفض الشكوى:'); if (t?.trim()) setStatus.mutate({ status, resolution: t }); };
  return (
    <>
      <Hero title={c.subject} sub={`${c.camp} · ${c.category} · رفعها ${c.by.name} (${c.by.role}) · ${dateAr(c.createdAt)}`} crumbs={[{ to: '/complaints', label: 'الشكاوى' }, { label: `#${c.id}` }]}
        actions={<div className="row-tools">{c.priority === 'URGENT' && <span className="tag">⚠️ عاجلة</span>}{c.escalated && <span className="tag">لدى الرقابة العليا</span>}<span className="tag">{c.statusLabel}</span></div>} />
      <div className="grid g-21">
        <Card title="الشكوى والمتابعة" Icon={MessageSquareWarning} tone="amber">
          <div className="thread">
            <div className="post first"><Avatar name={c.by.name} /><div><b>{c.by.name}<small> · {c.by.role} · {dateAr(c.createdAt)} {timeAr(c.createdAt)}</small></b><p>{c.body}</p></div></div>
            {replies.map((r) => <div key={r.id} className={cx('post', r.mine && 'mine')}><Avatar name={r.by.name} /><div><b>{r.by.name}<small> · {r.by.role} · {dateAr(r.at)} {timeAr(r.at)}</small></b><p>{r.body}</p></div></div>)}
            {closed && c.resolution && <div className={cx('outcome', c.status === 'REJECTED' && 'rej')}><b>{c.status === 'RESOLVED' ? 'نتيجة المعالجة' : 'سبب الرفض'}{c.closedBy && <small> · {c.closedBy.name} · {c.closedAt && dateAr(c.closedAt)}</small>}</b><p>{c.resolution}</p></div>}
          </div>
          {!closed && (
            <form className="reply" onSubmit={(e) => { e.preventDefault(); if (reply.trim()) send.mutate(); }}>
              <div><Mic onText={(t) => setReply((v) => joinText(v, t))} /></div>
              <textarea className="inp" rows={3} value={reply} onChange={(e) => setReply(e.target.value)} placeholder="اكتب ردًا أو معلومة إضافية…" />
              <button className="btn pri" disabled={!reply.trim() || send.isPending}><Send size={15} /> إرسال</button>
            </form>
          )}
          {(send.isError || setStatus.isError || escalate.isError) && <div className="err-line">{(send.error ?? setStatus.error ?? escalate.error)?.message}</div>}
        </Card>
        <Card title="الإجراءات" Icon={ShieldAlert}>
          <div className="kv">
            <div><span>الحالة</span><b>{c.statusLabel}</b></div>
            <div><span>الأولوية</span><b>{c.priority === 'URGENT' ? 'عاجلة' : 'عادية'}</b></div>
            <div><span>المخيم</span><b>{c.camp}</b></div>
            <div><span>الردود</span><b>{replies.length}</b></div>
          </div>
          {canHandle && (
            <div className="c-actions">
              {!closed && c.status === 'OPEN' && <button className="btn" onClick={() => setStatus.mutate({ status: 'IN_REVIEW' })}>بدء المتابعة</button>}
              {!closed && <button className="btn pri" onClick={() => close('RESOLVED')}><CheckCircle2 size={15} /> تمت المعالجة</button>}
              {!closed && <button className="btn" onClick={() => close('REJECTED')}><XCircle size={15} /> رفض الشكوى</button>}
              {canEscalate && !closed && <button className="btn" onClick={() => { const n = prompt('ملاحظة للرقابة العليا (اختيارية):') ?? null; if (n !== null) escalate.mutate(n); }}><ArrowUpCircle size={15} /> رفع للرقابة العليا</button>}
              {closed && <button className="btn" onClick={() => setStatus.mutate({ status: 'IN_REVIEW' })}>إعادة فتح</button>}
            </div>
          )}
          {!canHandle && <p className="muted" style={{ fontSize: 12.5, marginTop: 12 }}>تتابع الرقابة الشكوى وتصلك إشعارات بكل رد وبالنتيجة.</p>}
        </Card>
      </div>
    </>
  );
}
