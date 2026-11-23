/**
 * Demo data for إيواء: four organizations, twelve displacement sites at their real places in the middle
 * area and Khan Younis, ~8,600 households with their members, projects and a year of deliveries.
 * All names and ID numbers are made up. Run: npm run db:seed -w @iwaa/api
 */
import { deriveFamily, isLiving, missingFields, vulnerability } from '@iwaa/shared';
import { hashPassword } from '../src/lib/auth.ts';
import { prisma } from '../src/db.ts';
import { rebuildCivilRegistry } from '../src/services/civil.ts';
import { seedCampOps } from '../src/services/demo-camps.ts';
import type { AidType, CampType, ProjectStage } from '../src/generated/prisma/client.ts';

let seed = 20261120;
const rnd = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
const TODAY = new Date('2026-11-20T10:00:00+02:00');
const daysAgo = (d: number, h = int(8, 16)) => { const t = new Date(TODAY); t.setDate(t.getDate() - d); t.setHours(h, int(0, 59), 0, 0); return t; };

const ORGS = [
  { name: 'جمعية الأمل للإغاثة', short: 'أم', color: '#0E9F75' },
  { name: 'مؤسسة النور الخيرية', short: 'نو', color: '#1683D8' },
  { name: 'هيئة التكافل الإنسانية', short: 'تك', color: '#6D4AE0' },
  { name: 'جمعية بيت الخير', short: 'خي', color: '#E8930C' },
];
const REGIONS = [
  ['النصيرات', 'الوسطى'], ['الزوايدة', 'الوسطى'], ['دير البلح', 'الوسطى'], ['المغازي', 'الوسطى'], ['البريج', 'الوسطى'],
  ['مواصي خانيونس', 'خانيونس'], ['خانيونس', 'خانيونس'],
] as const;
// [name, org, region, type, capacity, people living there now, lat, lng]
const CAMPS: [string, number, number, CampType, number, number, number, number][] = [
  ['مخيم السلام', 0, 0, 'TENT_CAMP', 5000, 4189, 31.4510, 34.3870],
  ['مدرسة الفاروق', 0, 0, 'SCHOOL', 1500, 1688, 31.4462, 34.3975],
  ['مخيم الصمود', 0, 1, 'TENT_CAMP', 6000, 3940, 31.4365, 34.3700],
  ['مخيم الكرامة', 1, 2, 'TENT_CAMP', 8000, 7120, 31.4135, 34.3452],
  ['مدرسة البخاري', 1, 2, 'SCHOOL', 1550, 881, 31.4195, 34.3545],
  ['مخيم الأخوة', 1, 3, 'TENT_CAMP', 5000, 4710, 31.4185, 34.3820],
  ['مخيم الأمراء', 2, 4, 'TENT_CAMP', 5000, 2550, 31.4370, 34.4075],
  ['مركز حاووز البركة', 2, 4, 'SHELTER_CENTER', 1470, 1445, 31.4420, 34.4020],
  ['مخيم العائدين', 2, 5, 'TENT_CAMP', 10000, 8752, 31.3640, 34.2860],
  ['مخيم الحداد', 3, 5, 'TENT_CAMP', 5000, 3511, 31.3520, 34.2790],
  ['مركز السكة', 3, 6, 'SHELTER_CENTER', 2500, 2390, 31.3470, 34.3050],
  ['مخيم بئر أبو صلاح', 3, 6, 'TENT_CAMP', 10000, 5388, 31.3380, 34.2960],
];
const MANAGERS = ['أ. خالد الشوا', 'أ. سمر النجار', 'أ. رامي حمدان', 'أ. هبة المصري', 'أ. ماجد عياد', 'أ. لينا قديح'];

