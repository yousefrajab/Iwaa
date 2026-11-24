import { can, ROLE_LABEL } from '@iwaa/shared';
import { Bot, HeartHandshake, FileBadge, Gauge, MessageSquareText, CloudOff, CloudUpload, Siren, DatabaseBackup, History, PanelRightClose, PanelRightOpen, ListChecks, Megaphone, MessageCircleQuestion, BarChart3, Building2, ClipboardList, FileText, QrCode, Trash2, UserCog, IdCard, MessageCircle, MessageSquareWarning, Package, ScanLine, ShieldAlert, Wallet, Database, FolderKanban, LayoutDashboard, LogOut, Map, Menu, Moon, Search, ShieldCheck, Sun, Tent, Truck, UserPlus, Users, X, type LucideIcon } from 'lucide-react';
import { useEffect, useState } from 'react';
import { BackButton } from '../components/back';
import { Link, NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { BellMenu, ChatButton, InstallBanner, InstallButton, Toasts } from '../components/live-ui';
import { Avatar } from '../components/ui';
import { useLiveConnected, useLiveDeliveries, useLiveEvents } from '../lib/live';
import { useSession } from '../lib/session';
import { flash } from '../lib/live';
import { useOnline } from '../lib/offline';
import { syncFamilies, useFamilyQueue } from '../lib/offlineFamilies';

type Item = { to: string; label: string; Icon: LucideIcon; end?: boolean };

/** Links that carry a ?tab= are active only on that tab; the bare link is active on the other tabs. */
function navActive(to: string, isActive: boolean, path: string, search: string) {
  const [p, q] = to.split('?');
  const tab = new URLSearchParams(search).get('tab');
  if (q) return path === p && tab === new URLSearchParams(q).get('tab');
  if (path === to && tab && ['aid', 'finance'].includes(tab)) return false;
  return isActive;
}

export function AppLayout() {
  const { user, loading, signOut, signedOut } = useSession();
  const loc = useLocation();
  const nav = useNavigate();
  const [openOn, setOpenOn] = useState<string | null>(null);
  // The desktop sidebar can shrink to icons only; the choice is remembered on this device.
  // Families registered offline are sent by themselves when the network is back (and every half minute while online).
  const online = useOnline();
  const waiting = useFamilyQueue().filter((f) => f.status === 'pending').length;
  const failed = useFamilyQueue().filter((f) => f.status === 'failed').length;
  useEffect(() => {
    const run = () => void syncFamilies((head) => flash('ok', 'أُرسلت أسرة محفوظة على الجهاز', `${head} سُجّلت في النظام وبانتظار اعتماد الرقابة.`));
    run();
    window.addEventListener('online', run);
    const t = window.setInterval(run, 30_000);
    return () => { window.removeEventListener('online', run); window.clearInterval(t); };
  }, []);
  const [slim, setSlim] = useState(() => { try { return localStorage.getItem('iwaa-rail') === 'slim'; } catch { return false; } });
  const toggleRail = () => { const v = !slim; setSlim(v); try { localStorage.setItem('iwaa-rail', v ? 'slim' : 'wide'); } catch { /* private mode */ } };
  const [dark, setDark] = useState(() => document.documentElement.classList.contains('dark'));
  const live = useLiveConnected();
  const feed = useLiveDeliveries();
  useLiveEvents(user?.id ?? null);

  if (loading) return <div className="empty" style={{ paddingTop: 120 }}>جارٍ التحميل…</div>;
  if (!user) return <Navigate to={signedOut ? '/login' : `/login?next=${encodeURIComponent(loc.pathname + loc.search)}`} replace />;

  const field = user.role === 'FIELD_AGENT';
  const campStaff = user.role === 'CAMP_MANAGER' || field;
  const chat: Item = { to: '/messages', label: 'المحادثات بين الأقسام', Icon: MessageCircle };
  const distribute: Item = { to: '/distribute', label: 'التسليم الميداني', Icon: Truck };
  const registry: Item = { to: '/registry', label: user.role === 'DATA_ADMIN' ? 'سجل مخيمي' : 'سجل المخيمات والكشوف', Icon: ClipboardList };
  const scan: Item = { to: '/scan', label: 'قارئ الخيام', Icon: ScanLine };
  const labels: Item[] = user.camp && (user.role === 'CAMP_MANAGER' || user.role === 'DATA_ADMIN') ? [{ to: `/print/camps/${user.camp.id}/labels`, label: 'ملصقات QR للخيام', Icon: QrCode }] : [];
  const received: Item = { to: '/received', label: 'سجل المستلمين وكشف المستفيدين', Icon: ListChecks };
  const historyImport: Item[] = can(user.role, 'history.import') ? [{ to: '/history-import', label: 'رفع مستلمين سابقين', Icon: History }] : [];
  const aidReports: Item = { to: '/aid-reports', label: 'تقارير الإغاثات', Icon: FileText };
  const officialItem: Item[] = can(user.role, 'reports.issue') ? [{ to: '/official-reports', label: 'التقارير الرسمية', Icon: FileBadge }] : [];
  const healthItem: Item[] = can(user.role, 'health.view') ? [{ to: '/health', label: 'مؤشرات المخيمات', Icon: Gauge }] : [];
  const outboxItem: Item[] = can(user.role, 'messages.send') ? [{ to: '/outbox', label: 'سجل الرسائل', Icon: MessageSquareText }] : [];
  const alertsItem: Item[] = can(user.role, 'alerts.view') ? [{ to: '/alerts', label: 'التنبيهات والاشتباه', Icon: Siren }] : [];
  const aiItem: Item[] = can(user.role, 'ai.use') ? [{ to: '/assistant', label: 'المساعد الذكي', Icon: Bot }] : [];
  const priorityItem: Item[] = can(user.role, 'priority.view') ? [{ to: '/priority', label: 'أولوية الأسر', Icon: HeartHandshake }] : [];
  const oversight: Item = { to: '/oversight', label: 'الرقابة والتدقيق', Icon: ShieldAlert };
  const trash: Item[] = can(user.role, 'trash.view') ? [{ to: '/households/trash', label: 'المحذوفات', Icon: Trash2 }] : [];
  const staffLink: Item[] = user.camp && can(user.role, 'staff.view') ? [{ to: `/camps/${user.camp.id}/staff`, label: 'طاقم المخيم', Icon: UserCog }] : [];
  const board: Item[] = can(user.role, 'posts.view') ? [{ to: '/board', label: 'إعلانات المخيم للأسر', Icon: Megaphone }, ...(can(user.role, 'requests.handle') ? [{ to: '/family-requests', label: 'طلبات تحديث الأسر', Icon: MessageCircleQuestion }] : []), ...(can(user.role, 'tickets.handle') ? [{ to: '/family-tickets', label: 'رسائل الأسر', Icon: MessageCircleQuestion }] : [])] : [];
  const complaints: Item = { to: '/complaints', label: user.role === 'CAMP_MANAGER' ? 'شكاوى للرقابة' : 'الشكاوى', Icon: MessageSquareWarning };
  const oreports: Item = { to: '/oversight/reports', label: user.role === 'CAMP_MANAGER' ? 'تقارير للرقابة العليا' : 'التقارير الرقابية', Icon: FileText };
  const groups: { title?: string; items: Item[] }[] = user.role === 'CAMP_MONITOR' ? [
    // A camp's oversight member: its decisions, its complaints, its reports — for one camp.
    { items: [oversight, ...healthItem, ...alertsItem, ...priorityItem, ...aiItem, received, aidReports, ...officialItem, complaints, oreports, scan] },
    { title: 'المخيم', items: [...board, ...outboxItem, { to: `/camps/${user.camp?.id}`, label: user.camp?.name ?? 'المخيم', Icon: Tent, end: true }, { to: '/households', label: 'الأسر والأفراد', Icon: Users, end: true }, { to: '/oversight?tab=aid', label: 'المساعدات الواردة', Icon: Package }, { to: '/oversight?tab=finance', label: 'الصادر والوارد', Icon: Wallet }, { to: '/registry', label: 'السجل والكشوف', Icon: ClipboardList }, ...staffLink, ...trash] },
    { title: 'التواصل', items: [chat] },
  ] : user.role === 'MONITOR' ? [
    // Oversight: decisions first, then everything it watches.
    { items: [oversight, ...healthItem, ...alertsItem, ...priorityItem, ...aiItem, received, aidReports, complaints, oreports, scan, { to: '/map', label: 'الخريطة الحيّة', Icon: Map }, { to: '/dashboard', label: 'لوحة التحكم', Icon: LayoutDashboard }] },
    { title: 'المتابعة', items: [{ to: '/camps', label: 'المخيمات والإيواء', Icon: Tent }, { to: '/households', label: 'الأسر والأفراد', Icon: Users, end: true }, { to: '/projects', label: 'المشاريع', Icon: FolderKanban }, { to: '/oversight?tab=aid', label: 'المساعدات الواردة', Icon: Package }, { to: '/oversight?tab=finance', label: 'الصادر والوارد', Icon: Wallet }] },
    { title: 'البيانات', items: [{ to: '/registry', label: 'السجل والكشوف', Icon: ClipboardList }, { to: '/reports', label: 'التقارير', Icon: BarChart3 }, { to: '/civil', label: 'السجل المدني', Icon: IdCard }, ...trash] },
    { title: 'التواصل', items: [chat] },
  ] : user.role === 'DATA_ADMIN' ? [
    // Data entry works on one camp: its registry first, then registering and importing.
    { items: [registry, { to: '/households/new', label: 'تسجيل أسرة', Icon: UserPlus }, { to: '/households', label: 'بحث في الأسر', Icon: Users, end: true }, ...priorityItem, scan, ...labels, ...board, ...outboxItem, ...trash] },
    { title: 'البيانات', items: [received, aidReports, ...officialItem, ...historyImport, { to: '/civil', label: 'السجل المدني', Icon: IdCard }, { to: '/data', label: 'الاستيراد والتصدير', Icon: Database }, { to: '/reports', label: 'التقارير', Icon: BarChart3 }, { to: '/map', label: 'الخريطة', Icon: Map }] },
    { title: 'التواصل', items: [chat] },
  ] : [
    { items: [{ to: '/map', label: 'الخريطة الحيّة', Icon: Map }, field ? distribute : campStaff ? { to: `/camps/${user.camp?.id}`, label: 'مخيمي', Icon: Tent, end: true } : { to: '/dashboard', label: 'لوحة التحكم', Icon: LayoutDashboard }] },
    { title: 'الميدان', items: [...(campStaff ? [] : [{ to: '/camps', label: 'المخيمات والإيواء', Icon: Tent }]), { to: '/households', label: 'الأسر والأفراد', Icon: Users, end: true }, ...(can(user.role, 'tents.scan') ? [scan] : []), ...labels,
      ...(user.role === 'CAMP_MANAGER' && user.camp ? [{ to: `/camps/${user.camp.id}/aid`, label: 'المساعدات الداخلة', Icon: Package }, { to: `/camps/${user.camp.id}/finance`, label: 'الصادر والوارد', Icon: Wallet }, ...staffLink, complaints, oreports, ...board, ...outboxItem, ...healthItem, ...priorityItem, ...aiItem] : []), ...(user.role === 'CAMP_MANAGER' ? trash : [])] },
    { title: 'الإغاثة', items: [{ to: '/projects', label: 'المشاريع', Icon: FolderKanban }, ...(field || !can(user.role, 'deliveries.record') ? [] : [distribute])] },
    { title: 'البيانات والتقارير', items: [
      ...(can(user.role, 'reports.view') ? [received, aidReports] : []),
      ...officialItem,
      ...historyImport,
      ...(can(user.role, 'data.export') ? [registry] : []),
      ...(can(user.role, 'households.write') ? [{ to: '/households/new', label: 'تسجيل أسرة', Icon: UserPlus }] : []),
      ...(can(user.role, 'civil.view') ? [{ to: '/civil', label: 'السجل المدني', Icon: IdCard }] : []),
      ...(can(user.role, 'data.export') ? [{ to: '/data', label: 'مركز البيانات', Icon: Database }] : []),
      ...(can(user.role, 'reports.view') ? [{ to: '/reports', label: 'التقارير والإحصاءات', Icon: BarChart3 }] : []),
      ...(can(user.role, 'users.manage') ? [{ to: '/users', label: 'المستخدمون والصلاحيات', Icon: ShieldCheck }] : []),
      ...healthItem,
      ...alertsItem,
      ...priorityItem,
      ...aiItem,
      ...(user.role === 'PLATFORM_ADMIN' || user.role === 'SUPERVISOR' ? outboxItem : []),
      ...(can(user.role, 'backups.manage') ? [{ to: '/backups', label: 'النسخ الاحتياطي', Icon: DatabaseBackup }] : []),
      ...(user.role === 'PLATFORM_ADMIN' ? [oversight, complaints, oreports] : []),
    ] },
    { title: 'التواصل', items: [chat] },
  ];
  const home = user.role === 'DATA_ADMIN' ? '/registry' : user.role === 'MONITOR' || user.role === 'CAMP_MONITOR' ? '/oversight' : '/map';
  const wsName = user.role === 'CAMP_MONITOR' ? 'رقابة المخيم' : user.role === 'PLATFORM_ADMIN' ? 'إدارة المنصة' : user.role === 'MONITOR' ? 'الرقابة العليا' : user.role === 'SUPERVISOR' ? 'مشرف مخيمات' : ROLE_LABEL[user.role];
  const wsSub = user.camp ? user.camp.name : user.role === 'MONITOR' ? 'الرقابة العليا' : user.role === 'PLATFORM_ADMIN' ? 'نطاق المنصة كاملًا' : user.role === 'SUPERVISOR' ? `${user.camps?.length ?? 0} مخيمات تحت إشرافك` : '';
  const toggleTheme = () => { const d = !dark; setDark(d); document.documentElement.classList.toggle('dark', d); try { localStorage.setItem('iwaa-theme', d ? 'dark' : 'light'); } catch { /* private mode */ } };

  return (
    <div className={`app${openOn === loc.pathname ? ' open' : ''}${slim ? ' slim' : ''}`}>
      <aside className="rail" aria-label="القائمة الرئيسية">
        <div className="brand">
          <img src="/favicon.svg" width={44} height={44} alt="" />
          <div><b>إيواء</b><small>منصة إدارة الإيواء والإغاثة</small></div>
          <button className="ib menu-btn" style={{ marginInlineStart: 'auto' }} onClick={() => setOpenOn(null)} aria-label="إغلاق القائمة"><X size={18} /></button>
        </div>
        <div className="ws">
          {<span className="av" style={{ background: 'linear-gradient(135deg,#08463A,#0E9F75)' }}><Building2 size={17} /></span>}
          <div style={{ minWidth: 0 }}><b>{wsName}</b><small>{wsSub}</small></div>
        </div>
        <nav className="nav">
          {groups.filter((g) => g.items.length).map((g, i) => (
            <div key={i} style={{ display: 'contents' }}>
              {g.title && <h6>{g.title}</h6>}
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} title={it.label} onClick={() => setOpenOn(null)} className={({ isActive }) => (navActive(it.to, isActive, loc.pathname, loc.search) ? 'active' : '')}>
                  <span className="t"><it.Icon size={17} /></span><span>{it.label}</span>
                </NavLink>
              ))}
            </div>
          ))}
        </nav>
        <div className="live-card">
          <b>البث الحيّ للتسليم</b>
          <p>{feed.length ? `${feed.length} عملية تسليم وصلت منذ فتحت الصفحة` : 'تظهر كل عملية تسليم هنا وعلى الخريطة لحظة حدوثها'}</p>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}><span className={`pulse${live ? '' : ' off'}`} />{live ? 'متصل بالبث الحيّ' : 'جارٍ الاتصال…'}</div>
        </div>
      </aside>
      <div className="scrim" onClick={() => setOpenOn(null)} />
      <div className="main">
        <header className="top">
          <button className="ib menu-btn" onClick={() => setOpenOn(loc.pathname)} aria-label="فتح القائمة"><Menu size={20} /></button>
          <button className="ib rail-toggle" onClick={toggleRail} aria-label={slim ? 'توسيع القائمة الجانبية' : 'تصغير القائمة الجانبية'} title={slim ? 'توسيع القائمة' : 'تصغير القائمة'}>{slim ? <PanelRightOpen size={19} /> : <PanelRightClose size={19} />}</button>
          <BackButton home={home} />
          {(!online || waiting > 0 || failed > 0) && <Link to="/offline" className={`net-chip${online ? ' on' : ''}`} title="أسر محفوظة على الجهاز">{online ? <CloudUpload size={15} /> : <CloudOff size={15} />}{online ? (failed ? `${failed} مرفوضة` : `${waiting} بانتظار الإرسال`) : `غير متصل${waiting ? ` · ${waiting} محفوظة` : ''}`}</Link>}
          <form className="search" onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get('q')?.toString().trim(); if (q) nav(`/households?q=${encodeURIComponent(q)}`); }}>
            <Search size={18} /><input name="q" placeholder="ابحث برقم الهوية (أي فرد من الأسرة) أو بالاسم" autoComplete="off" />
          </form>
          <div style={{ flex: 1 }} />
          <span className="hide-sm"><InstallButton compact /></span>
          <ChatButton />
          <BellMenu />
          <button className="ib" onClick={toggleTheme} aria-label="تبديل الوضع الليلي">{dark ? <Sun size={19} /> : <Moon size={19} />}</button>
          <div className="me">
            <Link to="/profile" className="me-link" title="ملفي الشخصي" aria-label="ملفي الشخصي"><Avatar name={user.name} photo={user.photo} small={false} /></Link>
            <div><b>{user.name}</b><small>{ROLE_LABEL[user.role]}</small></div>
            <button className="ib" onClick={() => void signOut()} aria-label="تسجيل الخروج" title="تسجيل الخروج"><LogOut size={18} /></button>
          </div>
        </header>
        <main className="view"><Outlet /></main>
      </div>
      <Toasts />
      <InstallBanner />
    </div>
  );
}
