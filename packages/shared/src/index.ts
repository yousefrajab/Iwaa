import { z } from 'zod';

/** Who someone is on the platform. Each role also has a data scope (all / one organization / one camp). */
export const ROLES = ['PLATFORM_ADMIN', 'ORG_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'] as const;
export type Role = (typeof ROLES)[number];
export const ROLE_LABEL: Record<Role, string> = {
  PLATFORM_ADMIN: 'أدمن المنصة',
  ORG_ADMIN: 'دور ملغى',
  SUPERVISOR: 'مشرف مخيمات',
  MONITOR: 'الرقابة العليا',
  CAMP_MONITOR: 'عضو رقابة',
  DATA_ADMIN: 'مدخل بيانات',
  CAMP_MANAGER: 'مدير مخيم',
  FIELD_AGENT: 'مندوب ميداني',
};
export const ROLE_HINT: Record<Role, string> = {
  PLATFORM_ADMIN: 'كل المواقع والمستخدمين والمشاريع',
  ORG_ADMIN: 'دور ملغى (لا يُمنح)',
  SUPERVISOR: 'رئيس مدراء المخيمات: مسؤول عن عدة مخيمات يحددها الأدمن؛ ينشر المساعدات عليها، يعتمد كشوفها ويتابع مدراءها وماليتها ومساعداتها',
  MONITOR: 'الرقابة على كل المخيمات: تعتمد الأسر، وتدقّق الصادر والوارد والمساعدات، وتتلقى الشكاوى وتقارير أعضاء الرقابة',
  CAMP_MONITOR: 'رقيب مخيم واحد: يعتمد أسره الجديدة، ويدقّق صادره ووارده ومساعداته، ويتابع شكاواه ويكتب التقارير للرقابة العليا',
  DATA_ADMIN: 'يسجّل أسر مخيم واحد وأفرادها، ويستوردها ويصدّر كشوفها',
  CAMP_MANAGER: 'أسر مخيمه وتسجيلها وتقاريرها',
  FIELD_AGENT: 'التسليم الميداني في مخيمه',
};

