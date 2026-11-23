import { CAMP_POSITIONS, ROLE_LABEL, type Role } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Home, MapPinOff, Pencil, Plus, RotateCcw, Search, Trash2, UserCog, Users, X } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { Card, cx, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { ApiError, dateAr, get, N, post } from '../lib/api';
import { flash } from '../lib/live';

// ───────────── Trash ─────────────

type TrashRow = { id: number; code: string; headName: string; camp: string; size: number; deliveries: number; deletedAt: string; reason: string | null; by: string };

/** Families moved to the trash: nothing is erased; each can be opened, and restored for approval again. */
export function TrashPage() {
  const qc = useQueryClient();
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const list = useQuery({ queryKey: ['trash', q, page], queryFn: () => get<{ total: number; pages: number; canRestore: boolean; rows: TrashRow[] }>(`/households/trash/list?${new URLSearchParams({ page: String(page), ...(q ? { q } : {}) })}`), placeholderData: keepPreviousData });
  const restore = useMutation({ mutationFn: (id: number) => post(`/households/${id}/restore`), onSuccess: () => { flash('ok', 'استُرجعت الأسرة', 'عادت بانتظار اعتماد عضو رقابة المخيم.'); void qc.invalidateQueries({ queryKey: ['trash'] }); void qc.invalidateQueries({ queryKey: ['households'] }); } });
  if (list.isError) return <ErrorBox error={list.error} />;
  const d = list.data;
  return (
    <>
      <Hero title="المحذوفات" sub="الأسر المحذوفة لا تُمحى من قاعدة البيانات: يبقى ملفها كاملًا بأفرادها وكل ما استلمته وسجلها. الاسترجاع يعيدها «بانتظار اعتماد» عضو رقابة المخيم."
        crumbs={[{ to: '/households', label: 'الأسر' }, { label: 'المحذوفات' }]} />
      <Card title="الأسر في المحذوفات" hint={d ? `${N(d.total)} أسرة` : undefined} Icon={Trash2} tone="rose" flush
        right={<label className="search sm"><Search size={15} /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="اسم، رمز، أو هوية" /></label>}>
        {!d ? <div className="cb"><Skeleton h={200} /></div> : (
          <div className="scroll">
            <table>
              <thead><tr><th>الأسرة</th><th>المخيم</th><th>الأفراد</th><th>استلمت</th><th>حُذفت</th><th>السبب</th><th /></tr></thead>
              <tbody>{d.rows.map((r) => (
                <tr key={r.id}>
                  <td><Link to={`/households/${r.id}`}><b>{r.headName}</b></Link><small className="sub mono">{r.code}</small></td>
                  <td>{r.camp}</td><td>{r.size}</td><td>{r.deliveries} مرة</td>
                  <td className="nowrap">{dateAr(r.deletedAt)}<small className="sub">{r.by}</small></td>
                  <td className="muted">{r.reason}</td>
                  <td className="acts">{d.canRestore && <button className="btn sm" disabled={restore.isPending} onClick={() => { if (confirm(`استرجاع أسرة ${r.headName} بكامل ملفها؟`)) restore.mutate(r.id); }}><RotateCcw size={14} /> استرجاع</button>}</td>
                </tr>
              ))}</tbody>
            </table>
            {!d.rows.length && <div className="empty">المحذوفات فارغة.</div>}
          </div>
        )}
        {restore.isError && <div className="err-line" style={{ padding: '0 16px 12px' }}>{restore.error.message}</div>}
        {d && d.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button><span>صفحة {page} من {d.pages}</span><button className="btn sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>التالي</button></div>}
      </Card>
    </>
  );
}

// ───────────── Camp staff roster ─────────────

type Staff = { id: number; name: string; nationalId: string | null; phone: string | null; position: string; sectionId: number | null; section: string | null; livesInCamp: boolean; householdId: number | null; household: { id: number; code: string } | null; since: string | null; active: boolean; note: string | null };
type Roster = {
  camp: { id: number; name: string }; canManage: boolean; sections: { id: number; name: string }[]; staff: Staff[];
  outside: { id: number; code: string; headName: string; phone: string; size: number; outsideRole: string | null; outsideNote: string | null; verification: string }[];
  accounts: { id: number; name: string; email: string; role: Role; roleLabel: string; active: boolean }[];
};
const send = (method: string, path: string, body: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new ApiError(r.status, d.error ?? 'تعذّر الحفظ'); return d; });

/**
 * Who runs the camp, for oversight: its team (and who of them lives outside the camp), the families
 * registered with the camp but living outside it with their role, and the camp's platform accounts.
 */
export function CampStaffPage() {
  const { id } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['staff', id], queryFn: () => get<Roster>(`/camps/${id}/staff`) });
  const [edit, setEdit] = useState<Staff | 'new' | null>(null);
  const [showOld, setShowOld] = useState(false);
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={400} />;
  const r = q.data;
  const active = r.staff.filter((s) => s.active);
  const shown = showOld ? r.staff : active;
  const staffOut = active.filter((s) => !s.livesInCamp && !r.outside.some((h) => h.id === s.householdId));
  const outsideTotal = r.outside.length + staffOut.length;
  return (
    <>
      <Hero title={`طاقم ${r.camp.name}`} sub="القائمون على المخيم وأدوارهم — ومن منهم يقيم خارج المخيم — والأسر المسجّلة على المخيم وتقيم خارجه. كل تغيير يصل لعضو الرقابة."
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { to: `/camps/${r.camp.id}`, label: r.camp.name }, { label: 'الطاقم' }]}
        actions={r.canManage && <button className="hbtn pri" onClick={() => setEdit('new')}><Plus size={17} /> إضافة عضو للطاقم</button>}>
        <Glass>
          <GlassKpi label="الطاقم العامل" Icon={UserCog} value={N(active.length)} note={`${N(active.filter((s) => !s.livesInCamp).length)} منهم خارج المخيم`} />
          <GlassKpi label="يقيمون خارج المخيم" Icon={MapPinOff} value={N(outsideTotal)} note={`${N(r.outside.length)} أسرة مسجّلة · ${N(staffOut.length)} من الطاقم`} />
          <GlassKpi label="حسابات على المنصة" Icon={Users} value={N(r.accounts.filter((a) => a.active).length)} />
          <GlassKpi label="المدير" Icon={Home} value={active.find((s) => s.position === 'مدير المخيم')?.name.split(' ').slice(0, 2).join(' ') ?? '—'} note={active.find((s) => s.position === 'مدير المخيم') ? (active.find((s) => s.position === 'مدير المخيم')!.livesInCamp ? 'يقيم في المخيم' : 'يقيم خارج المخيم') : 'غير مسجّل'} />
        </Glass>
      </Hero>

      <Card title="طاقم المخيم" hint={`${N(active.length)} عضو عامل`} Icon={UserCog} tone="violet" flush right={<label className="check"><input type="checkbox" checked={showOld} onChange={(e) => setShowOld(e.target.checked)} /> إظهار من انتهى عمله</label>}>
        <div className="scroll">
          <table>
            <thead><tr><th>الاسم</th><th>الدور</th><th>الإقامة</th><th>القاطع</th><th>التواصل</th><th>منذ</th><th /></tr></thead>
            <tbody>{shown.map((s) => (
              <tr key={s.id} className={s.active ? '' : 'dim'}>
                <td><b>{s.name}</b>{s.nationalId && <small className="sub mono">{s.nationalId}</small>}</td>
                <td><Pill tone={s.position === 'مدير المخيم' ? 'violet' : 'sky'}>{s.position}</Pill>{!s.active && <Pill tone="rose">انتهى عمله</Pill>}</td>
                <td>{s.livesInCamp ? <span className="ok-t">داخل المخيم</span> : <span className="warn-t">خارج المخيم</span>}{s.household && <Link className="sub link" to={`/households/${s.household.id}`}>أسرته {s.household.code}</Link>}</td>
                <td>{s.section ?? '—'}</td>
                <td className="mono">{s.phone ?? '—'}</td>
                <td className="nowrap muted">{s.since ? dateAr(s.since) : '—'}</td>
                <td className="acts">{r.canManage && <button className="ib sm" onClick={() => setEdit(s)} title="تعديل"><Pencil size={14} /></button>}</td>
              </tr>
            ))}</tbody>
          </table>
          {!shown.length && <div className="empty">لم يُسجَّل طاقم بعد.</div>}
        </div>
      </Card>

      <div className="grid g-11">
        <Card title="يقيمون خارج المخيم" hint="أسر مسجّلة على المخيم وتسكن خارجه، وأعضاء من الطاقم يسكنون خارجه" Icon={MapPinOff} tone="amber" flush>
          <div className="scroll">
            <table>
              <thead><tr><th>الاسم</th><th>الدور في المخيم</th><th>التسجيل</th></tr></thead>
              <tbody>
                {r.outside.map((h) => (
                  <tr key={`h${h.id}`}><td><Link to={`/households/${h.id}`}><b>{h.headName}</b></Link><small className="sub mono">{h.code} · {h.phone}</small></td><td>{h.outsideRole ?? '—'}{h.outsideNote && <small className="sub">{h.outsideNote}</small>}</td><td><Pill tone="pri">أسرة مسجّلة · {h.size} أفراد</Pill></td></tr>
                ))}
                {staffOut.map((st) => (
                  <tr key={`s${st.id}`}><td><b>{st.name}</b>{st.phone && <small className="sub mono">{st.phone}</small>}</td><td>{st.position}</td><td><Pill tone="amber">من الطاقم · غير مسجّل كأسرة</Pill></td></tr>
                ))}
              </tbody>
            </table>
            {!outsideTotal && <div className="empty">لا أحد من المخيم يقيم خارجه.</div>}
          </div>
        </Card>
        <Card title="حسابات المخيم على المنصة" Icon={Users} tone="sky" flush>
          <div className="scroll">
            <table>
              <thead><tr><th>الاسم</th><th>الدور</th><th>الحالة</th></tr></thead>
              <tbody>{r.accounts.map((a) => <tr key={a.id}><td><b>{a.name}</b><small className="sub" dir="ltr">{a.email}</small></td><td>{ROLE_LABEL[a.role]}</td><td>{a.active ? <Pill tone="pri" dot>فعّال</Pill> : <Pill tone="rose">معطّل</Pill>}</td></tr>)}</tbody>
            </table>
          </div>
        </Card>
      </div>
      {edit && <StaffForm campId={r.camp.id} sections={r.sections} row={edit === 'new' ? null : edit} close={() => setEdit(null)} saved={() => { setEdit(null); void qc.invalidateQueries({ queryKey: ['staff', id] }); }} />}
    </>
  );
}

