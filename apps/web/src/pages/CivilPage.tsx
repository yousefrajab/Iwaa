import { can, MARITAL } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Baby, Fingerprint, HeartHandshake, IdCard, Pencil, Plus, Search, ShieldAlert, Skull, Tent, UserPlus, Users, X } from 'lucide-react';
import { useState, type FormEvent, type ReactNode } from 'react';
import { Link, useSearchParams } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, cx } from '../components/ui';
import { ApiError, dateAr, get, N, post } from '../lib/api';
import { useSession } from '../lib/session';

export type Citizen = {
  nationalId: string; name: string; firstName: string; fatherName: string; grandfatherName: string; familyName: string; sex: 'M' | 'F';
  birthDate: string | null; age: number | null; maritalStatus: string | null; lifeStatus: string; living: boolean; birthPlace: string | null; source: string;
  fatherId: string | null; motherId: string | null; spouseId: string | null; validId: boolean;
};
type Placed = { householdId: number; code: string; campId: number; campName: string; asHead: boolean } | null;
export type Family = { citizen: Citizen & { registered: Placed }; family: (Citizen & { relation: string; registered: Placed })[] };
type Stats = { total: number; women: number; men: number; deceased: number; children: number; field: number; inCamps: number; outside: number };
type List = { total: number; pages: number; page: number; citizens: Citizen[] };

const lifeTone = (l: string) => (l === 'حي' ? 'pri' : l === 'متوفى' ? 'rose' : 'amber') as 'pri' | 'rose' | 'amber';