/** What each role may do. The API checks these on every request; the web app only hides what is not allowed. */
export const PERMISSIONS = {
  // Families: registered by the camp (data entry, camp manager) — not by organizations.
  'households.write': ['PLATFORM_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'households.import': ['PLATFORM_ADMIN', 'DATA_ADMIN'],
  /** Approving or rejecting a family: the camp's own oversight member, and only them. */
  'households.verify': ['CAMP_MONITOR'],
  /** Moving a family to the trash (never erased) and bringing it back (it then waits for approval again). */
  'households.delete': ['PLATFORM_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'trash.view': ['PLATFORM_ADMIN', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER'],
  /** Moving a family (and its tent) from one camp to another. */
  'households.transfer': ['PLATFORM_ADMIN', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  /** The tent scanner: oversight, data entry and field agents. */
  'tents.scan': ['MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'FIELD_AGENT'],
  /** Fixing a tent's place from the phone's position, standing at the tent. */
  'tents.place': ['DATA_ADMIN', 'FIELD_AGENT'],
  'data.export': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'reports.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'users.manage': ['PLATFORM_ADMIN'],
  // Camps: boundaries, sections and the people running them
  'camps.geo': ['PLATFORM_ADMIN', 'CAMP_MANAGER'],
  /** Opening a new camp and editing its details (name, capacity, manager…). */
  'camps.manage': ['PLATFORM_ADMIN'],
  /** Camp activities (awareness, kids, health…) with photos and notes: everyone in scope sees them; the camp's own staff record them. */
  'activities.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER', 'DATA_ADMIN', 'FIELD_AGENT'],
  'activities.write': ['PLATFORM_ADMIN', 'CAMP_MANAGER', 'DATA_ADMIN', 'FIELD_AGENT'],
  'staff.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  'staff.manage': ['PLATFORM_ADMIN', 'CAMP_MANAGER'],
  // Aid
  'deliveries.record': ['PLATFORM_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'],
  'aid.manage': ['PLATFORM_ADMIN', 'SUPERVISOR', 'CAMP_MANAGER'],
  /** Announcing a new aid (a project): what arrived, for which camps and by what criteria. Camps are told and prepare names. */
  /** A camp manager's own (non-central) aid initiative for his camp: oversight sees it. */
  'initiative.create': ['CAMP_MANAGER'],
  /** Family portal: linking a family's Telegram in person, and locking its sign-in. */
  'portal.manage': ['PLATFORM_ADMIN', 'CAMP_MANAGER', 'CAMP_MONITOR', 'DATA_ADMIN', 'FIELD_AGENT'],
  /** The camp's notice board for families: manager, oversight member and data entry write; the first two can remove any post. */
  'posts.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'posts.write': ['CAMP_MANAGER', 'CAMP_MONITOR', 'DATA_ADMIN'],
  'posts.manage': ['PLATFORM_ADMIN', 'CAMP_MANAGER', 'CAMP_MONITOR'],
  /** Reviewing families' update requests (new member, phone, pregnancy…). */
  'requests.handle': ['PLATFORM_ADMIN', 'CAMP_MONITOR', 'CAMP_MANAGER', 'DATA_ADMIN'],
  /** Photos of family members, taken at the camp to recognise the person at hand-over. */
  'photos.write': ['PLATFORM_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'],
  /** Uploading who received aid before the platform existed (paper lists), matched by ID number. */
  'history.import': ['PLATFORM_ADMIN', 'SUPERVISOR', 'CAMP_MANAGER', 'DATA_ADMIN'],
  /** Issuing official, numbered reports for donors and partners. */
  'reports.issue': ['PLATFORM_ADMIN', 'SUPERVISOR', 'CAMP_MANAGER', 'MONITOR', 'CAMP_MONITOR'],
  /** Camp health indicators (green / amber / red). */
  'health.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  /** Duplicate / fraud alerts: seeing them and recording what was found. */
  'alerts.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR'],
  /** The AI assistant (questions about the data in Arabic) and drafting report notes. */
  'ai.use': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  /** The ranked list of families that need help first. */
  'priority.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER', 'DATA_ADMIN'],
  /** Backups of the whole database and photos: run, list and download. */
  'backups.manage': ['PLATFORM_ADMIN'],
  /** Answering families' messages. */
  'tickets.handle': ['PLATFORM_ADMIN', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  'projects.create': ['PLATFORM_ADMIN', 'SUPERVISOR'],
  'intake.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  'intake.write': ['PLATFORM_ADMIN', 'CAMP_MANAGER'],
  // Money in and out of each camp: the platform, oversight and the camp manager only.
  'finance.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  'finance.write': ['PLATFORM_ADMIN', 'CAMP_MANAGER'],
  /** Marking money and aid records as checked, or raising a query on them. */
  'oversight.review': ['PLATFORM_ADMIN', 'MONITOR', 'CAMP_MONITOR'],
  /** Complaints: camp managers raise them; oversight handles them. */
  'complaints.file': ['CAMP_MANAGER'],
  'complaints.handle': ['PLATFORM_ADMIN', 'MONITOR', 'CAMP_MONITOR'],
  /** Reports to higher oversight: written by camp oversight members and camp managers, reviewed by higher oversight. */
  'reports.write': ['MONITOR', 'CAMP_MONITOR', 'CAMP_MANAGER'],
  'reports.review': ['PLATFORM_ADMIN', 'MONITOR'],
  'civil.view': ['PLATFORM_ADMIN', 'SUPERVISOR', 'MONITOR', 'CAMP_MONITOR', 'DATA_ADMIN', 'CAMP_MANAGER'],
  'civil.manage': ['PLATFORM_ADMIN'],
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

export const AID_TYPES = ['FOOD', 'SHELTER', 'WATER', 'HYGIENE', 'BABY', 'CLOTHES', 'CASH', 'OTHER'] as const;
export type AidType = (typeof AID_TYPES)[number];
export const AID_LABEL: Record<AidType, string> = {
  FOOD: 'مواد غذائية', SHELTER: 'مواد إيواء', WATER: 'مياه', HYGIENE: 'نظافة', BABY: 'تغذية أطفال', CLOTHES: 'ملابس', CASH: 'دعم نقدي', OTHER: 'أخرى',
};
/** A project's aid type as written for people: «أخرى» shows the name the user typed. */
export const aidName = (t: AidType, custom?: string | null) => (t === 'OTHER' && custom ? custom : AID_LABEL[t]);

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
  /** Stay signed in on this device for 30 days instead of 12 hours. */
  remember: z.boolean().optional(),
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

type FamilyMember = { name?: string; relation: string; sex: string; birthYear: number; birthDate?: string | Date | null; lifeStatus?: string | null; maritalStatus?: string | null; orphan?: boolean ; nursing?: boolean };
/**
 * Facts that follow from the family's own data, so data entry does not type them:
 *  - the living partner of a deceased spouse is widowed (divorced or separated partners keep their status);
 *  - a child under 18 is an orphan when the father has died or the mother is a widow (this is the only way a child is
 *    an orphan: a mother who is divorced, or whose husband is away, does not make her children orphans);
 *  - a mother is nursing when her child is 18 months old or younger (she is the head if a woman, otherwise the
 *    family's only wife; with several wives in one family the mother of the infant is not known, so nobody is marked).
 * Returns the members with those fields set.
 */
export const NURSING_MONTHS = 18;
export function deriveFamily<T extends FamilyMember>(members: T[], on = new Date()): T[] {
  const dead = (m?: FamilyMember) => !!m && m.lifeStatus === 'متوفى';
  const head = members.find((m) => m.relation === 'رب الأسرة');
  const partners = members.filter((m) => m.relation === 'زوج' || m.relation === 'زوجة');
  // Widowhood first (the orphan rule reads the mother's final status).
  const step = members.map((m) => {
    const out = { ...m };
    if (!dead(m) && !['مطلق', 'منفصل'].includes(m.maritalStatus ?? '')) {
      const spouses = m === head ? partners : m.relation === 'زوج' || m.relation === 'زوجة' ? [head] : [];
      if (spouses.some((s) => dead(s))) out.maritalStatus = 'أرمل';
    }
    return out;
  });
  const hd = step.find((m) => m.relation === 'رب الأسرة');
  const pt = step.filter((m) => m.relation === 'زوج' || m.relation === 'زوجة');
  const father = hd?.sex === 'M' ? hd : pt.find((p) => p.sex === 'M');
  const mother = hd?.sex === 'F' ? hd : pt.find((p) => p.sex === 'F');
  const widowMother = !!mother && !dead(mother) && mother.maritalStatus === 'أرمل';
  const wives = pt.filter((p) => p.sex === 'F');
  const mothers = hd?.sex === 'F' ? [hd] : wives.length === 1 ? wives : [];
  // An infant is a child born within the last NURSING_MONTHS months (18 months to the day).
  const cutoff = new Date(on); cutoff.setMonth(cutoff.getMonth() - NURSING_MONTHS);
  const isInfant = (m: FamilyMember) => { if (!m.birthDate) return false; const bd = new Date(m.birthDate); return bd >= cutoff && bd <= on; };
  const hasInfant = step.some((m) => (m.relation === 'ابن' || m.relation === 'ابنة') && !dead(m) && isInfant(m));
  return step.map((m) => {
    if ((m.relation === 'ابن' || m.relation === 'ابنة') && ageOf(m, on) < 18 && (dead(father) || widowMother)) m.orphan = true;
    m.nursing = hasInfant && mothers.includes(m) && !dead(m);
    return m;
  });
}

export type Issue = { text: string; member: number | null };
const who = (m: { name?: string }, i: number) => (m.name?.trim() ? `«${m.name.trim()}»` : `الفرد ${i + 1}`);

/** What a household's record still lacks, person by person (member = index in the list, null = the family itself). */
export function missingIssues(h: { phone?: string | null; husbandNationalId?: string | null; members: (FamilyMember & { nationalId?: string | null })[] }): Issue[] {
  const out: Issue[] = [];
  if (!h.phone) out.push({ text: 'رقم الجوال', member: null });
  const head = h.members.findIndex((m) => m.relation === 'رب الأسرة');
  if (head < 0 || !h.members[head]!.maritalStatus || h.members[head]!.maritalStatus === 'غير معروف') out.push({ text: 'الحالة الاجتماعية لرب الأسرة', member: head < 0 ? null : head });
  // A wife registered as the head of her own household in a polygamous marriage: the husband is named on her record.
  const hm = head >= 0 ? h.members[head]! : undefined;
  if (hm && hm.sex === 'F' && hm.maritalStatus === 'متعدد الزوجات' && !h.husbandNationalId && !h.members.some((m) => m.relation === 'زوج')) out.push({ text: 'بيانات الزوج (الاسم والهوية) لأسرة ضمن تعدد الزوجات', member: null });
  h.members.forEach((m, i) => {
    // Every living person has an ID number — children and infants included.
    if (isLiving(m) && !m.nationalId) out.push({ text: `رقم الهوية ${ageOf(m) < 16 ? 'للطفل ' : ''}${who(m, i)}`, member: i });
    if (!m.birthDate) out.push({ text: `تاريخ الميلاد الكامل ${who(m, i)}`, member: i });
    if (!m.lifeStatus || m.lifeStatus === 'غير معروف') out.push({ text: `الحالة الحياتية ${who(m, i)}`, member: i });
  });
  return out;
}
/** The same list as plain text. */
export const missingFields = (h: Parameters<typeof missingIssues>[0]) => missingIssues(h).map((i) => i.text);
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
  { key: 'nursing', label: 'المرضعات', level: 'person', hint: 'أمهات لأطفال عمرهم 18 شهرًا فأقل (تلقائيًا)' },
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
  /** Polygamy: set on a wife's household (she is the head). The husband is named here, not listed among the members. */
  husbandName: z.string().trim().max(120).nullish().transform((v) => v || null),
  husbandNationalId: z.string().trim().nullish().transform((v) => v || null).refine((v) => !v || /^\d{9}$/.test(v), 'رقم هوية الزوج 9 أرقام'),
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
  /** Declared section (from an import): used until the tent is placed on the map. */
  sectionId: z.number().int().positive().nullish(),
  members: z.array(memberSchema).min(1, 'أضف رب الأسرة على الأقل').max(30),
  /** Lives in the camp's tents, or registered with the camp while living outside it (then: why / what role). */
  residesInCamp: z.boolean().default(true),
  outsideRole: z.string().trim().max(60).nullish().transform((v) => v || null),
  outsideNote: z.string().trim().max(300).nullish().transform((v) => v || null),
});
export type HouseholdInput = z.input<typeof householdSchema>;

