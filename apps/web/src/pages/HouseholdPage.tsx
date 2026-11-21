import { AID_LABEL, can, lifeLabel, maritalLabel, type AidType } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Baby, BadgeCheck, CircleAlert, Clock, HandHeart, MapPin, Pencil, PersonStanding, Printer, QrCode, Sparkles, Tent, UserRound, Users } from 'lucide-react';
import { useSession } from '../lib/session';
import { Link, useParams } from 'react-router';
import { Gauge } from '../components/charts';
import { QrCode as HouseholdQr } from '../components/qr';
import { BaseMap, CampAreas, HouseholdDots } from '../components/maps';
import { Avatar, Card, ErrorBox, Ico, LevelPill, Pill, Skeleton, type Tone } from '../components/ui';
import { dateAr, get, N } from '../lib/api';

type Detail = {
  household: { id: number; code: string; headName: string; nationalId: string; phone: string; altPhone: string | null; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: string | null; shelterUnit: string | null; latitude: number; longitude: number; verification: string; lastAidAt: string | null; createdAt: string; createdBy: string | null; missing: string[]; camp: { id: number; name: string; boundary: GeoJSON.Polygon; org: string } };
  vulnerability: { score: number; parts: { label: string; points: number }[] };
  ages: { label: string; count: number }[];
  residences: { id: number; camp: string; since: string; until: string | null; by: string | null }[];
  members: { id: number; name: string; sex: string; age: number; birthDate: string | null; lifeStatus: string; joinedOn: string; nationalId: string | null; relation: string; maritalStatus: string | null; injury: string | null; disability: string | null; chronic: string | null; pregnant: boolean; orphan: boolean }[];
  deliveries: { id: number; at: string; method: string; project: string; aidType: AidType; unit: string; donor: string }[];
  openProjects: { id: number; name: string }[];
};
const AID_TONE: Record<AidType, Tone> = { FOOD: 'pri', SHELTER: 'sky', WATER: 'teal', HYGIENE: 'violet', BABY: 'rose', CLOTHES: 'amber', CASH: 'violet' };
const METHOD = { QR: 'مسح QR', SMS: 'رمز SMS', SIGNATURE: 'توقيع' } as const;

