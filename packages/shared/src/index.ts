import { z } from 'zod';

/** Who someone is on the platform. Each role also has a data scope (all / one organization / one camp). */
export const ROLES = ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  PLATFORM_ADMIN: 'أدمن المنصة',
  ORG_ADMIN: 'مدير مؤسسة',
  DATA_ADMIN: 'مدخل بيانات',
  CAMP_MANAGER: 'مدير مخيم',
  FIELD_AGENT: 'مندوب ميداني',
};
export const ROLE_HINT: Record<Role, string> = {
  PLATFORM_ADMIN: 'كل المؤسسات والمواقع والمستخدمين',
  ORG_ADMIN: 'مواقع مؤسسته ومستخدموها ومشاريعها',
  DATA_ADMIN: 'يسجّل أسر مخيم واحد وأفرادها، ويستوردها ويصدّر كشوفها',
  CAMP_MANAGER: 'أسر مخيمه وتسجيلها وتقاريرها',
  FIELD_AGENT: 'التسليم الميداني في مخيمه',
};

/** What each role may do. The API checks these on every request; the web app only hides what is not allowed. */
export const PERMISSIONS = {
  'households.write': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'households.import': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN'],
  'data.export': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'reports.view': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'users.manage': ['PLATFORM_ADMIN', 'ORG_ADMIN'],
  'deliveries.record': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'],
  'civil.view': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'civil.manage': ['PLATFORM_ADMIN'],
  'aid.manage': ['PLATFORM_ADMIN', 'ORG_ADMIN', 'CAMP_MANAGER'],
} as const satisfies Record<string, readonly Role[]>;
export type Permission = keyof typeof PERMISSIONS;
export const can = (role: Role | undefined | null, p: Permission) => !!role && (PERMISSIONS[p] as readonly Role[]).includes(role);

export const CAMP_TYPES = ['TENT_CAMP', 'SCHOOL', 'SHELTER_CENTER'] as const;
export type CampType = (typeof CAMP_TYPES)[number];
export const CAMP_TYPE_LABEL: Record<CampType, string> = { TENT_CAMP: 'مخيم خيام', SCHOOL: 'مدرسة إيواء', SHELTER_CENTER: 'مركز إيواء' };

export const PROJECT_STAGES = ['DRAFT', 'APPROVAL', 'ASSIGNED', 'NOMINATION', 'REVIEW', 'DELIVERY', 'CLOSED'] as const;
export type ProjectStage = (typeof PROJECT_STAGES)[number];
export const STAGE_LABEL: Record<ProjectStage, string> = {
  DRAFT: 'مسودة', APPROVAL: 'اعتماد', ASSIGNED: 'إسناد للمخيمات', NOMINATION: 'ترشيح', REVIEW: 'مراجعة', DELIVERY: 'تسليم', CLOSED: 'مغلق',
};

export const AID_TYPES = ['FOOD', 'SHELTER', 'WATER', 'HYGIENE', 'BABY', 'CLOTHES', 'CASH'] as const;
export type AidType = (typeof AID_TYPES)[number];
export const AID_LABEL: Record<AidType, string> = {
  FOOD: 'مواد غذائية', SHELTER: 'مواد إيواء', WATER: 'مياه', HYGIENE: 'نظافة', BABY: 'تغذية أطفال', CLOTHES: 'ملابس', CASH: 'دعم نقدي',
};

/** Sphere humanitarian minimum standards used on every camp page. */
export const SPHERE = { sqmPerPerson: 3.5, personsPerTap: 250, personsPerLatrine: 20 } as const;

// ───────── Vulnerability ─────────

export type VulnMember = {
  age: number;
  disability?: string | null;
  injury?: string | null;
  lifeStatus?: string | null;
  chronic?: string | null;
  pregnant?: boolean;
  orphan?: boolean;
};
export type VulnHousehold = {
  femaleHeaded: boolean;
  noIncome: boolean;
  daysSinceAid: number | null;
  members: VulnMember[];
};

/**
 * A 0–100 score of how much a household needs help now. Each factor adds a fixed weight, so the
 * breakdown can be shown to staff and explained to the household.
 */