const M = ['محمد', 'أحمد', 'خالد', 'يوسف', 'إبراهيم', 'سامي', 'رامي', 'عمر', 'حسن', 'ماهر', 'وائل', 'نضال', 'باسل', 'أيمن', 'مصطفى', 'علي', 'جهاد', 'إسماعيل'];
const F = ['فاطمة', 'آمنة', 'سعاد', 'نعمة', 'هدى', 'رنا', 'سماح', 'منى', 'وفاء', 'إيمان', 'أسماء', 'ريم', 'عبير', 'نسرين', 'خلود', 'سهى'];
const FA = ['محمود', 'عبد الله', 'سليم', 'جمال', 'كمال', 'رشيد', 'عيسى', 'سعيد', 'فايز', 'ناصر', 'زكي', 'عادل'];
const LN = ['أبو سالم', 'النجار', 'الحلو', 'شعبان', 'العطار', 'أبو جراد', 'المصري', 'حمدان', 'الشوا', 'عياد', 'الدحدوح', 'أبو عيشة', 'قديح', 'البطش', 'الأغا', 'الفرا', 'أبو شمالة', 'السقا', 'بركة', 'الهمص'];
const KM = ['آدم', 'كريم', 'زين', 'مالك', 'سليم', 'حمزة', 'ليث', 'يامن', 'عمار', 'أنس'], KF = ['جنى', 'لين', 'سارة', 'تالا', 'مريم', 'هيا', 'ميار', 'روان', 'شهد', 'ملك'];
const ORIGINS = ['شمال غزة', 'مدينة غزة', 'رفح', 'خانيونس الشرقية', 'بيت حانون', 'جباليا', 'بيت لاهيا', 'الشجاعية'];

/** An irregular ring around the centre, sized to the site's area (GeoJSON is [lng, lat]). */
function boundary(lat: number, lng: number, areaSqm: number) {
  const r = Math.sqrt(areaSqm / Math.PI);
  const pts: [number, number][] = [];
  const n = 11;
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    const k = 0.82 + rnd() * 0.36;
    pts.push([lng + ((Math.cos(a) * r * k * 1.25) / (111320 * Math.cos((lat * Math.PI) / 180))), lat + (Math.sin(a) * r * k * 0.85) / 111320]);
  }
  pts.push(pts[0]!);
  return { radius: r, geo: { type: 'Polygon', coordinates: [pts] } };
}