export function HouseholdPage() {
  const { id } = useParams();
  const { user } = useSession();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['household', id], queryFn: () => get<Detail>(`/households/${id}`) });
  const verify = useMutation({
    mutationFn: async (verification: string) => { const r = await fetch(`/api/v1/households/${id}/verification`, { method: 'PATCH', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verification }) }); if (!r.ok) throw new Error('تعذّر الحفظ'); },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['household', id] }),
  });
  const canEdit = can(user?.role, 'households.write');
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <><Skeleton h={180} /><Skeleton h={400} /></>;
  const { household: h, vulnerability: v, members, deliveries, openProjects, ages, residences } = q.data;
  const living = members.filter((m) => m.lifeStatus !== 'متوفى');

  return (
    <>
      <div className="muted" style={{ fontSize: 12.5 }}><Link className="link" to="/households">الأسر</Link> / {h.headName}</div>
      <section className="card" style={{ overflow: 'hidden', borderRadius: 20 }}>
        <div style={{ height: 96, background: 'radial-gradient(70% 160% at 100% 0%, rgb(43 209 153 / .45), transparent 60%), linear-gradient(135deg, var(--h1), var(--h3))' }} />
        <div style={{ display: 'flex', gap: 20, padding: '0 24px 22px', flexWrap: 'wrap', alignItems: 'flex-end' }}>
          <span style={{ marginTop: -44, border: '4px solid var(--surface)', borderRadius: 26 }}><span className="av" style={{ width: 88, height: 88, borderRadius: 22, fontSize: 28, background: '#0E9F75' }}>{h.headName.slice(0, 1)}</span></span>
          <div style={{ flex: 1, minWidth: 240 }}>
            <h1 className="font-display" style={{ margin: 0, fontSize: 25 }}>{h.headName}</h1>
            <div className="muted" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center', fontSize: 13 }}><span className="mono">{h.code}</span>·<Link className="link" to={`/camps/${h.camp.id}`}>{h.camp.name}</Link>{h.shelterUnit && <>·<span>{h.shelterUnit}</span></>}<LevelPill score={v.score} />{h.femaleHeaded && <Pill tone="violet">تعيلها امرأة</Pill>}</div>
            <div className="muted" style={{ fontSize: 12, marginTop: 4 }}>سجّلها: <b style={{ color: 'var(--ink)' }}>{h.createdBy ?? 'غير معروف'}</b> · {dateAr(h.createdAt)}</div>
          </div>
          <div className="chips no-print">
            {canEdit && h.verification !== 'VERIFIED' && <button className="btn" disabled={verify.isPending} onClick={() => verify.mutate('VERIFIED')}><BadgeCheck size={15} color="var(--pri)" />تأكيد التحقق</button>}
            {canEdit && <Link className="btn" to={`/households/${h.id}/edit`}><Pencil size={15} />تعديل البيانات</Link>}
            <button className="btn" onClick={() => window.print()}><Printer size={15} />طباعة البطاقة</button>
            {openProjects.length > 0 && can(user?.role, 'deliveries.record') && <Link className="btn pri" to={`/distribute?project=${openProjects[0]!.id}&code=${h.code}`}><HandHeart size={15} />تسليم: {openProjects[0]!.name}</Link>}
          </div>
        </div>
      </section>

      {h.missing.length > 0 && (
        <div role="status" style={{ display: 'flex', gap: 12, alignItems: 'center', flexWrap: 'wrap', background: 'var(--amber-soft)', color: 'var(--amber)', borderRadius: 14, padding: '12px 16px', fontSize: 13.5 }}>
          <CircleAlert size={18} /><span style={{ flex: 1 }}><b>بيانات ناقصة:</b> {h.missing.join('، ')}</span>
          {canEdit && <Link className="btn" to={`/households/${h.id}/edit`}><Pencil size={14} />استكمال البيانات</Link>}
        </div>
      )}

      <div className="tiles">
        {ages.map((a, i) => <div className="tile" key={a.label}><Ico Icon={i === 0 ? Baby : i === 1 ? PersonStanding : UserRound} tone={(['teal', 'sky', 'violet'] as const)[i]!} size={20} /><div><span>{a.label}</span><b>{a.count}</b></div></div>)}
        <div className="tile"><Ico Icon={Users} tone="pri" size={20} /><div><span>أفراد أحياء</span><b>{living.length}</b>{members.length > living.length && <small className="muted">ومسجَّل {members.length - living.length} متوفى</small>}</div></div>
      </div>

      <div className="grid g-21">
        <Card title="رب الأسرة وبيانات التواصل" Icon={Users} tone="sky">
          <div className="kv">
            {[['رقم الهوية', <span className="mono">{h.nationalId}</span>], ['التحقق', h.verification === 'VERIFIED' ? <span style={{ color: 'var(--pri)' }}><BadgeCheck size={14} style={{ verticalAlign: -2 }} /> السجل المدني</span> : 'قيد المراجعة'], ['الجوال الأساسي', <span className="mono">{h.phone}</span>], ['جوال بديل', <span className="mono">{h.altPhone ?? '—'}</span>], ['عدد الأفراد', living.length], ['السكن الأصلي', h.origin], ['الدخل', h.noIncome ? 'بلا مصدر دخل' : 'دخل غير منتظم'], ['المؤسسة', h.camp.org]].map(([k, val], i) => <div key={i}><span>{k as string}</span><b>{val}</b></div>)}
          </div>
        </Card>
        <Card title="بطاقة الاستلام" Icon={QrCode}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 10, textAlign: 'center' }}>
            <div style={{ padding: 14, borderRadius: 18, background: 'linear-gradient(135deg, var(--h1), var(--h3))' }}><HouseholdQr text={h.code} size={150} /></div>
            <b className="mono" style={{ fontSize: 15 }}>{h.code}</b>
            <span className="muted" style={{ fontSize: 12 }}>يمسحها المندوب عند كل تسليم</span>
          </div>
        </Card>
      </div>

      <Card title="أفراد الأسرة" hint={`${living.length} أفراد أحياء · اضغط الفرد لتفاصيله`} Icon={Users} tone="violet">
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill,minmax(240px,1fr))', gap: 10 }}>
          {members.map((m) => {
            const dead = m.lifeStatus === 'متوفى';
            const tags = [m.lifeStatus !== 'حي' && <Pill key="l" tone={dead ? undefined : 'amber'}>{lifeLabel(m.lifeStatus, m.sex)}</Pill>, m.maritalStatus && m.maritalStatus !== 'أعزب' && <Pill key="m">{maritalLabel(m.maritalStatus, m.sex)}</Pill>, m.injury && <Pill key="j" tone="rose">{m.injury}</Pill>, m.disability && <Pill key="d" tone="rose">{m.disability}</Pill>, m.chronic && <Pill key="c" tone="amber">{m.chronic}</Pill>, m.pregnant && <Pill key="p" tone="violet">حامل</Pill>, m.orphan && <Pill key="o" tone="sky">يتيم</Pill>, m.age < 2 && <Pill key="i" tone="teal">رضيع</Pill>].filter(Boolean);
            return (
              <details key={m.id} className={`member-card${dead ? ' dead' : ''}`}>
                <summary>
                  <div className="who"><Avatar name={m.name} /><div><b style={{ fontSize: 13.5 }}>{m.name}</b><small>{m.relation} · {m.sex === 'F' ? 'أنثى' : 'ذكر'} · {m.age < 1 ? 'أقل من سنة' : `${m.age} سنة`}</small></div></div>
                  {tags.length > 0 && <div className="chips" style={{ gap: 6, marginTop: 8 }}>{tags}</div>}
                </summary>
                <div className="kv" style={{ marginTop: 10, gridTemplateColumns: 'repeat(2,minmax(0,1fr))' }}>
                  {[['رقم الهوية', <span className="mono">{m.nationalId ?? '—'}</span>], ['تاريخ الميلاد', m.birthDate ? dateAr(m.birthDate) : 'السنة فقط'], ['الحالة الحياتية', lifeLabel(m.lifeStatus, m.sex)], ['تاريخ الانضمام', dateAr(m.joinedOn)]].map(([k, val], i) => <div key={i}><span>{k as string}</span><b>{val}</b></div>)}
                </div>
              </details>
            );
          })}
        </div>
      </Card>

      <div className="grid g-11">
        <Card title="مؤشر الهشاشة" hint="كل عامل وما أضافه للمجموع" Icon={Sparkles} tone="rose">
          <div style={{ display: 'flex', gap: 20, alignItems: 'center', flexWrap: 'wrap' }}>
            <Gauge score={v.score} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, flex: 1, minWidth: 220 }}>
              {v.parts.map((p) => <div key={p.label} style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13, padding: '8px 12px', borderRadius: 10, background: 'var(--surface-2)' }}><span>{p.label}</span><b className="num" style={{ color: 'var(--rose)' }}>+{p.points}</b></div>)}
              {!v.parts.length && <span className="muted">لا عوامل هشاشة مسجلة.</span>}
            </div>
          </div>
        </Card>
        <Card title="مكان السكن" hint="موقع الخيمة داخل المخيم" Icon={MapPin} tone="teal">
          <BaseMap height={300} center={[h.latitude, h.longitude]} zoom={18}>
            <CampAreas camps={[{ id: h.camp.id, name: h.camp.name, boundary: h.camp.boundary, capacity: 1, persons: 0, households: 0, critical: 0, latitude: h.latitude, longitude: h.longitude }]} labels={false} />
            <HouseholdDots points={[[h.id, h.latitude, h.longitude, v.score]]} onOpen={() => {}} />
          </BaseMap>
        </Card>
      </div>

      <Card title="سجل الإقامة بالمخيمات" hint="أين أقامت الأسرة على المنصة، ومن سجّل كل إقامة" Icon={Tent} tone="sky">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {residences.map((r) => (
            <div key={r.id} className="alert" style={{ flexWrap: 'wrap' }}>
              <Ico Icon={Tent} tone={r.until ? 'sky' : 'pri'} size={16} small />
              <div style={{ flex: 1, minWidth: 180 }}><b>{r.camp}</b><span>منذ {dateAr(r.since)}{r.until ? ` حتى ${dateAr(r.until)}` : ''}{r.by ? ` · سجّلها ${r.by}` : ''}</span></div>
              {!r.until && <Pill tone="pri" dot>الإقامة الحالية</Pill>}
            </div>
          ))}
          {!residences.length && <span className="muted">لا يوجد سجل إقامة.</span>}
        </div>
      </Card>

      <Card title="سجل المساعدات" hint={deliveries.length ? `${N(deliveries.length)} عملية تسليم موثّقة` : 'لم تستلم الأسرة أي مساعدة بعد'} Icon={Clock} tone="teal">
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {deliveries.map((d, i) => (
            <div key={d.id} style={{ display: 'grid', gridTemplateColumns: '40px 1fr auto', gap: 12, alignItems: 'start', position: 'relative', paddingBottom: 16 }}>
              {i < deliveries.length - 1 && <span style={{ position: 'absolute', right: 19, top: 40, bottom: 0, width: 2, background: 'var(--line)' }} />}
              <Ico Icon={HandHeart} tone={AID_TONE[d.aidType]} size={18} small />
              <div><b style={{ display: 'block', fontSize: 13.5 }}>{d.project}</b><span className="muted" style={{ fontSize: 12 }}>{AID_LABEL[d.aidType]} · الممول: {d.donor} · إثبات: {METHOD[d.method as keyof typeof METHOD]}</span></div>
              <time className="muted num" style={{ fontSize: 12 }}>{dateAr(d.at)}</time>
            </div>
          ))}
        </div>
      </Card>
    </>
  );
}
