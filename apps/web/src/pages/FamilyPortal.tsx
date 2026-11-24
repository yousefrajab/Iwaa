import { REQUEST_KINDS, REQUEST_LABEL, type RequestKind } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CalendarClock, CircleCheck, ClipboardPen, Hourglass, KeyRound, LogOut, Megaphone, MessageCircleQuestion, Pin, Send, ShieldAlert, Truck } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { ApiError, dateAr, get, post } from '../lib/api';
import { ArrowRight, Baby, HeartPulse, Users } from 'lucide-react';

type Me = {
  mustChange: boolean; telegram?: boolean;
  family?: { code: string; headName: string; headNationalId: string; size: number; camp: string; section: string | null; verification: string; incomplete: boolean; missing: string[]; shelterUnit: string | null; phone: string; altPhone: string | null; origin: string; displacedOn: string | null; residesInCamp: boolean; noIncome: boolean; husband: { name: string | null; nationalId: string } | null; polygamous: boolean };
  members?: { photo?: string | null; id: number; name: string; relation: string; sex: string; age: number; birthDate: string | null; birthYear: number; lifeStatus: string; maritalStatus: string | null; nationalId: string | null; injury: string | null; disability: string | null; chronic: string | null; pregnant: boolean; orphan: boolean }[];
  deliveries?: { id: number; project: string; unit: string; aid: string; at: string }[];
  upcoming?: { id: number; project: string; aid: string; unit: string; status: string; at: string | null; ready: boolean }[];
  posts?: { id: number; title: string; body: string; urgent: boolean; pinned: boolean; at: string; author: string }[];
  tickets?: { id: number; subject: string; body: string; status: string; reply: string | null; repliedAt: string | null; at: string }[];
  requests?: { id: number; kind: string; label: string; note: string | null; data: { phone?: string } | null; status: string; decisionNote: string | null; at: string }[];
};

/** The family's own page: sign in with the head's ID number and the family's password, then see the file and send requests. */
export function FamilyPortal() {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['family', 'me'], queryFn: () => get<Me>('/family/me'), retry: false,
    // New replies, notices and request decisions appear by themselves (no refresh), and at once when the page is reopened.
    refetchInterval: 8000, refetchOnWindowFocus: true, refetchOnReconnect: true });
  const out = useMutation({ mutationFn: () => post('/family/logout'), onSuccess: () => { qc.removeQueries({ queryKey: ['family'] }); void me.refetch(); } });
  if (me.isLoading) return <div className="fam"><div className="fam-wrap"><p className="muted">جارٍ التحميل…</p></div></div>;
  // Signed out, or the account was stopped meanwhile (deleted family, locked, reset): back to the sign-in page at once.
  if (!me.data || (me.isError && (me.error as ApiError).status === 401)) return <Login onIn={() => void me.refetch()} />;
  if (me.data.mustChange) return <ChangePassword first onDone={() => void me.refetch()} onOut={() => out.mutate()} />;
  return <Home me={me.data} onOut={() => out.mutate()} refresh={() => void me.refetch()} />;
}

function Brand() {
  return <div className="fam-brand"><img src="/favicon.svg" width={40} height={40} alt="" /><div><b>إيواء</b><small>بوابة الأسرة</small></div></div>;
}

function Login({ onIn }: { onIn: () => void }) {
  const [nid, setNid] = useState('');
  const [pw, setPw] = useState('');
  const m = useMutation({ mutationFn: () => post('/family/login', { nationalId: nid, password: pw }), onSuccess: onIn });
  return (
    <div className="fam"><div className="fam-wrap">
      <div className="fam-top"><Brand /><Link to="/" className="btn sm"><ArrowRight size={15} /> رجوع للموقع</Link></div>
      <h1>أهلًا بك</h1>
      <p className="muted">اطّلع على ملف أسرتك ومساعداتك وإعلانات مخيمك، وأرسل أي تحديث لمسؤول المخيم.</p>
      <form className="fam-card" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <label className="fld"><span>رقم هوية رب الأسرة</span><input className="inp" dir="ltr" inputMode="numeric" maxLength={9} value={nid} onChange={(e) => setNid(e.target.value.replace(/\D/g, ''))} placeholder="9 أرقام" autoComplete="username" style={{ height: 46 }} /></label>
        <label className="fld"><span>كلمة المرور</span><input className="inp" type="password" dir="ltr" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="current-password" style={{ height: 46 }} /></label>
        <button className="btn pri" disabled={m.isPending || nid.length !== 9 || !pw} style={{ height: 48, justifyContent: 'center' }}>{m.isPending ? 'جارٍ الدخول…' : 'دخول'}</button>
        {m.isError && <div role="alert" className="err-line">{(m.error as ApiError).message}</div>}
        <small className="muted">أول مرة؟ اطلب من مسؤول المخيم تفعيل بوابة أسرتك ليعطيك الرقم السري.</small>
        <small className="muted">أنت موظف؟ <Link to="/login">تسجيل دخول الموظفين</Link></small>
      </form>
    </div></div>
  );
}