export const userSchema = z.object({
  name: z.string().trim().min(3, 'اكتب الاسم').max(80),
  email: z.string().trim().toLowerCase().email('أدخل بريدًا صحيحًا'),
  role: z.enum(ROLES),
  orgId: z.coerce.number().int().nullish(),
  campId: z.coerce.number().int().nullish(),
  /** A supervisor's camps. */
  campIds: z.array(z.coerce.number().int()).max(60).optional(),
  password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(100).optional(),
});

export const deliverySchema = z.object({
  projectId: z.coerce.number().int().positive(),
  code: z.string().trim().toUpperCase().regex(/^(IW-\d{4,6}|\d{9})$/, 'اكتب رقم الهوية (9 أرقام) أو رمز الأسرة'),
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

// ───────── Camp geography ─────────

type LngLat = [number, number];
/** Metres between two [lat, lng] points (haversine). */
export function distanceM(a: [number, number], b: [number, number]) {
  const R = 6371008.8, r = Math.PI / 180;
  const dLat = (b[0] - a[0]) * r, dLng = (b[1] - a[1]) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * r) * Math.cos(b[0] * r) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
/** How far a tent may stand outside the camp's drawn outline and still count as in the camp (m): tents at the edge are normal. */
export const OUTSIDE_TOLERANCE_M = 30;
/** Shortest distance in metres from a [lat, lng] point to a polygon's outer ring (0 when inside). */
export function distanceToPolygonM(p: [number, number], poly: { coordinates: LngLat[][] } | null | undefined) {
  const ring = poly?.coordinates?.[0];
  if (!ring || ring.length < 4) return Infinity;
  if (pointInPolygon(p, poly)) return 0;
  const ky = 110540, kx = 111320 * Math.cos((p[0] * Math.PI) / 180);
  let best = Infinity;
  for (let i = 0; i < ring.length - 1; i++) {
    const ax = (ring[i]![0] - p[1]) * kx, ay = (ring[i]![1] - p[0]) * ky, bx = (ring[i + 1]![0] - p[1]) * kx, by = (ring[i + 1]![1] - p[0]) * ky;
    const dx = bx - ax, dy = by - ay, len2 = dx * dx + dy * dy;
    const t = len2 ? Math.max(0, Math.min(1, -(ax * dx + ay * dy) / len2)) : 0;
    best = Math.min(best, Math.hypot(ax + t * dx, ay + t * dy));
  }
  return best;
}
/** A random [lat, lng] point inside a GeoJSON polygon (null when it has no area). */
export function randomPointInPolygon(poly: { coordinates: LngLat[][] } | null | undefined, tries = 400): [number, number] | null {
  const ring = poly?.coordinates?.[0];
  if (!ring || ring.length < 4) return null;
  const lngs = ring.map((q) => q[0]), lats = ring.map((q) => q[1]);
  const [x0, x1, y0, y1] = [Math.min(...lngs), Math.max(...lngs), Math.min(...lats), Math.max(...lats)];
  for (let i = 0; i < tries; i++) {
    const pt: [number, number] = [y0 + Math.random() * (y1 - y0), x0 + Math.random() * (x1 - x0)];
    if (pointInPolygon(pt, poly)) return pt;
  }
  return null;
}
/** Whether a [lat, lng] point lies inside a GeoJSON polygon's outer ring. */
export function pointInPolygon(p: [number, number], poly: { coordinates: LngLat[][] } | null | undefined) {
  const ring = poly?.coordinates?.[0];
  if (!ring || ring.length < 4) return false;
  const [y, x] = p;
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i]!, [xj, yj] = ring[j]!;
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}
/** Area in square metres of a polygon given as [lat, lng] points (local projection; fine at camp scale). */
export function areaSqm(points: [number, number][]) {
  if (points.length < 3) return 0;
  const lat0 = points.reduce((a, p) => a + p[0], 0) / points.length;
  const kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  let s = 0;
  for (let i = 0; i < points.length; i++) {
    const [ya, xa] = points[i]!, [yb, xb] = points[(i + 1) % points.length]!;
    s += xa * kx * (yb * ky) - xb * kx * (ya * ky);
  }
  return Math.abs(s / 2);
}
/** Drops points that add less than `tolM` metres of detail (Douglas–Peucker), keeping the shape. */
export function simplifyPath(points: [number, number][], tolM = 1.5): [number, number][] {
  if (points.length < 3) return points;
  const lat0 = points[0]![0], kx = 111320 * Math.cos((lat0 * Math.PI) / 180), ky = 110540;
  const xy = points.map(([la, ln]) => [ln * kx, la * ky] as [number, number]);
  const keep = new Array(points.length).fill(false);
  keep[0] = keep[points.length - 1] = true;
  const stack: [number, number][] = [[0, points.length - 1]];
  while (stack.length) {
    const [a, b] = stack.pop()!;
    const [x1, y1] = xy[a]!, [x2, y2] = xy[b]!;
    const len = Math.hypot(x2 - x1, y2 - y1) || 1e-9;
    let far = -1, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [x, y] = xy[i]!;
      const d = Math.abs((y2 - y1) * x - (x2 - x1) * y + x2 * y1 - y2 * x1) / len;
      if (d > far) { far = d; idx = i; }
    }
    if (far > tolM) { keep[idx] = true; stack.push([a, idx], [idx, b]); }
  }
  return points.filter((_, i) => keep[i]);
}
/** A closed GeoJSON polygon from [lat, lng] points. */
export const toPolygon = (points: [number, number][]) => ({ type: 'Polygon' as const, coordinates: [[...points.map(([la, ln]) => [ln, la] as LngLat), [points[0]![1], points[0]![0]] as LngLat]] });