export function vulnerability(input: VulnHousehold) {
  // Only the living count: a deceased member already shows up as a widowed parent or orphaned children.
  const h = { ...input, members: input.members.filter((m) => m.lifeStatus !== 'متوفى') };
  const parts: { label: string; points: number }[] = [];
  const add = (label: string, points: number) => points > 0 && parts.push({ label, points });
  if (h.femaleHeaded) add('أسرة تعيلها امرأة', 15);
  if (h.members.length >= 7) add('أسرة كبيرة (7 أفراد فأكثر)', 10);
  const u5 = h.members.filter((m) => m.age < 5).length;
  if (u5) add(`أطفال دون 5 سنوات × ${u5}`, Math.min(18, u5 * 6));
  const old = h.members.filter((m) => m.age >= 65).length;
  if (old) add(`كبار سن 65+ × ${old}`, Math.min(16, old * 8));
  const dis = h.members.filter((m) => m.disability || m.injury).length;
  if (dis) add(`أفراد بإعاقة أو إصابة × ${dis}`, Math.min(24, dis * 12));
  const chr = h.members.filter((m) => m.chronic).length;
  if (chr) add(`أمراض مزمنة × ${chr}`, Math.min(12, chr * 6));
  if (h.members.some((m) => m.pregnant)) add('حامل في الأسرة', 8);
  const orph = h.members.filter((m) => m.orphan).length;
  if (orph) add(`أيتام × ${orph}`, Math.min(15, orph * 5));
  if (h.noIncome) add('بلا مصدر دخل', 10);
  if (h.daysSinceAid === null || h.daysSinceAid > 30) add(h.daysSinceAid === null ? 'لم تستلم أي مساعدة بعد' : `بلا مساعدة منذ ${h.daysSinceAid} يومًا`, 10);
  return { score: Math.min(100, parts.reduce((a, p) => a + p.points, 0)), parts };
}

export const LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;
export type Level = (typeof LEVELS)[number];
export const levelOf = (s: number): Level => (s >= 70 ? 'CRITICAL' : s >= 50 ? 'HIGH' : s >= 30 ? 'MEDIUM' : 'LOW');
export const LEVEL_LABEL: Record<Level, string> = { CRITICAL: 'حرجة', HIGH: 'عالية', MEDIUM: 'متوسطة', LOW: 'منخفضة' };
export const LEVEL_RANGE: Record<Level, [number, number]> = { CRITICAL: [70, 100], HIGH: [50, 69], MEDIUM: [30, 49], LOW: [0, 29] };

// ───────── Inputs ─────────

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email('أدخل بريدًا صحيحًا'),
  password: z.string().min(1, 'أدخل كلمة المرور'),
});

export const RELATIONS = ['رب الأسرة', 'زوج', 'زوجة', 'ابن', 'ابنة', 'أب رب الأسرة', 'أم رب الأسرة', 'أخ', 'أخت', 'حفيد', 'حفيدة', 'معال', 'قريب'] as const;
/** Whether the person is alive. Deceased members stay on file (they make widows and orphans) but are not counted. */
export const LIFE = ['حي', 'متوفى', 'مفقود', 'أسير', 'غير معروف'] as const;
export const lifeLabel = (s: string | null | undefined, sex: string) =>
  !s ? '—' : sex === 'F' ? ({ حي: 'حية', متوفى: 'متوفاة', مفقود: 'مفقودة', أسير: 'أسيرة' } as Record<string, string>)[s] ?? s : s;
export const isLiving = (m: { lifeStatus?: string | null }) => m.lifeStatus !== 'متوفى';

/** Age in whole years on a given day, from a full birth date when known, otherwise from the year. */
export function ageOf(m: { birthDate?: string | Date | null; birthYear: number }, on = new Date()) {
  if (!m.birthDate) return on.getFullYear() - m.birthYear;
  const b = new Date(m.birthDate);
  let a = on.getFullYear() - b.getFullYear();
  if (on.getMonth() < b.getMonth() || (on.getMonth() === b.getMonth() && on.getDate() < b.getDate())) a--;
  return a;
}
/** The household's age groups, as both systems in the field report them. */
export const AGE_GROUPS = [['أقل من 6 سنوات', 0, 5], ['من 6 إلى 17', 6, 17], ['18 فأكثر', 18, 200]] as const;