function ChangePassword({ first, onDone, onOut }: { first?: boolean; onDone: () => void; onOut: () => void }) {
  const [cur, setCur] = useState('');
  const [next, setNext] = useState('');
  const m = useMutation({ mutationFn: () => post('/family/password', { current: cur, next }), onSuccess: onDone });
  return (
    <div className="fam"><div className="fam-wrap">
      <div className="fam-top"><Brand /><button className="btn sm" onClick={onOut}><LogOut size={14} /> خروج</button></div>
      <h1>اختر كلمة مرور خاصة بك</h1>
      <p className="muted">{first ? 'الرقم السري الذي أعطاك إياه مسؤول المخيم مؤقت. اكتبه ثم اختر كلمة مرور تحفظها.' : 'غيّر كلمة المرور.'}</p>
      <form className="fam-card" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <label className="fld"><span>{first ? 'الرقم السري المؤقت' : 'كلمة المرور الحالية'}</span><input className="inp" type="password" dir="ltr" value={cur} onChange={(e) => setCur(e.target.value)} style={{ height: 46 }} /></label>
        <label className="fld"><span>كلمة المرور الجديدة (6 أحرف فأكثر)</span><input className="inp" type="password" dir="ltr" value={next} onChange={(e) => setNext(e.target.value)} autoComplete="new-password" style={{ height: 46 }} /></label>
        <button className="btn pri" disabled={m.isPending || !cur || next.length < 6} style={{ height: 48, justifyContent: 'center' }}>حفظ ومتابعة</button>
        {m.isError && <div role="alert" className="err-line">{(m.error as ApiError).message}</div>}
      </form>
    </div></div>
  );
}