export const polygonSchema = z.object({
  type: z.literal('Polygon'),
  coordinates: z.array(z.array(z.tuple([z.number().min(-180).max(180), z.number().min(-90).max(90)])).min(4).max(5000)).min(1).max(1),
});
export const ACTIVITY_KINDS = ['توعية', 'ترفيه أطفال', 'تعليم', 'صحي', 'نظافة وصيانة', 'توزيع', 'اجتماع', 'زيارة', 'أخرى'] as const;
export const activitySchema = z.object({
  campId: z.coerce.number().int().positive('اختر المخيم'),
  kind: z.enum(ACTIVITY_KINDS, 'اختر نوع النشاط'),
  title: z.string().trim().min(3, 'اكتب عنوان النشاط').max(160),
  heldOn: z.coerce.date('اكتب تاريخ النشاط').max(new Date(Date.now() + 86400000), 'تاريخ النشاط في المستقبل'),
  participants: z.preprocess((v) => (v === '' || v == null ? null : v), z.coerce.number().int().min(0).max(100000).nullable()).default(null),
  notes: z.string().trim().max(2000).nullish().transform((v) => v || null),
});

/** A camp's details; its outline is drawn afterwards on the map. */
export const campSchema = z.object({
  name: z.string().trim().min(3, 'اكتب اسم المخيم').max(120),
  type: z.enum(CAMP_TYPES),
  region: z.string().trim().min(2, 'اكتب المنطقة').max(80),
  governorate: z.string().trim().min(2, 'اكتب المحافظة').max(80),
  capacity: z.coerce.number().int().min(1, 'السعة 1 على الأقل').max(500000),
  waterPoints: z.coerce.number().int().min(0).max(100000).default(0),
  latrines: z.coerce.number().int().min(0).max(100000).default(0),
  managerName: z.string().trim().max(80).default(''),
  phone: z.string().trim().max(20).default(''),
  latitude: z.coerce.number().min(-90).max(90),
  longitude: z.coerce.number().min(-180).max(180),
});
export const sectionSchema = z.object({
  name: z.string().trim().min(1, 'اكتب اسم القاطع').max(20),
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).default('#2BD199'),
  boundary: polygonSchema.nullable().optional(),
});

