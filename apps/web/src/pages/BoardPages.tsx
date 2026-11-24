import { ROLE_LABEL, type Role } from '@iwaa/shared';
import { Mic, joinText } from '../components/voice';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Megaphone, MessageCircleQuestion, Pin, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { ago, get, N, post } from '../lib/api';

type Board = {
  canWrite: boolean; canManage: boolean; canSms?: boolean; me: number; telegram: boolean;
  camps: { id: number; name: string; linked: number }[]; sections: { id: number; name: string; campId: number }[];
  posts: { id: number; campId: number; camp: string; sectionId: number | null; title: string; body: string; urgent: boolean; pinned: boolean; at: string; author: string; authorId: number; role: Role }[];
};
const call = (method: string, path: string, body?: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? 'تعذّر التنفيذ'); return d; });

/** The camp's notice board: what the manager, oversight member and data entry tell the families (also sent on Telegram). */
export function BoardPage() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['board'], queryFn: () => get<Board>('/board/posts') });
  const [f, setF] = useState({ campId: '', sectionId: '', title: '', body: '', urgent: false, sms: false });
  const refresh = () => void qc.invalidateQueries({ queryKey: ['board'] });
  const create = useMutation({
    mutationFn: () => post<{ telegramSent: number; smsSent?: number; smsDry?: number }>('/board/posts', { campId: Number(f.campId || q.data!.camps[0]!.id), sectionId: f.sectionId ? Number(f.sectionId) : null, title: f.title, body: f.body, urgent: f.urgent, sms: f.sms }),
    onSuccess: () => { setF({ ...f, title: '', body: '', urgent: false, sms: false }); refresh(); },
  });
  const pin = useMutation({ mutationFn: (v: { id: number; pinned: boolean }) => call('PATCH', `/board/posts/${v.id}`, { pinned: v.pinned }), onSuccess: refresh });
  const del = useMutation({ mutationFn: (id: number) => call('DELETE', `/board/posts/${id}`), onSuccess: refresh });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const campId = Number(f.campId || d?.camps[0]?.id || 0);
  const reach = useQuery({ queryKey: ['msg', 'reach', campId, f.sectionId], queryFn: () => get<{ total: number; telegram: number; smsOnly: number; noPhone: number; provider: { live: boolean } }>(`/messages/reach?camp=${campId}${f.sectionId ? `&section=${f.sectionId}` : ''}`), enabled: !!d?.canWrite && !!campId && f.sms });
  return (
    <>
      <Hero title="إعلانات المخيم للأسر" sub="ما تكتبه هنا يظهر في بوابة كل أسرة، ويصل على تيليجرام لمن ربط حسابه. الأسر تقرأ فقط، وأي استفسار منها يصلكم كرسالة منظّمة." />
      {!d ? <Skeleton h={300} /> : (
        <>
          {d.canWrite && (
            <Card title="منشور جديد" Icon={Megaphone} tone="amber" hint={d.telegram ? 'يصل تلقائيًا على تيليجرام للأسر المربوطة' : 'بوت تيليجرام غير مفعّل بعد: المنشور يظهر في البوابة فقط'}>
              <form className="fgrid2" onSubmit={(e) => { e.preventDefault(); create.mutate(); }}>
                {d.camps.length > 1 && <label className="fld"><span>المخيم</span><select className="inp" value={f.campId} onChange={(e) => setF({ ...f, campId: e.target.value, sectionId: '' })}>{d.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
                <label className="fld"><span>لمن؟</span><select className="inp" value={f.sectionId} onChange={(e) => setF({ ...f, sectionId: e.target.value })}><option value="">كل المخيم ({d.camps.find((c) => c.id === campId)?.linked ?? 0} أسرة على تيليجرام)</option>{d.sections.filter((s) => s.campId === campId).map((s) => <option key={s.id} value={s.id}>قاطع {s.name} فقط</option>)}</select></label>
                <label className="fld" style={{ gridColumn: '1 / -1' }}><span>العنوان *</span><input className="inp" value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} maxLength={120} /></label>
                <label className="fld" style={{ gridColumn: '1 / -1' }}><span>النص * <Mic onText={(t) => setF((s) => ({ ...s, body: joinText(s.body, t) }))} /></span><textarea className="inp" rows={4} value={f.body} onChange={(e) => setF({ ...f, body: e.target.value })} maxLength={2000} style={{ height: 'auto', padding: 10 }} /></label>
                {d.canSms && <label style={{ display: 'flex', gap: 8, alignItems: 'center', gridColumn: '1 / -1' }}><input type="checkbox" checked={f.sms} onChange={(e) => setF({ ...f, sms: e.target.checked })} /> أرسل أيضًا برسالة نصية للأسر غير المربوطة بتيليجرام{f.sms && reach.data && <small className="muted"> — ستصل {N(reach.data.smsOnly)} أسرة ({N(reach.data.telegram)} على تيليجرام، {N(reach.data.noPhone)} بلا جوال صالح){reach.data.provider.live ? '' : ' · الوضع تجريبي: لن تُرسل فعليًا'}</small>}</label>}
                <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> عاجل 🚨</label>
                <div style={{ display: 'flex', justifyContent: 'flex-end' }}><button className="btn pri" disabled={create.isPending || f.title.trim().length < 3 || f.body.trim().length < 3}><Send size={15} /> {create.isPending ? 'جارٍ النشر…' : 'نشر للأسر'}</button></div>
                {create.isError && <div className="err-line" style={{ gridColumn: '1 / -1' }}>{create.error.message}</div>}
                {create.isSuccess && <div className="signup-ok" style={{ gridColumn: '1 / -1' }}>نُشر المنشور{create.data.telegramSent ? ` ووصل ${create.data.telegramSent} أسرة على تيليجرام` : ''}{create.data.smsSent ? ` و${create.data.smsSent} برسالة نصية` : ''}{create.data.smsDry ? ` (${create.data.smsDry} رسالة نصية سُجّلت تجريبيًا)` : ''} ✓</div>}
              </form>
            </Card>
          )}
          <Card title="المنشورات" Icon={Megaphone} tone="teal" flush>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
              {!d.posts.length && <div className="empty">لا منشورات بعد.</div>}
              {d.posts.map((p) => (
                <div key={p.id} className={`board-post${p.urgent ? ' urgent' : ''}`}>
                  <b>{p.pinned && <Pin size={13} />} {p.urgent && '🚨 '}{p.title}</b>
                  <p>{p.body}</p>
                  <div className="meta">
                    <span>{p.author} · {ROLE_LABEL[p.role]}</span><span>{ago(p.at)}</span><Pill tone="sky">{p.camp}{p.sectionId ? ` · ${d.sections.find((s) => s.id === p.sectionId)?.name ?? 'قاطع'}` : ''}</Pill>
                    <span style={{ marginInlineStart: 'auto', display: 'flex', gap: 6 }}>
                      {d.canManage && <button className="ib sm" title={p.pinned ? 'إلغاء التثبيت' : 'تثبيت'} onClick={() => pin.mutate({ id: p.id, pinned: !p.pinned })}><Pin size={14} /></button>}
                      {d.canWrite && (d.canManage || p.authorId === d.me) && <button className="ib sm" title="حذف" onClick={() => { if (confirm('حذف هذا المنشور؟')) del.mutate(p.id); }}><Trash2 size={14} /></button>}
                    </span>
                  </div>
                </div>
              ))}
            </div>
          </Card>
        </>
      )}
    </>
  );
}

