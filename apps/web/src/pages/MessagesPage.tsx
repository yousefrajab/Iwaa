import { ROLE_LABEL, type Role } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, ShieldAlert, Building2, Check, CheckCheck, Hash, MessageCirclePlus, MoreVertical, Pencil, Search, SendHorizontal, Shield, Tent, Trash2, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Avatar, cx } from '../components/ui';
import { ago, get, post, timeAr } from '../lib/api';
import { onChat, openChat } from '../lib/live';
import { useSession } from '../lib/session';

type Conv = { id: number; kind: 'platform' | 'org' | 'camp' | 'oversight' | 'direct'; title: string; subtitle: string | null; other?: { id: number; photo: string | null; online: boolean; lastSeenAt: string | null }; unread: number; last: { body: string; at: string; sender: string; mine: boolean } | null };
type Msg = { id: number; body: string; at: string; edited?: boolean; deleted?: boolean; sender: { id: number; name: string; role: Role; photo?: string | null }; mine: boolean };
type Thread = { conversation: { id: number; kind: Conv['kind']; title: string | null; members: number; online?: number }; seenUpTo: string | null; messages: Msg[] };
type Person = { id: number; name: string; role: Role; roleLabel: string; place: string; photo?: string | null; online?: boolean };
const call = (method: string, path: string, body?: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? 'تعذّر التنفيذ'); return d; });

const KIND_ICON: Record<string, typeof Shield> = { platform: Shield, org: Building2, camp: Tent, oversight: ShieldAlert, direct: Users };
const KIND_LABEL: Record<string, string> = { platform: 'قناة الإدارة', org: 'قناة المؤسسة', camp: 'قناة المخيم', oversight: 'قناة الرقابة', direct: 'محادثة مباشرة' };

const dayLabel = (d: string) => {
  const t = new Date(d), now = new Date();
  const y = new Date(now); y.setDate(now.getDate() - 1);
  if (t.toDateString() === now.toDateString()) return 'اليوم';
  if (t.toDateString() === y.toDateString()) return 'أمس';
  return t.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' });
};

export function MessagesPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const active = Number(params.get('c')) || 0;
  const [tab, setTab] = useState<'all' | 'channels' | 'direct'>('all');
  const [filter, setFilter] = useState('');
  const [picker, setPicker] = useState(false);
  const list = useQuery({ queryKey: ['chat', 'list'], queryFn: () => get<{ conversations: Conv[]; unread: number }>('/chat/conversations') });

  const shown = (list.data?.conversations ?? []).filter((c) => (tab === 'all' || (tab === 'direct') === (c.kind === 'direct')) && (!filter || c.title.includes(filter)));
  const open = (id: number) => setParams(id ? { c: String(id) } : {}, { replace: !!active });

  return (
    <div className={cx('chat', active > 0 && 'has-thread')}>
      <aside className="chat-list">
        <div className="chat-list-h">
          <h1>المحادثات</h1>
          <button className="ib" onClick={() => setPicker(true)} title="محادثة جديدة" aria-label="محادثة جديدة"><MessageCirclePlus size={19} /></button>
        </div>
        <label className="chat-search"><Search size={16} /><input value={filter} onChange={(e) => setFilter(e.target.value)} placeholder="ابحث في المحادثات" /></label>
        <div className="seg chat-tabs">
          {([['all', 'الكل'], ['channels', 'الأقسام'], ['direct', 'مباشرة']] as const).map(([k, l]) => <button key={k} className={tab === k ? 'on' : ''} onClick={() => setTab(k)}>{l}</button>)}
        </div>
        <div className="chat-items">
          {list.isLoading && <div className="empty">جارٍ التحميل…</div>}
          {shown.map((c) => {
            const Icon = KIND_ICON[c.kind] ?? Hash;
            return (
              <button key={c.id} className={cx('chat-item', c.id === active && 'on', c.unread > 0 && 'unread')} onClick={() => open(c.id)}>
                {c.kind === 'direct' ? <Avatar name={c.title} photo={c.other?.photo} online={!!c.other?.online} small={false} /> : <span className={cx('ch-ico', c.kind)}><Icon size={18} /></span>}
                <span className="ci-b">
                  <span className="ci-t"><b>{c.title}</b>{c.last && <time>{ago(c.last.at)}</time>}</span>
                  <span className="ci-s">
                    <small>{c.last ? <>{c.last.mine ? 'أنت: ' : c.kind !== 'direct' ? `${c.last.sender.split(' ')[0]}: ` : ''}{c.last.body}</> : c.subtitle ?? KIND_LABEL[c.kind]}</small>
                    {c.unread > 0 && <em className="badge-n v static">{c.unread}</em>}
                  </span>
                </span>
              </button>
            );
          })}
          {list.data && !shown.length && <div className="empty">لا محادثات هنا.</div>}
        </div>
      </aside>
      <section className="chat-thread">
        {active ? <ThreadView key={active} id={active} me={user!.id} back={() => open(0)} /> : (
          <div className="chat-empty">
            <div className="chat-empty-ico"><Hash size={34} /></div>
            <h2>تواصل مع فرق إيواء لحظة بلحظة</h2>
            <p>قنوات جاهزة لكل مخيم ولكل مؤسسة وللإدارة، ومحادثات مباشرة مع أي زميل. الرسائل تصل فورًا دون تحديث الصفحة، وتصلك على جهازك حتى لو كان الموقع مغلقًا.</p>
            <button className="btn pri" onClick={() => setPicker(true)}><MessageCirclePlus size={16} /> محادثة جديدة</button>
          </div>
        )}
      </section>
      {picker && <PeoplePicker close={() => setPicker(false)} opened={(id) => { setPicker(false); open(id); }} />}
    </div>
  );
}

