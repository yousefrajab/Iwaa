import { ROLE_LABEL, type Role } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowRight, Building2, Check, CheckCheck, Hash, MessageCirclePlus, Search, SendHorizontal, Shield, Tent, Users, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { useSearchParams } from 'react-router';
import { Avatar, cx } from '../components/ui';
import { ago, get, post, timeAr } from '../lib/api';
import { onChat, openChat } from '../lib/live';
import { useSession } from '../lib/session';

type Conv = { id: number; kind: 'platform' | 'org' | 'camp' | 'direct'; title: string; subtitle: string | null; unread: number; last: { body: string; at: string; sender: string; mine: boolean } | null };
type Msg = { id: number; body: string; at: string; sender: { id: number; name: string; role: Role }; mine: boolean };
type Thread = { conversation: { id: number; kind: Conv['kind']; title: string | null; members: number }; seenUpTo: string | null; messages: Msg[] };
type Person = { id: number; name: string; role: Role; roleLabel: string; place: string };

const KIND_ICON = { platform: Shield, org: Building2, camp: Tent, direct: Users } as const;
const KIND_LABEL = { platform: 'قناة الإدارة', org: 'قناة المؤسسة', camp: 'قناة المخيم', direct: 'محادثة مباشرة' } as const;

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
    <div className={cx('chat', active && 'has-thread')}>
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
            const Icon = KIND_ICON[c.kind];
            return (
              <button key={c.id} className={cx('chat-item', c.id === active && 'on', c.unread > 0 && 'unread')} onClick={() => open(c.id)}>
                {c.kind === 'direct' ? <Avatar name={c.title} small={false} /> : <span className={cx('ch-ico', c.kind)}><Icon size={18} /></span>}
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
  const scroller = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLTextAreaElement>(null);
  const markRead = useMemo(() => { let t: number | undefined; return () => { window.clearTimeout(t); t = window.setTimeout(() => void post(`/chat/conversations/${id}/read`).then(() => qc.invalidateQueries({ queryKey: ['chat', 'list'] })), 400); }; }, [id, qc]);

  const append = (m: Msg) => qc.setQueryData<Thread>(key, (t) => (t && !t.messages.some((x) => x.id === m.id) ? { ...t, messages: [...t.messages, m] } : t));

  useEffect(() => {
    openChat.id = id;
    markRead();
    const off = onChat((e) => {
      if (e.conversationId !== id) return;
      if (e.type === 'read') { if (e.userId !== me) qc.setQueryData<Thread>(key, (t) => (t ? { ...t, seenUpTo: e.at } : t)); return; }
      append({ id: e.id, body: e.body, at: e.at, sender: { id: e.senderId, name: e.senderName, role: e.senderRole as Role }, mine: e.senderId === me });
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
  const submit = () => { const b = text.trim(); if (!b || send.isPending) return; setText(''); send.mutate(b); };
  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } };

  const t = q.data;
  const kind = t?.conversation.kind ?? conv?.kind ?? 'direct';
  const title = conv?.title ?? t?.conversation.title ?? '…';
  const Icon = KIND_ICON[kind];
  const seen = t?.seenUpTo ? new Date(t.seenUpTo).getTime() : 0;

  let lastDay = '';
  return (
    <>
      <header className="thread-h">
        <button className="ib back" onClick={back} aria-label="رجوع"><ArrowRight size={19} /></button>
        {kind === 'direct' ? <Avatar name={title} small={false} /> : <span className={cx('ch-ico', kind)}><Icon size={18} /></span>}
        <div style={{ minWidth: 0 }}>
          <b>{title}</b>
          <small>{kind === 'direct' ? conv?.subtitle ?? KIND_LABEL.direct : `${KIND_LABEL[kind]} · ${t?.conversation.members ?? '…'} عضوًا`}</small>
        </div>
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
                {!m.mine && kind !== 'direct' && !grouped && <Avatar name={m.sender.name} />}
                <div className="bubble">
                  {!m.mine && kind !== 'direct' && !grouped && <span className="who">{m.sender.name}{m.sender.role && ROLE_LABEL[m.sender.role] && <i> · {ROLE_LABEL[m.sender.role]}</i>}</span>}
                  <p>{m.body}</p>
                  <span className="meta">{timeAr(m.at)}{m.mine && kind === 'direct' && (seen >= new Date(m.at).getTime() ? <CheckCheck size={14} className="seen" /> : <Check size={14} />)}</span>
                </div>
              </div>
            </div>
          );
        })}
      </div>
      <form className="composer" onSubmit={(e) => { e.preventDefault(); submit(); }}>
        <textarea ref={box} rows={1} value={text} onChange={(e) => setText(e.target.value)} onKeyDown={onKey} placeholder="اكتب رسالة…" title="Enter للإرسال، Shift+Enter لسطر جديد" maxLength={4000} />
        <button className="send" disabled={!text.trim() || send.isPending} aria-label="إرسال"><SendHorizontal size={19} /></button>
      </form>
      {send.isError && <div className="err-line">{(send.error as Error).message}</div>}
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
              <Avatar name={p.name} small={false} />
              <span className="ci-b"><span className="ci-t"><b>{p.name}</b></span><span className="ci-s"><small>{p.roleLabel} · {p.place}</small></span></span>
            </button>
          ))}
          {q.data && !people.length && <div className="empty">لا نتائج.</div>}
        </div>
      </div>
    </div>
  );
}