function StaffForm({ campId, sections, row, close, saved }: { campId: number; sections: { id: number; name: string }[]; row: Staff | null; close: () => void; saved: () => void }) {
  const [f, setF] = useState({ name: row?.name ?? '', nationalId: row?.nationalId ?? '', phone: row?.phone ?? '', position: row?.position ?? CAMP_POSITIONS[0] as string, sectionId: String(row?.sectionId ?? ''), livesInCamp: row?.livesInCamp ?? true, since: row?.since ?? '', active: row?.active ?? true, note: row?.note ?? '', householdId: row?.householdId ?? null });
  const m = useMutation({ mutationFn: () => (row ? send('PUT', `/camps/${campId}/staff/${row.id}`, f) : post(`/camps/${campId}/staff`, f)), onSuccess: saved });
  const set = (k: keyof typeof f, v: string | boolean) => setF({ ...f, [k]: v });
  return (
    <div className="modal-bg" onClick={close}>
      <form className="modal wide-modal" onClick={(e) => e.stopPropagation()} onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
        <div className="modal-h"><b>{row ? `تعديل: ${row.name}` : 'عضو جديد في طاقم المخيم'}</b><button type="button" className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        <div className="fgrid2">
          <label className="fld"><span>الاسم *</span><input className="inp" value={f.name} onChange={(e) => set('name', e.target.value)} required /></label>
          <label className="fld"><span>الدور *</span><select className="inp" value={f.position} onChange={(e) => set('position', e.target.value)}>{CAMP_POSITIONS.map((p) => <option key={p}>{p}</option>)}</select></label>
          <label className="fld"><span>رقم الهوية</span><input className="inp mono" inputMode="numeric" maxLength={9} value={f.nationalId} onChange={(e) => set('nationalId', e.target.value.replace(/\D/g, ''))} /></label>
          <label className="fld"><span>الجوال</span><input className="inp mono" inputMode="tel" maxLength={10} value={f.phone} onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))} /></label>
          <label className="fld"><span>القاطع</span><select className="inp" value={f.sectionId} onChange={(e) => set('sectionId', e.target.value)}><option value="">كل المخيم</option>{sections.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></label>
          <label className="fld"><span>منذ</span><input className="inp" type="date" value={f.since} onChange={(e) => set('since', e.target.value)} /></label>
          <div className="fld" style={{ gridColumn: '1 / -1' }}><span>الإقامة</span><div className="seg big"><button type="button" className={f.livesInCamp ? 'on in' : ''} onClick={() => set('livesInCamp', true)}>يقيم داخل المخيم</button><button type="button" className={!f.livesInCamp ? 'on out' : ''} onClick={() => set('livesInCamp', false)}>يقيم خارج المخيم</button></div></div>
          <label className="fld" style={{ gridColumn: '1 / -1' }}><span>ملاحظة</span><input className="inp" value={f.note} onChange={(e) => set('note', e.target.value)} maxLength={300} /></label>
          {row && <label className="check"><input type="checkbox" checked={!f.active} onChange={(e) => set('active', !e.target.checked)} /> انتهى عمله في المخيم</label>}
        </div>
        {m.isError && <div className="err-line">{m.error.message}</div>}
        <div className="modal-f"><button type="button" className="btn" onClick={close}>إلغاء</button><button className="btn pri" disabled={m.isPending}>حفظ</button></div>
      </form>
    </div>
  );
}

