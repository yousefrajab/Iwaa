import { OUTSIDE_ROLES, nameKey, registrationIssues, ageOf, CHRONIC, deriveFamily, DISABILITIES, INJURIES, LIFE, lifeLabel, MARITAL, maritalLabel, MULTI_SEP, ORIGINS, RELATIONS, splitMulti, vulnerability } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, BadgeCheck, Check, CheckCircle2, CircleAlert, ClipboardCheck, Fingerprint, MapPinOff, Tent, TriangleAlert, HeartPulse, MapPin, Plus, Save, Sparkles, Trash2, UserRound, Users } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router';
import { Gauge } from '../components/charts';
import { BaseMap, FitTo, ringOf, TentPicker } from '../components/maps';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { ApiError, get, post } from '../lib/api';
import { flash } from '../lib/live';
import { enqueueFamily, getQueued, isNetworkError, removeFamily } from '../lib/offlineFamilies';
import type { Family } from './CivilPage';

type Camp = { id: number; name: string; latitude: number; longitude: number; boundary: GeoJSON.Polygon; sections?: { id: number; name: string; color: string }[] };
type Member = { id?: number; name: string; sex: 'M' | 'F' | ''; birthDate: string; birthYear: string; lifeStatus: string; relation: string; nationalId: string; maritalStatus: string; injury: string; disability: string; chronic: string; pregnant: boolean; orphan: boolean };
type Form = { campId: string; sectionId: string; headName: string; headNationalId: string; phone: string; altPhone: string; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: string; shelterUnit: string; residesInCamp: boolean; outsideRole: string; outsideNote: string; members: Member[] };
type Loaded = {
  household: { camp: { id: number }; headName: string; nationalId: string; phone: string; altPhone: string | null; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: string | null; shelterUnit: string | null; latitude: number; longitude: number; residesInCamp: boolean; outsideRole: string | null; outsideNote: string | null; polygamous?: boolean; husbandName?: string | null; husbandNationalId?: string | null };
  members: { id: number; name: string; sex: string; birthYear: number; birthDate: string | null; lifeStatus: string; relation: string; nationalId: string | null; maritalStatus: string | null; injury: string | null; disability: string | null; chronic: string | null; pregnant: boolean; orphan: boolean }[];
};
const blankMember = (relation = ''): Member => ({ name: '', sex: '', birthDate: '', birthYear: '', lifeStatus: 'حي', relation, nationalId: '', maritalStatus: relation === 'رب الأسرة' ? 'متزوج' : '', injury: '', disability: '', chronic: '', pregnant: false, orphan: false });
const TODAY = new Date().toISOString().slice(0, 10);
/** The year a member was born, from the full date when given, otherwise from the year box. */
const yearOfMember = (m: Member) => (m.birthDate ? Number(m.birthDate.slice(0, 4)) : Number(m.birthYear) || 0);
const toShared = (m: Member) => ({ ...m, birthYear: yearOfMember(m), birthDate: m.birthDate || null, lifeStatus: m.lifeStatus || 'حي', nationalId: m.nationalId || null });

/**
 * The relation filled in when data entry leaves it empty: the second adult of the opposite sex to the
 * head is the spouse, everyone else a son or daughter (as the field systems infer it).
 */
function autoRelation(members: Member[], m: Member, i: number) {
  const head = members.find((x) => x.relation === 'رب الأسرة');
  const age = yearOfMember(m) ? ageOf(toShared(m)) : null;
  const hasSpouse = members.some((x, j) => j !== i && (x.relation === 'زوج' || x.relation === 'زوجة'));
  if (i === 1 && !hasSpouse && head?.sex && m.sex && m.sex !== head.sex && (age === null || age >= 16)) return m.sex === 'M' ? 'زوج' : 'زوجة';
  return m.sex === 'F' ? 'ابنة' : m.sex === 'M' ? 'ابن' : '';
}

/** Register a new household or edit one: the head's details, the tent on the map, and every member. */
/** The form restarts from scratch whenever the address changes (e.g. straight on to the next wife's form). */
export function HouseholdFormPage() {
  const loc = useLocation();
  return <HouseholdFormInner key={loc.key} />;
}