// ───────── Money in and out, aid received ─────────

export const CURRENCIES = ['ILS', 'USD', 'EUR', 'JOD'] as const;
export const CURRENCY_LABEL: Record<(typeof CURRENCIES)[number], string> = { ILS: '₪ شيكل', USD: '$ دولار', EUR: '€ يورو', JOD: 'د.أ دينار' };
export const FIN_IN = ['تبرع نقدي', 'تمويل مشروع', 'منحة مؤسسة', 'تحويل من الإدارة', 'إيراد آخر'] as const;
export const FIN_OUT = ['رواتب ومكافآت', 'مياه', 'كهرباء وطاقة', 'نظافة وصرف صحي', 'صيانة وإصلاح', 'شراء مواد إغاثة', 'نقل ومواصلات', 'دعم نقدي للأسر', 'مصاريف إدارية', 'مصروف آخر'] as const;
export const PAY_METHODS = ['نقدًا', 'تحويل بنكي', 'محفظة إلكترونية', 'شيك'] as const;
export const REVIEW_STATUS = ['RECORDED', 'REVIEWED', 'QUERIED'] as const;
export type ReviewStatus = (typeof REVIEW_STATUS)[number];
export const REVIEW_LABEL: Record<ReviewStatus, string> = { RECORDED: 'مسجّل', REVIEWED: 'مدقَّق', QUERIED: 'عليه استفسار' };