async function main() {
  console.log('Clearing old data…');
  await prisma.auditLog.deleteMany();
  await prisma.importBatch.deleteMany();
  await prisma.residence.deleteMany();
  await prisma.delivery.deleteMany();
  await prisma.projectQuota.deleteMany();
  await prisma.project.deleteMany();
  await prisma.donor.deleteMany();
  await prisma.person.deleteMany();
  await prisma.household.deleteMany();
  await prisma.conversation.deleteMany();
  await prisma.campTransaction.deleteMany();
  await prisma.aidIntake.deleteMany();
  await prisma.nomination.deleteMany();
  await prisma.complaint.deleteMany();
  await prisma.oversightReport.deleteMany();
  await prisma.user.deleteMany();
  await prisma.camp.deleteMany();
  await prisma.region.deleteMany();
  await prisma.organization.deleteMany();

  const orgs = [] as { id: number }[];
  for (const o of ORGS) orgs.push(await prisma.organization.create({ data: o }));
  const regions = [] as { id: number }[];
  for (const [name, governorate] of REGIONS) regions.push(await prisma.region.create({ data: { name, governorate } }));

  const camps = [] as { id: number; orgId: number; lat: number; lng: number; radius: number; type: CampType; persons: number; name: string }[];
  for (const [name, o, r, type, capacity, persons, lat, lng] of CAMPS) {
    const areaSqm = Math.round(capacity * (type === 'TENT_CAMP' ? 3.3 : 2.1));
    const b = boundary(lat, lng, areaSqm * 2.4); // the fenced site is larger than the covered living space
    const c = await prisma.camp.create({
      data: {
        name, type, orgId: orgs[o]!.id, regionId: regions[r]!.id, capacity, areaSqm,
        waterPoints: Math.max(3, Math.round(capacity / int(260, 420))), latrines: Math.max(8, Math.round(capacity / int(18, 30))),
        latitude: lat, longitude: lng, boundary: b.geo, managerName: pick(MANAGERS), phone: `059${int(1000000, 9999999)}`,
      },
    });
    camps.push({ id: c.id, orgId: c.orgId, lat, lng, radius: b.radius, type, persons, name });
  }

  const pw = await hashPassword('Iwaa@2026');
  await prisma.user.createMany({
    data: [
      { name: 'أدمن المنصة', email: 'admin@iwaa.test', passwordHash: pw, role: 'PLATFORM_ADMIN' },
      { name: 'م. ياسر الأغا', email: 'org@iwaa.test', passwordHash: pw, role: 'ORG_ADMIN', orgId: orgs[0]!.id },
      // One data-entry account per camp: data@iwaa.test is مخيم السلام, data2…data12 the others.
      ...camps.map((c, i) => ({ name: `مدخل بيانات ${c.name}`.replace('مدخل بيانات مخيم السلام', 'أ. ريم أبو شمالة'), email: i ? `data${i + 1}@iwaa.test` : 'data@iwaa.test', passwordHash: pw, role: 'DATA_ADMIN' as const, orgId: c.orgId, campId: c.id })),
      { name: 'أ. خالد الشوا', email: 'camp@iwaa.test', passwordHash: pw, role: 'CAMP_MANAGER', orgId: orgs[0]!.id, campId: camps[0]!.id },
      { name: 'سمر النجار', email: 'field@iwaa.test', passwordHash: pw, role: 'FIELD_AGENT', orgId: orgs[0]!.id, campId: camps[0]!.id },
    ],
  });

  const donors = [] as { id: number }[];
  for (const d of [
    { name: 'صندوق الإغاثة الإقليمي', kind: 'مؤسسة', color: '#0E9F75', funding: 420000 },
    { name: 'مبادرة دفء غزة', kind: 'مبادرة', color: '#E8930C', funding: 260000 },
    { name: 'شبكة المانحين الأفراد', kind: 'أفراد', color: '#6D4AE0', funding: 118000 },
    { name: 'برنامج تغذية الطفل', kind: 'مؤسسة', color: '#E0344F', funding: 90000 },
    { name: 'شركاء الأمن الغذائي', kind: 'مؤسسة', color: '#1683D8', funding: 150000 },
  ]) donors.push(await prisma.donor.create({ data: d }));

  // ── Households and people ──
  console.log('Creating households…');
  type H = { code: string; campIdx: number; headName: string; headNationalId: string; phone: string; altPhone: string | null; femaleHeaded: boolean; noIncome: boolean; origin: string; displacedOn: Date; shelterUnit: string; latitude: number; longitude: number; verification: 'VERIFIED' | 'PENDING'; members: { name: string; sex: string; age: number; relation: string; birthYear?: number; birthDate?: Date | null; lifeStatus?: string; nationalId?: string; maritalStatus?: string; injury?: string; disability?: string; chronic?: string; pregnant?: boolean; orphan?: boolean }[] };
  const hh: H[] = [];
  const ids = new Set<string>();
  let codeN = 10001;
  camps.forEach((c, ci) => {
    const n = Math.round(c.persons / 5.4);
    for (let i = 0; i < n; i++) {
      const fh = rnd() < 0.27;
      const ln = pick(LN);
      const headFirst = fh ? pick(F) : pick(M);
      const head: H['members'][number] = { name: `${headFirst} ${pick(FA)} ${ln}`, sex: fh ? 'F' : 'M', age: int(22, 70), relation: 'رب الأسرة' };
      const members: H['members'] = [head];
      if (!fh) members.push({ name: `${pick(F)} ${pick(FA)} ${pick(LN)}`, sex: 'F', age: Math.max(18, head.age - int(1, 9)), relation: 'زوجة', pregnant: rnd() < 0.12 });
      const kids = int(0, 7);
      // Children carry their father's name; where a woman heads the family he is absent or deceased.
      const fatherFirst = fh ? pick(M) : headFirst;
      for (let k = 0; k < kids; k++) { const boy = rnd() < 0.5; members.push({ name: `${boy ? pick(KM) : pick(KF)} ${fatherFirst} ${ln}`, sex: boy ? 'M' : 'F', age: int(0, 17), relation: boy ? 'ابن' : 'ابنة' }); }
      const husbandFate = fh ? (rnd() < 0.62 ? 'متوفى' : rnd() < 0.25 ? pick(['مفقود', 'أسير']) : null) : null;
      if (husbandFate) members.splice(1, 0, { name: `${fatherFirst} ${pick(FA)} ${pick(FA)} ${ln}`, sex: 'M', age: head.age + int(1, 8), relation: 'زوج', lifeStatus: husbandFate, maritalStatus: 'متزوج' });
      if (rnd() < 0.18) members.push({ name: `${pick(F)} ${pick(FA)} ${ln}`, sex: 'F', age: int(65, 88), relation: 'أم رب الأسرة' });
      // Marital status: a woman heading the family is mostly widowed (the war) or divorced; wives married.
      head.maritalStatus = fh ? (husbandFate === 'متوفى' ? 'متزوج' : husbandFate ? 'متزوج' : rnd() < 0.8 ? 'مطلق' : 'منفصل') : 'متزوج';
      for (const m of members) {
        if (!m.maritalStatus) m.maritalStatus = m.relation === 'زوجة' ? 'متزوج' : m.relation === 'أم رب الأسرة' ? (rnd() < 0.7 ? 'أرمل' : 'متزوج') : 'أعزب';
        if (m.age >= 16) { let n: string; do { n = `${pick(['4', '8', '9'])}${String(int(0, 99999999)).padStart(8, '0')}`; } while (ids.has(n)); ids.add(n); m.nationalId = n; }
        if (rnd() < 0.045) m.injury = pick(['إصابة حرب', 'بتر طرف', 'حروق', 'كسور', 'إصابة بالرأس', 'فقدان البصر']);
      }
      for (const m of members) { if (rnd() < 0.06) m.disability = pick(['إعاقة حركية', 'إعاقة بصرية', 'إعاقة سمعية', 'إعاقة ذهنية']); if (m.age > 40 && rnd() < 0.22) m.chronic = pick(['سكري', 'ضغط', 'قلب', 'كلى', 'ربو']); }
      let id: string; do { id = `${pick(['4', '8', '9'])}${String(int(0, 99999999)).padStart(8, '0')}`; } while (ids.has(id)); ids.add(id); head.nationalId = id;
      // Full birth dates (a few records still lack one, or lack an adult's ID, and show as incomplete).
      const sloppy = rnd() < 0.07;
      for (const m of members) {
        m.lifeStatus ??= 'حي';
        m.birthYear = 2026 - m.age;
        m.birthDate = sloppy && m !== head && rnd() < 0.5 ? null : new Date(Date.UTC(m.birthYear, int(0, 10), int(1, 28)));
        if (sloppy && m !== head && m.age >= 16 && rnd() < 0.5) delete m.nationalId;
      }
      const derived = deriveFamily(members.map((m) => ({ ...m, birthYear: m.birthYear! })));
      members.splice(0, members.length, ...derived);
      // Tents spread over the site; rooms of a school or centre close to its building.
      const spread = c.type === 'TENT_CAMP' ? 0.85 : 0.35;
      const a = rnd() * Math.PI * 2, d = Math.sqrt(rnd()) * c.radius * spread;
      hh.push({
        code: `IW-${codeN++}`, campIdx: ci, headName: head.name, headNationalId: id, phone: `05${pick(['9', '6'])}${int(1000000, 9999999)}`, altPhone: rnd() < 0.4 ? `05${pick(['9', '6'])}${int(1000000, 9999999)}` : null,
        femaleHeaded: fh, noIncome: rnd() < 0.78, origin: pick(ORIGINS), displacedOn: daysAgo(int(90, 760)),
        shelterUnit: c.type === 'TENT_CAMP' ? `خيمة ${String.fromCharCode(0x0623 + int(0, 6))}-${int(1, 140)}` : `غرفة ${int(1, 30)}`,
        latitude: c.lat + (Math.sin(a) * d * 0.85) / 111320, longitude: c.lng + (Math.cos(a) * d * 1.25) / (111320 * Math.cos((c.lat * Math.PI) / 180)),
        verification: rnd() < 0.95 ? 'VERIFIED' : 'PENDING', members,
      });
    }
  });

  // ── Projects ──
  type P = { name: string; org: number; donor: number; aidType: AidType; stage: ProjectStage; target: number; unit: string; budget: number; startsAt: Date; endsAt: Date; rules: [string, 'BLOCK' | 'WARN'][]; share: number; history?: boolean };
  const projects: P[] = [];
  // A year of monthly food baskets per organization (the history behind the charts).
  for (let m = 11; m >= 1; m--) {
    for (let o = 0; o < 4; o++) {
      const start = daysAgo(m * 30 + 10), end = daysAgo(m * 30 - 10);
      const kind = ([['FOOD', 'سلة غذائية', 'سلة'], ['WATER', 'قسائم مياه شرب', 'قسيمة'], ['FOOD', 'سلة غذائية', 'سلة'], ['HYGIENE', 'طرود نظافة', 'طرد'], ['FOOD', 'سلة غذائية', 'سلة'], ['SHELTER', 'مستلزمات إيواء', 'حقيبة']] as const)[(m + o) % 6]!;
      projects.push({ name: `${kind[1]} — دفعة ${start.toLocaleDateString('ar-EG-u-nu-latn', { month: 'long', year: 'numeric' })}`, org: o, donor: o % 2 === 0 ? 0 : 4, aidType: kind[0], stage: 'CLOSED', target: 0, unit: kind[2], budget: 0, startsAt: start, endsAt: end, rules: [['مسجلة ومتحقق منها في المخيم', 'BLOCK']], share: 0.42 + rnd() * 0.3, history: true });
    }
  }
  projects.push(
    { name: 'سلة غذائية — دفعة نوفمبر', org: 0, donor: 0, aidType: 'FOOD', stage: 'DELIVERY', target: 1800, unit: 'سلة', budget: 63000, startsAt: daysAgo(15), endsAt: daysAgo(-8), rules: [['لم تستلم سلة غذائية خلال آخر 21 يومًا', 'BLOCK'], ['مسجلة ومتحقق منها في المخيم', 'BLOCK'], ['أولوية لمؤشر هشاشة 50 فأكثر', 'WARN']], share: 0.62 },
    { name: 'حقيبة الشتاء (بطانيات وفرشات)', org: 1, donor: 1, aidType: 'SHELTER', stage: 'REVIEW', target: 2400, unit: 'حقيبة', budget: 96000, startsAt: daysAgo(10), endsAt: daysAgo(-15), rules: [['تسكن خيمة أو مركزًا بلا تدفئة', 'BLOCK'], ['عدد الأفراد 4 فأكثر', 'WARN'], ['لم تستفد من حقيبة شتاء هذا الموسم', 'BLOCK']], share: 0 },
    { name: 'مستلزمات نظافة نسائية', org: 2, donor: 2, aidType: 'HYGIENE', stage: 'NOMINATION', target: 1200, unit: 'طرد', budget: 18000, startsAt: daysAgo(5), endsAt: daysAgo(-11), rules: [['في الأسرة امرأة أو فتاة بعمر 12–50', 'BLOCK'], ['لم تستفد خلال 30 يومًا', 'BLOCK']], share: 0 },
    { name: 'حليب وحفاضات للرضّع', org: 0, donor: 3, aidType: 'BABY', stage: 'NOMINATION', target: 650, unit: 'طرد', budget: 22750, startsAt: daysAgo(4), endsAt: daysAgo(-10), rules: [['في الأسرة طفل دون سنتين', 'BLOCK'], ['أولوية للحوامل والمرضعات', 'WARN']], share: 0 },
    { name: 'كسوة أطفال الشتاء', org: 3, donor: 1, aidType: 'CLOTHES', stage: 'APPROVAL', target: 3000, unit: 'كسوة', budget: 75000, startsAt: daysAgo(-5), endsAt: daysAgo(-30), rules: [['في الأسرة طفل دون 14 سنة', 'BLOCK'], ['أسرة أيتام أو تعيلها امرأة', 'WARN']], share: 0 },
    { name: 'خيام بديلة للمتضررين من المطر', org: 2, donor: 0, aidType: 'SHELTER', stage: 'ASSIGNED', target: 400, unit: 'خيمة', budget: 88000, startsAt: daysAgo(-2), endsAt: daysAgo(-20), rules: [['خيمة متضررة بتقرير ميداني', 'BLOCK'], ['صورة الضرر مرفقة', 'WARN']], share: 0 },
    { name: 'طرود خضار طازجة', org: 3, donor: 4, aidType: 'FOOD', stage: 'DELIVERY', target: 1500, unit: 'طرد', budget: 27000, startsAt: daysAgo(8), endsAt: daysAgo(-6), rules: [['مسجلة في المخيم', 'BLOCK']], share: 0.55 },
    { name: 'قسائم مياه شرب — أكتوبر', org: 1, donor: 4, aidType: 'WATER', stage: 'CLOSED', target: 2000, unit: 'قسيمة', budget: 14000, startsAt: daysAgo(50), endsAt: daysAgo(20), rules: [['المخيم بلا شبكة مياه', 'BLOCK']], share: 0.95 },
    { name: 'دعم نقدي للأسر الحرجة', org: 0, donor: 2, aidType: 'CASH', stage: 'DRAFT', target: 500, unit: 'دفعة', budget: 50000, startsAt: daysAgo(-11), endsAt: daysAgo(-25), rules: [['مؤشر الهشاشة 70 فأكثر', 'BLOCK'], ['بلا مصدر دخل', 'BLOCK'], ['لم تستلم دعمًا نقديًا من قبل', 'BLOCK']], share: 0 },
  );

  // Plan deliveries in memory so each household's last-aid date (and score) is right before inserting.
  const deliveries: { p: number; h: number; at: Date; method: 'QR' | 'SMS' | 'SIGNATURE' }[] = [];
  const lastAid = new Map<number, Date>();
  projects.forEach((p, pi) => {
    const campIdx = camps.map((c, i) => (c.orgId === orgs[p.org]!.id ? i : -1)).filter((i) => i >= 0);
    const pool = hh.map((h, i) => (campIdx.includes(h.campIdx) ? i : -1)).filter((i) => i >= 0);
    if (p.history) p.target = Math.round(pool.length * p.share);
    if (!p.share) return;
    const take = Math.min(pool.length, Math.round((p.target || pool.length) * p.share));
    const span = Math.max(1, Math.round((Math.min(TODAY.getTime(), p.endsAt.getTime()) - p.startsAt.getTime()) / 86400000));
    for (let k = 0; k < take; k++) {
      const h = pool.splice(int(0, pool.length - 1), 1)[0]!;
      const at = new Date(p.startsAt.getTime() + int(0, span) * 86400000); at.setHours(int(8, 15), int(0, 59));
      if (at > TODAY) continue;
      deliveries.push({ p: pi, h, at, method: rnd() < 0.8 ? 'QR' : rnd() < 0.5 ? 'SMS' : 'SIGNATURE' });
      if (!lastAid.has(h) || lastAid.get(h)! < at) lastAid.set(h, at);
    }
    if (p.history) p.budget = p.target * (p.aidType === 'WATER' ? 7 : 35);
  });

  const campIds = camps.map((c) => c.id);
  const entryBy = new Map((await prisma.user.findMany({ where: { role: 'DATA_ADMIN' } })).map((u) => [u.campId!, u.id]));
  for (let i = 0; i < hh.length; i += 800) {
    const chunk = hh.slice(i, i + 800);
    await prisma.household.createMany({
      data: chunk.map((h, j) => {
        const la = lastAid.get(i + j) ?? null;
        const v = vulnerability({ femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, daysSinceAid: la ? Math.floor((TODAY.getTime() - la.getTime()) / 86400000) : null, members: h.members });
        const missing = missingFields({ phone: h.phone, members: h.members.map((m) => ({ ...m, birthYear: m.birthYear! })) });
        const { members: _m, campIdx, ...rest } = h;
        return { ...rest, campId: campIds[campIdx]!, vulnerability: v.score, size: h.members.filter(isLiving).length, lastAidAt: la, createdAt: h.displacedOn, missing, incomplete: missing.length > 0, createdById: entryBy.get(campIds[campIdx]!) ?? null };
      }),
    });
  }
  const saved = await prisma.household.findMany({ select: { id: true, code: true }, orderBy: { id: 'asc' } });
  const idOf = new Map(saved.map((s) => [s.code, s.id]));
  const hhIds = hh.map((h) => idOf.get(h.code)!);
  console.log(`  ${hh.length} households`);

  await prisma.residence.createMany({ data: hh.map((h, i) => ({ householdId: hhIds[i]!, campId: campIds[h.campIdx]!, since: h.displacedOn, byId: entryBy.get(campIds[h.campIdx]!) ?? null })) });
  const people = hh.flatMap((h, i) => h.members.map((m) => ({ householdId: hhIds[i]!, name: m.name, sex: m.sex, birthYear: m.birthYear!, birthDate: m.birthDate ?? null, lifeStatus: m.lifeStatus ?? 'حي', joinedOn: h.displacedOn, relation: m.relation, nationalId: m.nationalId ?? null, maritalStatus: m.maritalStatus ?? null, injury: m.injury ?? null, disability: m.disability ?? null, chronic: m.chronic ?? null, pregnant: !!m.pregnant, orphan: !!m.orphan })));
  for (let i = 0; i < people.length; i += 3000) await prisma.person.createMany({ data: people.slice(i, i + 3000) });
  console.log(`  ${people.length} people`);

  // Projects, quotas and deliveries.
  const field = await prisma.user.findUnique({ where: { email: 'field@iwaa.test' } });
  const projectIds: number[] = [];
  for (const p of projects) {
    const { org, donor, rules, share: _s, history: _h, ...rest } = p;
    const created = await prisma.project.create({ data: { ...rest, orgId: orgs[org]!.id, donorId: donors[donor]!.id, rules: rules.map(([text, kind]) => ({ text, kind })) } });
    projectIds.push(created.id);
    const own = camps.filter((c) => c.orgId === orgs[org]!.id);
    const total = own.reduce((a, c) => a + c.persons, 0);
    let left = p.target;
    const stageIdx = ['DRAFT', 'APPROVAL', 'ASSIGNED', 'NOMINATION', 'REVIEW', 'DELIVERY', 'CLOSED'].indexOf(p.stage);
    await prisma.projectQuota.createMany({
      data: own.map((c, i) => {
        const quota = i === own.length - 1 ? left : Math.round((p.target * c.persons) / total);
        left -= quota;
        const nominated = stageIdx >= 4 ? quota : stageIdx === 3 ? Math.round(quota * (0.35 + rnd() * 0.5)) : 0;
        const accepted = stageIdx >= 5 ? Math.round(quota * 0.97) : stageIdx === 4 ? Math.round(nominated * (0.45 + rnd() * 0.3)) : 0;
        return { projectId: created.id, campId: c.id, quota, nominated, accepted };
      }),
    });
  }
  const hhCamp = hh.map((h) => campIds[h.campIdx]!);
  const rows = deliveries.map((d) => ({ projectId: projectIds[d.p]!, householdId: hhIds[d.h]!, campId: hhCamp[d.h]!, method: d.method, deliveredAt: d.at, agentId: hhCamp[d.h] === camps[0]!.id ? field?.id ?? null : null }));
  for (let i = 0; i < rows.length; i += 4000) await prisma.delivery.createMany({ data: rows.slice(i, i + 4000), skipDuplicates: true });
  console.log(`  ${rows.length} deliveries in ${projects.length} projects`);
  console.log(`  ${await rebuildCivilRegistry()} people in the civil registry`);
  console.log('  camp ops', await seedCampOps());
  console.log('Done. Sign in with admin@iwaa.test / Iwaa@2026');
}

main().then(() => prisma.$disconnect()).catch(async (e) => { console.error(e); await prisma.$disconnect(); process.exit(1); });
// Demo supervisors: run prisma/upgrade-supervisors.ts after seeding (م. هاني: أول 4 مخيمات، م. دعاء: التالية).