type Ticket = { id: number; subject: string; body: string; status: string; reply: string | null; repliedAt: string | null; at: string; camp: string; family: { id: number; code: string; headName: string; phone: string } };

/** Families' messages to the camp's oversight member / manager, with replies (sent back on Telegram). */
export function FamilyTicketsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'OPEN' | 'ANSWERED'>('OPEN');
  const q = useQuery({ queryKey: ['tickets', status], queryFn: () => get<{ tickets: Ticket[] }>(`/board/tickets?status=${status}`), refetchInterval: 15000 });
  const [open, setOpen] = useState<number | null>(null);
  const [text, setText] = useState('');
  const reply = useMutation({ mutationFn: (id: number) => post(`/board/tickets/${id}/reply`, { reply: text }), onSuccess: () => { setOpen(null); setText(''); void qc.invalidateQueries({ queryKey: ['tickets'] }); } });
  if (q.isError) return <ErrorBox error={q.error} />;
  return (
    <>
      <Hero title="رسائل الأسر" sub="استفسارات الأسر التي دخلت برمز تيليجرام. ردّكم يصلها في بوابتها وعلى تيليجرام." />
      <div className="tabs-bar">{(['OPEN', 'ANSWERED'] as const).map((s) => <button key={s} className={`tab${status === s ? ' on' : ''}`} onClick={() => setStatus(s)}>{s === 'OPEN' ? 'بانتظار الرد' : 'تم الرد'}</button>)}</div>
      <Card title="الرسائل" Icon={MessageCircleQuestion} tone="sky" flush>
        {!q.data ? <Skeleton h={200} /> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
            {!q.data.tickets.length && <div className="empty">لا رسائل هنا.</div>}
            {q.data.tickets.map((t) => (
              <div key={t.id} className="board-post">
                <b>{t.subject}</b><p>{t.body}</p>
                <div className="meta"><Link to={`/households/${t.family.id}`}>{t.family.headName} ({t.family.code})</Link><span dir="ltr">{t.family.phone}</span><span>{ago(t.at)}</span><Pill tone="sky">{t.camp}</Pill></div>
                {t.reply ? <div className="fam-reply"><small>ردّكم</small>{t.reply}</div> : open === t.id ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    <div><Mic onText={(t) => setText((v) => joinText(v, t))} /></div>
                    <textarea className="inp" rows={3} value={text} onChange={(e) => setText(e.target.value)} style={{ height: 'auto', padding: 10 }} />
                    <div style={{ display: 'flex', gap: 8 }}><button className="btn pri sm" disabled={reply.isPending || text.trim().length < 2} onClick={() => reply.mutate(t.id)}><Send size={14} /> إرسال الرد</button><button className="btn sm" onClick={() => setOpen(null)}>إلغاء</button></div>
                    {reply.isError && <div className="err-line">{reply.error.message}</div>}
                  </div>
                ) : <button className="btn sm" style={{ alignSelf: 'flex-start' }} onClick={() => { setOpen(t.id); setText(''); }}>رد</button>}
              </div>
            ))}
          </div>
        )}
      </Card>
    </>
  );
}

