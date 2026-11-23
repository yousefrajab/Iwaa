import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Bell, BellOff, BellRing, CheckCheck, CircleCheck, Download, FileSpreadsheet, Home, Info, MessageCircle, Share, Smartphone, Trash2, Truck, UserPlus, X, type LucideIcon } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router';
import { ago, get, post } from '../lib/api';
import { dismissToast, useToasts } from '../lib/live';
import { disablePush, enablePush, install, isIos, pushState, useInstall, type PushState } from '../lib/pwa';
import { Avatar, cx } from './ui';

type Note = { id: number; kind: string; title: string; body: string; link: string | null; read: boolean; at: string };
const KIND: Record<string, { Icon: LucideIcon; tone: string }> = {
  household: { Icon: UserPlus, tone: 'pri' }, import: { Icon: FileSpreadsheet, tone: 'sky' }, message: { Icon: MessageCircle, tone: 'violet' },
  ok: { Icon: CircleCheck, tone: 'pri' }, warn: { Icon: AlertTriangle, tone: 'amber' }, trash: { Icon: Trash2, tone: 'rose' },
  delivery: { Icon: Truck, tone: 'amber' }, system: { Icon: Info, tone: 'teal' }, user: { Icon: Home, tone: 'rose' },
};
const kindOf = (k: string) => KIND[k] ?? KIND.system!;

function useOutside(open: boolean, close: () => void) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const h = (e: MouseEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const k = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    document.addEventListener('mousedown', h); document.addEventListener('keydown', k);
    return () => { document.removeEventListener('mousedown', h); document.removeEventListener('keydown', k); };
  }, [open, close]);
  return ref;
}

/** Popups that slide in for every live notification and chat message. */
export function Toasts() {
  const list = useToasts();
  const nav = useNavigate();
  return (
    <div className="toasts" aria-live="polite">
      {list.map((t) => {
        const { Icon, tone } = kindOf(t.kind);
        return (
          <div key={t.id} className={cx('toast', `t-${tone}`)} role="status" onClick={() => { if (t.link) nav(t.link); dismissToast(t.id); }}>
            {t.sender ? <Avatar name={t.sender} small={false} /> : <span className={`ico ${tone}`}><Icon size={18} /></span>}
            <div className="toast-b">
              <b>{t.title}</b>
              <p>{t.sender && <em>{t.sender}: </em>}{t.body}</p>
            </div>
            <button className="ib" aria-label="إغلاق" onClick={(e) => { e.stopPropagation(); dismissToast(t.id); }}><X size={15} /></button>
            <i className="toast-bar" />
          </div>
        );
      })}
    </div>
  );
}

/** The bell: unread count, the latest notifications, and turning device notifications on. */
export function BellMenu() {
  const [open, setOpen] = useState(false);
  const ref = useOutside(open, () => setOpen(false));
  const qc = useQueryClient();
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['notifications'], queryFn: () => get<{ unread: number; notifications: Note[] }>('/notifications'), refetchInterval: 120_000 });
  const read = useMutation({ mutationFn: (ids?: number[]) => post('/notifications/read', ids ? { ids } : {}), onSuccess: () => qc.invalidateQueries({ queryKey: ['notifications'] }) });
  const unread = q.data?.unread ?? 0;
  useEffect(() => { document.title = unread ? `(${unread}) إيواء` : 'إيواء'; }, [unread]);
  return (
    <div className="pop-wrap" ref={ref}>
      <button className={cx('ib', 'bell', unread > 0 && 'ring')} onClick={() => setOpen(!open)} aria-label={`الإشعارات${unread ? ` (${unread} غير مقروءة)` : ''}`} aria-expanded={open}>
        <Bell size={19} />{unread > 0 && <span className="badge-n">{unread > 99 ? '99+' : unread}</span>}
      </button>
      {open && (
        <div className="pop bell-pop" role="dialog" aria-label="الإشعارات">
          <div className="pop-h">
            <b>الإشعارات</b>
            {unread > 0 && <button className="lnk" onClick={() => read.mutate(undefined)}><CheckCheck size={15} /> تعليم الكل كمقروء</button>}
          </div>
          <div className="pop-list">
            {!q.data?.notifications.length && <div className="pop-empty"><BellRing size={28} /><p>لا إشعارات بعد. ستصلك هنا فور تسجيل أسرة أو استيراد ملف أو وصول رسالة.</p></div>}
            {q.data?.notifications.map((n) => {
              const { Icon, tone } = kindOf(n.kind);
              return (
                <button key={n.id} className={cx('note', !n.read && 'unread')} onClick={() => { if (!n.read) read.mutate([n.id]); setOpen(false); if (n.link) nav(n.link); }}>
                  <span className={`ico ${tone} sm`}><Icon size={16} /></span>
                  <span className="note-b"><b>{n.title}</b><small>{n.body}</small><i>{ago(n.at)}</i></span>
                  {!n.read && <span className="dot-u" />}
                </button>
              );
            })}
          </div>
          <PushPanel />
        </div>
      )}
    </div>
  );
}