export function CivilPage() {
  const { user } = useSession();
  const manage = can(user?.role, 'civil.manage');
  const [params, setParams] = useSearchParams();
  const id = params.get('id') ?? '';
  const [q, setQ] = useState('');
  const [sex, setSex] = useState('');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<Citizen | 'new' | null>(null);
  const stats = useQuery({ queryKey: ['civil', 'stats'], queryFn: () => get<Stats>('/civil/stats') });
  const samples = useQuery({ queryKey: ['civil', 'samples'], queryFn: () => get<{ samples: { nationalId: string; name: string }[] }>('/civil/samples') });
  const qs = new URLSearchParams({ page: String(page), ...(q ? { q } : {}), ...(sex ? { sex } : {}) });
  const list = useQuery({ queryKey: ['civil', 'list', qs.toString()], queryFn: () => get<List>(`/civil?${qs}`), placeholderData: keepPreviousData });
  const show = (nid: string) => { setParams({ id: nid }); window.scrollTo({ top: 0, behavior: 'smooth' }); };

  return (
    <>
      <Hero
        title="السجل المدني"
        sub="سجل سكاني خاص بالمنصة: كل شخص برقم هويته ومربوط بأبيه وأمه وزوجه. اكتب رقم هوية رب الأسرة فتظهر عائلته كاملة، ويُملأ نموذج التسجيل تلقائيًا."
        crumbs={[{ label: 'البيانات' }, { label: 'السجل المدني' }]}
        actions={manage && <button className="btn pri" onClick={() => setEditing('new')}><Plus size={16} /> إضافة مواطن</button>}
      >
        <Glass>
          <GlassKpi label="إجمالي السجل" Icon={IdCard} value={stats.data ? N(stats.data.total) : '…'} note={stats.data && `${N(stats.data.men)} ذكور · ${N(stats.data.women)} إناث`} />
          <GlassKpi label="مسجّلون في المخيمات" Icon={Tent} value={stats.data ? N(stats.data.inCamps) : '…'} note="بأرقام هوياتهم" />
          <GlassKpi label="أطفال دون 18" Icon={Baby} value={stats.data ? N(stats.data.children) : '…'} />
          <GlassKpi label="أضافهم الميدان" Icon={UserPlus} value={stats.data ? N(stats.data.field) : '…'} note={stats.data && `${N(stats.data.deceased)} متوفى في السجل`} />
        </Glass>
      </Hero>

      <div className="grid g-12 civil-top">
        <Card title="الاستعلام برقم الهوية" hint="يعرض الشخص وعائلته ومكان تسجيلهم في المخيمات" Icon={Fingerprint}>
          <div className="cb">
            <Lookup initial={id} onFound={(nid) => setParams({ id: nid })} />
            {!!samples.data?.samples.length && (
              <div className="samples">
                <small>جرّب أرباب أسر من السجل غير مسجّلين في أي مخيم بعد:</small>
                <div className="chips">{samples.data.samples.map((s) => <button key={s.nationalId} className="chipbtn mono" onClick={() => show(s.nationalId)} title={s.name}>{s.nationalId}</button>)}</div>
              </div>
            )}
          </div>
        </Card>
        <div style={{ minWidth: 0 }}>
          {id ? <FamilyCard nid={id} onPick={show} onEdit={manage ? setEditing : undefined} close={() => setParams({})} /> : (
            <div className="card civil-hint">
              <IdCard size={40} />
              <h3>اكتب رقم هوية للاستعلام</h3>
              <p>ستظهر هنا شجرة العائلة: الزوج/ة والأبناء والوالدان، مع حالة كل فرد وعمره، وهل هو مسجّل في مخيم أم لا.</p>
            </div>
          )}
        </div>
      </div>

      <Card title="تصفّح السجل" hint={list.data ? `${N(list.data.total)} شخصًا` : undefined} Icon={Users} flush
        right={
          <div className="row-tools">
            <label className="search sm"><Search size={16} /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="اسم أو رقم هوية" /></label>
            <select className="inp" value={sex} onChange={(e) => { setSex(e.target.value); setPage(1); }}><option value="">الكل</option><option value="M">ذكور</option><option value="F">إناث</option></select>
          </div>
        }>
        {list.error ? <div className="cb"><ErrorBox error={list.error} /></div> : (
          <>
            <div className="scroll">
              <table className="civil-table">
                <thead><tr><th>رقم الهوية</th><th>الاسم الرباعي</th><th>الجنس</th><th>تاريخ الميلاد</th><th>الحالة الاجتماعية</th><th>الحالة</th><th>مكان الميلاد</th><th /></tr></thead>
                <tbody>
                  {list.data?.citizens.map((c) => (
                    <tr key={c.nationalId} className="clickable" onClick={() => show(c.nationalId)}>
                      <td className="mono">{c.nationalId}{!c.validId && <span title="خانة التحقق غير مطابقة" className="warn-dot" />}</td>
                      <td><b>{c.name}</b>{c.source === 'field' && <Pill tone="sky">ميداني</Pill>}</td>
                      <td>{c.sex === 'F' ? 'أنثى' : 'ذكر'}</td>
                      <td>{c.birthDate ? <>{dateAr(c.birthDate)} <small className="muted">({c.age} س)</small></> : '—'}</td>
                      <td>{c.maritalStatus ?? '—'}</td>
                      <td><Pill tone={lifeTone(c.lifeStatus)} dot>{c.lifeStatus}</Pill></td>
                      <td>{c.birthPlace ?? '—'}</td>
                      <td>{manage && <button className="ib sm" onClick={(e) => { e.stopPropagation(); setEditing(c); }} aria-label="تعديل"><Pencil size={15} /></button>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {list.data && list.data.pages > 1 && (
              <div className="reg-pager">
                <button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
                <span>صفحة {page} من {N(list.data.pages)}</span>
                <button className="btn sm" disabled={page >= list.data.pages} onClick={() => setPage(page + 1)}>التالي</button>
              </div>
            )}
          </>
        )}
      </Card>
      {editing && <CitizenForm citizen={editing === 'new' ? null : editing} close={() => setEditing(null)} saved={(nid) => { setEditing(null); show(nid); }} />}
    </>
  );
}

function Lookup({ initial, onFound }: { initial: string; onFound: (id: string) => void }) {
  const [v, setV] = useState(initial);
  const submit = (e: FormEvent) => { e.preventDefault(); if (/^\d{9}$/.test(v)) onFound(v); };
  return (
    <form className="lookup" onSubmit={submit}>
      <Fingerprint size={22} />
      <input className="mono" inputMode="numeric" maxLength={9} value={v} onChange={(e) => { const x = e.target.value.replace(/\D/g, ''); setV(x); if (x.length === 9) onFound(x); }} placeholder="رقم الهوية — 9 أرقام" aria-label="رقم الهوية" />
      <button className="btn pri" disabled={v.length !== 9}>استعلام</button>
    </form>
  );
}

function Person({ c, rel, onPick, main }: { c: Citizen & { registered: Placed; relation?: string }; rel?: string; onPick?: (id: string) => void; main?: boolean }) {
  return (
    <div className={cx('person', main && 'main', c.sex === 'F' ? 'f' : 'm', !c.living && 'dead')} onClick={() => onPick?.(c.nationalId)} role={onPick ? 'button' : undefined}>
      {rel && <span className="rel">{rel}</span>}
      <b>{c.name}</b>
      <span className="mono id">{c.nationalId}</span>
      <span className="facts">
        {c.age !== null && <span>{c.age} سنة</span>}
        {c.maritalStatus && <span>{c.maritalStatus}</span>}
        {!c.living && <span className="dead-t"><Skull size={12} /> {c.lifeStatus}</span>}
        {c.living && c.lifeStatus !== 'حي' && <span className="dead-t">{c.lifeStatus}</span>}
      </span>
      {c.registered ? <span className="placed"><Tent size={12} /> {c.registered.campName} · {c.registered.code}</span> : <span className="placed none">غير مسجّل في مخيم</span>}
    </div>
  );
}

function FamilyCard({ nid, onPick, onEdit, close }: { nid: string; onPick: (id: string) => void; onEdit?: (c: Citizen) => void; close: () => void }) {
  const { user } = useSession();
  const q = useQuery({ queryKey: ['civil', 'lookup', nid], queryFn: () => get<Family>(`/civil/lookup/${nid}`), retry: false });
  if (q.isLoading) return <div className="card"><div className="cb"><div className="skeleton" style={{ height: 260 }} /></div></div>;
  if (q.error) return (
    <div className="card civil-hint warn">
      <ShieldAlert size={40} />
      <h3>{(q.error as ApiError).status === 404 ? 'الرقم غير موجود في السجل المدني' : 'تعذّر الاستعلام'}</h3>
      <p>{(q.error as Error).message}</p>
      <button className="btn" onClick={close}><X size={15} /> إغلاق</button>
    </div>
  );
  const { citizen: c, family } = q.data!;
  const spouses = family.filter((f) => f.relation === 'زوجة' || f.relation === 'زوج');
  const kids = family.filter((f) => f.relation === 'ابن' || f.relation === 'ابنة');
  const parents = family.filter((f) => f.relation.startsWith('أم') || f.relation.startsWith('أب'));
  const living = [c, ...spouses, ...kids].filter((p) => p.living).length;
  const canRegister = can(user?.role, 'households.write') && !c.registered && c.living;
  return (
    <div className="card family">
      <header>
        <span className="ico pri sm"><HeartHandshake size={18} /></span>
        <div style={{ minWidth: 0 }}>
          <h2>عائلة {c.firstName} {c.familyName}</h2>
          <span className="hint">{living} أفراد أحياء · {c.birthPlace ? `من ${c.birthPlace}` : ''} {c.validId ? <><BadgeCheck size={13} className="ok" /> رقم صحيح</> : ''}</span>
        </div>
        <div className="r">
          {onEdit && <button className="btn sm" onClick={() => onEdit(c)}><Pencil size={14} /> تعديل</button>}
          {canRegister && <Link className="btn pri sm" to={`/households/new?nid=${c.nationalId}`}><UserPlus size={14} /> سجّل الأسرة في مخيم</Link>}
          {c.registered && <Link className="btn sm" to={`/households/${c.registered.householdId}`}><Tent size={14} /> {c.registered.code}</Link>}
          <button className="ib sm" onClick={close} aria-label="إغلاق"><X size={16} /></button>
        </div>
      </header>
      <div className="cb tree">
        {!!parents.length && <div className="tree-row up">{parents.map((p) => <Person key={p.nationalId} c={p} rel={p.relation === 'أم رب الأسرة' ? 'الأم' : 'الأب'} onPick={onPick} />)}</div>}
        <div className="tree-row couple">
          <Person c={c} rel={c.sex === 'F' ? 'صاحبة الاستعلام' : 'صاحب الاستعلام'} main />
          {spouses.map((s) => <Person key={s.nationalId} c={s} rel={s.relation} onPick={onPick} />)}
        </div>
        {!!kids.length && (
          <>
            <div className="tree-line"><span>{kids.length} {kids.length > 2 ? 'أبناء' : kids.length === 2 ? 'ابنان' : 'ابن'}</span></div>
            <div className="tree-row kids">{kids.map((k) => <Person key={k.nationalId} c={k} rel={k.relation} onPick={onPick} />)}</div>
          </>
        )}
        {!family.length && <p className="muted" style={{ textAlign: 'center' }}>لا أقارب مرتبطون بهذا الشخص في السجل.</p>}
      </div>
    </div>
  );
}

const Row = ({ label, children }: { label: string; children: ReactNode }) => <label className="fld"><span>{label}</span>{children}</label>;

function CitizenForm({ citizen, close, saved }: { citizen: Citizen | null; close: () => void; saved: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({
    nationalId: citizen?.nationalId ?? '', firstName: citizen?.firstName ?? '', fatherName: citizen?.fatherName ?? '', grandfatherName: citizen?.grandfatherName ?? '', familyName: citizen?.familyName ?? '',
    sex: citizen?.sex ?? 'M', birthDate: citizen?.birthDate ?? '', maritalStatus: citizen?.maritalStatus ?? '', lifeStatus: citizen?.lifeStatus ?? 'حي', birthPlace: citizen?.birthPlace ?? '',
    fatherId: citizen?.fatherId ?? '', motherId: citizen?.motherId ?? '', spouseId: citizen?.spouseId ?? '',
  });
  const set = (k: keyof typeof f, v: string) => setF({ ...f, [k]: k.endsWith('Id') ? v.replace(/\D/g, '').slice(0, 9) : v });
  const save = useMutation({
    mutationFn: (force: boolean) => (citizen ? fetch(`/api/v1/civil/${citizen.nationalId}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(f) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new ApiError(r.status, d.error, d.fields); return d; })
      : post('/civil', { ...f, force })),
    onSuccess: () => { void qc.invalidateQueries({ queryKey: ['civil'] }); saved(f.nationalId); },
  });
  const e = save.error as ApiError | null;
  const fieldErr = (k: string) => e?.fields?.[k] && <small className="ferr">{e.fields[k]}</small>;
  return (
    <div className="modal-bg" onClick={close}>
      <form className="modal citizen-form" onClick={(ev) => ev.stopPropagation()} onSubmit={(ev) => { ev.preventDefault(); save.mutate(false); }}>
        <div className="modal-h"><b>{citizen ? `تعديل ${citizen.name}` : 'إضافة مواطن إلى السجل'}</b><button type="button" className="ib" onClick={close} aria-label="إغلاق"><X size={17} /></button></div>
        <div className="fgrid">
          <Row label="رقم الهوية *"><input className="inp mono" inputMode="numeric" value={f.nationalId} onChange={(ev) => set('nationalId', ev.target.value)} disabled={!!citizen} required />{fieldErr('nationalId')}</Row>
          <Row label="الجنس"><select className="inp" value={f.sex} onChange={(ev) => set('sex', ev.target.value)}><option value="M">ذكر</option><option value="F">أنثى</option></select></Row>
          <Row label="الاسم الأول *"><input className="inp" value={f.firstName} onChange={(ev) => set('firstName', ev.target.value)} required /></Row>
          <Row label="اسم الأب *"><input className="inp" value={f.fatherName} onChange={(ev) => set('fatherName', ev.target.value)} required /></Row>
          <Row label="اسم الجد"><input className="inp" value={f.grandfatherName} onChange={(ev) => set('grandfatherName', ev.target.value)} /></Row>
          <Row label="اسم العائلة *"><input className="inp" value={f.familyName} onChange={(ev) => set('familyName', ev.target.value)} required /></Row>
          <Row label="تاريخ الميلاد"><input className="inp" type="date" value={f.birthDate} onChange={(ev) => set('birthDate', ev.target.value)} /></Row>
          <Row label="مكان الميلاد"><input className="inp" value={f.birthPlace} onChange={(ev) => set('birthPlace', ev.target.value)} /></Row>
          <Row label="الحالة الاجتماعية"><select className="inp" value={f.maritalStatus} onChange={(ev) => set('maritalStatus', ev.target.value)}><option value="">—</option>{MARITAL.map((m) => <option key={m}>{m}</option>)}</select></Row>
          <Row label="الحالة"><select className="inp" value={f.lifeStatus} onChange={(ev) => set('lifeStatus', ev.target.value)}>{['حي', 'متوفى', 'مفقود', 'معتقل'].map((m) => <option key={m}>{m}</option>)}</select></Row>
          <Row label="رقم هوية الأب"><input className="inp mono" inputMode="numeric" value={f.fatherId} onChange={(ev) => set('fatherId', ev.target.value)} /></Row>
          <Row label="رقم هوية الأم"><input className="inp mono" inputMode="numeric" value={f.motherId} onChange={(ev) => set('motherId', ev.target.value)} /></Row>
          <Row label="رقم هوية الزوج/ة"><input className="inp mono" inputMode="numeric" value={f.spouseId} onChange={(ev) => set('spouseId', ev.target.value)} /></Row>
        </div>
        {e && <div className="err-line">{e.message}{e.message.includes('خانة التحقق') && <button type="button" className="lnk" onClick={() => save.mutate(true)}> احفظه رغم ذلك</button>}</div>}
        <div className="modal-f"><button type="button" className="btn" onClick={close}>إلغاء</button><button className="btn pri" disabled={save.isPending}>{save.isPending ? 'جارٍ الحفظ…' : 'حفظ'}</button></div>
      </form>
    </div>
  );
}
