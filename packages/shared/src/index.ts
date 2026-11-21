import { z } from 'zod';

/** Who someone is on the platform. Each role also has a data scope (all / one organization / one camp). */
export const ROLES = ['PLATFORM_ADMIN', 'ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  PLATFORM_ADMIN: 'أدمن المنصة',
  ORG_ADMIN: 'مدير مؤسسة',
  DATA_ADMIN: 'إداري بيانات',
  CAMP_MANAGER: 'مدير مخيم',
  FIELD_AGENT: 'مندوب ميداني',
};
export const ROLE_HINT: Record<Role, string> = {
  PLATFORM_ADMIN: 'كل المؤسسات والمواقع والمستخدمين',
  ORG_ADMIN: 'مواقع مؤسسته ومستخدموها ومشاريعها',
  DATA_ADMIN: 'تسجيل الأسر وتعديلها واستيرادها وتصديرها وتقاريرها في مواقع مؤسسته',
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
export function vulnerability(h: VulnHousehold) {
  const parts: { label: string; points: number }[] = [];
  const add = (label: string, points: number) => points > 0 && parts.push({ label, points });
  if (h.femaleHeaded) add('أسرة تعيلها امرأة', 15);
  if (h.members.length >= 7) add('أسرة كبيرة (7 أفراد فأكثر)', 10);
  const u5 = h.members.filter((m) => m.age < 5).length;
  if (u5) add(`أطفال دون 5 سنوات × ${u5}`, Math.min(18, u5 * 6));
  const old = h.members.filter((m) => m.age >= 65).length;
  if (old) add(`كبار سن 65+ × ${old}`, Math.min(16, old * 8));
  const dis = h.members.filter((m) => m.disability).length;
  if (dis) add(`أفراد بإعاقة × ${dis}`, Math.min(24, dis * 12));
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

export const RELATIONS = ['رب الأسرة', 'زوج', 'زوجة', 'ابن', 'ابنة', 'أب رب الأسرة', 'أم رب الأسرة', 'أخ', 'أخت', 'حفيد', 'حفيدة', 'قريب'] as const;
export const ORIGINS = ['شمال غزة', 'مدينة غزة', 'جباليا', 'بيت لاهيا', 'بيت حانون', 'الشجاعية', 'الوسطى', 'خانيونس', 'خانيونس الشرقية', 'رفح'] as const;
export const DISABILITIES = ['إعاقة حركية', 'إعاقة بصرية', 'إعاقة سمعية', 'إعاقة ذهنية', 'إعاقة متعددة'] as const;
export const CHRONIC = ['سكري', 'ضغط', 'قلب', 'كلى', 'ربو', 'سرطان', 'أخرى'] as const;

const nationalId = z.string().trim().regex(/^\d{9}$/, 'رقم الهوية 9 أرقام');
const optionalText = z.string().trim().max(40).nullish().transform((v) => v || null);
export const memberSchema = z.object({
  id: z.number().int().optional(),
  name: z.string().trim().min(5, 'اكتب الاسم الثلاثي على الأقل').max(120),
  sex: z.enum(['M', 'F'], 'اختر الجنس'),
  birthYear: z.coerce.number().int().min(1900, 'سنة الميلاد غير صحيحة').max(new Date().getFullYear(), 'سنة الميلاد غير صحيحة'),
  relation: z.string().trim().min(1, 'اختر صلة القرابة').max(30),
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
  femaleHeaded: z.boolean().default(false),
  noIncome: z.boolean().default(true),
  origin: z.string().trim().min(2, 'اختر السكن الأصلي').max(60),
  displacedOn: z.coerce.date('اختر تاريخ النزوح'),
  shelterUnit: z.string().trim().min(1, 'اكتب رقم الخيمة أو الغرفة').max(40),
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