export const transactionSchema = z.object({
  campId: z.coerce.number().int().positive('اختر المخيم'),
  kind: z.enum(['IN', 'OUT']),
  amount: z.coerce.number().positive('المبلغ أكبر من صفر').max(100_000_000),
  currency: z.enum(CURRENCIES).default('ILS'),
  category: z.string().trim().min(2, 'اختر البند').max(40),
  party: z.string().trim().min(2, 'اكتب الجهة').max(120),
  method: z.enum(PAY_METHODS).default('نقدًا'),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ غير صحيح'),
  receiptNo: z.string().trim().max(40).nullish().transform((v) => v || null),
  note: z.string().trim().max(400).nullish().transform((v) => v || null),
});

export const intakeSchema = z.object({
  campId: z.coerce.number().int().positive('اختر المخيم'),
  receivedAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'التاريخ غير صحيح'),
  source: z.string().trim().min(2, 'اكتب الجهة المانحة').max(120),
  aidType: z.enum(AID_TYPES),
  item: z.string().trim().min(2, 'اكتب الصنف').max(120),
  quantity: z.coerce.number().positive('الكمية أكبر من صفر').max(10_000_000),
  unit: z.string().trim().min(1, 'اكتب الوحدة').max(20),
  projectId: z.coerce.number().int().nullish().transform((v) => v ?? null),
  note: z.string().trim().max(400).nullish().transform((v) => v || null),
});

// ───────── Complaints and oversight reports ─────────

export const COMPLAINT_CATEGORIES = ['نقص في المساعدات', 'عدالة التوزيع', 'تجاوزات أو مخالفات', 'مشكلة مع مؤسسة', 'خدمات المخيم (مياه، صرف، كهرباء)', 'أمن وحماية', 'مشكلة إدارية', 'أخرى'] as const;
export const COMPLAINT_STATUS = ['OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED'] as const;
export type ComplaintStatus = (typeof COMPLAINT_STATUS)[number];
export const COMPLAINT_LABEL: Record<ComplaintStatus, string> = { OPEN: 'جديدة', IN_REVIEW: 'قيد المتابعة', RESOLVED: 'تمت المعالجة', REJECTED: 'مرفوضة' };
export const complaintSchema = z.object({
  subject: z.string().trim().min(4, 'اكتب عنوان الشكوى').max(160),
  category: z.enum(COMPLAINT_CATEGORIES),
  priority: z.enum(['NORMAL', 'URGENT']).default('NORMAL'),
  body: z.string().trim().min(10, 'اشرح الشكوى (10 أحرف على الأقل)').max(5000),
});

export const REPORT_KINDS = ['تقرير أسبوعي', 'تقرير شهري', 'زيارة ميدانية', 'تقرير احتياجات المخيم', 'تقرير حادثة', 'تقرير خاص'] as const;
export const REPORT_STATUS = ['DRAFT', 'SUBMITTED', 'REVIEWED'] as const;
export type ReportStatus = (typeof REPORT_STATUS)[number];
export const REPORT_LABEL: Record<ReportStatus, string> = { DRAFT: 'مسودة', SUBMITTED: 'مرفوع للرقابة العليا', REVIEWED: 'اطّلعت عليه الرقابة العليا' };
export const reportSchema = z.object({
  campId: z.coerce.number().int().nullish().transform((v) => v ?? null),
  kind: z.enum(REPORT_KINDS),
  title: z.string().trim().min(4, 'اكتب عنوان التقرير').max(160),
  periodFrom: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صحيح'),
  periodTo: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صحيح'),
  summary: z.string().trim().min(10, 'اكتب ملخص التقرير').max(8000),
  findings: z.string().trim().max(8000).default(''),
  recommendations: z.string().trim().max(8000).default(''),
  includeStats: z.boolean().default(true),
});

// ───────── Camp staff, residents outside the camp, and registration checks ─────────

/** Positions in a camp's team (the oversight roster). */
export const CAMP_POSITIONS = ['مدير المخيم', 'نائب المدير', 'إداري بيانات', 'مسؤول لوجستي', 'مسؤول مالي', 'مسؤول قاطع', 'مسؤول أمن وحماية', 'مسؤول مياه وصرف صحي', 'مسؤول نظافة', 'مسؤول صحة', 'مسؤول تعليم وأنشطة', 'مندوب ميداني', 'متطوع', 'أخرى'] as const;
/** Why a family registered with the camp does not live in it. */
export const OUTSIDE_ROLES = [...CAMP_POSITIONS.filter((p) => p !== 'أخرى'), 'أسرة مسجّلة تقيم خارج المخيم مؤقتًا', 'أسرة تقيم عند أقارب قرب المخيم', 'أخرى'] as const;
export const staffSchema = z.object({
  name: z.string().trim().min(5, 'اكتب الاسم الثلاثي').max(120),
  nationalId: z.string().trim().nullish().transform((v) => v || null).refine((v) => !v || /^\d{9}$/.test(v), 'رقم الهوية 9 أرقام'),
  phone: z.string().trim().nullish().transform((v) => v || null).refine((v) => !v || /^05[69]\d{7}$/.test(v), 'الجوال بصيغة 059xxxxxxx'),
  position: z.string().trim().min(2, 'اختر الدور').max(60),
  sectionId: z.coerce.number().int().nullish().transform((v) => v || null),
  livesInCamp: z.boolean().default(true),
  householdId: z.coerce.number().int().nullish().transform((v) => v || null),
  since: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish().transform((v) => v || null),
  active: z.boolean().default(true),
  note: z.string().trim().max(300).nullish().transform((v) => v || null),
});

