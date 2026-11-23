import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, KeyRound, LogIn, MessageCircle, Phone, Save, ShieldCheck, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Avatar, Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { deletePhoto, PhotoEditor, putPhoto } from '../components/photo';
import { ago, ApiError, dateAr, get, N, post } from '../lib/api';

type Me = { id: number; name: string; email: string; phone: string | null; jobTitle: string | null; bio: string | null; role: string; roleLabel: string; roleHint: string; place: string; camps: { id: number; name: string }[]; photo: string | null; createdAt: string; stats: { actions30d: number; logins30d: number; previousLogin: string | null } };
type Card_ = { id: number; name: string; phone: string | null; jobTitle: string | null; bio: string | null; roleLabel: string; place: string; photo: string | null; online: boolean; lastSeenAt: string | null; self: boolean };
const patch = (body: unknown) => fetch('/api/v1/profile', { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ.'); return d; });

/** A colleague's card (read only), or — with no id — the signed-in user's own profile: photo, contact, password. */
export function ProfilePage() {
  const { id } = useParams();
  return id ? <ColleagueCard id={Number(id)} /> : <MyProfile />;
}

function MyProfile() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['profile'], queryFn: () => get<Me>('/profile') });
  const [f, setF] = useState({ name: '', phone: '', jobTitle: '', bio: '' });
  const [pw, setPw] = useState({ current: '', next: '' });
  useEffect(() => { if (q.data) setF({ name: q.data.name, phone: q.data.phone ?? '', jobTitle: q.data.jobTitle ?? '', bio: q.data.bio ?? '' }); }, [q.data]);
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['profile'] }); void qc.invalidateQueries({ queryKey: ['me'] }); void qc.invalidateQueries({ queryKey: ['chat'] }); };
  const save = useMutation({ mutationFn: () => patch(f), onSuccess: refresh });
  const pass = useMutation({ mutationFn: () => post('/profile/password', pw), onSuccess: () => setPw({ current: '', next: '' }) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  if (!d) return <Skeleton h={400} />;
  const photoChange = async (a: { blob: Blob } | { remove: true }) => { if ('blob' in a) await putPhoto('/photos/me', a.blob); else await deletePhoto('/photos/me'); refresh(); };
  return (
    <>
      <Hero title="ملفي الشخصي" sub="صورتك وبياناتك كما يراها زملاؤك في المحادثات والقوائم." />
      <div className="prof-grid">
        <Card title={d.name} Icon={UserRound} tone="sky">
          <div className="prof-side">
            <PhotoEditor name={d.name} photo={d.photo} onChange={photoChange} />
            <Pill tone="pri">{d.roleLabel}</Pill>
            <small className="muted">{d.roleHint}</small>
            <div className="prof-kv">
              <div><span>مكان العمل</span><b>{d.place}</b></div>
              <div><span>البريد</span><b dir="ltr">{d.email}</b></div>
              <div><span>انضممت</span><b>{dateAr(d.createdAt)}</b></div>
            </div>
          </div>
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <Card title="بياناتي" Icon={Save} tone="teal">
            <form className="fgrid2" onSubmit={(e) => { e.preventDefault(); save.mutate(); }}>
              <label className="fld"><span>الاسم *</span><input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={80} /></label>
              <label className="fld"><span>الجوال</span><input className="inp mono" dir="ltr" inputMode="tel" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="059xxxxxxx" /></label>
              <label className="fld"><span>المسمّى الوظيفي</span><input className="inp" value={f.jobTitle} onChange={(e) => setF({ ...f, jobTitle: e.target.value })} maxLength={80} placeholder="مثال: مسؤول التوزيع" /></label>
              <label className="fld" style={{ gridColumn: '1 / -1' }}><span>نبذة عنك (يراها زملاؤك)</span><textarea className="inp" rows={3} value={f.bio} onChange={(e) => setF({ ...f, bio: e.target.value })} maxLength={300} style={{ height: 'auto', padding: 10 }} /></label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, alignItems: 'center' }}>
                <button className="btn pri" disabled={save.isPending || f.name.trim().length < 3}><Save size={15} /> {save.isPending ? 'جارٍ الحفظ…' : 'حفظ'}</button>
                {save.isSuccess && <span className="ok-t">تم الحفظ ✓</span>}
                {save.isError && <span className="err-line">{(save.error as Error).message}</span>}
              </div>
            </form>
          </Card>
          <Card title="نشاطي" Icon={Activity} tone="amber">
            <div className="fam-kv">
              <div><small>إجراءاتي آخر 30 يومًا</small><b>{N(d.stats.actions30d)}</b></div>
              <div><small>مرات الدخول آخر 30 يومًا</small><b>{N(d.stats.logins30d)}</b></div>
              <div><small>آخر دخول سابق</small><b>{d.stats.previousLogin ? ago(d.stats.previousLogin) : '—'}</b></div>
            </div>
          </Card>
          <Card title="كلمة المرور" Icon={KeyRound} tone="rose">
            <form className="fgrid2" onSubmit={(e) => { e.preventDefault(); pass.mutate(); }}>
              <label className="fld"><span>الحالية</span><input className="inp" type="password" dir="ltr" value={pw.current} onChange={(e) => setPw({ ...pw, current: e.target.value })} autoComplete="current-password" /></label>
              <label className="fld"><span>الجديدة (8 أحرف فأكثر)</span><input className="inp" type="password" dir="ltr" value={pw.next} onChange={(e) => setPw({ ...pw, next: e.target.value })} autoComplete="new-password" /></label>
              <div style={{ gridColumn: '1 / -1', display: 'flex', gap: 10, alignItems: 'center' }}>
                <button className="btn" disabled={pass.isPending || !pw.current || pw.next.length < 8}><ShieldCheck size={15} /> تغيير كلمة المرور</button>
                {pass.isSuccess && <span className="ok-t">تم التغيير ✓</span>}
                {pass.isError && <span className="err-line">{(pass.error as Error).message}</span>}
              </div>
            </form>
          </Card>
        </div>
      </div>
    </>
  );
}

