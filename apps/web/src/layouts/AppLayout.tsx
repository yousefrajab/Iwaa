import { can, ROLE_LABEL } from '@iwaa/shared';
import { BarChart3, Building2, ClipboardList, IdCard, MessageCircle, Database, FolderKanban, LayoutDashboard, LogOut, Map, Menu, Moon, Search, ShieldCheck, Sun, Tent, Truck, UserPlus, Users, X, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { NavLink, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { BellMenu, ChatButton, InstallBanner, InstallButton, Toasts } from '../components/live-ui';
import { Avatar } from '../components/ui';
import { useLiveConnected, useLiveDeliveries, useLiveEvents } from '../lib/live';
import { useSession } from '../lib/session';

type Item = { to: string; label: string; Icon: LucideIcon; end?: boolean };

export function AppLayout() {
  const { user, loading, signOut, signedOut } = useSession();
  const loc = useLocation();
  const nav = useNavigate();
  const [openOn, setOpenOn] = useState<string | null>(null);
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
  const groups: { title?: string; items: Item[] }[] = user.role === 'DATA_ADMIN' ? [
    // Data entry works on one camp: its registry first, then registering and importing.
    { items: [registry, { to: '/households/new', label: 'تسجيل أسرة', Icon: UserPlus }, { to: '/households', label: 'بحث في الأسر', Icon: Users, end: true }] },
    { title: 'البيانات', items: [{ to: '/civil', label: 'السجل المدني', Icon: IdCard }, { to: '/data', label: 'الاستيراد والتصدير', Icon: Database }, { to: '/reports', label: 'التقارير', Icon: BarChart3 }, { to: '/map', label: 'الخريطة', Icon: Map }] },
    { title: 'التواصل', items: [chat] },
  ] : [
    { items: [{ to: '/map', label: 'الخريطة الحيّة', Icon: Map }, field ? distribute : campStaff ? { to: `/camps/${user.camp?.id}`, label: 'مخيمي', Icon: Tent } : { to: '/dashboard', label: 'لوحة التحكم', Icon: LayoutDashboard }] },
    { title: 'الميدان', items: [...(campStaff ? [] : [{ to: '/camps', label: 'المخيمات والإيواء', Icon: Tent }]), { to: '/households', label: 'الأسر والأفراد', Icon: Users, end: true }] },
    { title: 'الإغاثة', items: [{ to: '/projects', label: 'المشاريع', Icon: FolderKanban }, ...(field || !can(user.role, 'deliveries.record') ? [] : [distribute])] },
    { title: 'البيانات والتقارير', items: [
      ...(can(user.role, 'data.export') ? [registry] : []),
      ...(can(user.role, 'households.write') ? [{ to: '/households/new', label: 'تسجيل أسرة', Icon: UserPlus }] : []),
      ...(can(user.role, 'civil.view') ? [{ to: '/civil', label: 'السجل المدني', Icon: IdCard }] : []),
      ...(can(user.role, 'data.export') ? [{ to: '/data', label: 'مركز البيانات', Icon: Database }] : []),
      ...(can(user.role, 'reports.view') ? [{ to: '/reports', label: 'التقارير والإحصاءات', Icon: BarChart3 }] : []),
      ...(can(user.role, 'users.manage') ? [{ to: '/users', label: 'المستخدمون والصلاحيات', Icon: ShieldCheck }] : []),
    ] },
    { title: 'التواصل', items: [chat] },
  ];
  const wsName = user.role === 'PLATFORM_ADMIN' ? 'كل المؤسسات' : user.org?.name ?? '';
  const wsSub = user.camp ? user.camp.name : user.role === 'PLATFORM_ADMIN' ? 'نطاق المنصة كاملًا' : 'كل مخيمات المؤسسة';
  const toggleTheme = () => { const d = !dark; setDark(d); document.documentElement.classList.toggle('dark', d); try { localStorage.setItem('iwaa-theme', d ? 'dark' : 'light'); } catch { /* private mode */ } };

  return (
    <div className={`app${openOn === loc.pathname ? ' open' : ''}`}>
      <aside className="rail" aria-label="القائمة الرئيسية">
        <div className="brand">
          <img src="/favicon.svg" width={44} height={44} alt="" />
          <div><b>إيواء</b><small>منصة إدارة الإيواء والإغاثة</small></div>
          <button className="ib menu-btn" style={{ marginInlineStart: 'auto' }} onClick={() => setOpenOn(null)} aria-label="إغلاق القائمة"><X size={18} /></button>
        </div>
        <div className="ws">
          {user.org ? <Avatar name={user.org.name} color={user.org.color} small={false} /> : <span className="av" style={{ background: 'linear-gradient(135deg,#08463A,#0E9F75)' }}><Building2 size={17} /></span>}
          <div style={{ minWidth: 0 }}><b>{wsName}</b><small>{wsSub}</small></div>
        </div>
        <nav className="nav">
          {groups.filter((g) => g.items.length).map((g, i) => (
            <div key={i} style={{ display: 'contents' }}>
              {g.title && <h6>{g.title}</h6>}
              {g.items.map((it) => (
                <NavLink key={it.to} to={it.to} end={it.end} onClick={() => setOpenOn(null)}>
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
          <form className="search" onSubmit={(e) => { e.preventDefault(); const q = new FormData(e.currentTarget).get('q')?.toString().trim(); if (q) nav(`/households?q=${encodeURIComponent(q)}`); }}>
            <Search size={18} /><input name="q" placeholder="ابحث باسم رب الأسرة، رقم الهوية، أو رمز الأسرة IW-…" autoComplete="off" />
          </form>
          <div style={{ flex: 1 }} />
          <span className="hide-sm"><InstallButton compact /></span>
          <ChatButton />
          <BellMenu />
          <button className="ib" onClick={toggleTheme} aria-label="تبديل الوضع الليلي">{dark ? <Sun size={19} /> : <Moon size={19} />}</button>
          <div className="me">
            <Avatar name={user.name} small={false} />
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