/** Device notifications + install the app, at the bottom of the bell. */
export function PushPanel() {
  const [state, setState] = useState<PushState | null>(null);
  const [busy, setBusy] = useState(false);
  const { canInstall, installed } = useInstall();
  useEffect(() => { void pushState().then(setState); }, []);
  const test = useMutation({ mutationFn: () => post('/notifications/test') });
  const toggle = async () => {
    setBusy(true);
    try { if (state === 'on') { await disablePush(); setState('off'); } else setState(await enablePush()); } finally { setBusy(false); }
  };
  return (
    <div className="push-panel">
      {state === 'unsupported' ? (
        <p className="muted-s"><BellOff size={14} /> إشعارات الجهاز تحتاج اتصالًا آمنًا (HTTPS) أو تثبيت التطبيق؛ الإشعارات داخل الموقع تعمل دائمًا.</p>
      ) : state === 'denied' ? (
        <p className="muted-s"><BellOff size={14} /> رفضت الإشعارات لهذا الموقع. فعّلها من إعدادات المتصفح (رمز القفل بجانب العنوان).</p>
      ) : state && (
        <div className="push-row">
          <span><BellRing size={15} /> إشعارات الجهاز {state === 'on' ? <em className="on">مفعّلة</em> : <em>متوقفة</em>}</span>
          <button className={cx('btn', 'sm', state === 'on' ? 'ghost' : 'pri')} disabled={busy} onClick={() => void toggle()}>{state === 'on' ? 'إيقاف' : 'تفعيل'}</button>
        </div>
      )}
      <div className="push-row">
        <button className="lnk" disabled={test.isPending} onClick={() => test.mutate()}>{test.isSuccess ? 'أُرسل إشعار تجريبي ✓' : 'إرسال إشعار تجريبي'}</button>
        {!installed && (canInstall || isIos()) && <InstallButton compact />}
      </div>
    </div>
  );
}

/** «ثبّت التطبيق»: the browser's install prompt, or the steps on iPhone. */
export function InstallButton({ compact }: { compact?: boolean }) {
  const { canInstall, installed } = useInstall();
  const [ios, setIos] = useState(false);
  if (installed || (!canInstall && !isIos())) return null;
  return (
    <>
      <button className={cx('btn', 'sm', compact ? 'ghost' : 'install')} onClick={() => (canInstall ? void install() : setIos(true))}>
        <Download size={15} /> ثبّت التطبيق
      </button>
      {ios && (
        <div className="modal-bg" onClick={() => setIos(false)}>
          <div className="modal ios-help" onClick={(e) => e.stopPropagation()}>
            <img src="/icon-192.png" width={64} height={64} alt="" />
            <h3>ثبّت إيواء على الآيفون</h3>
            <ol>
              <li>اضغط زر المشاركة <Share size={15} /> أسفل Safari.</li>
              <li>اختر «إضافة إلى الشاشة الرئيسية».</li>
              <li>اضغط «إضافة» — يظهر إيواء كتطبيق مستقل وتصلك إشعاراته.</li>
            </ol>
            <button className="btn pri" onClick={() => setIos(false)}>تم</button>
          </div>
        </div>
      )}
    </>
  );
}

/** The chat icon in the top bar, with how many messages wait unread. */
export function ChatButton() {
  const q = useQuery({ queryKey: ['chat', 'list'], queryFn: () => get<{ unread: number }>('/chat/conversations'), refetchInterval: 120_000 });
  const n = q.data?.unread ?? 0;
  return (
    <Link to="/messages" className="ib bell" aria-label={`المحادثات${n ? ` (${n} غير مقروءة)` : ''}`}>
      <MessageCircle size={19} />{n > 0 && <span className="badge-n v">{n > 99 ? '99+' : n}</span>}
    </Link>
  );
}

/** A one-time invitation to install the app, shown on phones that can install it. */
export function InstallBanner() {
  const { canInstall, installed } = useInstall();
  const [hidden, setHidden] = useState(() => { try { return localStorage.getItem('iwaa-install-hide') === '1'; } catch { return false; } });
  if (installed || hidden || !(canInstall || isIos()) || window.innerWidth > 900) return null;
  const hide = () => { setHidden(true); try { localStorage.setItem('iwaa-install-hide', '1'); } catch { /* private */ } };
  return (
    <div className="install-banner">
      <Smartphone size={22} />
      <div><b>ثبّت إيواء على جوالك</b><small>يفتح بلمسة كتطبيق وتصلك الإشعارات والرسائل فورًا.</small></div>
      <InstallButton />
      <button className="ib" onClick={hide} aria-label="إخفاء"><X size={16} /></button>
    </div>
  );
}