function Home({ me, onOut, refresh }: { me: Me; onOut: () => void; refresh: () => void }) {
  const f = me.family!;
  const [pwOpen, setPwOpen] = useState(false);
  const [kind, setKind] = useState<RequestKind>('PHONE');
  const [phone, setPhone] = useState('');
  const [note, setNote] = useState('');
  const req = useMutation({ mutationFn: () => post('/family/requests', { kind, phone: kind === 'PHONE' ? phone : undefined, note: note || undefined }), onSuccess: () => { setPhone(''); setNote(''); refresh(); } });
  const state = f.verification === 'VERIFIED' ? { t: 'ملفك معتمد', c: 'ok', I: CircleCheck } : f.verification === 'REJECTED' ? { t: 'ملفك بحاجة لتصحيح، راجع مسؤول المخيم', c: 'bad', I: ShieldAlert } : { t: 'ملفك بانتظار اعتماد عضو الرقابة', c: 'wait', I: Hourglass };
  if (pwOpen) return <ChangePassword onDone={() => setPwOpen(false)} onOut={onOut} />;
  const STATUS: Record<string, string> = { PENDING: 'قيد المراجعة', DONE: 'تمت الموافقة', REJECTED: 'لم تتم الموافقة' };
  return (
    <div className="fam"><div className="fam-wrap">
      <div className="fam-top"><Brand /><div style={{ display: 'flex', gap: 6 }}><button className="btn sm" onClick={() => setPwOpen(true)}><KeyRound size={14} /></button><button className="btn sm" onClick={onOut}><LogOut size={14} /> خروج</button></div></div>
      <div className="fam-hero">
        <small>أسرة</small><h1>{f.headName}</h1>
        <span>{f.camp}{f.section ? ` · ${f.section}` : ''}{f.shelterUnit ? ` · خيمة ${f.shelterUnit}` : ''} · {f.size} أفراد · <b dir="ltr">{f.code}</b></span>
        <div className={`fam-state ${state.c}`}><state.I size={16} /> {state.t}{f.incomplete ? ' — بياناتك ناقصة' : ''}</div>
      </div>

      <section className="fam-sec"><h2><Users size={18} /> بيانات أسرتي</h2>
        <div className="fam-kv">
          <div><small>رقم هوية رب الأسرة</small><b dir="ltr">{f.headNationalId}</b></div>
          <div><small>الجوال</small><b dir="ltr">{f.phone}</b></div>
          {f.altPhone && <div><small>جوال بديل</small><b dir="ltr">{f.altPhone}</b></div>}
          <div><small>السكن الأصلي</small><b>{f.origin}</b></div>
          <div><small>مكان الإقامة</small><b>{f.residesInCamp ? 'داخل المخيم' : 'خارج المخيم'}</b></div>
          <div><small>عدد الأفراد</small><b>{f.size}</b></div>
        </div>
        {f.husband && <div className="fam-note" style={{ background: 'var(--violet-soft, #ece7fb)', color: 'var(--violet, #6d4ae0)' }}><Users size={16} /> أسرتك مسجّلة مستقلة، وزوجك: {f.husband.name} ({f.husband.nationalId}).</div>}
        {!!f.missing.length && <div className="fam-note"><ShieldAlert size={16} /> بيانات ناقصة في ملفك: {f.missing.join('، ')}. أرسل طلب تحديث بها من الأسفل.</div>}
      </section>

      <section className="fam-sec"><h2><Baby size={18} /> أفراد أسرتي ({me.members?.length ?? 0})</h2>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>إن وجدت خطأ في بيانات أي فرد اضغط «بلّغ عن تصحيح» وسيراجعه مسؤول المخيم.</p>
        {me.members?.map((m) => {
          const health = [m.injury && `إصابة: ${m.injury}`, m.disability && `إعاقة: ${m.disability}`, m.chronic && `مرض مزمن: ${m.chronic}`, m.pregnant && 'حامل', m.orphan && 'يتيم'].filter(Boolean) as string[];
          return (
            <div key={m.id} className={`fam-mem${m.lifeStatus !== 'حي' ? ' gone' : ''}`}>
              <div className="fam-mem-h">{m.photo && <img className="mem-photo" src={m.photo} alt={m.name} />}<b style={{ flex: 1 }}>{m.name}</b><span>{m.relation}{m.lifeStatus !== 'حي' ? ` · ${m.lifeStatus}` : ''}</span></div>
              <div className="fam-kv">
                <div><small>العمر</small><b>{m.age} سنة</b></div>
                <div><small>الجنس</small><b>{m.sex === 'F' ? 'أنثى' : 'ذكر'}</b></div>
                <div><small>تاريخ الميلاد</small><b>{m.birthDate ? dateAr(m.birthDate) : m.birthYear}</b></div>
                <div><small>رقم الهوية</small><b dir="ltr">{m.nationalId ?? '—'}</b></div>
                {m.maritalStatus && <div><small>الحالة الاجتماعية</small><b>{m.maritalStatus}</b></div>}
              </div>
              {!!health.length && <div className="fam-health"><HeartPulse size={14} /> {health.join(' · ')}</div>}
              <button type="button" className="lnk" onClick={() => { setKind('OTHER'); setNote(`تصحيح بيانات «${m.name}»: `); document.getElementById('fam-req')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); }}>بلّغ عن تصحيح</button>
            </div>
          );
        })}
      </section>

      {!!me.upcoming?.length && (
        <section className="fam-sec"><h2><CalendarClock size={18} /> مساعدات قادمة لك</h2>
          {me.upcoming.map((u) => <div key={u.id} className="fam-item"><b>{u.project}</b><span>{u.aid}{u.at ? ` — الموعد ${dateAr(u.at)}` : ''}</span><em className={u.ready ? 'go' : ''}>{u.ready ? 'جاهزة للاستلام' : 'اسمك في الكشف'}</em></div>)}
        </section>
      )}

      <section className="fam-sec"><h2><Megaphone size={18} /> إعلانات المخيم</h2>
        {!me.posts?.length && <p className="muted">لا إعلانات حاليًا.</p>}
        {me.posts?.map((p) => <div key={p.id} className={`fam-post${p.urgent ? ' urgent' : ''}`}><b>{p.pinned && <Pin size={13} />}{p.urgent && '🚨 '}{p.title}</b><p>{p.body}</p><small>{p.author} · {dateAr(p.at)}</small></div>)}
      </section>

      <section className="fam-sec"><h2><Truck size={18} /> ما استلمته</h2>
        {!me.deliveries?.length && <p className="muted">لم تستلم مساعدات بعد.</p>}
        {me.deliveries?.map((d) => <div key={d.id} className="fam-item"><b>{d.project}</b><span>{d.aid}</span><em>{dateAr(d.at)}</em></div>)}
      </section>

      <section className="fam-sec" id="fam-req"><h2><ClipboardPen size={18} /> بلّغ عن تحديث في ملفك</h2>
        <p className="muted" style={{ margin: 0, fontSize: 13 }}>لا يتغير ملفك مباشرة: يصل طلبك لمسؤول المخيم ويراجعه.</p>
        <form className="fam-form" onSubmit={(e) => { e.preventDefault(); req.mutate(); }}>
          <select className="inp" value={kind} onChange={(e) => setKind(e.target.value as RequestKind)}>{REQUEST_KINDS.map((k) => <option key={k} value={k}>{REQUEST_LABEL[k]}</option>)}</select>
          {kind === 'PHONE' && <input className="inp" dir="ltr" inputMode="tel" placeholder="059xxxxxxx" value={phone} onChange={(e) => setPhone(e.target.value.replace(/\D/g, '').slice(0, 10))} />}
          <textarea className="inp" rows={3} placeholder={kind === 'PHONE' ? 'ملاحظة (اختياري)' : 'اكتب التفاصيل: اسم الفرد وما تغيّر'} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} style={{ height: 'auto', padding: 10 }} />
          <button className="btn pri" disabled={req.isPending || (kind === 'PHONE' ? phone.length !== 10 : note.trim().length < 5)}><Send size={15} /> إرسال الطلب</button>
          {req.isError && <div role="alert" className="err-line">{(req.error as ApiError).message}</div>}
          {req.isSuccess && <div className="signup-ok">أُرسل طلبك ✓</div>}
        </form>
        {me.requests?.map((r) => <div key={r.id} className="fam-item col"><b>{r.label}{r.data?.phone ? ` — ${r.data.phone}` : ''}</b>{r.note && <span>{r.note}</span>}<em className={r.status === 'DONE' ? 'go' : ''}>{STATUS[r.status]}{r.decisionNote ? `: ${r.decisionNote}` : ''}</em></div>)}
      </section>

      <section className="fam-sec"><h2><MessageCircleQuestion size={18} /> محادثة مع عضو الرقابة</h2>
        <Chat tickets={me.tickets ?? []} refresh={refresh} />
      </section>
    </div></div>
  );
}

