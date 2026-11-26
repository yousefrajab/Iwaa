import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, CircleAlert, FileCheck2, Loader2, Lock, Mail, MapPin, QrCode, ShieldCheck, Tent, Eye, EyeOff, Map as MapIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { LogoMark, Wordmark } from '../components/logo';
import { useSession } from '../lib/session';

/** Demo accounts (development data only; the same password for each). */
const DEMO = [
  { label: 'أدمن المنصة', email: 'admin@iwaa.test' },
  { label: 'مشرف مخيمات', email: 'sup@iwaa.test' },
  { label: 'الرقابة العليا', email: 'monitor@iwaa.test' },
  { label: 'عضو رقابة', email: 'cmonitor@iwaa.test' },
  { label: 'مدخل بيانات', email: 'data@iwaa.test' },
  { label: 'مدير مخيم', email: 'camp@iwaa.test' },
  { label: 'مندوب ميداني', email: 'field@iwaa.test' },
];

// Camp "nodes" around the centre of the illustration: [angle°, radius]
const NODES: [number, number][] = [[-70, 150], [-20, 205], [30, 160], [75, 210], [130, 150], [190, 200], [240, 165]];
const at = (a: number, r: number) => [260 + r * Math.cos((a * Math.PI) / 180), 260 + r * Math.sin((a * Math.PI) / 180)] as const;

/** The brand panel's picture: camps as glowing points around a shelter, a radar sweep over a map-like field. */
function NetworkArt() {
  return (
    <div className="lg-art" aria-hidden="true">
      <svg viewBox="0 0 520 520">
        <defs>
          <radialGradient id="lgGlow"><stop offset="0" stopColor="#3DE0B5" stopOpacity=".42" /><stop offset="1" stopColor="#3DE0B5" stopOpacity="0" /></radialGradient>
          <linearGradient id="lgSweep" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stopColor="#3DE0B5" stopOpacity="0" /><stop offset="1" stopColor="#3DE0B5" stopOpacity=".34" /></linearGradient>
        </defs>
        <circle cx="260" cy="260" r="250" fill="url(#lgGlow)" />
        {[70, 125, 180, 235].map((r, i) => <circle key={r} cx="260" cy="260" r={r} fill="none" stroke="#fff" strokeOpacity={0.1 - i * 0.012} strokeDasharray={i % 2 ? '3 7' : undefined} />)}
        <g fill="none" stroke="#3DE0B5" strokeOpacity=".16">
          <path d="M70 330c40-50 90-30 130-70s30-110 100-120 120 40 150 90-10 110-70 140-120 10-170 40-100 20-140-30Z" />
          <path d="M110 320c32-36 74-22 106-56s24-90 82-98 98 34 122 74-8 90-58 114-98 8-138 32-82 16-114-24Z" />
          <path d="M160 300c22-22 52-12 74-38s16-66 58-72 72 26 88 56-6 66-42 82-70 6-98 22-60 10-80-14Z" />
        </g>
        <g className="lg-sweep"><path d="M260 260 L260 25 A235 235 0 0 1 480 140 Z" fill="url(#lgSweep)" /></g>
        {NODES.map(([a, r], i) => { const [x, y] = at(a, r); return (
          <g key={i}>
            <line x1="260" y1="260" x2={x} y2={y} stroke="#8CEBD0" strokeOpacity=".28" strokeDasharray="2 6" />
            <circle className="lg-ping" cx={x} cy={y} r="6" fill="none" stroke="#3DE0B5" style={{ animationDelay: `${i * 0.37}s` }} />
            <circle cx={x} cy={y} r="5.5" fill="#3DE0B5" /><circle cx={x} cy={y} r="2.2" fill="#042E26" />
          </g>
        ); })}
        <circle cx="260" cy="260" r="46" fill="#042E26" stroke="#3DE0B5" strokeOpacity=".5" />
        <image href="/logo-mark-light.svg" x="226" y="224" width="68" height="68" />
      </svg>
      <span className="lg-chip" style={{ top: '9%', insetInlineStart: '4%' }}><MapPin size={14} />خريطة حيّة</span>
      <span className="lg-chip" style={{ top: '46%', insetInlineEnd: '0%' }}><QrCode size={14} />تسليم موثّق بالـ QR</span>
      <span className="lg-chip" style={{ bottom: '9%', insetInlineStart: '10%' }}><FileCheck2 size={14} />تقارير للجهات المانحة</span>
    </div>
  );
}

