import { ROLE_HINT, ROLE_LABEL, type Role } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Activity, KeyRound, Plus, ShieldCheck, UserCheck, UserX, Users, X } from 'lucide-react';
import { useState } from 'react';
import { Avatar, Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton, type Tone } from '../components/ui';
import { ago, ApiError, get, N, post } from '../lib/api';
import { useSession } from '../lib/session';

type U = { id: number; name: string; email: string; role: Role; active: boolean; org: { id: number; name: string; color: string } | null; camp: { id: number; name: string } | null; camps?: { id: number; name: string }[]; lastLogin: string | null };
type Pending = { id: number; name: string; email: string; phone: string | null; requestedRole: string | null; note: string | null; at: string };
type Data = { pending?: Pending[]; users: U[]; orgs: { id: number; name: string; color: string }[]; camps: { id: number; name: string; orgId: number }[]; grantable: Role[] };
type Log = { id: number; at: string; action: string; entity: string; user: string; data: Record<string, unknown> | null };
const ROLE_TONE: Record<Role, Tone> = { PLATFORM_ADMIN: 'violet', ORG_ADMIN: 'sky', SUPERVISOR: 'sky', MONITOR: 'rose', CAMP_MONITOR: 'rose', DATA_ADMIN: 'teal', CAMP_MANAGER: 'amber', FIELD_AGENT: 'pri' };
const ACTION: Record<string, string> = { login: 'سجّل الدخول', 'household.create.form': 'سجّل أسرة', 'household.create.import': 'استورد أسرة', 'household.update': 'عدّل أسرة', 'household.verification.VERIFIED': 'تحقق من أسرة', 'household.verification.PENDING': 'أعاد أسرة للمراجعة', 'household.verification.REJECTED': 'رفض أسرة', 'import.households': 'استورد ملف أسر', 'export.households': 'نزّل كشف الأسر', delivery: 'سجّل تسليمًا', 'user.create': 'أضاف مستخدمًا', 'user.update': 'عدّل مستخدمًا', 'user.password': 'غيّر كلمة مرور مستخدم' };

