import { FIN_IN, FIN_OUT, toPolygon } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { hashPassword } from '../lib/auth.ts';
import { reassignSections } from './geo.ts';
import { campStatsFor } from './oversight.ts';

/**
 * Demo data for sections, oversight, money and aid received. Only adds what is missing, so it can run
 * on a database that already has real entries: npx tsx --env-file=.env prisma/upgrade-camps.ts
 */
export async function seedCampOps() {
  let s = 4242;
  const rnd = () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
  const pick = <T,>(a: readonly T[]) => a[Math.floor(rnd() * a.length)]!;
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const ago = (d: number) => new Date(Date.UTC(2026, 10, 21) - d * 86400000);

  // Oversight account (platform-wide).
  if (!(await prisma.user.findUnique({ where: { email: 'monitor@iwaa.test' } }))) {
    await prisma.user.create({ data: { name: 'هيئة الرقابة والتدقيق', email: 'monitor@iwaa.test', role: 'MONITOR', passwordHash: await hashPassword('Iwaa@2026') } });
  }
  const monitor = await prisma.user.update({ where: { email: 'monitor@iwaa.test' }, data: { name: 'الرقابة العليا' } });
  const pw = await hashPassword('Iwaa@2026');

  const camps = await prisma.camp.findMany({ include: { sections: true } });
  let sections = 0, tx = 0, intakes = 0;
  for (const c of camps) {
    // Four sections, A / B1 / B2 / C, splitting the camp's area.
    if (!c.sections.length) {
      const ring = (c.boundary as { coordinates: [number, number][][] }).coordinates[0]!;
      const lats = ring.map((p) => p[1]), lngs = ring.map((p) => p[0]);
      const [s0, n0, w0, e0] = [Math.min(...lats), Math.max(...lats), Math.min(...lngs), Math.max(...lngs)];
      const mLat = (s0 + n0) / 2, mLng = (w0 + e0) / 2;
      const box = (a: number, b: number, w: number, e: number) => toPolygon([[b, w], [b, e], [a, e], [a, w]]);
      const parts: [string, string, ReturnType<typeof box>][] = [
        ['A', '#2BD199', box(mLat, n0, w0, mLng)], ['B1', '#1683D8', box(mLat, n0, mLng, e0)], ['B2', '#F6B144', box(s0, mLat, mLng, e0)], ['C', '#A28BFF', box(s0, mLat, w0, mLng)],
      ];
      for (const [name, color, boundary] of parts) await prisma.campSection.create({ data: { campId: c.id, name, color, boundary } });
      await reassignSections(c.id);
      sections += 4;
    }
    // One oversight member per camp: cmonitor@ for the first camp, cmonitor2@… for the others.
    const idx = camps.indexOf(c);
    const email = idx ? `cmonitor${idx + 1}@iwaa.test` : 'cmonitor@iwaa.test';
    if (!(await prisma.user.findUnique({ where: { email } }))) await prisma.user.create({ data: { name: idx ? `رقابة ${c.name}` : 'أ. منى الدحدوح', email, role: 'CAMP_MONITOR', campId: c.id, passwordHash: pw } });
    const manager = await prisma.user.findFirst({ where: { campId: c.id, role: 'CAMP_MANAGER' } }) ?? await prisma.user.findFirst({ where: { orgId: c.orgId, role: 'ORG_ADMIN' } });
    const by = manager?.id ?? monitor.id;

    // Money in and out over the last two months.
    if (!(await prisma.campTransaction.count({ where: { campId: c.id } }))) {
      const DONORS = ['مؤسسة قطر الخيرية', 'الهلال الأحمر الإماراتي', 'متبرعون أفراد', 'وكالة الغوث', 'إدارة المؤسسة', 'صندوق الطوارئ'];
      const VENDORS = ['محطة تحلية النور', 'مولّد الحي', 'شركة النظافة الحديثة', 'مخبز الأمل', 'ورشة صيانة', 'سائق نقل', 'فريق المتطوعين'];
      const rows = [];
      for (let i = 0; i < int(16, 26); i++) {
        const inn = rnd() < 0.35, d = int(0, 60), cur = inn && rnd() < 0.4 ? 'USD' : 'ILS';
        rows.push({ campId: c.id, kind: inn ? 'IN' : 'OUT', amount: inn ? int(20, 300) * 100 : int(3, 90) * 50, currency: cur, category: inn ? pick(FIN_IN) : pick(FIN_OUT), party: inn ? pick(DONORS) : pick(VENDORS), method: pick(['نقدًا', 'تحويل بنكي', 'محفظة إلكترونية']), date: ago(d), receiptNo: rnd() < 0.8 ? `R-${int(1000, 9999)}` : null, note: null, byId: by,
          ...(d > 10 && rnd() < 0.55 ? { status: 'REVIEWED', reviewedById: monitor.id, reviewedAt: ago(d - 3) } : rnd() < 0.08 ? { status: 'QUERIED', reviewNote: 'أرفقوا صورة الإيصال من فضلكم.', reviewedById: monitor.id, reviewedAt: ago(Math.max(0, d - 2)) } : {}) });
      }
      await prisma.campTransaction.createMany({ data: rows });
      tx += rows.length;
    }

    // Aid received in kind.
    if (!(await prisma.aidIntake.count({ where: { campId: c.id } }))) {
      const ITEMS = [['FOOD', 'سلال غذائية', 'سلة', 35], ['FOOD', 'طحين 25 كغ', 'كيس', 18], ['WATER', 'مياه شرب 6 لتر', 'جالون', 1.5], ['HYGIENE', 'طرود نظافة', 'طرد', 15], ['BABY', 'حليب أطفال', 'علبة', 9], ['BABY', 'حفاضات', 'كرتونة', 12], ['SHELTER', 'شوادر', 'شادر', 22], ['SHELTER', 'فرشات وأغطية', 'طقم', 30], ['CLOTHES', 'كسوة أطفال', 'قطعة', 8]] as const;
      const SOURCES = ['برنامج الأغذية العالمي', 'الهلال الأحمر المصري', 'مؤسسة النور الخيرية', 'جمعية الأمل للإغاثة', 'تبرعات أهل الخير', 'اليونيسف'];
      const rows = [];
      for (let i = 0; i < int(8, 14); i++) {
        const [type, item, unit, price] = pick(ITEMS), q = int(2, 40) * 10, d = int(0, 75);
        rows.push({ campId: c.id, receivedAt: ago(d), source: pick(SOURCES), aidType: type, item, quantity: q, unit, valueUsd: Math.round(q * price), byId: by, ...(d > 12 && rnd() < 0.6 ? { status: 'REVIEWED', reviewedById: monitor.id, reviewedAt: ago(d - 4) } : {}) });
      }
      await prisma.aidIntake.createMany({ data: rows });
      intakes += rows.length;
    }
  }
  // A few complaints and reports where a camp manager exists.
  let complaints = 0, reports = 0;
  for (const c of camps) {
    const manager = await prisma.user.findFirst({ where: { campId: c.id, role: 'CAMP_MANAGER' } });
    const member = await prisma.user.findFirst({ where: { campId: c.id, role: 'CAMP_MONITOR' } });
    if (!manager || !member || (await prisma.complaint.count({ where: { campId: c.id } }))) continue;
    const list = [
      { subject: 'تأخر وصول حصة المياه للقاطع C منذ 4 أيام', category: 'خدمات المخيم (مياه، صرف، كهرباء)', priority: 'URGENT', body: 'لم يصل صهريج المياه إلى القاطع C منذ أربعة أيام، والأسر تشتري المياه على حسابها. نطلب متابعة المورّد.', status: 'IN_REVIEW', replies: [[member.id, 'تواصلنا مع المورّد وطلبنا جدول التوزيع. سنزور القاطع غدًا صباحًا.'], [manager.id, 'شكرًا، الأهالي بانتظاركم عند الخيمة الإدارية.']] },
      { subject: 'توزيع سلال من مؤسسة خارجية دون تنسيق مع إدارة المخيم', category: 'عدالة التوزيع', priority: 'NORMAL', body: 'وزّعت جهة خارجية سلالًا على جزء من الأسر دون الرجوع لكشوف المخيم، ما سبّب احتقانًا بين الأسر.', status: 'OPEN', replies: [] },
      { subject: 'نقص في حليب الأطفال للرضّع', category: 'نقص في المساعدات', priority: 'NORMAL', body: 'عدد الرضّع المسجلين 42 والكمية الواصلة تكفي 25 فقط.', status: 'RESOLVED', resolution: 'نُسّق مع مؤسسة الأمل لإضافة 20 علبة ضمن مشروع حليب وحفاضات الرضّع.', replies: [[member.id, 'رُفع الطلب لمؤسسة الأمل.']] },
    ] as const;
    for (const [i, x] of list.entries()) {
      const at = new Date(Date.UTC(2026, 10, 14 + i * 2, 9));
      const row = await prisma.complaint.create({ data: { campId: c.id, byId: manager.id, subject: x.subject, category: x.category, priority: x.priority, body: x.body, status: x.status, createdAt: at, ...('resolution' in x ? { resolution: x.resolution, closedById: member.id, closedAt: new Date(+at + 3 * 86400000) } : {}) } });
      for (const [j, [by, body]] of x.replies.entries()) await prisma.complaintReply.create({ data: { complaintId: row.id, byId: by, body, createdAt: new Date(+at + (j + 1) * 7200000) } });
      complaints++;
    }
    if (!(await prisma.oversightReport.count({ where: { campId: c.id } }))) {
      await prisma.oversightReport.create({ data: {
        authorId: member.id, campId: c.id, kind: 'زيارة ميدانية', title: `زيارة ميدانية إلى ${c.name}`, periodFrom: new Date(Date.UTC(2026, 10, 15)), periodTo: new Date(Date.UTC(2026, 10, 20)),
        summary: `زار عضو الرقابة ${c.name} واطّلع على سير التسجيل والتوزيع وسجل الصادر والوارد.`,
        findings: '- سجلات التوزيع مطابقة لكشوف المستفيدين في العينة المفحوصة.\n- ثلاثة قيود مالية بلا إيصالات مرفقة.\n- ضغط على نقاط المياه في القاطع C.',
        recommendations: '- إرفاق الإيصالات لكل قيد مالي قبل نهاية الأسبوع.\n- إضافة نقطة مياه في القاطع C.\n- تحديث مواقع الخيام الجديدة عبر قارئ الخيام.',
        status: 'SUBMITTED', submittedAt: new Date(Date.UTC(2026, 10, 20, 15)), stats: await campStatsFor(c.id, new Date(Date.UTC(2026, 10, 15)), new Date(Date.UTC(2026, 10, 20))),
      } });
      reports++;
    }
  }
  // Each camp's team, for the oversight roster (the first camp's manager lives outside the camp).
  let staff = 0;
  const FIRST = ['محمد', 'أحمد', 'خالد', 'سامي', 'رامي', 'وائل', 'ماهر', 'عماد', 'باسل', 'هشام', 'طارق', 'إبراهيم'], LAST = ['أبو سالم', 'النجار', 'الحلو', 'شعبان', 'العطار', 'أبو جراد', 'المصري', 'حمدان'];
  for (const [ci, c] of camps.entries()) {
    if (await prisma.campStaff.count({ where: { campId: c.id } })) continue;
    const by = (await prisma.user.findFirst({ where: { role: 'PLATFORM_ADMIN' } }))!.id;
    // The roster uses the camp's real accounts where they exist.
    const mgr = await prisma.user.findFirst({ where: { campId: c.id, role: 'CAMP_MANAGER' } }), dat = await prisma.user.findFirst({ where: { campId: c.id, role: 'DATA_ADMIN' } });
    const team: [string, string, boolean][] = [
      [mgr?.name ?? c.managerName, 'مدير المخيم', ci !== 0], [`${pick(FIRST)} ${pick(FIRST)} ${pick(LAST)}`, 'نائب المدير', true], [dat?.name ?? `${pick(FIRST)} ${pick(FIRST)} ${pick(LAST)}`, 'إداري بيانات', true],
      [`${pick(FIRST)} ${pick(FIRST)} ${pick(LAST)}`, 'مسؤول لوجستي', rnd() < 0.7], [`${pick(FIRST)} ${pick(FIRST)} ${pick(LAST)}`, 'مسؤول أمن وحماية', true], [`${pick(FIRST)} ${pick(FIRST)} ${pick(LAST)}`, 'مسؤول مياه وصرف صحي', rnd() < 0.8],
    ];
    for (const [name, position, inside] of team) await prisma.campStaff.create({ data: { campId: c.id, name, position, livesInCamp: inside, phone: `059${int(1000000, 9999999)}`, since: ago(int(60, 300)), byId: by } });
    staff += team.length;
  }
  return { sections, tx, intakes, complaints, reports, staff };
}