type FamilyMember = { relation: string; sex: string; birthYear: number; birthDate?: string | Date | null; lifeStatus?: string | null; maritalStatus?: string | null; orphan?: boolean };
/**
 * Facts that follow from who has died, so data entry does not type them: the living partner of a
 * deceased spouse is widowed, and a child under 18 whose father or mother in the family has died is an
 * orphan. Divorced or separated partners keep their status. Returns the members with those fields set.
 */
export function deriveFamily<T extends FamilyMember>(members: T[]): T[] {
  const dead = (m?: FamilyMember) => !!m && m.lifeStatus === 'متوفى';
  const head = members.find((m) => m.relation === 'رب الأسرة');
  const partners = members.filter((m) => m.relation === 'زوج' || m.relation === 'زوجة');
  const father = head?.sex === 'M' ? head : partners.find((p) => p.sex === 'M');
  const mother = head?.sex === 'F' ? head : partners.find((p) => p.sex === 'F');
  return members.map((m) => {
    const out = { ...m };
    if (!dead(m) && !['مطلق', 'منفصل'].includes(m.maritalStatus ?? '')) {
      const spouses = m === head ? partners : m.relation === 'زوج' || m.relation === 'زوجة' ? [head] : [];
      if (spouses.some((s) => dead(s))) out.maritalStatus = 'أرمل';
    }
    if ((m.relation === 'ابن' || m.relation === 'ابنة') && ageOf(m) < 18 && (dead(father) || dead(mother))) out.orphan = true;
    return out;
  });
}

/** What a household's record still lacks; an empty list means complete. */
export function missingFields(h: { phone?: string | null; members: (FamilyMember & { nationalId?: string | null })[] }) {
  const out: string[] = [];
  if (!h.phone) out.push('رقم الجوال');
  const head = h.members.find((m) => m.relation === 'رب الأسرة');
  if (!head?.maritalStatus || head.maritalStatus === 'غير معروف') out.push('الحالة الاجتماعية لرب الأسرة');
  const living = h.members.filter(isLiving);
  if (living.some((m) => ageOf(m) >= 16 && !m.nationalId)) out.push('رقم هوية لفرد بالغ');
  if (h.members.some((m) => !m.birthDate)) out.push('تاريخ ميلاد كامل');
  if (h.members.some((m) => !m.lifeStatus || m.lifeStatus === 'غير معروف')) out.push('الحالة الحياتية');
  return out;
}
export const ORIGINS = ['شمال غزة', 'مدينة غزة', 'جباليا', 'بيت لاهيا', 'بيت حانون', 'الشجاعية', 'الوسطى', 'خانيونس', 'خانيونس الشرقية', 'رفح'] as const;
export const DISABILITIES = ['إعاقة حركية', 'إعاقة بصرية', 'إعاقة سمعية', 'إعاقة ذهنية', 'إعاقة نطقية', 'أخرى'] as const;
export const CHRONIC = ['سكري', 'ضغط', 'قلب', 'كلى', 'ربو', 'سرطان', 'أخرى'] as const;
export const MARITAL = ['أعزب', 'متزوج', 'متعدد الزوجات', 'أرمل', 'مطلق', 'منفصل', 'غير معروف'] as const;
/** The same status as a woman is usually written. */
export const maritalLabel = (status: string | null | undefined, sex: string) =>
  !status ? '—' : sex === 'F' ? ({ أعزب: 'عزباء', متزوج: 'متزوجة', أرمل: 'أرملة', مطلق: 'مطلقة', منفصل: 'منفصلة' } as Record<string, string>)[status] ?? status : status;
export const INJURIES = ['إصابة حرب', 'بتر طرف', 'حروق', 'كسور', 'إصابة بالرأس', 'إصابة بالعمود الفقري', 'فقدان البصر', 'أخرى'] as const;

/**
 * The lists a camp's data-entry page is split into. `person` lists show one row per person, the others
 * one row per household. Each list has its own Excel sheet named after the camp.
 */