async function patch(id: number, body: unknown) {
  const r = await fetch(`/api/v1/users/${id}`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ.');
  return d;
}

/** Staff accounts: roles, where each person works, activation, passwords, and recent activity. */
export function UsersPage() {
  const { user: me } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['users'], queryFn: () => get<Data>('/users') });
  const logs = useQuery({ queryKey: ['users', 'activity'], queryFn: () => get<{ logs: Log[] }>('/users/activity') });
  const [editing, setEditing] = useState<U | 'new' | null>(null);
  const [roleFilter, setRoleFilter] = useState<Role | ''>('');
  const toggle = useMutation({ mutationFn: (u: U) => patch(u.id, { active: !u.active }), onSuccess: () => qc.invalidateQueries({ queryKey: ['users'] }) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const list = d?.users.filter((u) => !roleFilter || u.role === roleFilter) ?? [];

  return (
    <>
      <Hero title="المستخدمون والصلاحيات" sub="أضف موظفي مؤسستك وحدد دور كل واحد ومكان عمله. كل دور يرى ويفعل ما يخصه فقط."
        actions={<button className="hbtn pri" onClick={() => setEditing('new')}><Plus size={17} />إضافة مستخدم</button>}>
        {d && (
          <Glass>
            <GlassKpi label="المستخدمون" Icon={Users} value={d.users.length} note={`${d.users.filter((u) => u.active).length} نشط`} />
            <GlassKpi label="إداريو البيانات" Icon={ShieldCheck} value={d.users.filter((u) => u.role === 'DATA_ADMIN').length} note="تسجيل واستيراد وتقارير" />
            <GlassKpi label="المندوبون الميدانيون" Icon={UserCheck} value={d.users.filter((u) => u.role === 'FIELD_AGENT').length} note="التسليم بالـ QR" />
            <GlassKpi label="دخلوا آخر 7 أيام" Icon={Activity} value={d.users.filter((u) => u.lastLogin && Date.now() - new Date(u.lastLogin).getTime() < 7 * 86400000).length} note="من سجل الدخول" />
          </Glass>
        )}
      </Hero>

      {!!d?.pending?.length && <Signups list={d.pending} data={d} done={() => void qc.invalidateQueries({ queryKey: ['users'] })} />}

      <div className="roles-grid">
        {d?.grantable.map((r) => (
          <button key={r} className={`role-card${roleFilter === r ? ' on' : ''}`} onClick={() => setRoleFilter(roleFilter === r ? '' : r)}>
            <Pill tone={ROLE_TONE[r]}>{ROLE_LABEL[r]}</Pill><span>{ROLE_HINT[r]}</span><b className="num">{N(d.users.filter((u) => u.role === r).length)}</b>
          </button>
        ))}
      </div>

      <div className="grid g-21">
        <Card title={`الحسابات${roleFilter ? ` · ${ROLE_LABEL[roleFilter]}` : ''}`} Icon={Users} tone="sky" flush>
          {!d ? <Skeleton h={300} /> : (
            <div className="scroll"><table><thead><tr><th>الاسم</th><th>الدور</th><th>مكان العمل</th><th>آخر دخول</th><th>الحالة</th><th></th></tr></thead><tbody>
              {list.map((u) => (
                <tr key={u.id}>
                  <td><div className="who"><Avatar name={u.name} /><div><b>{u.name}</b><small className="mono">{u.email}</small></div></div></td>
                  <td><Pill tone={ROLE_TONE[u.role]}>{ROLE_LABEL[u.role]}</Pill></td>
                  <td>{u.role === 'SUPERVISOR' ? <span title={u.camps?.map((c) => c.name).join('، ')}>{u.camps?.length ?? 0} مخيمات: {u.camps?.slice(0, 2).map((c) => c.name).join('، ')}{(u.camps?.length ?? 0) > 2 ? '…' : ''}</span> : u.camp?.name ?? u.org?.name ?? 'كل المنصة'}</td>
                  <td className="muted">{u.lastLogin ? ago(u.lastLogin) : 'لم يدخل بعد'}</td>
                  <td>{u.active ? <Pill tone="pri" dot>نشط</Pill> : <Pill tone="rose" dot>معطّل</Pill>}</td>
                  <td><div className="chips" style={{ gap: 6, flexWrap: 'nowrap' }}>
                    <button className="btn" onClick={() => setEditing(u)}>تعديل</button>
                    {u.id !== me?.id && <button className="ib" style={{ width: 34, height: 34 }} title={u.active ? 'تعطيل' : 'تفعيل'} aria-label={u.active ? `تعطيل ${u.name}` : `تفعيل ${u.name}`} onClick={() => toggle.mutate(u)}>{u.active ? <UserX size={16} color="var(--rose)" /> : <UserCheck size={16} color="var(--pri)" />}</button>}
                  </div></td>
                </tr>
              ))}
            </tbody></table></div>
          )}
        </Card>
        <Card title="آخر النشاطات" hint="من سجل العمليات" Icon={Activity} tone="teal">
          <div className="feed" style={{ maxHeight: 520, overflow: 'auto' }}>
            {logs.data?.logs.map((l) => <div key={l.id}><Avatar name={l.user} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block', fontSize: 13 }}>{l.user}</b><small className="muted">{ACTION[l.action] ?? l.action}{l.data && 'fileName' in l.data ? ` · ${String(l.data.fileName)}` : ''}</small></div><small className="muted">{ago(l.at)}</small></div>)}
          </div>
        </Card>
      </div>
      {editing && d && <UserDialog data={d} user={editing === 'new' ? null : editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); void qc.invalidateQueries({ queryKey: ['users'] }); }} />}
    </>
  );
}

function UserDialog({ data, user, onClose, onSaved }: { data: Data; user: U | null; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({ name: user?.name ?? '', email: user?.email ?? '', role: user?.role ?? data.grantable.find((r) => r === 'DATA_ADMIN') ?? data.grantable[0]!, orgId: String(user ? user.org?.id ?? '' : data.orgs[0]?.id ?? ''), campId: String(user?.camp?.id ?? ''), campIds: (user?.camps ?? []).map((c) => c.id), password: '' });
  const save = useMutation({
    mutationFn: () => { const body = { ...f, campIds: f.role === 'SUPERVISOR' ? f.campIds : undefined, orgId: f.role === 'SUPERVISOR' ? null : f.orgId ? Number(f.orgId) : null, campId: f.campId ? Number(f.campId) : null, password: f.password || undefined }; return user ? patch(user.id, body) : post('/users', body); },
    onSuccess: onSaved,
  });
  const needsCamp = f.role === 'CAMP_MANAGER' || f.role === 'FIELD_AGENT' || f.role === 'DATA_ADMIN' || f.role === 'CAMP_MONITOR';
  const camps = f.role === 'CAMP_MONITOR' ? data.camps : data.camps.filter((c) => String(c.orgId) === f.orgId);
  return (
    <div className="dialog-back" onClick={onClose}>
      <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); save.mutate(); }} role="dialog" aria-modal="true" aria-label={user ? 'تعديل مستخدم' : 'إضافة مستخدم'}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}><h2 className="font-display" style={{ margin: 0, fontSize: 19 }}>{user ? `تعديل ${user.name}` : 'إضافة مستخدم'}</h2><button type="button" className="ib" onClick={onClose} aria-label="إغلاق"><X size={18} /></button></div>
        <label className="lbl">الاسم<input className="inp" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} required /></label>
        <label className="lbl">البريد الإلكتروني (اسم الدخول)<input className="inp" type="email" dir="ltr" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} required /></label>
        <div className="lbl">الدور
          <div style={{ display: 'grid', gap: 6 }}>{data.grantable.map((r) => (
            <label key={r} className={`role-opt${f.role === r ? ' on' : ''}`}><input type="radio" name="role" checked={f.role === r} onChange={() => setF({ ...f, role: r })} /><div><b>{ROLE_LABEL[r]}</b><span>{ROLE_HINT[r]}</span></div></label>
          ))}</div>
        </div>
        {f.role === 'CAMP_MONITOR' || f.role === 'SUPERVISOR' ? null : f.role === 'MONITOR' ? (
          <label className="lbl">نطاق الرقابة<select className="inp" value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value, campId: '' })}><option value="">كل المخيمات على المنصة</option>{data.orgs.map((o) => <option key={o.id} value={o.id}>مخيمات {o.name} فقط</option>)}</select></label>
        ) : f.role !== 'PLATFORM_ADMIN' && data.orgs.length > 1 && <label className="lbl">المؤسسة<select className="inp" value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value, campId: '' })}>{data.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
        {f.role === 'SUPERVISOR' && <div className="lbl">المخيمات التي يشرف عليها ({f.campIds.length})<div className="camp-pick">{data.camps.map((c) => <label key={c.id}><input type="checkbox" checked={f.campIds.includes(c.id)} onChange={(e) => setF({ ...f, campIds: e.target.checked ? [...f.campIds, c.id] : f.campIds.filter((x) => x !== c.id) })} />{c.name}</label>)}</div></div>}
        {needsCamp && <label className="lbl">المخيم<select className="inp" value={f.campId} onChange={(e) => setF({ ...f, campId: e.target.value })} required><option value="">اختر المخيم</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
        <label className="lbl"><span style={{ display: 'flex', gap: 6, alignItems: 'center' }}><KeyRound size={14} />{user ? 'كلمة مرور جديدة (اتركها فارغة للإبقاء)' : 'كلمة المرور'}</span><input className="inp" type="password" dir="ltr" minLength={8} value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} required={!user} autoComplete="new-password" /></label>
        {save.isError && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 12, padding: '10px 14px', fontSize: 13.5 }}>{save.error.message}</div>}
        <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={onClose}>إلغاء</button><button className="btn pri" disabled={save.isPending}>{save.isPending ? 'جارٍ الحفظ…' : user ? 'حفظ' : 'إضافة المستخدم'}</button></div>
      </form>
    </div>
  );
}