type Req = { id: number; kind: string; label: string; note: string | null; data: { phone?: string } | null; status: string; decisionNote: string | null; at: string; camp: string; family: { id: number; code: string; headName: string; phone: string } };

/** Families' update requests: approve (a new phone is applied at once; other kinds are done by editing the file) or reject with a reason. */
export function FamilyRequestsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'PENDING' | 'DONE'>('PENDING');
  const q = useQuery({ queryKey: ['family-requests', status], queryFn: () => get<{ requests: Req[] }>(`/board/requests?status=${status}`), refetchInterval: 15000 });
  const decide = useMutation({ mutationFn: (v: { id: number; decision: 'approve' | 'reject'; note?: string }) => post(`/board/requests/${v.id}/decide`, v), onSuccess: () => void qc.invalidateQueries({ queryKey: ['family-requests'] }) });
  if (q.isError) return <ErrorBox error={q.error} />;
  return (
    <>
      <Hero title="طلبات تحديث الأسر" sub="ما تبلّغ عنه الأسر من تغييرات (جوال، فرد جديد، حمل، وفاة…). لا يتغير ملف الأسرة إلا بعد موافقتكم." />
      <div className="tabs-bar">{(['PENDING', 'DONE'] as const).map((s) => <button key={s} className={`tab${status === s ? ' on' : ''}`} onClick={() => setStatus(s)}>{s === 'PENDING' ? 'بانتظار المراجعة' : 'تمت مراجعتها'}</button>)}</div>
      <Card title="الطلبات" Icon={MessageCircleQuestion} tone="amber" flush>
        {!q.data ? <Skeleton h={200} /> : (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: 14 }}>
            {!q.data.requests.length && <div className="empty">لا طلبات هنا.</div>}
            {q.data.requests.map((r) => (
              <div key={r.id} className="board-post">
                <b>{r.label}{r.data?.phone ? ` → ${r.data.phone}` : ''}</b>
                {r.note && <p>{r.note}</p>}
                <div className="meta"><Link to={`/households/${r.family.id}`}>{r.family.headName} ({r.family.code})</Link><span>{ago(r.at)}</span><Pill tone="sky">{r.camp}</Pill>{r.status !== 'PENDING' && <Pill tone={r.status === 'DONE' ? 'pri' : 'rose'}>{r.status === 'DONE' ? 'تمت الموافقة' : `مرفوض: ${r.decisionNote ?? ''}`}</Pill>}</div>
                {r.status === 'PENDING' && (
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    {r.kind !== 'PHONE' && <Link className="btn sm" to={`/households/${r.family.id}/edit`}>افتح الملف للتعديل</Link>}
                    <button className="btn pri sm" disabled={decide.isPending} onClick={() => decide.mutate({ id: r.id, decision: 'approve' })}>{r.kind === 'PHONE' ? 'موافقة وتحديث الجوال' : 'تم تنفيذ الطلب'}</button>
                    <button className="btn sm" disabled={decide.isPending} onClick={() => { const n = prompt('سبب الرفض؟'); if (n?.trim()) decide.mutate({ id: r.id, decision: 'reject', note: n }); }}>رفض</button>
                  </div>
                )}
              </div>
            ))}
            {decide.isError && <div className="err-line">{decide.error.message}</div>}
          </div>
        )}
      </Card>
    </>
  );
}