export const REGISTRY = [
  { key: 'households', label: 'الأسر', level: 'household', hint: 'كل الأسر المسجلة في المخيم' },
  { key: 'people', label: 'الأفراد', level: 'person', hint: 'كل أفراد الأسر' },
  { key: 'children', label: 'الأطفال', level: 'person', hint: 'دون 18 سنة' },
  { key: 'infants', label: 'الرضّع', level: 'person', hint: 'دون سنتين' },
  { key: 'elderly', label: 'كبار السن', level: 'person', hint: '60 سنة فأكثر' },
  { key: 'injured', label: 'الإصابات والإعاقات', level: 'person', hint: 'إصابة أو إعاقة' },
  { key: 'chronic', label: 'الأمراض المزمنة', level: 'person', hint: 'مرض مزمن' },
  { key: 'widows', label: 'الأرامل', level: 'person', hint: 'أرامل من الرجال والنساء' },
  { key: 'orphans', label: 'الأيتام', level: 'person', hint: 'أطفال فقدوا أحد الوالدين أو كليهما' },
  { key: 'divorced', label: 'المطلقات', level: 'person', hint: 'نساء مطلقات أو منفصلات' },
  { key: 'pregnant', label: 'الحوامل', level: 'person', hint: 'نساء حوامل' },
  { key: 'femaleHeaded', label: 'أسر تعيلها نساء', level: 'household', hint: 'رب الأسرة امرأة' },
  { key: 'missing', label: 'المفقودون والأسرى', level: 'person', hint: 'أفراد مفقودون أو أسرى' },
  { key: 'incomplete', label: 'بيانات ناقصة', level: 'household', hint: 'أسر تحتاج استكمال بياناتها' },
] as const;
export type RegistryKey = (typeof REGISTRY)[number]['key'];

const nationalId = z.string().trim().regex(/^\d{9}$/, 'رقم الهوية 9 أرقام');
// Injuries, disabilities and illnesses hold several values joined with «، » (e.g. «سكري، ضغط، أخرى: …»).
const optionalText = z.string().trim().max(200).nullish().transform((v) => v || null);
export const MULTI_SEP = '، ';
export const splitMulti = (v: string | null | undefined) => (v ? v.split(/\s*[،,]\s*/).filter(Boolean) : []);
export const memberSchema = z.object({
  id: z.number().int().optional(),
  name: z.string().trim().min(5, 'اكتب الاسم الثلاثي على الأقل').max(120),
  sex: z.enum(['M', 'F'], 'اختر الجنس'),
  birthYear: z.coerce.number().int().min(1900, 'سنة الميلاد غير صحيحة').max(new Date().getFullYear(), 'سنة الميلاد غير صحيحة'),
  birthDate: z.coerce.date('تاريخ الميلاد غير صحيح').max(new Date(), 'تاريخ الميلاد في المستقبل').nullish().transform((v) => v ?? null),
  lifeStatus: z.enum(LIFE).default('حي'),
  relation: z.string().trim().min(1, 'اختر صلة القرابة').max(30),
  nationalId: z.string().trim().nullish().transform((v) => v || null).refine((v) => !v || /^\d{9}$/.test(v), 'رقم الهوية 9 أرقام'),
  maritalStatus: z.string().trim().max(20).nullish().transform((v) => v || null),
  injury: optionalText,
  disability: optionalText,
  chronic: optionalText,
  pregnant: z.boolean().default(false),
  orphan: z.boolean().default(false),
});
export const householdSchema = z.object({
  campId: z.coerce.number().int().positive('اختر المخيم'),
  headName: z.string().trim().min(5, 'اكتب اسم رب الأسرة الرباعي').max(120),
  headNationalId: nationalId,
  phone: z.string().trim().regex(/^05[69]\d{7}$/, 'رقم الجوال بصيغة 059xxxxxxx'),
  altPhone: z.string().trim().nullish().transform((v) => v || null).refine((v) => !v || /^05[69]\d{7}$/.test(v), 'الجوال البديل بصيغة 059xxxxxxx'),
  femaleHeaded: z.boolean().default(false),
  noIncome: z.boolean().default(true),
  origin: z.string().trim().min(2, 'اختر السكن الأصلي').max(60),
  // Optional: the data-entry form no longer asks for them; Excel files may still carry them.
  displacedOn: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.date('تاريخ النزوح غير صحيح').nullable()).default(null),
  shelterUnit: z.string().trim().max(40).nullish().transform((v) => v || null),
  latitude: z.number().optional(),
  longitude: z.number().optional(),
  members: z.array(memberSchema).min(1, 'أضف رب الأسرة على الأقل').max(30),
});
export type HouseholdInput = z.input<typeof householdSchema>;