function ThreadView({ id, me, back }: { id: number; me: number; back: () => void }) {
  const qc = useQueryClient();
  const key = ['chat', 'msgs', id];
  const q = useQuery({ queryKey: key, queryFn: () => get<Thread>(`/chat/conversations/${id}/messages`) });
  const conv = (qc.getQueryData<{ conversations: Conv[] }>(['chat', 'list'])?.conversations ?? []).find((c) => c.id === id);
  const [text, setText] = useState('');
  const [editing, setEditing] = useState<Msg | null>(null);
  const [menu, setMenu] = useState<number | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const markRead = useMemo(() => { let t: number | undefined; return () => { window.clearTimeout(t); t = window.setTimeout(() => void post(`/chat/conversations/${id}/read`).then(() => qc.invalidateQueries({ queryKey: ['chat', 'list'] })), 400); }; }, [id, qc]);

  const append = (m: Msg) => qc.setQueryData<Thread>(key, (t) => (t && !t.messages.some((x) => x.id === m.id) ? { ...t, messages: [...t.messages, m] } : t));

  useEffect(() => {
    openChat.id = id;
    markRead();
    const off = onChat((e) => {
      if (e.conversationId !== id) return;
      if (e.type === 'message-edit') { qc.setQueryData<Thread>(key, (t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === e.id ? { ...x, body: e.body, edited: true } : x)) } : t)); return; }
      if (e.type === 'message-delete') { qc.setQueryData<Thread>(key, (t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === e.id ? { ...x, body: '', deleted: true } : x)) } : t)); return; }
      if (e.type === 'read') { if (e.userId !== me) qc.setQueryData<Thread>(key, (t) => (t ? { ...t, seenUpTo: e.at } : t)); return; }
      append({ id: e.id, body: e.body, at: e.at, sender: { id: e.senderId, name: e.senderName, role: e.senderRole as Role, photo: null }, mine: e.senderId === me });
      if (e.senderId !== me && !document.hidden) markRead();
    });
    const vis = () => { if (!document.hidden) markRead(); };
    document.addEventListener('visibilitychange', vis);
    return () => { openChat.id = 0; off(); document.removeEventListener('visibilitychange', vis); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  const count = q.data?.messages.length ?? 0;
  useEffect(() => { scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: count > 50 ? 'smooth' : 'auto' }); }, [count]);
  useEffect(() => { box.current?.focus(); }, [id]);

  const send = useMutation({
    mutationFn: (body: string) => post<{ message: Msg }>(`/chat/conversations/${id}/messages`, { body }),
    onSuccess: (r) => { append(r.message); void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); },
  });
  const edit = useMutation({
    mutationFn: (v: { id: number; body: string }) => call('PATCH', `/chat/messages/${v.id}`, { body: v.body }),
    onSuccess: (_r, v) => { qc.setQueryData<Thread>(key, (t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === v.id ? { ...x, body: v.body, edited: true } : x)) } : t)); setEditing(null); setText(''); void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); },
  });
  const del = useMutation({
    mutationFn: (mid: number) => call('DELETE', `/chat/messages/${mid}`),
    onSuccess: (_r, mid) => { qc.setQueryData<Thread>(key, (t) => (t ? { ...t, messages: t.messages.map((x) => (x.id === mid ? { ...x, body: '', deleted: true } : x)) } : t)); void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); },
  });
  const clear = useMutation({ mutationFn: () => call('POST', `/chat/conversations/${id}/clear`), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); back(); } });
  const submit = () => {
    const b = text.trim();
    if (!b || send.isPending || edit.isPending) return;
    if (editing) { edit.mutate({ id: editing.id, body: b }); return; }
    setText(''); send.mutate(b);
  };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } };

  const t = q.data;
  const kind = t?.conversation.kind ?? conv?.kind ?? 'direct';
  const title = conv?.title ?? t?.conversation.title ?? '…';
  const Icon = KIND_ICON[kind] ?? Hash;
  const seen = t?.seenUpTo ? new Date(t.seenUpTo).getTime() : 0;

  let lastDay = '';
  return (
    <>
      <header className="thread-h">
        <button className="ib back" onClick={back} aria-label="رجوع"><ArrowRight size={19} /></button>
        {kind === 'direct' ? <Avatar name={title} photo={conv?.other?.photo} online={!!conv?.other?.online} small={false} /> : <span className={cx('ch-ico', kind)}><Icon size={18} /></span>}
        <div style={{ minWidth: 0, flex: 1 }}>
          {kind === 'direct' && conv?.other ? <Link to={`/profile/${conv.other.id}`} className="th-name"><b>{title}</b></Link> : <b>{title}</b>}
          <small>{kind === 'direct'
            ? (conv?.other?.online ? <span className="on-t">● نشط الآن</span> : conv?.other?.lastSeenAt ? `آخر ظهور ${ago(conv.other.lastSeenAt)}` : conv?.subtitle ?? KIND_LABEL.direct)
            : `${KIND_LABEL[kind]} · ${t?.conversation.members ?? '…'} عضوًا${t?.conversation.online ? ` · ${t.conversation.online} نشطون الآن` : ''}`}</small>
        </div>
        <button className="ib" title={kind === 'direct' ? 'حذف المحادثة' : 'مسح سجل المحادثة عندي'} aria-label="حذف المحادثة" onClick={() => { if (confirm(kind === 'direct' ? 'حذف هذه المحادثة من عندك؟ يبقى الطرف الآخر محتفظًا برسائله.' : 'مسح سجل هذه القناة من عندك فقط؟ لا يتأثر بقية الأعضاء.')) clear.mutate(); }}><Trash2 size={17} /></button>
      </header>
      <div className="thread-body" ref={scroller}>
        {q.isLoading && <div className="empty">جارٍ التحميل…</div>}
        {t && !t.messages.length && <div className="thread-first"><Icon size={26} /><p>{kind === 'direct' ? 'ابدأ المحادثة برسالة.' : 'هذه بداية القناة. كل رسالة هنا تصل إلى جميع أعضائها فورًا.'}</p></div>}
        {t?.messages.map((m, i) => {
          const day = dayLabel(m.at);
          const sep = day !== lastDay; lastDay = day;
          const prev = t.messages[i - 1];
          const grouped = !sep && prev && prev.sender.id === m.sender.id && new Date(m.at).getTime() - new Date(prev.at).getTime() < 5 * 60_000;
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {sep && <div className="day-sep"><span>{day}</span></div>}
              <div className={cx('msg', m.mine ? 'mine' : 'theirs', grouped && 'grouped')}>
                {!m.mine && kind !== 'direct' && !grouped && <Avatar name={m.sender.name} photo={m.sender.photo} />}
                <div className="bubble">
                  {!m.mine && kind !== 'direct' && !grouped && <span className="who">{m.sender.name}{m.sender.role && ROLE_LABEL[m.sender.role] && <i> · {ROLE_LABEL[m.sender.role]}</i>}</span>}
                  {m.deleted ? <p className="msg-del">🚫 تم حذف هذه الرسالة</p> : <p>{m.body}</p>}
                  {m.mine && !m.deleted && (
                    <span className="msg-menu">
                      <button type="button" className="ib sm" aria-label="خيارات الرسالة" onClick={() => setMenu(menu === m.id ? null : m.id)}><MoreVertical size={14} /></button>
                      {menu === m.id && <span className="msg-pop"><button type="button" onClick={() => { setEditing(m); setText(m.body); setMenu(null); box.current?.focus(); }}><Pencil size={13} /> تعديل</button><button type="button" onClick={() => { setMenu(null); if (confirm('حذف هذه الرسالة للجميع؟')) del.mutate(m.id); }}><Trash2 size={13} /> حذف</button></span>}
                    </span>
                  )}
                  <span className="meta">{m.edited && !m.deleted ? 'معدّلة · ' : ''}{timeAr(m.at)}{m.mine && kind === 'direct' && (seen >= new Date(m.at).getTime() ? <CheckCheck size={14} className="seen" /> : <Check size={14} />)}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      {editing && <div className="editing-bar"><Pencil size={14} /> تعديل الرسالة <button type="button" className="ib sm" onClick={() => { setEditing(null); setText(''); }} aria-label="إلغاء التعديل"><X size={14} /></button></div>}
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <textarea ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Escape' && editing) { setEditing(null); setText(''); } else onKey(e); }} placeholder={editing ? 'عدّل رسالتك…' : 'اكتب رسالة…'} title="Enter للإرسال، Shift+Enter لسطر جديد" maxLength={4000} />
        <button className="send" disabled={!text.trim() || send.isPending} aria-label="إرسال"><SendHorizontal size={19} /></button>
      </form>
      {(send.isError || edit.isError || del.isError) && <div className="err-line">{((send.error ?? edit.error ?? del.error) as Error).message}</div>}
    </>
  );
}

function PeoplePicker({ close, opened }: { close: () => void; opened: (id: number) => void }) {
  const q = useQuery({ queryKey: ['chat', 'people'], queryFn: () => get<{ people: Person[] }>('/chat/people') });
  const [f, setF] = useState('');
  const start = useMutation({ mutationFn: (userId: number) => post<{ id: number }>('/chat/direct', { userId }), onSuccess: (r) => opened(r.id) });
  const people = (q.data?.people ?? []).filter((p) => !f || p.name.includes(f) || p.place.includes(f) || p.roleLabel.includes(f));
  return (
    <div className="modal-bg" onClick={close}>
      <div className="modal people" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="محادثة جديدة">
        <div className="modal-h"><b>محادثة مباشرة جديدة</b><button className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        <label className="chat-search"><Search size={16} /><input autoFocus value={f} onChange={(e) => setF(e.target.value)} placeholder="ابحث بالاسم أو المخيم أو الدور" /></label>
        <div className="people-list">
          {q.isLoading && <div className="empty">جارٍ التحميل…</div>}
          {people.map((p) => (
            <button key={p.id} className="chat-item" disabled={start.isPending} onClick={() => start.mutate(p.id)}>
              <Avatar name={p.name} photo={p.photo} online={!!p.online} small={false} />
              <span className="ci-b"><span className="ci-t"><b>{p.name}</b></span><span className="ci-s"><small>{p.roleLabel} · {p.place}</small></span></span>
            </button>
          ))}
          {q.data && !people.length && <div className="empty">لا نتائج.</div>}
        </div>
      </div>
    </div>
  );
}
