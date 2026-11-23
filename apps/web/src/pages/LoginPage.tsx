import { REQUESTABLE_ROLES, ROLE_LABEL } from '@iwaa/shared';
import { Eye, EyeOff, Map, ShieldCheck, Tent, Truck } from 'lucide-react';
import { useState } from 'react';
import { Link, Navigate, useSearchParams } from 'react-router';
import { post } from '../lib/api';
import { useSession } from '../lib/session';

/** Demo accounts (development data only; the same password for each). */
const DEMO = [
  { label: 'أدمن المنصة', email: 'admin@iwaa.test' },
  { label: 'مدير مؤسسة', email: 'org@iwaa.test' },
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
  const [signup, setSignup] = useState(false);
  const [done, setDone] = useState(false);
  const [s, setS] = useState({ name: '', email: '', phone: '', password: '', requestedRole: 'CAMP_MANAGER', note: '' });
  // Once signed in (now or already), go straight to the page asked for, or this role's home.
  if (user) return <Navigate to={params.get('next') ?? (user.role === 'DATA_ADMIN' ? '/registry' : user.role === 'MONITOR' || user.role === 'CAMP_MONITOR' ? '/oversight' : '/map')} replace />;

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await signIn(email, password); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذّر تسجيل الدخول.'); setBusy(false); }
  }

  async function request(e: React.FormEvent) {
    e.preventDefault();
    setBusy(true); setError(null);
    try { await post('/auth/signup', s); setDone(true); }
    catch (err) { setError(err instanceof Error ? err.message : 'تعذّر إرسال الطلب.'); }
    setBusy(false);
  }

  return (
    <div className="login">
      <div className="login-form">
        <form onSubmit={signup ? request : submit} style={{ width: '100%', maxWidth: 420, display: 'flex', flexDirection: 'column', gap: 16 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
            <img src="/favicon.svg" width={48} height={48} alt="" />
            <div><b className="font-display" style={{ fontSize: 28, color: 'var(--pri)' }}>إيواء</b><div className="muted" style={{ fontSize: 12.5 }}>منصة إدارة الإيواء والإغاثة</div></div>
          </div>
          {signup ? (<>
          <div><h1 className="font-display" style={{ margin: 0, fontSize: 26 }}>طلب إنشاء حساب</h1><p className="muted" style={{ margin: '4px 0 0' }}>أرسل بياناتك. يبقى حسابك معطّلًا حتى يوافق عليه أدمن المنصة ويحدد دورك ومخيمك.</p></div>
          {done ? <div className="signup-ok" role="status">استُلم طلبك ✓ سيصلك التفعيل بعد موافقة أدمن المنصة، ثم تدخل بنفس البريد وكلمة المرور التي كتبتها.</div> : (
            <>
              <label className="fld"><span>الاسم الكامل</span><input className="inp" value={s.name} onChange={(e) => setS({ ...s, name: e.target.value })} required minLength={3} style={{ height: 44 }} /></label>
              <label className="fld"><span>البريد الإلكتروني</span><input className="inp" type="email" dir="ltr" value={s.email} onChange={(e) => setS({ ...s, email: e.target.value })} required style={{ height: 44 }} /></label>
              <label className="fld"><span>رقم الجوال</span><input className="inp" dir="ltr" inputMode="tel" value={s.phone} onChange={(e) => setS({ ...s, phone: e.target.value })} required style={{ height: 44 }} /></label>
              <label className="fld"><span>الدور المطلوب</span><select className="inp" value={s.requestedRole} onChange={(e) => setS({ ...s, requestedRole: e.target.value })} style={{ height: 44 }}>{REQUESTABLE_ROLES.map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
              <label className="fld"><span>المخيم أو الجهة التي تعمل بها</span><input className="inp" value={s.note} onChange={(e) => setS({ ...s, note: e.target.value })} required minLength={3} placeholder="مثال: مدير مخيم السلام" style={{ height: 44 }} /></label>
              <label className="fld"><span>كلمة المرور (8 أحرف فأكثر)</span><input className="inp" type="password" dir="ltr" value={s.password} onChange={(e) => setS({ ...s, password: e.target.value })} required minLength={8} autoComplete="new-password" style={{ height: 44 }} /></label>
              {error && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', padding: '10px 14px', borderRadius: 12, fontSize: 13.5 }}>{error}</div>}
              <button className="btn pri" type="submit" disabled={busy} style={{ height: 48, justifyContent: 'center', fontSize: 15 }}>{busy ? 'جارٍ الإرسال…' : 'إرسال الطلب'}</button>
            </>
          )}
          <button type="button" className="btn" style={{ height: 44, justifyContent: 'center' }} onClick={() => { setSignup(false); setError(null); setDone(false); }}>لدي حساب: العودة لتسجيل الدخول</button>
          </>) : (<>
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
          </>)}
          {!signup && <button type="button" className="btn" style={{ height: 44, justifyContent: 'center' }} onClick={() => { setSignup(true); setError(null); }}>ليس لدي حساب: طلب انضمام</button>}
          {!signup && <Link to="/family" className="btn" style={{ height: 44, justifyContent: 'center' }}><Tent size={16} />بوابة الأسرة: متابعة ملف أسرتي</Link>}
          <Link to="/" className="btn" style={{ height: 44, justifyContent: 'center' }}><Map size={16} />تصفّح مواقع الإيواء وأرقامها دون حساب</Link>
          {!signup && (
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
          <p style={{ color: 'rgb(255 255 255 / .75)', maxWidth: 520, margin: 0 }}>منصة واحدة تجمع المؤسسات ومخيمات الإيواء والأسر والمشاريع والتسليم الميداني، بخرائط أقمار صناعية حيّة وصلاحيات لكل دور.</p>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2,minmax(0,1fr))', gap: 12, marginTop: 28, maxWidth: 560 }}>
            {[[Map, 'خريطة حيّة بالأقمار الصناعية'], [Tent, 'السعة والإشغال ومعايير اسفير'], [Truck, 'تسليم موثّق بالـ QR'], [ShieldCheck, 'بيانات كل مؤسسة منفصلة']].map(([I, t], i) => {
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
