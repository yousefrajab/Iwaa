/**
 * Describes, in plain Arabic, what an edit changed in a family's file: «الجوال: 0591… ← 0592…», «إضافة فرد: …»,
 * «حُذف فرد: …», «سارة …: الحالة الحياتية: حي ← متوفى». It is stored with the audit entry so the family's history shows exactly
 * who changed what.
 */
type Member = { id?: number; name: string; relation: string; sex: string; birthDate: Date | string | null; birthYear: number; lifeStatus: string; nationalId: string | null; maritalStatus: string | null; injury: string | null; disability: string | null; chronic: string | null; pregnant: boolean; orphan: boolean };
type Fam = { headName: string; phone: string; altPhone: string | null; origin: string; campId: number; femaleHeaded: boolean; noIncome: boolean; residesInCamp: boolean; outsideRole: string | null; husbandName?: string | null; husbandNationalId?: string | null };

const day = (d: Date | string | null) => (d ? new Date(d).toISOString().slice(0, 10) : '—');
const yn = (b: boolean) => (b ? 'نعم' : 'لا');
const val = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));

const FAM: [keyof Fam, string, (v: never) => string][] = [
  ['headName', 'اسم رب الأسرة', val], ['phone', 'الجوال', val], ['altPhone', 'الجوال البديل', val], ['origin', 'السكن الأصلي', val],
  ['femaleHeaded', 'أسرة تعيلها امرأة', (v: boolean) => yn(v)], ['noIncome', 'بلا مصدر دخل', (v: boolean) => yn(v)], ['residesInCamp', 'الإقامة داخل المخيم', (v: boolean) => yn(v)],
  ['outsideRole', 'دور الأسرة خارج المخيم', val], ['husbandName', 'اسم الزوج', val], ['husbandNationalId', 'هوية الزوج', val],
];
const MEM: [keyof Member, string, (v: never) => string][] = [
  ['name', 'الاسم', val], ['relation', 'صلة القرابة', val], ['sex', 'الجنس', (v: string) => (v === 'F' ? 'أنثى' : 'ذكر')], ['birthDate', 'تاريخ الميلاد', (v: Date | string | null) => day(v)],
  ['lifeStatus', 'الحالة الحياتية', val], ['nationalId', 'رقم الهوية', val], ['maritalStatus', 'الحالة الاجتماعية', val], ['injury', 'الإصابة', val], ['disability', 'الإعاقة', val], ['chronic', 'المرض المزمن', val],
  ['pregnant', 'حمل', (v: boolean) => yn(v)], ['orphan', 'يتيم', (v: boolean) => yn(v)],
];

export function describeChanges(before: { family: Fam; members: Member[] }, after: { family: Fam; members: Member[] }): string[] {
  const out: string[] = [];
  for (const [k, label, f] of FAM) {
    const a = before.family[k] ?? null, b = after.family[k] ?? null;
    if (a !== b) out.push(`${label}: ${(f as (v: unknown) => string)(a)} ← ${(f as (v: unknown) => string)(b)}`);
  }
  // Members are matched by ID number, otherwise by name.
  const key = (m: Member) => m.nationalId || `n:${m.name.trim()}`;
  const old = new Map(before.members.map((m) => [key(m), m]));
  const now = new Map(after.members.map((m) => [key(m), m]));
  for (const [k, m] of now) {
    const o = old.get(k);
    if (!o) { out.push(`إضافة فرد: ${m.name} (${m.relation})`); continue; }
    for (const [f, label, fmt] of MEM) {
      const a = f === 'birthDate' ? day(o.birthDate) : o[f] ?? null, b = f === 'birthDate' ? day(m.birthDate) : m[f] ?? null;
      if (a !== b && !(a === null && b === '') && !(a === '' && b === null)) out.push(`${m.name}: ${label}: ${(fmt as (v: unknown) => string)(o[f])} ← ${(fmt as (v: unknown) => string)(m[f])}`);
    }
  }
  for (const [k, o] of old) if (!now.has(k)) out.push(`حُذف فرد: ${o.name} (${o.relation})`);
  return out.slice(0, 40);
}