export function LoginPage() {
  const { user, signIn } = useSession();
  // Sample accounts are offered only on a demo install (the server says so); a real installation never shows them.
  const demo = useQuery({ queryKey: ['login-hints'], queryFn: () => fetch('/api/v1/public/login-hints').then((r) => r.json() as Promise<{ demo: boolean }>), staleTime: Infinity }).data?.demo === true;
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  // «Remember me» keeps the session 30 days on this device; the last choice is remembered.
  const [remember, setRemember] = useState(() => { try { return localStorage.getItem('iwaa-remember') === '1'; } catch { return false; } });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once signed in (now or already), go straight to the page asked for, or this role's home.
  if (user) return <Navigate to={params.get('next') ?? (user.role === 'DATA_ADMIN' ? '/registry' : user.role === 'MONITOR' || user.role === 'CAMP_MONITOR' ? '/oversight' : '/map')} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { try { localStorage.setItem('iwaa-remember', remember ? '1' : '0'); } catch { /* private mode */ } await signIn(email, password, remember); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول.'); setBusy(false); }
  }

  return (
    <div className="lg">
      <div className="lg-form">
        <div className="lg-mhero"><LogoMark size={40} light /><div><b>إيواء</b><small>منصة إدارة الإيواء والإغاثة</small></div></div>
        <form className="lg-card" onSubmit={submit}>
          <Wordmark />
          <div className="lg-head">
            <h1 className="lg-title">مرحبًا بعودتك</h1>
            <p className="lg-sub">سجّل الدخول لمتابعة مخيماتك وأسرك ومشاريعك.</p>
          </div>
          <label className="lg-field">البريد الإلكتروني
            <span className="lg-input">
              <Mail className="lead" size={18} />
              <input type="email" dir="ltr" inputMode="email" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" autoFocus placeholder="name@example.org" />
            </span>
          </label>
          <label className="lg-field">كلمة المرور
            <span className="lg-input">
              <Lock className="lead" size={18} />
              <input type={show ? 'text' : 'password'} dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" placeholder="••••••••" />
              <button type="button" className="eye" onClick={() => setShow(!show)} aria-label={show ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </span>
          </label>
          <label className="lg-remember"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /><span>تذكرني على هذا الجهاز <small>(30 يومًا)</small></span></label>
          {error && <div role="alert" className="lg-err"><CircleAlert size={17} />{error}</div>}
          <button className="lg-submit" type="submit" disabled={busy}>{busy ? <><Loader2 size={18} className="spin" />جارٍ الدخول…</> : <>تسجيل الدخول<ArrowLeft size={18} /></>}</button>
          <div className="lg-or">أو</div>
          <div className="lg-alts">
            <Link to="/family" className="lg-alt"><i><Tent size={19} /></i><div><b>بوابة الأسرة</b><span>تابع ملف أسرتك ومساعداتك</span></div></Link>
            <Link to="/" className="lg-alt"><i><MapIcon size={19} /></i><div><b>تصفّح المواقع</b><span>أرقام مواقع الإيواء دون حساب</span></div></Link>
          </div>
          {demo && (
            <div className="lg-demo">
              <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>حسابات التجربة · كلمة المرور <b className="mono">Iwaa@2026</b></div>
              <div className="chips">{DEMO.map((d) => <button key={d.email} type="button" className="chipbtn" onClick={() => { setEmail(d.email); setPassword('Iwaa@2026'); }}>{d.label}</button>)}</div>
            </div>
          )}
          <p className="lg-foot"><ShieldCheck size={14} />جميع عمليات الدخول تُسجَّل لحماية بيانات الأسر.</p>
        </form>
      </div>

      <aside className="lg-side">
        <div className="lg-top"><span className="lg-pill">منصة إدارة الإيواء والإغاثة</span></div>
        <NetworkArt />
        <div className="lg-copy">
          <h2 className="lg-h">كل خيمة على الخريطة،<br />وكل <em>مساعدة</em> بإثبات استلام.</h2>
          <p>منصة واحدة تجمع مخيمات الإيواء والأسر والمشاريع والتسليم الميداني، بخرائط أقمار صناعية حيّة وصلاحيات محكمة لكل دور.</p>
          <ul className="lg-points">
            <li><ShieldCheck size={16} />كل دور يرى نطاقه فقط</li>
            <li><QrCode size={16} />توثيق لكل تسليم</li>
            <li><MapPin size={16} />السعة والإشغال بمعايير اسفير</li>
          </ul>
          {demo && <small className="lg-demo-note">بيانات تجريبية · الأسماء وأرقام الهوية وهمية</small>}
        </div>
      </aside>
    </div>
  );
}
