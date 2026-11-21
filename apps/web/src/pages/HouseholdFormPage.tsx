import { CHRONIC, DISABILITIES, ORIGINS, RELATIONS, vulnerability } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, Check, HeartPulse, MapPin, Plus, Save, Trash2, UserRound, Users } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router';
import { Gauge } from '../components/charts';
import { BaseMap, FitTo, ringOf, TentPicker } from '../components/maps';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { ApiError, get, post } from '../lib/api';

type Camp = { id: number; name: string; latitude: number; longitude: number; boundary: GeoJSON.Polygon };
type Member = { id?: number; name: string; sex: 'M' | 'F' | ''; birthYear: string; relation: string; disability: string; chronic: string; pregnant: boolean; orphan: boolean };
type Form = { campId: string; headName: string; headNationalId: string; phone: string; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: string; shelterUnit: string; members: Member[] };
const blankMember = (relation = ''): Member => ({ name: '', sex: '', birthYear: '', relation, disability: '', chronic: '', pregnant: false, orphan: false });
const YEAR = new Date().getFullYear();

/** Register a new household or edit one: the head's details, the tent on the map, and every member. */
export function HouseholdFormPage() {
  const { id } = useParams();
  const editing = !!id;
  const nav = useNavigate();
  const qc = useQueryClient();
  const opts = useQuery({ queryKey: ['household-form-options'], queryFn: () => get<{ camps: Camp[] }>('/households/form-options') });
  const existing = useQuery({ queryKey: ['household', id], queryFn: () => get<{ household: { campId?: number; camp: { id: number }; headName: string; nationalId: string; phone: string; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: string; shelterUnit: string; latitude: number; longitude: number }; members: (Omit<Member, 'birthYear' | 'disability' | 'chronic'> & { birthYear: number; disability: string | null; chronic: string | null })[] }>(`/households/${id}`), enabled: editing });
  const [form, setForm] = useState<Form | null>(editing ? null : { campId: '', headName: '', headNationalId: '', phone: '', femaleHeaded: false, noIncome: true, origin: '', displacedOn: '', shelterUnit: '', members: [blankMember('رب الأسرة')] });
  const [tent, setTent] = useState<[number, number] | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  if (editing && !form && existing.data) {
    const h = existing.data.household;
    setForm({ campId: String(h.camp.id), headName: h.headName, headNationalId: h.nationalId, phone: h.phone, femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, origin: h.origin, displacedOn: h.displacedOn.slice(0, 10), shelterUnit: h.shelterUnit,
      members: existing.data.members.map((m) => ({ ...m, sex: m.sex as 'M' | 'F', birthYear: String(m.birthYear), disability: m.disability ?? '', chronic: m.chronic ?? '' })) });
    setTent([h.latitude, h.longitude]);
  }

  const save = useMutation({
    mutationFn: (body: unknown) => (editing ? fetch(`/api/v1/households/${id}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new ApiError(r.status, d.error, d.fields); return d; }) : post<{ household: { id: number; code: string } }>('/households', body)),
    onSuccess: (d: { household: { id: number } }) => { void qc.invalidateQueries(); nav(`/households/${d.household.id}`); },
    onError: (e) => setFieldErrors((e as ApiError).fields ?? {}),
  });

  const camp = opts.data?.camps.find((c) => String(c.id) === form?.campId);
  const preview = useMemo(() => form ? vulnerability({ femaleHeaded: form.femaleHeaded, noIncome: form.noIncome, daysSinceAid: null, members: form.members.filter((m) => m.birthYear).map((m) => ({ age: YEAR - Number(m.birthYear), disability: m.disability || null, chronic: m.chronic || null, pregnant: m.pregnant, orphan: m.orphan })) }) : null, [form]);
  if (opts.isError) return <ErrorBox error={opts.error} />;
  if (!form || !opts.data) return <Skeleton h={500} />;

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  const setMember = (i: number, patch: Partial<Member>) => {
    const members = form.members.map((m, j) => (j === i ? { ...m, ...patch } : m));
    const head = members.find((m) => m.relation === 'رب الأسرة');
    setForm({ ...form, members, ...(head && i === members.indexOf(head) ? { headName: head.name || form.headName, femaleHeaded: head.sex === 'F' } : {}) });
  };
  const err = (k: string) => fieldErrors[k] && <small style={{ color: 'var(--rose)' }}>{fieldErrors[k]}</small>;
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    const head = form.members.find((m) => m.relation === 'رب الأسرة');
    save.mutate({ ...form, headName: head?.name || form.headName, campId: Number(form.campId), latitude: tent?.[0], longitude: tent?.[1], members: form.members.map((m) => ({ ...m, birthYear: Number(m.birthYear), disability: m.disability || null, chronic: m.chronic || null })) });
  };

  return (
    <form onSubmit={submit} style={{ display: 'contents' }}>
      <Hero title={editing ? 'تعديل بيانات الأسرة' : 'تسجيل أسرة جديدة'} sub="بيانات رب الأسرة، ومكان الخيمة في المخيم، وكل أفراد الأسرة. يُحسب مؤشر الهشاشة تلقائيًا وأنت تكتب."
        crumbs={[{ to: '/households', label: 'الأسر' }, { label: editing ? 'تعديل' : 'تسجيل أسرة' }]}
        actions={<><Link className="hbtn" to={editing ? `/households/${id}` : '/households'}>إلغاء</Link><button type="submit" className="hbtn pri" disabled={save.isPending}><Save size={17} />{save.isPending ? 'جارٍ الحفظ…' : editing ? 'حفظ التعديلات' : 'تسجيل الأسرة'}</button></>} />

      {save.isError && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 14, padding: '12px 16px' }}>{save.error.message}</div>}

      <div className="grid g-21">
        <Card title="رب الأسرة وبيانات السكن" Icon={UserRound} tone="sky">
          <div className="fgrid">
            <F label="المخيم *">{<select className="inp" value={form.campId} onChange={(e) => { set('campId', e.target.value); setTent(null); }} required><option value="">اختر المخيم</option>{opts.data.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}{err('campId')}</F>
            <F label="رقم هوية رب الأسرة *"><input className="inp mono" inputMode="numeric" maxLength={9} value={form.headNationalId} onChange={(e) => set('headNationalId', e.target.value.replace(/\D/g, ''))} required />{err('headNationalId')}</F>
            <F label="رقم الجوال *"><input className="inp mono" inputMode="tel" placeholder="0599123456" value={form.phone} onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))} required />{err('phone')}</F>
            <F label="رقم الخيمة أو الغرفة *"><input className="inp" placeholder="خيمة أ-12" value={form.shelterUnit} onChange={(e) => set('shelterUnit', e.target.value)} required />{err('shelterUnit')}</F>
            <F label="السكن الأصلي *"><select className="inp" value={form.origin} onChange={(e) => set('origin', e.target.value)} required><option value="">اختر</option>{ORIGINS.map((o) => <option key={o}>{o}</option>)}</select>{err('origin')}</F>
            <F label="تاريخ النزوح *"><input className="inp" type="date" value={form.displacedOn} max={new Date().toISOString().slice(0, 10)} onChange={(e) => set('displacedOn', e.target.value)} required />{err('displacedOn')}</F>
          </div>
          <div className="chips" style={{ marginTop: 14 }}>
            <Toggle on={form.noIncome} onClick={() => set('noIncome', !form.noIncome)}>بلا مصدر دخل</Toggle>
            <Toggle on={form.femaleHeaded} onClick={() => set('femaleHeaded', !form.femaleHeaded)}>أسرة تعيلها امرأة</Toggle>
          </div>
        </Card>
        <Card title="مؤشر الهشاشة المتوقع" hint="يتحدث مع كل تعديل" Icon={HeartPulse} tone="rose">
          {preview && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}><Gauge score={preview.score} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>{preview.parts.map((p) => <Pill key={p.label} tone="rose">{p.label} +{p.points}</Pill>)}</div></div>}
        </Card>
      </div>

      <Card title="مكان الخيمة" hint={camp ? 'اضغط على الخريطة داخل حدود المخيم، أو اسحب الدبوس. إن تركته يُختار مكان داخل المخيم تلقائيًا.' : 'اختر المخيم أولًا'} Icon={MapPin} tone="teal" right={tent ? <Pill tone="pri"><Check size={13} />حُدّد المكان</Pill> : undefined}>
        {camp ? (
          <BaseMap height={340} center={[camp.latitude, camp.longitude]} zoom={17}>
            <TentPicker boundary={camp.boundary} value={tent} onChange={setTent} />
            <FitTo bounds={ringOf(camp.boundary)} padding={20} />
          </BaseMap>
        ) : <div className="empty">اختر المخيم لتظهر خريطته.</div>}
      </Card>

      <Card title={`أفراد الأسرة (${form.members.length})`} hint="ابدأ برب الأسرة. سنة الميلاد تكفي لحساب العمر." Icon={Users} tone="violet"
        right={<button type="button" className="btn" onClick={() => set('members', [...form.members, blankMember()])}><Plus size={15} />إضافة فرد</button>}>
        {err('members')}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {form.members.map((m, i) => (
            <div key={i} className="member-row">
              <F label={`الاسم الرباعي${m.relation === 'رب الأسرة' ? ' (رب الأسرة)' : ''} *`}><input className="inp" value={m.name} onChange={(e) => setMember(i, { name: e.target.value })} required />{err(`members.${i}.name`)}</F>
              <F label="صلة القرابة *"><select className="inp" value={m.relation} onChange={(e) => setMember(i, { relation: e.target.value })} required><option value="">اختر</option>{RELATIONS.map((r) => <option key={r}>{r}</option>)}</select></F>
              <F label="الجنس *"><select className="inp" value={m.sex} onChange={(e) => setMember(i, { sex: e.target.value as 'M' | 'F', pregnant: e.target.value === 'M' ? false : m.pregnant })} required><option value="">اختر</option><option value="M">ذكر</option><option value="F">أنثى</option></select></F>
              <F label="سنة الميلاد *"><input className="inp num" inputMode="numeric" maxLength={4} value={m.birthYear} onChange={(e) => setMember(i, { birthYear: e.target.value.replace(/\D/g, '') })} required />{m.birthYear.length === 4 && <small className="muted">{YEAR - Number(m.birthYear)} سنة</small>}{err(`members.${i}.birthYear`)}</F>
              <F label="إعاقة"><select className="inp" value={m.disability} onChange={(e) => setMember(i, { disability: e.target.value })}><option value="">لا يوجد</option>{DISABILITIES.map((d) => <option key={d}>{d}</option>)}</select></F>
              <F label="مرض مزمن"><select className="inp" value={m.chronic} onChange={(e) => setMember(i, { chronic: e.target.value })}><option value="">لا يوجد</option>{CHRONIC.map((d) => <option key={d}>{d}</option>)}</select></F>
              <div className="chips" style={{ alignSelf: 'end', paddingBottom: 4 }}>
                {m.sex === 'F' && <Toggle on={m.pregnant} onClick={() => setMember(i, { pregnant: !m.pregnant })}><Baby size={13} />حامل</Toggle>}
                {Number(m.birthYear) > YEAR - 18 && <Toggle on={m.orphan} onClick={() => setMember(i, { orphan: !m.orphan })}>يتيم</Toggle>}
                {form.members.length > 1 && <button type="button" className="ib" style={{ width: 36, height: 36, color: 'var(--rose)' }} onClick={() => set('members', form.members.filter((_, j) => j !== i))} aria-label={`حذف ${m.name || 'الفرد'}`}><Trash2 size={16} /></button>}
              </div>
            </div>
          ))}
        </div>
      </Card>
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        <Link className="btn" to={editing ? `/households/${id}` : '/households'}>إلغاء</Link>
        <button type="submit" className="btn pri" disabled={save.isPending} style={{ height: 44, padding: '0 22px' }}><Save size={16} />{save.isPending ? 'جارٍ الحفظ…' : editing ? 'حفظ التعديلات' : 'تسجيل الأسرة'}</button>
      </div>
    </form>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, fontWeight: 600, minWidth: 0 }}>{label}{children}</label>;
}
function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`chipbtn${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>{on && <Check size={13} />}{children}</button>;
}