export const userSchema = z.object({
  name: z.string().trim().min(3, 'اكتب الاسم').max(80),
  email: z.string().trim().toLowerCase().email('أدخل بريدًا صحيحًا'),
  role: z.enum(ROLES),
  orgId: z.coerce.number().int().nullish(),
  campId: z.coerce.number().int().nullish(),
  password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(100).optional(),
});

export const deliverySchema = z.object({
  projectId: z.coerce.number().int().positive(),
  code: z.string().trim().toUpperCase().regex(/^IW-\d{4,6}$/, 'الرمز بصيغة IW-12345'),
});

// ───────── Aid distribution: who qualifies for a project ─────────

/** Needs a project can require: the household must have at least one of the chosen ones. */
export const NEEDS = {
  child_u2: 'طفل دون سنتين',
  child_u5: 'طفل دون 5 سنوات',
  child_u14: 'طفل دون 14 سنة',
  woman_12_50: 'امرأة أو فتاة 12–50',
  pregnant: 'حامل',
  elderly: 'كبير سن 65+',
  disability: 'إعاقة أو إصابة',
  chronic: 'مرض مزمن',
  orphan: 'أيتام',
  female_head: 'تعيلها امرأة',
  large: 'أسرة 7 أفراد فأكثر',
} as const;
export type Need = keyof typeof NEEDS;

export const criteriaSchema = z.object({
  verifiedOnly: z.boolean().default(true),
  minScore: z.number().int().min(0).max(100).default(0),
  minSize: z.number().int().min(1).max(30).default(1),
  needs: z.array(z.enum(Object.keys(NEEDS) as [Need, ...Need[]])).default([]),
  /** No delivery of the same kind of aid, from any project of any organization, in this many days. */
  sameAidDays: z.number().int().min(0).max(365).default(21),
  /** No delivery of any aid in this many days (0 = no limit). */
  anyAidDays: z.number().int().min(0).max(365).default(0),
  /** Families per appointment slot and slot length, for scheduling. */
  perSlot: z.number().int().min(5).max(500).default(40),
  slotMinutes: z.number().int().min(10).max(240).default(30),
});
export type Criteria = z.infer<typeof criteriaSchema>;

/** Sensible starting criteria for each kind of aid. */
export function defaultCriteria(aid: AidType): Criteria {
  const base = criteriaSchema.parse({});
  const by: Partial<Record<AidType, Partial<Criteria>>> = {
    FOOD: { sameAidDays: 21 }, BABY: { needs: ['child_u2', 'pregnant'], sameAidDays: 30 }, HYGIENE: { needs: ['woman_12_50'], sameAidDays: 30 },
    CLOTHES: { needs: ['child_u14'], sameAidDays: 90 }, SHELTER: { minSize: 4, sameAidDays: 120 }, WATER: { sameAidDays: 7 }, CASH: { minScore: 50, sameAidDays: 30 },
  };
  return { ...base, ...by[aid] };
}

type NeedMember = { age: number; sex: string; lifeStatus?: string | null; pregnant?: boolean; disability?: string | null; injury?: string | null; chronic?: string | null; orphan?: boolean };
/** Which of the project's needs this household meets (living members only). */
export function needsMet(h: { femaleHeaded: boolean; members: NeedMember[] }, needs: readonly Need[]) {
  const m = h.members.filter((x) => x.lifeStatus !== 'متوفى');
  const has: Record<Need, boolean> = {
    child_u2: m.some((x) => x.age < 2), child_u5: m.some((x) => x.age < 5), child_u14: m.some((x) => x.age < 14),
    woman_12_50: m.some((x) => x.sex === 'F' && x.age >= 12 && x.age <= 50), pregnant: m.some((x) => x.pregnant), elderly: m.some((x) => x.age >= 65),
    disability: m.some((x) => x.disability || x.injury), chronic: m.some((x) => x.chronic), orphan: m.some((x) => x.orphan), female_head: h.femaleHeaded, large: m.length >= 7,
  };
  return needs.filter((n) => has[n]);
}

export const NOMINATION_STATUS = ['NOMINATED', 'APPROVED', 'EXCLUDED', 'DELIVERED'] as const;
export type NominationStatus = (typeof NOMINATION_STATUS)[number];
export const NOMINATION_LABEL: Record<NominationStatus, string> = { NOMINATED: 'مرشحة', APPROVED: 'معتمدة', EXCLUDED: 'مستبعدة', DELIVERED: 'استلمت' };
