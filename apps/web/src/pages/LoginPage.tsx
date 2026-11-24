import { Eye, EyeOff, Map, ShieldCheck, Tent, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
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

export function LoginPage() {
  const { user, signIn } = useSession();
  const [params] = useSearchParams();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // Once signed in (now or already), go straight to the page asked for, or this role's home.
  if (user) return <Navigate to={params.get('next') ?? (user.role === 'DATA_ADMIN' ? '/registry' : user.role === 'MONITOR' || user.role === 'CAMP_MONITOR' ? '/oversight' : '/map')} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await signIn(email, password); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول.'); setBusy(false); }
  }

  return (
    <div className="login">
      <div className="login-form">
        <form onSubmit={submit} style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <img src="/favicon.svg" width={48} height={48} alt="" />
            <div><b className="font-display" style={{ fontSize: 28, color: 'var(--pri)' }}>إيواء</b><div className="muted" style={{ fontSize: 12.5 }}>منصة إدارة الإيواء والإغاثة</div></div>
          </div>
          <div><h1 className="font-display" style={{ margin: 0, fontSize: 26 }}>مرحبًا بعودتك</h1><p className="muted" style={{ margin: '4px 0 0' }}>سجّل الدخول لمتابعة مخيماتك وأسرك ومشاريعك.</p></div>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>البريد الإلكتروني
            <input className="inp" type="email" dir="ltr" value={email} onChange={(e) => setEmail(e.target.value)} required autoComplete="username" style={{ height: 46 }} />
          </label>
          <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>كلمة المرور
            <span style={{ position: 'relative' }}>
              <input className="inp" type={show ? 'text' : 'password'} dir="ltr" value={password} onChange={(e) => setPassword(e.target.value)} required autoComplete="current-password" style={{ height: 46, width: '100%' }} />
              <button type="button" onClick={() => setShow(!show)} aria-label="إظهار كلمة المرور" style={{ position: 'absolute', insetInlineEnd: 10, top: 12, border: 0, background: 'none', cursor: 'pointer', color: 'var(--muted)' }}>{show ? <EyeOff size={18} /> : <Eye size={18} />}</button>
            </span>
          </label>
          {error && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', padding: '10px 14px', borderRadius: 12, fontSize: 13.5 }}>{error}</div>}
          <button className="btn pri" type="submit" disabled={busy} style={{ height: 48, justifyContent: 'center', fontSize: 15 }}>{busy ? 'جارٍ الدخول…' : 'تسجيل الدخول'}</button>
          {<Link to="/family" className="btn" style={{ height: 44, justifyContent: 'center' }}><Tent size={16} />بوابة الأسرة: متابعة ملف أسرتي</Link>}
          <Link to="/" className="btn" style={{ height: 44, justifyContent: 'center' }}><Map size={16} />تصفّح مواقع الإيواء وأرقامها دون حساب</Link>
          {(
          <div style={{ border: '1px dashed var(--line)', borderRadius: 14, padding: 14 }}>
            <div className="muted" style={{ fontSize: 12.5, marginBottom: 10 }}>حسابات التجربة · كلمة المرور <b className="mono">Iwaa@2026</b></div>
            <div className="chips">{DEMO.map((d) => <button key={d.email} type="button" className="chipbtn" onClick={() => { setEmail(d.email); setPassword('Iwaa@2026'); }}>{d.label}</button>)}</div>
          </div>
          )}
        </form>
      </div>
      <div className="login-side">
        <div className="tag" style={{ alignSelf: 'flex-start' }}>الوسطى</div>
        <div>
          <h2 className="font-display" style={{ fontSize: 38, lineHeight: 1.3, margin: '0 0 14px', maxWidth: 520 }}>كل خيمة على الخريطة، وكل مساعدة بإثبات استلام.</h2>
          <p style={{ color: 'rgb(255 255 255 / .75)', maxWidth: 520, margin: 0 }}>منصة واحدة تجمع مخيمات الإيواء والأسر والمشاريع والتسليم الميداني، بخرائط أقمار صناعية حيّة وصلاحيات لكل دور.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 12, marginTop: 28, maxWidth: 560 }}>
            {[[Map, 'خريطة حيّة بالأقمار الصناعية'], [Tent, 'السعة والإشغال ومعايير اسفير'], [Truck, 'تسليم موثّق بالـ QR'], [ShieldCheck, 'كل دور يرى نطاقه فقط']].map(([I, t], i) => {
              const Icon = I as typeof Map;
              return <div key={i} className="gk" style={{ flexDirection: 'row', alignItems: 'center', gap: 10, padding: 12 }}><div className="l"><i><Icon size={15} /></i></div><span style={{ fontSize: 13.5 }}>{t as string}</span></div>;
            })}
          </div>
        </div>
        <small style={{ color: 'rgb(255 255 255 / .55)' }}>بيانات تجريبية · الأسماء وأرقام الهوية وهمية</small>
      </div>
    </div>
  );
}