function ColleagueCard({ id }: { id: number }) {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['profile', id], queryFn: () => get<Card_>(`/profile/${id}`) });
  const start = useMutation({ mutationFn: () => post<{ id: number }>('/chat/direct', { userId: id }), onSuccess: (r) => nav(`/messages?c=${r.id}`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  if (!d) return <Skeleton h={300} />;
  if (d.self) return <MyProfile />;
  return (
    <>
      <Hero title={d.name} sub={`${d.roleLabel} · ${d.place}`} crumbs={[{ to: '/messages', label: 'المحادثات' }, { label: d.name }]} />
      <Card title="بطاقة الزميل" Icon={UserRound} tone="sky">
        <div className="prof-side">
          <div className="photo-big" style={{ width: 130, height: 130 }}>{d.photo ? <img src={d.photo} alt={d.name} /> : <Avatar name={d.name} small={false} />}</div>
          <Pill tone={d.online ? 'pri' : 'sky'} dot>{d.online ? 'نشط الآن' : d.lastSeenAt ? `آخر ظهور ${ago(d.lastSeenAt)}` : 'غير متصل'}</Pill>
          {d.jobTitle && <b>{d.jobTitle}</b>}
          {d.bio && <p className="muted" style={{ margin: 0, maxWidth: 420 }}>{d.bio}</p>}
          <div className="prof-kv" style={{ maxWidth: 420 }}>
            <div><span>الدور</span><b>{d.roleLabel}</b></div>
            <div><span>مكان العمل</span><b>{d.place}</b></div>
            {d.phone && <div><span><Phone size={13} /> الجوال</span><b dir="ltr">{d.phone}</b></div>}
          </div>
          <button className="btn pri" disabled={start.isPending} onClick={() => start.mutate()}><MessageCircle size={16} /> راسله</button>
        </div>
      </Card>
      <small className="muted"><LogIn size={12} /> <Link to="/profile">ملفي الشخصي</Link></small>
    </>
  );
}