/** Palestinian ID numbers carry a Luhn check digit. */
/** A name compared the way people read it: no diacritics, alef/ya/ta-marbuta variants unified, single spaces. */
export const nameKey = (n: string) => n.normalize('NFKC').replace(/[ً-ٰٟـ]/g, '').replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/\s+/g, ' ').trim();
export const nameParts = (n: string) => nameKey(n).split(' ').filter(Boolean).length;

export function idChecksumOk(id: string) {
  if (!/^\d{9}$/.test(id)) return false;
  let sum = 0;
  for (let i = 0; i < 9; i++) { let d = Number(id[i]) * (i % 2 ? 2 : 1); if (d > 9) d -= 9; sum += d; }
  return sum % 10 === 0;
}

type CheckMember = FamilyMember & { name?: string; nationalId?: string | null; pregnant?: boolean; sex: string };
/**
 * Everything a registration must get right before it can go to oversight for approval. `errors` block
 * sending it; `warnings` are shown to check but do not block. Every item names the person to fix.
 */
export function registrationIssues(h: { phone?: string | null; origin?: string | null; headNationalId?: string | null; residesInCamp?: boolean; outsideRole?: string | null; /** A wife's household in a polygamous marriage: the husband is named, not listed as a member. */ isWife?: boolean; husbandName?: string | null; husbandNationalId?: string | null; members: CheckMember[] }, _knownIds: ReadonlySet<string> = new Set(), oldNames: ReadonlySet<string> = new Set()) {
  const items: Issue[] = [], warnItems: Issue[] = [];
  // The head's ID lives on the family (headNationalId), not on the head's member row.
  const filled = h.members.map((m) => (m.relation === 'رب الأسرة' && !m.nationalId ? { ...m, nationalId: h.headNationalId ?? null } : m));
  for (const m of missingIssues({ ...h, members: filled })) items.push({ text: `ناقص: ${m.text}`, member: m.member });
  if (!h.origin) items.push({ text: 'ناقص: السكن الأصلي', member: null });
  if (h.residesInCamp === false && !h.outsideRole) items.push({ text: 'حدّد دور الأسرة المسجّلة من خارج المخيم', member: null });
  const headIdx = h.members.findIndex((m) => m.relation === 'رب الأسرة');
  const head = headIdx >= 0 ? h.members[headIdx] : undefined;
  if (!head) items.push({ text: 'لا يوجد رب أسرة', member: null });
  const ids = new Map<string, number>();
  const names = new Map<string, number>();
  h.members.forEach((m, i) => {
    const w = who(m, i), add = (text: string) => items.push({ text: `${w}: ${text}`, member: i });
    // Every person is registered with a four-part name (name, father, grandfather, family). Names already on file are left alone.
    if (m.name && nameParts(m.name) < 4 && !oldNames.has(nameKey(m.name))) add(`الاسم «${m.name.trim()}» ليس رباعيًا: اكتب الاسم + الأب + الجد + العائلة (4 مقاطع)`);
    // The same full (four-part) name may not appear twice, not even inside one family.
    if (m.name && nameParts(m.name) >= 4) { const k = nameKey(m.name); if (names.has(k)) add(`الاسم «${m.name.trim()}» مكرر داخل الأسرة (الاسم الرباعي لا يتكرر)`); names.set(k, i); }
    if (!m.relation) add('صلة القرابة غير محددة');
    const id = m.relation === 'رب الأسرة' ? h.headNationalId : m.nationalId;
    if (id) {
      if (ids.has(id)) add(`رقم الهوية ${id} مكرر داخل الأسرة`);
      ids.set(id, i);
    }
    if (m.birthDate || m.birthYear) {
      const age = ageOf(m);
      if (age < 0 || age > 115) add('تاريخ الميلاد غير منطقي');
      if (head && head !== m && (m.relation === 'ابن' || m.relation === 'ابنة') && age >= ageOf(head)) add('الابن أكبر من رب الأسرة أو بعمره');
      if ((m.relation === 'زوجة' || m.relation === 'زوج') && age < 15) add('عمر الزوج/الزوجة أقل من 15');
      if (m.pregnant && (m.sex !== 'F' || age < 13 || age > 52)) add('الحمل لا يناسب الجنس أو العمر');
      if (m.relation === 'رب الأسرة' && age < 16) warnItems.push({ text: `${w}: رب الأسرة دون 16 عامًا — تأكد`, member: i });
    }
  });
  if (h.isWife || h.husbandNationalId || h.husbandName) {
    const hid = h.husbandNationalId ?? '';
    if (!h.husbandName || nameParts(h.husbandName) < 4) items.push({ text: 'اسم الزوج يجب أن يكون رباعيًا (أسرة الزوجة ضمن تعدد الزوجات)', member: null });
    if (!/^\d{9}$/.test(hid)) items.push({ text: 'ناقص: رقم هوية الزوج (9 أرقام)', member: null });
    if (hid && (hid === h.headNationalId || h.members.some((m) => m.nationalId === hid))) items.push({ text: 'الزوج لا يُسجَّل عضوًا في أسرة زوجته هنا: أسرتها كيان مستقل، ويُربط بزوجها برقم هويته', member: null });
    if (head && head.sex !== 'F') items.push({ text: 'رب الأسرة في أسرة الزوجة ضمن تعدد الزوجات يجب أن تكون الزوجة (أنثى)', member: headIdx });
  }
  if (!h.isWife && !h.husbandNationalId && head && ['متزوج', 'متعدد الزوجات'].includes(head.maritalStatus ?? '') && !h.members.some((m) => m.relation === 'زوجة' || m.relation === 'زوج')) warnItems.push({ text: 'رب الأسرة متزوج ولم يُسجَّل الزوج/الزوجة', member: null });
  return { errors: items.map((i) => i.text), warnings: warnItems.map((i) => i.text), items, warnItems };
}