// ───────────── Higher oversight: every camp's roster at a glance ─────────────

type Overview = { camps: { id: number; name: string; org: string; manager: { name: string; livesInCamp: boolean | null }; staff: number; staffOutside: number; outsideFamilies: number; accounts: number }[] };
export function StaffOverview() {
  const q = useQuery({ queryKey: ['staff-overview'], queryFn: () => get<Overview>('/oversight/staff') });
  if (!q.data) return <Skeleton h={300} />;
  return (
    <Card title="طواقم المخيمات" hint="من يدير كل مخيم، ومن يقيم خارجه، والأسر المسجّلة من خارجه" Icon={UserCog} tone="violet" flush>
      <div className="scroll">
        <table>
          <thead><tr><th>المخيم</th><th>المدير</th><th>الطاقم</th><th>يقيمون خارج المخيم</th><th>حسابات المنصة</th><th /></tr></thead>
          <tbody>{q.data.camps.map((c) => (
            <tr key={c.id}>
              <td><b>{c.name}</b><small className="sub">{c.org}</small></td>
              <td>{c.manager.name}{c.manager.livesInCamp === false && <Pill tone="amber">خارج المخيم</Pill>}</td>
              <td>{N(c.staff)}</td>
              <td className={cx(c.staffOutside + c.outsideFamilies > 0 && 'warn-t')}><b>{N(c.staffOutside + c.outsideFamilies)}</b><small className="sub">{N(c.outsideFamilies)} أسرة · {N(c.staffOutside)} من الطاقم</small></td>
              <td>{N(c.accounts)}</td>
              <td className="acts"><Link className="btn sm" to={`/camps/${c.id}/staff`}>الكشف</Link></td>
            </tr>
          ))}</tbody>
        </table>
      </div>
    </Card>
  );
}