/** People who asked for an account: nothing works for them until the platform admin approves and sets role and place. */
function Signups({ list, data, done }: { list: Pending[]; data: Data; done: () => void }) {
  const [open, setOpen] = useState<Pending | null>(null);
  const [f, setF] = useState({ role: 'CAMP_MANAGER' as Role, orgId: '', campId: '', campIds: [] as number[] });
  const decide = useMutation({
    mutationFn: (v: { id: number; ok: boolean }) => v.ok
      ? post(`/users/signups/${v.id}/approve`, { role: f.role, orgId: f.role === 'SUPERVISOR' ? null : f.orgId ? Number(f.orgId) : data.camps.find((c) => String(c.id) === f.campId)?.orgId ?? null, campId: f.campId ? Number(f.campId) : null, campIds: f.role === 'SUPERVISOR' ? f.campIds : undefined })
      : post(`/users/signups/${v.id}/reject`),
    onSuccess: () => { setOpen(null); done(); },
  });
  const needsCamp = ['CAMP_MANAGER', 'FIELD_AGENT', 'DATA_ADMIN', 'CAMP_MONITOR'].includes(f.role);
  return (
    <Card title={`طلبات الانضمام (${list.length})`} hint="حساباتهم معطّلة حتى توافق" Icon={UserCheck} tone="amber">
      {list.map((p) => (
        <div key={p.id} className="pending-row">
          <div><b>{p.name}</b><small className="sub">{p.email} · {p.phone} · يطلب: {ROLE_LABEL[p.requestedRole as Role] ?? p.requestedRole} — {p.note}</small></div>
          <button className="btn pri sm" onClick={() => { setOpen(p); setF({ role: (p.requestedRole as Role) ?? 'CAMP_MANAGER', orgId: '', campId: '', campIds: [] }); }}>مراجعة</button>
          <button className="btn sm" disabled={decide.isPending} onClick={() => { if (confirm(`رفض طلب ${p.name}؟`)) decide.mutate({ id: p.id, ok: false }); }}>رفض</button>
        </div>
      ))}
      {open && (
        <div className="dialog-back" onClick={() => setOpen(null)}>
          <form className="dialog" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); decide.mutate({ id: open.id, ok: true }); }} role="dialog" aria-modal="true" aria-label="الموافقة على طلب">
            <h2 className="font-display" style={{ margin: 0, fontSize: 19 }}>الموافقة على {open.name}</h2>
            <small className="muted">كتب: {open.note}</small>
            <label className="lbl">الدور<select className="inp" value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>{data.grantable.filter((r) => r !== 'PLATFORM_ADMIN').map((r) => <option key={r} value={r}>{ROLE_LABEL[r]}</option>)}</select></label>
            {f.role === 'SUPERVISOR' && <div className="lbl">المخيمات التي يشرف عليها ({f.campIds.length})<div className="camp-pick">{data.camps.map((c) => <label key={c.id}><input type="checkbox" checked={f.campIds.includes(c.id)} onChange={(e) => setF({ ...f, campIds: e.target.checked ? [...f.campIds, c.id] : f.campIds.filter((x) => x !== c.id) })} />{c.name}</label>)}</div></div>}
            {needsCamp && <label className="lbl">المخيم<select className="inp" value={f.campId} onChange={(e) => setF({ ...f, campId: e.target.value })} required><option value="">اختر المخيم</option>{data.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></label>}
            {f.role === 'MONITOR' && <label className="lbl">نطاق الرقابة<select className="inp" value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value })}><option value="">كل المخيمات</option>{data.orgs.map((o) => <option key={o.id} value={o.id}>مخيمات {o.name} فقط</option>)}</select></label>}
            {f.role === 'ORG_ADMIN' && <label className="lbl">المؤسسة<select className="inp" value={f.orgId} onChange={(e) => setF({ ...f, orgId: e.target.value })} required><option value="">اختر</option>{data.orgs.map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</select></label>}
            {decide.isError && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 12, padding: '10px 14px', fontSize: 13.5 }}>{decide.error.message}</div>}
            <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end' }}><button type="button" className="btn" onClick={() => setOpen(null)}>إلغاء</button><button className="btn pri" disabled={decide.isPending}>موافقة وتفعيل الحساب</button></div>
          </form>
        </div>
      )}
    </Card>
  );
}