function HouseholdFormInner() {
  const { id } = useParams();
  const editing = !!id;
  const [params] = useSearchParams();
  const nav = useNavigate();
  const qc = useQueryClient();
  // The camp list (and its map) is kept on the device, so the form still opens with no network.
  const opts = useQuery({
    queryKey: ['household-form-options'],
    queryFn: async () => {
      try { const r = await get<{ camps: Camp[] }>('/households/form-options'); try { localStorage.setItem('iwaa-form-options', JSON.stringify(r)); } catch { /* full */ } return r; }
      catch (e) { if (isNetworkError(e)) { try { const c = localStorage.getItem('iwaa-form-options'); if (c) return JSON.parse(c) as { camps: Camp[] }; } catch { /* none */ } } throw e; }
    },
  });
  const existing = useQuery({ queryKey: ['household', id], queryFn: () => get<Loaded>(`/households/${id}`), enabled: editing });
  // Reopening a family kept on the device (to correct it): the form comes back exactly as it was.
  const draftId = params.get('draft');
  const draft = draftId ? (getQueued(draftId)?.snapshot as { form: Form; tent: [number, number] | null; kind: 'normal' | 'husband' | 'wife'; husband: { name: string; id: string }; another: boolean } | undefined) : undefined;
  const [form, setForm] = useState<Form | null>(editing ? null : draft?.form ?? { campId: '', sectionId: '', headName: '', headNationalId: params.get('nid')?.replace(/\D/g, '').slice(0, 9) ?? '', phone: '', altPhone: '', femaleHeaded: false, noIncome: true, origin: '', displacedOn: '', shelterUnit: '', residesInCamp: true, outsideRole: '', outsideNote: '', members: [blankMember('رب الأسرة')] });
  const [tent, setTent] = useState<[number, number] | null>(draft?.tent ?? null);
  // Polygamy: a normal family, the husband's household (he is its head), or a wife's household (she is the head; he is only named).
  const [kind, setKind] = useState<'normal' | 'husband' | 'wife'>(draft?.kind ?? (params.get('husbandId') ? 'wife' : 'normal'));
  const [husband, setHusband] = useState(draft?.husband ?? { name: params.get('husbandName') ?? '', id: params.get('husbandId') ?? '' });
  const [another, setAnother] = useState(draft?.another ?? true);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [sizeText, setSizeText] = useState<string | null>(null);
  const [openHealth, setOpenHealth] = useState<Set<number>>(new Set());

  if (editing && !form && existing.data) {
    const h = existing.data.household;
    setForm({ campId: String(h.camp.id), sectionId: String((h as { sectionId?: number | null }).sectionId ?? ''), headName: h.headName, headNationalId: h.nationalId, phone: h.phone, altPhone: h.altPhone ?? '', femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, origin: h.origin, displacedOn: h.displacedOn?.slice(0, 10) ?? '', shelterUnit: h.shelterUnit ?? '', residesInCamp: h.residesInCamp ?? true, outsideRole: h.outsideRole ?? '', outsideNote: h.outsideNote ?? '',
      members: existing.data.members.map((m) => ({ id: m.id, name: m.name, sex: m.sex as 'M' | 'F', birthDate: m.birthDate?.slice(0, 10) ?? '', birthYear: String(m.birthYear), lifeStatus: m.lifeStatus, relation: m.relation, nationalId: m.nationalId ?? '', maritalStatus: m.maritalStatus ?? '', injury: m.injury ?? '', disability: m.disability ?? '', chronic: m.chronic ?? '', pregnant: m.pregnant, orphan: m.orphan })) });
    setTent([h.latitude, h.longitude]);
    setKind(h.husbandNationalId ? 'wife' : h.polygamous && existing.data.members.some((m) => m.relation === 'رب الأسرة' && m.sex === 'M') ? 'husband' : 'normal');
    setHusband({ name: h.husbandName ?? '', id: h.husbandNationalId ?? '' });
  }

  // The civil registry knows the head of family by their ID: offer to fill in the whole family.
  const nid = form?.headNationalId ?? '';
  const civil = useQuery({ queryKey: ['civil', 'lookup', nid], queryFn: () => get<Family>(`/civil/lookup/${nid}`), enabled: !editing && /^\d{9}$/.test(nid), retry: false, staleTime: 300_000 });
  const [filledFrom, setFilledFrom] = useState<string | null>(null);
  const [skip, setSkip] = useState<Set<string>>(new Set());

  const save = useMutation({
    mutationFn: async (body: unknown) => {
      if (editing) return fetch(`/api/v1/households/${id}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new ApiError(r.status, d.error, d.fields); return d; });
      // A new family that cannot be sent (no network) waits on the device and is sent by itself later.
      try { return await post<{ household: { id: number; code: string } }>('/households', body); }
      catch (e) {
        if (!isNetworkError(e)) throw e;
        const qid = enqueueFamily(body, { form, tent, kind, husband, another }, String((body as { headName?: string }).headName ?? ''), opts.data?.camps.find((c) => String(c.id) === form?.campId)?.name ?? '');
        return { queued: qid } as { queued: string };
      }
    },
    onSuccess: (d: { household?: { id: number; headName?: string }; queued?: string; created?: boolean; was?: string | null; missing?: number; husbandMoved?: { husband: string; from: { headName: string }; to: { headName: string } } | null }) => {
      if (draftId) removeFamily(draftId);
      if (d.queued || !d.household) { flash('warn', 'حُفظت الأسرة على الجهاز', 'لا يوجد اتصال الآن: ستُرسل تلقائيًا عند عودته، وتجدها في «أسر محفوظة على الجهاز».'); nav('/offline'); return; }
      const name = d.household.headName ?? '';
      const link = `/households/${d.household.id}`;
      if (d.created) flash('ok', `تمت إضافة أسرة ${name}`, 'بانتظار اعتماد عضو رقابة المخيم.', link);
      else if (d.was === 'VERIFIED' || d.was === 'REJECTED') flash('ok', `تم تعديل أسرة ${name}`, `كانت ${d.was === 'VERIFIED' ? 'معتمدة' : 'مرفوضة'}، وعادت بانتظار اعتماد عضو الرقابة من جديد.`, link);
      else flash('ok', `تم حفظ تعديلات أسرة ${name}`, 'ما زالت بانتظار اعتماد عضو الرقابة.', link);
      if (d.husbandMoved) setTimeout(() => flash('ok', 'نُقل الزوج تلقائيًا', `سُجّل «${d.husbandMoved!.husband}» فردًا في أسرة ${d.husbandMoved!.to.headName} (الأقل عددًا)، وصار مذكورًا فقط في أسرة ${d.husbandMoved!.from.headName}.`, link), 400);
      if (d.missing) setTimeout(() => flash('warn', `بيانات ناقصة (${d.missing})`, 'لا يمكن اعتماد الأسرة قبل استكمالها — افتحها واستكمل الناقص.', `${link}/edit?fix=1`), 700);
      void qc.invalidateQueries();
      // Polygamy: carry straight on to the next wife, with the husband already filled in.
      if (!editing && ((kind === 'husband' && another) || (kind === 'wife' && another))) {
        const hn = kind === 'husband' ? form!.headNationalId : husband.id;
        const nm = kind === 'husband' ? (form!.members.find((m) => m.relation === 'رب الأسرة')?.name || form!.headName) : husband.name;
        nav(`/households/new?husbandId=${hn}&husbandName=${encodeURIComponent(nm)}&from=${d.household.id}`); return;
      }
      nav(link);
    },
    onError: (e) => setFieldErrors((e as ApiError).fields ?? {}),
  });

  // What the server will conclude on its own: widows and orphans from who has died, and what is still missing.
  // Members without a birth date yet still count for widowhood (the head usually is one of them).
  const derived = useMemo(() => (form ? deriveFamily(form.members.map((m, i) => toShared({ ...m, relation: m.relation || autoRelation(form.members, m, i) }))) : []), [form]);
  const onFile = useMemo(() => new Set(existing.data ? [existing.data.household.nationalId, ...existing.data.members.map((m) => m.nationalId).filter((x): x is string => !!x)] : []), [existing.data]);
  // The husband of a wife's household: is he already registered (as a head or a member)? Then the two link automatically.
  const hid = kind === 'wife' && /^\d{9}$/.test(husband.id) ? husband.id : '';
  const hLookup = useQuery({ queryKey: ['husband-lookup', hid], queryFn: () => get<{ households: { id: number; code: string; headName: string; camp: string; size: number; isWife?: boolean }[] }>(`/households?q=${hid}`), enabled: !!hid });
  const husbandHit = hLookup.data?.households.find((x) => !x.isWife && x.id !== Number(id)) ?? null;
  const husbandKnown = !!husbandHit;
  // A brand-new wife's household starts from the camp and origin of the husband's household.
  const from = params.get('from');
  const base = useQuery({ queryKey: ['household', from], queryFn: () => get<Loaded>(`/households/${from}`), enabled: !!from && !editing });
  const prefilled = useRef(false);
  useEffect(() => {
    if (prefilled.current || !base.data || !form) return;
    prefilled.current = true;
    const b = base.data.household;
    setForm({ ...form, campId: String(b.camp.id), origin: b.origin, displacedOn: b.displacedOn?.slice(0, 10) ?? '', residesInCamp: b.residesInCamp, outsideRole: b.outsideRole ?? '', outsideNote: b.outsideNote ?? '', members: form.members.map((m, i) => (i === 0 ? { ...m, sex: 'F', maritalStatus: 'متزوج' } : m)) });
  }, [base.data, form]);
  // Everything checked before sending to the camp's oversight member: errors block, warnings inform.
  // Names already on this family's file are not re-checked; every new name must be four-part.
  const oldNames = useMemo(() => new Set(existing.data ? existing.data.members.map((m) => nameKey(m.name)) : []), [existing.data]);
  const review = useMemo(() => (form ? registrationIssues({
    phone: form.phone, origin: form.origin, headNationalId: form.headNationalId, residesInCamp: form.residesInCamp, outsideRole: form.outsideRole,
    isWife: kind === 'wife', husbandName: kind === 'wife' ? husband.name : null, husbandNationalId: kind === 'wife' ? husband.id : null,
    members: form.members.map((m, i) => ({ ...toShared({ ...m, relation: m.relation || autoRelation(form.members, m, i) }), name: m.name })),
  }, husbandKnown ? new Set([...onFile, husband.id]) : onFile, oldNames) : { errors: [], warnings: [], items: [], warnItems: [] }), [form, onFile, kind, husband, husbandKnown, oldNames]);
  const [askRole, setAskRole] = useState(false);
  // Problems stay hidden until the user presses save (or arrives from a «complete the data» notification).
  const [tried, setTried] = useState(!!params.get('fix'));
  const fixed = useRef(false);
  const badMembers = useMemo(() => !tried ? new Set<number>() : new Set(review.items.map((i) => i.member).filter((x): x is number => x !== null)), [review, tried]);
  useEffect(() => {
    if (!editing || !form || fixed.current || !params.get('fix') || !review.items.length) return;
    fixed.current = true;
    window.setTimeout(() => { const m = review.items.find((i) => i.member !== null)?.member ?? null; const el = document.getElementById(m === null ? 'review' : `member-${m}`); el?.scrollIntoView({ behavior: 'smooth', block: 'center' }); if (m !== null) { el?.classList.add('flash'); window.setTimeout(() => el?.classList.remove('flash'), 2400); } }, 500);
  });
  const goTo = (member: number | null) => {
    const el = document.getElementById(member === null ? 'review' : `member-${member}`);
    el?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    if (member !== null) { el?.classList.add('flash'); window.setTimeout(() => el?.classList.remove('flash'), 1800); }
  };
  const preview = useMemo(() => (form ? vulnerability({ femaleHeaded: form.femaleHeaded, noIncome: form.noIncome, daysSinceAid: null, members: derived.filter((m) => m.birthYear).map((m) => ({ ...m, age: ageOf(m) })) }) : null), [form, derived]);
  const camp = opts.data?.camps.find((c) => String(c.id) === form?.campId);
  const sections = camp?.sections ?? [];
  if (opts.isError) return <ErrorBox error={opts.error} />;
  if (!form || !opts.data) return <Skeleton h={500} />;

  // A data-entry account works in one camp: its camp is filled in (and its map shown) straight away.
  if (!form.campId && opts.data.camps.length === 1) setForm({ ...form, campId: String(opts.data.camps[0]!.id) });

  const set = <K extends keyof Form>(k: K, v: Form[K]) => setForm({ ...form, [k]: v });
  /** Opens or closes member rows to match the family size; rows that already have a name are kept. */
  const resize = (n: number) => {
    const target = Math.max(1, Math.min(30, n || 1));
    let members = [...form.members];
    while (members.length < target) members.push(blankMember(members.length === 1 && form.members[0]?.sex === 'M' ? 'زوجة' : members.length === 1 && form.members[0]?.sex === 'F' ? 'زوج' : ''));
    while (members.length > target && !members[members.length - 1]!.name.trim() && members[members.length - 1]!.relation !== 'رب الأسرة') members = members.slice(0, -1);
    setForm({ ...form, members });
  };
  const setMember = (i: number, patch: Partial<Member>) => {
    const members = form.members.map((m, j) => (j === i ? { ...m, ...patch } : m));
    const head = members.find((m) => m.relation === 'رب الأسرة');
    setForm({ ...form, members, ...(head && i === members.indexOf(head) ? { headName: head.name || form.headName, femaleHeaded: head.sex === 'F' } : {}) });
  };
  /** Replaces the members with the head and the chosen relatives from the civil registry. */
  const fillFromCivil = (fam: Family) => {
    const c = fam.citizen;
    const keep = (nidOf: string) => form.members.find((m) => m.nationalId === nidOf || (m.relation === 'رب الأسرة' && nidOf === c.nationalId));
    const asMember = (p: Family['citizen'], relation: string): Member => {
      const old = keep(p.nationalId);
      return { ...blankMember(relation), ...(old ?? {}), name: p.name, sex: p.sex, birthDate: p.birthDate ?? '', birthYear: p.birthDate?.slice(0, 4) ?? '', lifeStatus: p.lifeStatus, relation, nationalId: relation === 'رب الأسرة' ? '' : p.nationalId, maritalStatus: p.maritalStatus ?? '' };
    };
    const rest = fam.family.filter((f) => !skip.has(f.nationalId) && ['زوجة', 'زوج', 'ابن', 'ابنة', 'أم رب الأسرة'].includes(f.relation) && !(f.registered && f.relation !== 'زوج' && f.relation !== 'زوجة' && f.living))
      .map((f) => asMember({ ...f, registered: null }, f.relation));
    setForm({ ...form, headName: c.name, femaleHeaded: c.sex === 'F', members: [asMember(c, 'رب الأسرة'), ...rest] });
    setFilledFrom(c.nationalId);
  };
  /** A member's ID typed in full: fill their name, sex and birth date from the registry. */
  const memberId = (i: number, v: string) => {
    setMember(i, { nationalId: v });
    if (v.length !== 9 || form.members[i]?.name.trim()) return;
    void get<Family>(`/civil/lookup/${v}`).then((f) => setForm((cur) => cur && { ...cur, members: cur.members.map((m, j) => (j === i && m.nationalId === v ? { ...m, name: f.citizen.name, sex: f.citizen.sex, birthDate: f.citizen.birthDate ?? '', birthYear: f.citizen.birthDate?.slice(0, 4) ?? '', lifeStatus: f.citizen.lifeStatus, maritalStatus: f.citizen.maritalStatus ?? m.maritalStatus } : m)) })).catch(() => {});
  };
  const relationFor = (m: Member, i: number) => autoRelation(form.members, m, i);
  const err = (k: string) => fieldErrors[k] && <small style={{ color: 'var(--rose)' }}>{fieldErrors[k]}</small>;
  const auto = (_m: Member, i: number) => derived[i];
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setFieldErrors({});
    setTried(true);
    if (sections.length && !editing && !form.sectionId) { setFieldErrors({ sectionId: 'اختر القاطع' }); document.getElementById('section-pick')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (!form.campId) { setFieldErrors({ campId: 'اختر المخيم' }); document.getElementById('camp-pick')?.scrollIntoView({ behavior: 'smooth', block: 'center' }); return; }
    if (review.errors.length) { window.setTimeout(() => document.getElementById('review')?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 50); return; }
    const head = form.members.find((m) => m.relation === 'رب الأسرة');
    save.mutate({
      ...form, sectionId: form.sectionId ? Number(form.sectionId) : null, husbandName: kind === 'wife' ? husband.name.trim() : null, husbandNationalId: kind === 'wife' ? husband.id : null, headName: head?.name || form.headName, campId: Number(form.campId), altPhone: form.altPhone || null, latitude: tent?.[0], longitude: tent?.[1],
      members: form.members.map((m, i) => ({ ...m, relation: m.relation || relationFor(m, i), birthYear: yearOfMember(m), birthDate: m.birthDate || null, nationalId: m.relation === 'رب الأسرة' ? form.headNationalId : m.nationalId || null, maritalStatus: (kind === 'husband' || kind === 'wife') && m.relation === 'رب الأسرة' ? 'متعدد الزوجات' : m.maritalStatus || null, injury: m.injury || null, disability: m.disability || null, chronic: m.chronic || null })),
    });
  };

  return (
    <form onSubmit={submit} noValidate style={{ display: 'contents' }}>
      <Hero title={editing ? 'تعديل بيانات الأسرة' : 'تسجيل أسرة جديدة'} sub="بيانات رب الأسرة، ومكان الخيمة في المخيم، وكل أفراد الأسرة. الأرامل والأيتام ومؤشر الهشاشة تُحسب تلقائيًا وأنت تكتب."
        crumbs={[{ to: '/households', label: 'الأسر' }, { label: editing ? 'تعديل' : 'تسجيل أسرة' }]}
        actions={<><Link className="hbtn" to={editing ? `/households/${id}` : '/households'}>إلغاء</Link><button type="submit" className="hbtn pri" disabled={save.isPending}><Save size={17} />{save.isPending ? 'جارٍ الحفظ…' : tried && review.errors.length ? `صحّح ${review.errors.length} ${review.errors.length === 1 ? 'ملاحظة' : 'ملاحظات'} ثم أعد الحفظ` : editing ? 'حفظ وإرسال للاعتماد' : 'تسجيل وإرسال للاعتماد'}</button></>} />

      {save.isError && <div role="alert" style={{ background: 'var(--rose-soft)', color: 'var(--rose)', borderRadius: 14, padding: '12px 16px' }}>{save.error.message}</div>}

      <div className="grid g-21">
        <Card title="رب الأسرة وبيانات السكن" Icon={UserRound} tone="sky">
          <div className="fgrid">
            {opts.data.camps.length > 1 && <F label="المخيم *">{<select id="camp-pick" className="inp" value={form.campId} onChange={(e) => { setForm({ ...form, campId: e.target.value, sectionId: '' }); setTent(null); }} required><option value="">اختر المخيم</option>{opts.data.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}{err('campId')}</F>}
            {sections.length > 0 && <F label={`القاطع${editing ? '' : ' *'}`}><select id="section-pick" className="inp" value={form.sectionId} onChange={(e) => set('sectionId', e.target.value)} required={!editing}><option value="">اختر القاطع</option>{sections.map((x) => <option key={x.id} value={x.id}>القاطع {x.name}</option>)}</select>{err('sectionId')}</F>}
            <F label="رقم هوية رب الأسرة *"><input className="inp mono" inputMode="numeric" maxLength={9} value={form.headNationalId} onChange={(e) => set('headNationalId', e.target.value.replace(/\D/g, ''))} required />{err('headNationalId')}</F>
            <F label="الجوال الأساسي *"><input className="inp mono" inputMode="tel" placeholder="0599123456" maxLength={10} value={form.phone} onChange={(e) => set('phone', e.target.value.replace(/\D/g, ''))} required />{err('phone')}</F>
            <F label="جوال بديل"><input className="inp mono" inputMode="tel" placeholder="اختياري" maxLength={10} value={form.altPhone} onChange={(e) => set('altPhone', e.target.value.replace(/\D/g, ''))} />{err('altPhone')}</F>
            <F label="السكن الأصلي *"><select className="inp" value={form.origin} onChange={(e) => set('origin', e.target.value)} required><option value="">اختر</option>{ORIGINS.map((o) => <option key={o}>{o}</option>)}</select>{err('origin')}</F>
            <F label="عدد أفراد الأسرة *">
              <div className="size-stepper">
                <button type="button" className="ib" onClick={() => resize(form.members.length - 1)} aria-label="إنقاص عدد الأفراد" disabled={form.members.length <= 1}>−</button>
                <input className="inp num" inputMode="numeric" value={sizeText ?? String(form.members.length)} onChange={(e) => { const v = e.target.value.replace(/\D/g, ''); setSizeText(v); if (v) resize(Number(v)); }} onBlur={() => setSizeText(null)} aria-label="عدد أفراد الأسرة" />
                <button type="button" className="ib" onClick={() => resize(form.members.length + 1)} aria-label="زيادة عدد الأفراد" disabled={form.members.length >= 30}>+</button>
              </div>
              <small className="muted">تُفتح خانة لكل فرد تلقائيًا (مع رب الأسرة)</small>
            </F>
          </div>
          {!editing && civil.data && <CivilFound fam={civil.data} filled={filledFrom === civil.data.citizen.nationalId} skip={skip} toggle={(x) => { const n = new Set(skip); if (n.has(x)) n.delete(x); else n.add(x); setSkip(n); }} fill={() => fillFromCivil(civil.data)} />}
          {!editing && civil.isError && (civil.error as ApiError).status === 404 && <div className="civil-found warn" style={{ marginTop: 12 }}><div className="cf-h"><Fingerprint size={16} /> الرقم غير موجود في السجل المدني — أكمل البيانات يدويًا، وسيُضاف إلى السجل عند الحفظ.</div></div>}
          <div className="chips" style={{ marginTop: 14 }}>
            <Toggle on={form.noIncome} onClick={() => set('noIncome', !form.noIncome)}>بلا مصدر دخل</Toggle>
            <Toggle on={form.femaleHeaded} onClick={() => set('femaleHeaded', !form.femaleHeaded)}>أسرة تعيلها امرأة</Toggle>
          </div>
          <div className="residence">
            <span className="lbl">مكان إقامة الأسرة</span>
            <div className="seg big">
              <button type="button" className={form.residesInCamp ? 'on in' : ''} onClick={() => setForm({ ...form, residesInCamp: true, outsideRole: '', outsideNote: '' })}><Tent size={16} /> داخل المخيم (في خيمة)</button>
              <button type="button" className={!form.residesInCamp ? 'on out' : ''} onClick={() => { setForm({ ...form, residesInCamp: false }); setAskRole(true); }}><MapPinOff size={16} /> خارج المخيم</button>
            </div>
            {!form.residesInCamp && (
              <div className="outside-chip">
                <span><b>مسجّلة على المخيم وتقيم خارجه</b> · الدور: {form.outsideRole || <em>غير محدد</em>}{form.outsideNote ? ` · ${form.outsideNote}` : ''}</span>
                <button type="button" className="lnk" onClick={() => setAskRole(true)}>تغيير</button>
              </div>
            )}
          </div>
        </Card>
        <Card title="مؤشر الهشاشة المتوقع" hint="يتحدث مع كل تعديل" Icon={HeartPulse} tone="rose">
          {preview && <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}><Gauge score={preview.score} />
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, justifyContent: 'center' }}>{preview.parts.map((p) => <Pill key={p.label} tone="rose">{p.label} +{p.points}</Pill>)}</div></div>}
        </Card>
      </div>

      {kind !== 'wife' ? (
        <Card title="تعدد الزوجات" hint="اختر ما ينطبق على هذه الأسرة" Icon={Users} tone="violet">
          <PolyPick kind={kind} set={setKind} />
          {kind === 'husband' && (
            <div className="poly-note">
              <p>سجّل هنا الزوج مع <b>زوجته الأولى وأبنائها</b> فقط. بعد الحفظ يفتح لك مباشرة <b>نموذج الزوجة الثانية</b> (أسرة مستقلة بأبنائها) وتُربط بالزوج تلقائيًا. وعند البحث بهوية الزوج تظهر كل أسره.</p>
            </div>
          )}
        </Card>
      ) : (
        <Card title={`أسرة زوجة ضمن تعدد الزوجات${husband.name ? ` — زوجها: ${husband.name}` : ''}`} hint="الزوجة هي رب الأسرة وأبناؤها معها. لا تكتب الزوج ضمن الأفراد: يُذكر هنا فقط، ويُربط بزوجاته الأخريات برقم هويته" Icon={Users} tone="violet">
          <PolyPick kind={kind} set={setKind} />
          <div className="fgrid">
            <F label="اسم الزوج *"><input className="inp" value={husband.name} onChange={(e) => setHusband({ ...husband, name: e.target.value })} placeholder="الاسم الرباعي" /></F>
            <F label="رقم هوية الزوج *"><input className="inp mono" inputMode="numeric" maxLength={9} value={husband.id} onChange={(e) => setHusband({ ...husband, id: e.target.value.replace(/\D/g, '') })} /></F>
          </div>
          {hid && (hLookup.isLoading ? <small className="muted">جارٍ البحث عن الزوج…</small> : husbandHit
            ? <div className="poly-hit ok"><CheckCircle2 size={16} /> مربوطة بأسرة الزوج <b>{husbandHit.headName}</b> ({husbandHit.code} — {husbandHit.camp}).</div>
            : <div className="poly-hit"><CircleAlert size={16} /> الزوج غير مسجّل بعد؛ تُربط به تلقائيًا عند تسجيله فردًا في أسرة زوجته الأخرى.</div>)}
          {husbandHit && husbandHit.size - 1 > form.members.length && <div className="poly-hit"><CircleAlert size={16} /> القاعدة أن يُسجَّل الزوج فردًا في الأسرة الأقل عددًا. أسرة زوجته الأخرى ({husbandHit.size} أفراد بما فيهم الزوج) أكبر من هذه الأسرة ({form.members.length} أفراد)، لذلك سيُنقل الزوج تلقائيًا إلى هذه الأسرة عند الحفظ، ويبقى مذكورًا في الأخرى فقط.</div>}
          {!editing && <label className="poly-check" style={{ marginTop: 10 }}><input type="checkbox" checked={another} onChange={(e) => setAnother(e.target.checked)} /> للزوج زوجة أخرى: افتح لي نموذجها بعد الحفظ</label>}
        </Card>
      )}

      <Card title={`أفراد الأسرة (${form.members.length})`} hint="الخانات تُفتح حسب «عدد أفراد الأسرة» في الأعلى. سجّل الزوج أو الزوجة المتوفى أيضًا: يُحدَّد الأرمل والأيتام تلقائيًا." Icon={Users} tone="violet"
        right={<button type="button" className="btn" onClick={() => resize(form.members.length + 1)}><Plus size={15} />فرد إضافي</button>}>
        {err('members')}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {form.members.map((m, i) => {
            const a = auto(m, i);
            const healthCount = splitMulti(m.injury).length + splitMulti(m.disability).length + splitMulti(m.chronic).length;
            const healthOpen = openHealth.has(i) || healthCount > 0;
            const age = yearOfMember(m) ? ageOf(toShared(m)) : null;
            const widowed = a && a.maritalStatus === 'أرمل' && m.maritalStatus !== 'أرمل';
            const orphaned = a && a.orphan && !m.orphan;
            return (
              <div key={i} id={`member-${i}`} className={`member-row${m.lifeStatus === 'متوفى' ? ' dead' : ''}${badMembers.has(i) ? ' has-issue' : ''}`}>
                <F label={`الاسم الرباعي${m.relation === 'رب الأسرة' ? ' (رب الأسرة)' : ''} *`}><input className="inp" value={m.name} onChange={(e) => setMember(i, { name: e.target.value })} required />{err(`members.${i}.name`)}</F>
                <F label="صلة القرابة"><select className="inp" value={m.relation} onChange={(e) => setMember(i, { relation: e.target.value })}><option value="">تلقائي: {relationFor(m, i) || 'ابن/ابنة'}</option>{RELATIONS.map((r) => <option key={r}>{r}</option>)}</select></F>
                <F label="الجنس *"><select className="inp" value={m.sex} onChange={(e) => setMember(i, { sex: e.target.value as 'M' | 'F', pregnant: e.target.value === 'M' ? false : m.pregnant })} required><option value="">اختر</option><option value="M">ذكر</option><option value="F">أنثى</option></select></F>
                <F label="تاريخ الميلاد *">
                  <input className="inp" type="date" max={TODAY} value={m.birthDate} onChange={(e) => setMember(i, { birthDate: e.target.value })} required={!m.birthYear} />
                  {!m.birthDate && <input className="inp num" inputMode="numeric" maxLength={4} placeholder="أو سنة الميلاد فقط" value={m.birthYear} onChange={(e) => setMember(i, { birthYear: e.target.value.replace(/\D/g, '') })} style={{ height: 34, marginTop: 4 }} />}
                  {age !== null && <small className="muted">{age} سنة</small>}{err(`members.${i}.birthDate`)}{err(`members.${i}.birthYear`)}
                </F>
                <F label="الحالة الحياتية"><select className="inp" value={m.lifeStatus} onChange={(e) => setMember(i, { lifeStatus: e.target.value })}>{LIFE.map((x) => <option key={x} value={x}>{lifeLabel(x, m.sex || 'M')}</option>)}</select></F>
                <F label="رقم الهوية *">{m.relation === 'رب الأسرة' ? <input className="inp mono" value={form.headNationalId} disabled title="رقم هوية رب الأسرة من الأعلى" /> : <input className="inp mono" inputMode="numeric" maxLength={9} placeholder="9 أرقام (إجباري)" value={m.nationalId} onChange={(e) => memberId(i, e.target.value.replace(/\D/g, ''))} />}{err(`members.${i}.nationalId`)}</F>
                <F label="الحالة الاجتماعية"><select className="inp" value={m.maritalStatus} onChange={(e) => setMember(i, { maritalStatus: e.target.value })}><option value="">اختر</option>{MARITAL.map((x) => <option key={x} value={x}>{maritalLabel(x, m.sex || 'M')}</option>)}</select>{widowed && <small style={{ color: 'var(--violet)' }}><Sparkles size={11} /> سيُسجَّل {maritalLabel('أرمل', m.sex)} تلقائيًا</small>}</F>
                {!healthOpen ? (
                  <button type="button" className="health-toggle" onClick={() => setOpenHealth(new Set(openHealth).add(i))}><Plus size={14} />إصابة أو إعاقة أو مرض مزمن</button>
                ) : <div className="health-row">
                  <MultiPick label="الإصابات" options={INJURIES} value={m.injury} onChange={(v) => setMember(i, { injury: v })} tone="rose" />
                  <MultiPick label="الإعاقات" options={DISABILITIES} value={m.disability} onChange={(v) => setMember(i, { disability: v })} tone="violet" />
                  <MultiPick label="الأمراض المزمنة" options={CHRONIC} value={m.chronic} onChange={(v) => setMember(i, { chronic: v })} tone="amber" />
                </div>}
                <div className="chips" style={{ alignSelf: 'end', paddingBottom: 4 }}>
                  {m.sex === 'F' && m.lifeStatus !== 'متوفى' && <Toggle on={m.pregnant} onClick={() => setMember(i, { pregnant: !m.pregnant })}><Baby size={13} />حامل</Toggle>}
                  {age !== null && age < 18 && (orphaned ? <Pill tone="violet"><Sparkles size={12} />يتيم تلقائيًا</Pill> : <Toggle on={m.orphan} onClick={() => setMember(i, { orphan: !m.orphan })}>يتيم</Toggle>)}
                  {form.members.length > 1 && <button type="button" className="ib" style={{ width: 36, height: 36, color: 'var(--rose)' }} onClick={() => set('members', form.members.filter((_, j) => j !== i))} aria-label={`حذف ${m.name || 'الفرد'}`}><Trash2 size={16} /></button>}
                </div>
              </div>
            );
          })}
        </div>
      </Card>

      <Card title="مكان الخيمة" hint={camp ? 'اضغط على الخريطة داخل حدود المخيم، أو اسحب الدبوس. إن تركته يُختار مكان داخل المخيم تلقائيًا.' : 'اختر المخيم أولًا'} Icon={MapPin} tone="teal" right={tent ? <Pill tone="pri"><Check size={13} />حُدّد المكان</Pill> : undefined}>
        {camp ? (
          <BaseMap height={340} center={[camp.latitude, camp.longitude]} zoom={17}>
            <TentPicker boundary={camp.boundary} value={tent} onChange={setTent} />
            <FitTo bounds={ringOf(camp.boundary)} padding={20} />
          </BaseMap>
        ) : <div className="empty">اختر المخيم لتظهر خريطته.</div>}
      </Card>

      {tried && (
        <Card title="مراجعة قبل الإرسال للاعتماد" hint="يتحقق النظام من كل الحقول؛ لا تُرسل الأسرة لعضو الرقابة إلا بعد تصحيح كل الملاحظات الحمراء" Icon={ClipboardCheck} tone={review.errors.length ? 'rose' : 'pri'}>
          <div id="review" className="review">
            {!review.errors.length && !review.warnings.length && <div className="rv ok"><CheckCircle2 size={18} /> كل الحقول معبأة بشكل صحيح — جاهزة للإرسال لعضو الرقابة لاعتمادها.</div>}
            {review.items.map((e) => <button type="button" key={e.text} className="rv err go" onClick={() => goTo(e.member)}><CircleAlert size={16} /> <span>{e.text}</span>{e.member !== null && <em>اذهب إليه ←</em>}</button>)}
            {review.warnItems.map((w) => <button type="button" key={w.text} className="rv warn go" onClick={() => goTo(w.member)}><TriangleAlert size={16} /> <span>{w.text}</span>{w.member !== null && <em>اذهب إليه ←</em>}</button>)}
          </div>
          <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>بعد الحفظ تبقى الأسرة «بانتظار الاعتماد» حتى يعتمدها عضو رقابة المخيم. وأي تعديل لاحق يعيدها للاعتماد من جديد.</p>
        </Card>
      )}
      <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10 }}>
        <Link className="btn" to={editing ? `/households/${id}` : '/households'}>إلغاء</Link>
        <button type="submit" className="btn pri" disabled={save.isPending} style={{ height: 44, padding: '0 22px' }}><Save size={16} />{save.isPending ? 'جارٍ الحفظ…' : editing ? 'حفظ التعديلات' : 'تسجيل الأسرة'}</button>
      </div>
    {askRole && <OutsideRoleDialog value={{ role: form.outsideRole, note: form.outsideNote }} close={(v) => { setAskRole(false); if (v) setForm({ ...form, residesInCamp: false, outsideRole: v.role, outsideNote: v.note }); else if (!form.outsideRole) setForm({ ...form, residesInCamp: true }); }} />}
    </form>
  );
}

/**
 * Several choices at once (a person can have more than one illness). «أخرى» opens a short note;
 * the value is stored as one text, e.g. «سكري، ضغط، أخرى: نقص مناعة».
 */
/** The three kinds of family: an ordinary one, the husband's (he is the head, with his first wife), or a wife's own household in a polygamous marriage. */
function PolyPick({ kind, set }: { kind: 'normal' | 'husband' | 'wife'; set: (k: 'normal' | 'husband' | 'wife') => void }) {
  const opts: ['normal' | 'husband' | 'wife', string, string][] = [
    ['normal', 'أسرة عادية', 'الزوج، إن وُجد، يُسجَّل ضمن الأفراد. وإن كان له زوجة أخرى مسجّلة بهويته يُربطان تلقائيًا'],
    ['wife', 'الزوج متزوج بأكثر من زوجة وهو مسجّل في أسرة زوجته الأخرى', 'اكتب اسمه وهويته فقط. ينقله النظام تلقائيًا ليكون فردًا في أسرة زوجاته الأقل عددًا'],
    ...(kind === 'husband' ? ([['husband', 'الزوج رب الأسرة (نمط قديم)', 'يُسجَّل مع زوجته الأولى، ثم تُضاف باقي زوجاته']] as ['husband', string, string][]) : []),
  ];
  return (
    <div className="poly-pick" role="radiogroup" aria-label="نوع الأسرة بالنسبة لتعدد الزوجات">
      {opts.map(([k, t, d]) => <button type="button" key={k} role="radio" aria-checked={kind === k} className={kind === k ? 'on' : ''} onClick={() => set(k)}><b>{t}</b><span>{d}</span></button>)}
    </div>
  );
}

function MultiPick({ label, options, value, onChange, tone }: { label: string; options: readonly string[]; value: string; onChange: (v: string) => void; tone: 'rose' | 'violet' | 'amber' }) {
  const parts = splitMulti(value);
  const other = parts.find((p) => p.startsWith('أخرى'));
  const otherNote = other?.replace(/^أخرى:?\s*/, '') ?? '';
  const picked = new Set(parts.filter((p) => !p.startsWith('أخرى')));
  const emit = (set: Set<string>, note: string | null) => onChange([...options.filter((o) => o !== 'أخرى' && set.has(o)), ...(note !== null ? [note ? `أخرى: ${note}` : 'أخرى'] : [])].join(MULTI_SEP));
  const toggle = (o: string) => {
    if (o === 'أخرى') return emit(picked, other ? null : '');
    const s = new Set(picked);
    if (s.has(o)) s.delete(o); else s.add(o);
    emit(s, other ? otherNote : null);
  };
  return (
    <fieldset className={`multi ${tone}`}>
      <legend>{label}{parts.length > 0 && <span className="multi-count">{parts.length}</span>}</legend>
      <div className="multi-opts">
        {options.map((o) => { const on = o === 'أخرى' ? !!other : picked.has(o); return <button type="button" key={o} className={`multi-opt${on ? ' on' : ''}`} aria-pressed={on} onClick={() => toggle(o)}>{on && <Check size={12} />}{o}</button>; })}
      </div>
      {other !== undefined && <input className="inp multi-note" autoFocus placeholder={`اكتب ${label === 'الأمراض المزمنة' ? 'المرض' : label === 'الإعاقات' ? 'الإعاقة' : 'الإصابة'}…`} value={otherNote} maxLength={60} onChange={(e) => emit(picked, e.target.value.replace(/[،,]/g, ' '))} />}
    </fieldset>
  );
}

function CivilFound({ fam, filled, skip, toggle, fill }: { fam: Family; filled: boolean; skip: Set<string>; toggle: (id: string) => void; fill: () => void }) {
  const c = fam.citizen;
  if (c.registered) return (
    <div className="civil-found warn" style={{ marginTop: 12 }}>
      <div className="cf-h"><CircleAlert size={16} /> {c.name} مسجّل{c.registered.asHead ? ' كرب أسرة' : ' كفرد في أسرة'} في {c.registered.campName} ({c.registered.code}).</div>
      <div className="cf-a"><Link className="btn sm" to={`/households/${c.registered.householdId}`}>فتح ملف الأسرة</Link></div>
    </div>
  );
  const rel = fam.family.filter((f) => ['زوجة', 'زوج', 'ابن', 'ابنة', 'أم رب الأسرة'].includes(f.relation));
  const chosen = rel.filter((f) => !skip.has(f.nationalId)).length;
  return (
    <div className="civil-found" style={{ marginTop: 12 }}>
      <div className="cf-h"><BadgeCheck size={17} /> وُجد في السجل المدني: {c.name} <span className="muted" style={{ fontWeight: 500 }}>· {c.age ?? '—'} سنة · {c.maritalStatus ?? ''}</span></div>
      {rel.length > 0 && (
        <>
          <small className="muted">العائلة في السجل — اضغط على فرد لاستبعاده (مثل ابن متزوج يسكن وحده):</small>
          <ul>
            {rel.map((f) => (
              <li key={f.nationalId} className={skip.has(f.nationalId) ? 'off' : ''} onClick={() => toggle(f.nationalId)} style={{ cursor: 'pointer' }} title={f.registered ? `مسجّل في ${f.registered.campName}` : undefined}>
                {f.relation}: {f.firstName} · {f.age ?? '—'} س{!f.living && ` · ${f.lifeStatus}`}{f.registered && ' · مسجّل'}
              </li>
            ))}
          </ul>
        </>
      )}
      <div className="cf-a">
        <button type="button" className="btn pri sm" onClick={fill}><Sparkles size={14} /> {filled ? 'أُعيدت التعبئة' : `املأ النموذج بالأسرة (${chosen + 1} أفراد)`}</button>
        {filled && <span className="id-ok"><Check size={14} /> تمت تعبئة الأفراد من السجل — راجعهم وأكمل الصحة والإعاقات</span>}
      </div>
    </div>
  );
}

function F({ label, children }: { label: string; children: React.ReactNode }) {
  return <label style={{ display: 'flex', flexDirection: 'column', gap: 5, fontSize: 12.5, fontWeight: 600, minWidth: 0 }}>{label}{children}</label>;
}
function Toggle({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) {
  return <button type="button" className={`chipbtn${on ? ' on' : ''}`} aria-pressed={on} onClick={onClick}>{on && <Check size={13} />}{children}</button>;
}

/** Asked as soon as «خارج المخيم» is chosen: what is this family's role in the camp? */
function OutsideRoleDialog({ value, close }: { value: { role: string; note: string }; close: (v: { role: string; note: string } | null) => void }) {
  const [role, setRole] = useState(value.role);
  const [note, setNote] = useState(value.note);
  return (
    <div className="modal-bg" onClick={() => close(null)}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="دور الأسرة في المخيم">
        <div className="modal-h"><b>الأسرة تقيم خارج المخيم — ما دورها في المخيم؟</b></div>
        <p className="muted" style={{ fontSize: 13, marginTop: 0 }}>تبقى الأسرة مسجّلة في المخيم طبيعيًا وتستفيد من المساعدات؛ ويظهر عددها ودورها للرقابة في قائمة «المسجّلون من خارج المخيم». إن كان رب الأسرة من طاقم المخيم يُضاف تلقائيًا لكشف الطاقم.</p>
        <div className="role-grid">
          {OUTSIDE_ROLES.map((r) => <button type="button" key={r} className={role === r ? 'on' : ''} onClick={() => setRole(r)}>{r}</button>)}
        </div>
        <label className="fld" style={{ marginTop: 12 }}><span>ملاحظة (مكان الإقامة، سبب الإقامة خارج المخيم…)</span><input className="inp" value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /></label>
        <div className="modal-f">
          <button type="button" className="btn" onClick={() => close(null)}>إلغاء</button>
          <button type="button" className="btn pri" disabled={!role} onClick={() => close({ role, note })}>تأكيد الدور</button>
        </div>
      </div>
    </div>
  );
}