// ───────── Announcing aid to the camps ─────────

export const QUOTA_STAGE = ['PENDING', 'PREPARING', 'SUBMITTED', 'APPROVED', 'RETURNED'] as const;
export type QuotaStage = (typeof QUOTA_STAGE)[number];
export const QUOTA_LABEL: Record<QuotaStage, string> = { PENDING: 'لم يبدأ التجهيز', PREPARING: 'قيد التجهيز', SUBMITTED: 'مرفوع للاعتماد', APPROVED: 'معتمد', RETURNED: 'مُعاد للتعديل' };

/** A new aid: what arrived, who gave it, the criteria and how it is shared between camps. */
export const announceSchema = z.object({
  name: z.string().trim().min(4, 'اكتب اسم المساعدة').max(160),
  donorName: z.string().trim().min(2, 'اكتب الجهة المانحة').max(120),
  orgId: z.coerce.number().int().nullish(),
  aidType: z.enum(AID_TYPES),
  unit: z.string().trim().min(1, 'اكتب وحدة التوزيع').max(20),
  quantity: z.coerce.number().int().min(1, 'اكتب الكمية الواصلة').max(10_000_000),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صحيح'),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'تاريخ غير صحيح'),
  deadline: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'اكتب آخر موعد لرفع الأسماء'),
  note: z.string().trim().max(1000).nullish().transform((v) => v || null),
  criteria: criteriaSchema,
  allocations: z.array(z.object({ campId: z.coerce.number().int(), quota: z.coerce.number().int().min(0).max(1_000_000) })).min(1, 'اختر مخيمًا واحدًا على الأقل'),
  publish: z.boolean().default(true),
});

/** A camp's own aid initiative (a group or person who brought aid to this camp only). */
export const initiativeSchema = z.object({
  name: z.string().trim().min(4, 'اكتب اسم المساعدة').max(160),
  donorName: z.string().trim().min(2, 'اكتب اسم المبادرة أو المتبرع').max(120),
  aidType: z.enum(AID_TYPES),
  unit: z.string().trim().min(1).max(20),
  quantity: z.coerce.number().int().min(1).max(1_000_000),
  startsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  endsAt: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  note: z.string().trim().max(1000).nullish(),
  criteria: criteriaSchema.optional(),
});

export const REQUEST_KINDS = ['PHONE', 'ADD_MEMBER', 'PREGNANT', 'NEWBORN', 'DEATH', 'INJURY', 'MOVE', 'OTHER'] as const;
export type RequestKind = (typeof REQUEST_KINDS)[number];
export const REQUEST_LABEL: Record<RequestKind, string> = {
  PHONE: 'تغيير رقم الجوال', ADD_MEMBER: 'إضافة فرد للأسرة', PREGNANT: 'حمل أو رضاعة', NEWBORN: 'مولود جديد', DEATH: 'وفاة', INJURY: 'إصابة أو مرض مزمن', MOVE: 'انتقال أو سفر', OTHER: 'أمر آخر',
};