type Ticket = NonNullable<Me['tickets']>[number];

/** The conversation with the camp's oversight member: the family's messages on one side, the replies on the other. */
function Chat({ tickets, refresh }: { tickets: Ticket[]; refresh: () => void }) {
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const send = useMutation({ mutationFn: () => post('/family/tickets', { subject: text.trim().slice(0, 60), body: text.trim() }), onSuccess: () => { setText(''); refresh(); } });
  const ordered = [...tickets].reverse();
  useEffect(() => { const el = end.current?.parentElement; if (el) el.scrollTop = el.scrollHeight; }, [tickets.length, tickets.filter((t) => t.reply).length]);
  return (
    <div className="fchat">
      <div className="fchat-list">
        {!ordered.length && <p className="muted fchat-empty">اكتب رسالتك وسيردّ عليك عضو الرقابة هنا.</p>}
        {ordered.map((t) => (
          <div key={t.id} style={{ display: 'contents' }}>
            <div className="bub me"><p>{t.body}</p><small>{dateAr(t.at)}</small></div>
            {t.reply ? <div className="bub them"><p>{t.reply}</p><small>عضو الرقابة{t.repliedAt ? ` · ${dateAr(t.repliedAt)}` : ''}</small></div> : <div className="fchat-wait">بانتظار الرد…</div>}
          </div>
        ))}
        <div ref={end} />
      </div>
      <form className="fchat-box" onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 5) send.mutate(); }}>
        <textarea rows={1} placeholder="اكتب رسالتك…" value={text} onChange={(e) => setText(e.target.value)} maxLength={1500} onInput={(e) => { const t = e.currentTarget; t.style.height = 'auto'; t.style.height = `${Math.min(t.scrollHeight, 120)}px`; }} />
        <button className="fchat-send" disabled={send.isPending || text.trim().length < 5} aria-label="إرسال"><Send size={18} /></button>
      </form>
      {send.isError && <div role="alert" className="err-line">{(send.error as ApiError).message}</div>}
    </div>
  );
}
