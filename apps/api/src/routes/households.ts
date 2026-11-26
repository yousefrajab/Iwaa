import { aidName, AGE_GROUPS, ageOf, can, distanceToPolygonM, isLiving, LEVEL_RANGE, LEVELS, OUTSIDE_TOLERANCE_M, ROLE_LABEL, vulnerability } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope, scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { campMonitors, sectionAt } from '../services/geo.ts';
import { campStaff, notify } from '../services/notify.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { photoUrl } from '../lib/photos.ts';
import { findByCodeOrId, marriageView, placeInCamp, polygamyOf, saveHousehold } from '../services/households.ts';
import { reseatApprox } from '../services/derived.ts';

export const householdsRouter = Router();

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  level: z.enum(LEVELS).optional(),
  camp: z.coerce.number().int().optional(),
  verification: z.enum(['PENDING', 'VERIFIED', 'REJECTED']).optional(),
  outside: z.coerce.number().optional(),
  stale: z.coerce.number().optional(),
  incomplete: z.coerce.number().optional(),
  /** Every matching family's id (for bulk actions) instead of a page of rows. */
  idsOnly: z.coerce.number().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

/** National ID and phone are shown masked in lists; the full values only on the household page. */
const maskId = (s: string) => `${s.slice(0, 1)}•••••${s.slice(-3)}`;

householdsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const where: Prisma.HouseholdWhereInput = { campId: { in: q.camp && camps.includes(q.camp) ? [q.camp] : camps } };
  if (q.level) where.vulnerability = { gte: LEVEL_RANGE[q.level][0], lte: LEVEL_RANGE[q.level][1] };
  if (q.verification) where.verification = q.verification;
  if (q.incomplete) where.incomplete = true;
  if (q.outside) where.residesInCamp = false;
  if (q.stale) where.OR = [{ lastAidAt: null }, { lastAidAt: { lt: new Date(Date.now() - 30 * 86400000) } }];
  if (q.q) {
    const term = q.q;
    // By ID number first: the head's, or any family member's (children included); otherwise by name or code.
    where.AND = [{ OR: /^\d{3,9}$/.test(term)
      ? [{ headNationalId: { startsWith: term } }, { members: { some: { nationalId: { startsWith: term } } } }, { husbandNationalId: { startsWith: term } }]
      : [{ headName: { contains: term } }, { members: { some: { name: { contains: term } } } }, { code: { contains: term.toUpperCase() } }] }];
  }
  if (q.idsOnly) {
    const all = await prisma.household.findMany({ where, select: { id: true, campId: true }, orderBy: { id: 'asc' }, take: 5000 });
    res.json({ ids: all.map((h) => h.id), campIds: [...new Set(all.map((h) => h.campId))] });
    return;
  }
  const size = 25;
  const [total, rows, counts] = await Promise.all([
    prisma.household.count({ where }),
    prisma.household.findMany({ where, orderBy: [{ vulnerability: 'desc' }, { id: 'asc' }], skip: (q.page - 1) * size, take: size, include: { camp: { select: { name: true } } } }),
    prisma.$transaction(LEVELS.map((l) => prisma.household.count({ where: { campId: { in: camps }, vulnerability: { gte: LEVEL_RANGE[l][0], lte: LEVEL_RANGE[l][1] } } }))),
  ]);
  // When searching by ID number, say which person matched (the family's head or one of its members).
  const matched = q.q && /^\d{3,9}$/.test(q.q)
    ? [
      ...(await prisma.person.findMany({ where: { householdId: { in: rows.map((r) => r.id) }, nationalId: { startsWith: q.q } }, select: { householdId: true, name: true, relation: true, nationalId: true } })),
      // A wife's household is found by her husband's ID too: he is named there, not listed as a member.
      ...rows.filter((r) => r.husbandNationalId?.startsWith(q.q!)).map((r) => ({ householdId: r.id, name: r.husbandName ?? '', relation: 'الزوج (متعدد الزوجات)', nationalId: r.husbandNationalId })),
    ]
    : [];
  // A full ID number that belongs to a polygamous marriage (the husband's or a wife's): the page shows the whole marriage.
  const marriageSeed = q.q && /^\d{9}$/.test(q.q) ? rows.find((r) => r.polygamous)?.id ?? null : null;
  res.json({
    marriageSeed, total, page: q.page, pages: Math.max(1, Math.ceil(total / size)),
    levels: Object.fromEntries(LEVELS.map((l, i) => [l, counts[i]])),
    households: rows.map((h) => ({ id: h.id, campId: h.campId, sectionId: h.sectionId, code: h.code, headName: h.headName, polygamous: h.polygamous, isWife: !!h.husbandNationalId, nationalId: maskId(h.headNationalId), camp: h.camp.name, size: h.size, vulnerability: h.vulnerability, femaleHeaded: h.femaleHeaded, lastAidAt: h.lastAidAt, verification: h.verification, incomplete: h.incomplete, residesInCamp: h.residesInCamp, matched: matched.find((m) => m.householdId === h.id) ? { name: matched.find((m) => m.householdId === h.id)!.name, relation: matched.find((m) => m.householdId === h.id)!.relation, nationalId: matched.find((m) => m.householdId === h.id)!.nationalId } : null })),
  });
});

/** Camps the user may register households in (for the form's camp picker). */
householdsRouter.get('/form-options', allow('households.write'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), select: { id: true, name: true, latitude: true, longitude: true, boundary: true, sections: { select: { id: true, name: true, color: true }, orderBy: { name: 'asc' } } }, orderBy: { name: 'asc' } });
  res.json({ camps });
});

householdsRouter.post('/', allow('households.write'), async (req, res) => {
  const h = await saveHousehold(req.user!, req.body);
  res.status(201).json({ household: { id: h.id, code: h.code, headName: h.headName }, created: true, missing: h.missingCount, husbandMoved: h.husbandMoved });
});

householdsRouter.put('/:id', allow('households.write'), async (req, res) => {
  const h = await saveHousehold(req.user!, req.body, Number(req.params.id));
  res.json({ household: { id: h.id, code: h.code, headName: h.headName }, created: false, was: h.wasVerification, missing: h.missingCount, husbandMoved: h.husbandMoved });
});

/**
 * The oversight body accepts or rejects newly registered families (one or many at once). A rejection
 * needs a reason, which the person who registered the family is told.
 */
const verifyBody = z.object({ verification: z.enum(['VERIFIED', 'PENDING', 'REJECTED']), note: z.string().trim().max(300).optional() });
async function verify(u: SessionUser, ids: number[], verification: 'VERIFIED' | 'PENDING' | 'REJECTED', note?: string) {
  if (verification === 'REJECTED' && !note) throw new HttpError(422, 'اكتب سبب الرفض.');
  const camps = await scopedCampIds(u);
  const list = await prisma.household.findMany({ where: { id: { in: ids }, campId: { in: camps } }, select: { id: true, headName: true, createdById: true, campId: true, incomplete: true, missing: true } });
  if (!list.length) throw notFound('هذه الأسر غير موجودة أو خارج نطاق صلاحياتك.');
  // A family with missing data cannot be approved; it goes back to the camp to be completed.
  if (verification === 'VERIFIED') {
    const bad = list.filter((h) => h.incomplete);
    if (bad.length === list.length) throw new HttpError(422, bad.length === 1 ? `لا يمكن اعتماد أسرة ${bad[0]!.headName}: بياناتها ناقصة (${((bad[0]!.missing as string[] | null) ?? []).join('، ')}). ارفضها مع طلب الاستكمال.` : 'كل الأسر المحددة بياناتها ناقصة ولا يمكن اعتمادها.');
    list.splice(0, list.length, ...list.filter((h) => !h.incomplete));
  }
  await prisma.household.updateMany({ where: { id: { in: list.map((h) => h.id) } }, data: { verification, verifiedById: u.id, verifiedAt: new Date(), verifyNote: note ?? null } });
  await prisma.auditLog.createMany({ data: list.map((h) => ({ userId: u.id, action: `household.verification.${verification}`, entity: 'household', entityId: h.id, data: note ? { note } : undefined })) });
  if (verification === 'REJECTED') {
    // A rejected family leaves every beneficiary list still awaiting delivery.
    await prisma.nomination.updateMany({ where: { householdId: { in: list.map((h) => h.id) }, status: { in: ['NOMINATED', 'APPROVED'] } }, data: { status: 'EXCLUDED', note: `رُفضت الأسرة من الرقابة: ${note}` } });
    for (const h of list) {
      const to = [...(h.createdById ? [h.createdById] : []), ...(await campStaff(h.campId, u.id))];
      void notify(to, { campId: h.campId, kind: 'household', title: `رُفض تسجيل أسرة ${h.headName}`, body: `السبب: ${note} — اضغط لفتح الأسرة وتصحيحها.`, link: `/households/${h.id}/edit?fix=1` });
    }
  } else if (verification === 'VERIFIED' && list.length) {
    const creators = [...new Set(list.map((h) => h.createdById).filter((x): x is number => !!x))];
    for (const c of creators) {
      const n = list.filter((h) => h.createdById === c).length;
      void notify([c], { kind: 'household', title: 'اعتُمدت أسر سجّلتها ✓', body: n === 1 ? `اعتمدت الرقابة أسرة ${list.find((h) => h.createdById === c)!.headName}.` : `اعتمدت الرقابة ${n} أسر من تسجيلاتك.`, link: '/households?verification=VERIFIED' });
    }
  }
  return list.length;
}

householdsRouter.patch('/:id/verification', allow('households.verify'), async (req, res) => {
  const { verification, note } = verifyBody.parse(req.body);
  await verify(req.user!, [Number(req.params.id)], verification, note);
  res.json({ ok: true });
});
householdsRouter.post('/verify', allow('households.verify'), async (req, res) => {
  const { ids, verification, note } = verifyBody.extend({ ids: z.array(z.number().int()).min(1).max(1000) }).parse(req.body);
  res.json({ updated: await verify(req.user!, ids, verification, note) });
});

/** Scan a tent's QR: the family, its tent on the map, its section and its camp's outline. */
householdsRouter.get('/by-code/:code', allow('tents.scan'), async (req, res) => {
  const raw = z.string().trim().toUpperCase().regex(/^(IW-\d{4,6}|\d{9})$/, 'اكتب رقم الهوية (9 أرقام) أو رمز الأسرة').parse(req.params.code);
  const camps = await scopedCampIds(req.user!);
  const found = await findByCodeOrId(raw);
  const code = found?.code ?? raw;
  const h = found ? await prisma.household.findUnique({ where: { code }, include: { camp: { include: { sections: true } }, section: true } }) : null;
  if (!h || h.deletedAt) throw notFound(h ? `الأسرة ${code} في المحذوفات.` : `لا توجد أسرة بالرمز ${code}.`);
  if (!camps.includes(h.campId)) throw new HttpError(403, `الأسرة ${code} مسجّلة في ${h.camp.name}، خارج نطاق صلاحياتك.`);
  const headP = await prisma.person.findFirst({ where: { householdId: h.id, relation: 'رب الأسرة' }, select: { id: true, photoAt: true } });
  res.json({
    household: { headPhoto: headP ? photoUrl('person', headP.id, headP.photoAt) : null, id: h.id, code: h.code, headName: h.headName, size: h.size, phone: h.phone, vulnerability: h.vulnerability, verification: h.verification, shelterUnit: h.shelterUnit, latitude: h.latitude, longitude: h.longitude, lastAidAt: h.lastAidAt, section: h.section && { id: h.section.id, name: h.section.name, color: h.section.color } },
    camp: { id: h.camp.id, name: h.camp.name, boundary: h.camp.boundary, sections: h.camp.sections.map((s) => ({ id: s.id, name: s.name, color: s.color, boundary: s.boundary })) },
  });
});

/** Fixes the tent's place: usually the phone's GPS position, standing at the tent after scanning its QR. */
householdsRouter.patch('/:id/location', allow('tents.place'), async (req, res) => {
  const b = z.object({ latitude: z.number().min(-90).max(90), longitude: z.number().min(-180).max(180), accuracy: z.number().min(0).max(5000).optional(), force: z.boolean().optional(), shelterUnit: z.string().trim().max(40).optional() }).parse(req.body);
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps } }, include: { camp: true } });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  if (b.accuracy && b.accuracy > 50 && !b.force) throw new HttpError(409, `دقة الموقع ضعيفة (±${Math.round(b.accuracy)} م). انتظر حتى تتحسن أو احفظ رغم ذلك.`);
  const out = distanceToPolygonM([b.latitude, b.longitude], h.camp.boundary as never);
  // A tent at the edge is normal; only a position well outside the outline needs confirming.
  if (out > OUTSIDE_TOLERANCE_M && !b.force) throw new HttpError(409, `هذا الموقع خارج حدود ${h.camp.name} بنحو ${Math.round(out)} م. تأكد أنك عند الخيمة، أو احفظ رغم ذلك.`);
  const sectionId = await sectionAt(h.campId, b.latitude, b.longitude);
  await prisma.household.update({ where: { id: h.id }, data: { latitude: b.latitude, longitude: b.longitude, approxPosition: false, ...(sectionId ? { sectionId } : {}), ...(b.shelterUnit !== undefined ? { shelterUnit: b.shelterUnit || null } : {}) } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'household.location', entity: 'household', entityId: h.id, data: { from: [h.latitude, h.longitude], to: [b.latitude, b.longitude], accuracy: b.accuracy ?? null } } });
  const section = sectionId ? await prisma.campSection.findUnique({ where: { id: sectionId } }) : null;
  res.json({ ok: true, section: section && { id: section.id, name: section.name } });
});

/** Sets (or clears) the section of many families at once; tents without a real position move into the new section's outline. */
householdsRouter.post('/section', allow('households.write'), async (req, res) => {
  const b = z.object({ ids: z.array(z.number().int()).min(1).max(5000), sectionId: z.number().int().nullable() }).parse(req.body);
  const camps = await scopedCampIds(req.user!);
  const hhs = await prisma.household.findMany({ where: { id: { in: b.ids }, campId: { in: camps }, deletedAt: null }, select: { id: true, campId: true, approxPosition: true } });
  if (!hhs.length) throw notFound('لا توجد أسر ضمن نطاقك بهذه الأرقام.');
  const section = b.sectionId ? await prisma.campSection.findUnique({ where: { id: b.sectionId } }) : null;
  if (b.sectionId && !section) throw notFound('القاطع غير موجود.');
  if (section && hhs.some((h) => h.campId !== section.campId)) throw new HttpError(422, 'القاطع ليس من مخيم بعض الأسر المحددة.');
  await prisma.household.updateMany({ where: { id: { in: hhs.map((h) => h.id) } }, data: { sectionId: section?.id ?? null } });
  for (const cid of new Set(hhs.map((h) => h.campId))) if (hhs.some((h) => h.campId === cid && h.approxPosition)) await reseatApprox(cid);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'household.section.bulk', entity: 'household', entityId: 0, data: { count: hhs.length, section: section?.name ?? null } } });
  res.json({ updated: hhs.length });
});

/** A polygamous marriage as one picture (the husband, each wife's household and her children). */
householdsRouter.get('/:id/marriage', async (req, res) => {
  const m = await marriageView(Number(req.params.id), await scopedCampIds(req.user!));
  res.json({ marriage: m });
});

householdsRouter.get('/:id', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({
    // Opens families in the trash too (read-only, with a banner), so their file can be checked before restoring.
    where: { id: Number(req.params.id), campId: { in: camps }, OR: [{ deletedAt: null }, { deletedAt: { not: null } }] },
    include: {
      camp: { include: { org: true } }, section: true, members: { orderBy: { id: 'asc' } }, createdBy: true,
      residences: { include: { camp: true, by: true }, orderBy: { since: 'desc' } },
      deliveries: { orderBy: { deliveredAt: 'desc' }, include: { project: { include: { donor: true } } } },
    },
  });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  const days = h.lastAidAt ? Math.floor((Date.now() - h.lastAidAt.getTime()) / 86400000) : null;
  const v = vulnerability({ femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, daysSinceAid: days, members: h.members.map((m) => ({ age: ageOf(m), lifeStatus: m.lifeStatus, disability: m.disability, injury: m.injury, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })) });
  const ages = AGE_GROUPS.map(([label, lo, hi]) => ({ label, count: h.members.filter((m) => isLiving(m) && ageOf(m) >= lo && ageOf(m) <= hi).length }));
  const openProjects = await prisma.project.findMany({ where: { stage: 'DELIVERY', quotas: { some: { campId: h.campId } }, deliveries: { none: { householdId: h.id } } }, select: { id: true, name: true } });
  res.json({
    household: {
      id: h.id, sectionId: h.sectionId, code: h.code, headName: h.headName, nationalId: h.headNationalId, polygamous: h.polygamous, husbandName: h.husbandName, husbandNationalId: h.husbandNationalId, phone: h.phone, femaleHeaded: h.femaleHeaded, noIncome: h.noIncome,
      origin: h.origin, displacedOn: h.displacedOn, shelterUnit: h.shelterUnit, latitude: h.latitude, longitude: h.longitude, verification: h.verification, verifyNote: h.verifyNote, residesInCamp: h.residesInCamp, outsideRole: h.outsideRole, outsideNote: h.outsideNote, deletedAt: h.deletedAt, deleteReason: h.deleteReason, verifiedAt: h.verifiedAt, verifiedBy: h.verifiedById ? (await prisma.user.findUnique({ where: { id: h.verifiedById }, select: { name: true } }))?.name ?? null : null, section: h.section && { id: h.section.id, name: h.section.name, color: h.section.color },
      lastAidAt: h.lastAidAt, createdAt: h.createdAt, altPhone: h.altPhone, missing: (h.missing as string[] | null) ?? [], createdBy: h.createdBy?.name ?? null,
      camp: { id: h.camp.id, name: h.camp.name, boundary: h.camp.boundary, org: h.camp.org.name },
    },
    vulnerability: v,
    polygamy: await polygamyOf(h, h.members, camps),
    ages,
    residences: h.residences.map((r) => ({ id: r.id, camp: r.camp.name, since: r.since, until: r.until, by: r.by?.name ?? null })),
    members: h.members.map((m) => ({ photo: photoUrl('person', m.id, m.photoAt), id: m.id, name: m.name, sex: m.sex, age: ageOf(m), birthYear: m.birthYear, birthDate: m.birthDate, lifeStatus: m.lifeStatus, joinedOn: m.joinedOn, relation: m.relation, nationalId: m.nationalId, maritalStatus: m.maritalStatus, injury: m.injury, disability: m.disability, chronic: m.chronic, pregnant: m.pregnant, nursing: m.nursing, orphan: m.orphan })),
    deliveries: h.deliveries.map((d) => ({ id: d.id, at: d.deliveredAt, method: d.method, project: d.project.name, aidType: d.project.aidType, unit: d.project.unit, donor: d.project.donor.name })),
    openProjects,
  });
});

/** What this family received, as an Excel file: a summary sheet and one row per aid delivery. */
householdsRouter.get('/:id/aid.xlsx', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({
    where: { id: Number(req.params.id), campId: { in: camps }, OR: [{ deletedAt: null }, { deletedAt: { not: null } }] },
    include: { camp: { select: { name: true } }, deliveries: { orderBy: { deliveredAt: 'desc' }, include: { project: { include: { donor: true } }, camp: { select: { name: true } }, agent: { select: { name: true } } } } },
  });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  const wb = newWorkbook();
  const fmt = (d: Date) => new Date(d).toLocaleString('en-GB', { dateStyle: 'short', timeStyle: 'short' });
  addSheet(wb, 'الأسرة', [{ header: 'البند', key: 'k', width: 26 }, { header: 'القيمة', key: 'v', width: 34 }], [
    { k: 'رقم الأسرة', v: h.code }, { k: 'رب الأسرة', v: h.headName }, { k: 'رقم الهوية', v: h.headNationalId }, { k: 'الجوال', v: h.phone }, { k: 'المخيم', v: h.camp.name },
    { k: 'عدد الأفراد', v: h.size }, { k: 'عدد المساعدات المستلمة', v: h.deliveries.length }, { k: 'آخر استلام', v: h.lastAidAt ? fmt(h.lastAidAt) : 'لم تستلم بعد' }, { k: 'تاريخ التصدير', v: fmt(new Date()) },
  ], `سجل مساعدات أسرة ${h.headName}`);
  addSheet(wb, 'المساعدات المستلمة', [
    { header: '#', key: 'n', width: 6 }, { header: 'المشروع', key: 'project', width: 34 }, { header: 'نوع المساعدة', key: 'aid', width: 16 }, { header: 'الوحدة', key: 'unit', width: 12 }, { header: 'الجهة المانحة', key: 'donor', width: 24 },
    { header: 'المخيم', key: 'camp', width: 20 }, { header: 'تاريخ الاستلام', key: 'at', width: 20 }, { header: 'سلّمها', key: 'agent', width: 20 },
  ], h.deliveries.map((d, i) => ({ n: i + 1, project: d.project.name, aid: aidName(d.project.aidType, d.project.aidLabel), unit: d.project.unit, donor: d.project.donor.name, camp: d.camp.name, at: fmt(d.deliveredAt), agent: d.agent?.name ?? '—' })), 'المساعدات التي استلمتها الأسرة');
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'household.aid-export', entity: 'household', entityId: h.id } });
  await sendWorkbook(res, wb, `مساعدات-${h.code}.xlsx`);
});

// ───────────── Trash, restore, transfer, life story ─────────────

/** Moves a family to the trash with a reason. Nothing is erased: members, deliveries and history stay. */
householdsRouter.post('/:id/delete', allow('households.delete'), async (req, res) => {
  const u = req.user!;
  const { reason } = z.object({ reason: z.preprocess((v) => v ?? '', z.string().trim().min(3, 'اكتب سبب الحذف').max(300)) }).parse(req.body);
  const camps = await scopedCampIds(u);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps } }, include: { camp: true } });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  await prisma.household.update({ where: { id: h.id }, data: { deletedAt: new Date(), deletedById: u.id, deleteReason: reason, portalHash: null, portalMustChange: false } });
  // Its family portal stops with it (restoring needs staff to activate it again), and open requests close.
  await prisma.familyRequest.updateMany({ where: { householdId: h.id, status: 'PENDING' }, data: { status: 'REJECTED', decisionNote: 'حُذفت الأسرة', decidedAt: new Date() } });
  await prisma.campStaff.updateMany({ where: { householdId: h.id, active: true }, data: { active: false, note: `حُذفت أسرته: ${reason}` } });
  // It leaves any beneficiary list still awaiting delivery.
  await prisma.nomination.updateMany({ where: { householdId: h.id, status: { in: ['NOMINATED', 'APPROVED'] } }, data: { status: 'EXCLUDED', note: `حُذفت الأسرة: ${reason}` } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'household.delete', entity: 'household', entityId: h.id, data: { reason, code: h.code } } });
  void notify(await campMonitors(h.campId), { campId: h.campId, kind: 'household', title: `حُذفت أسرة من ${h.camp.name}`, body: `${h.headName} (${h.code}) — ${reason} · ${u.name}`, link: '/households/trash' });
  res.json({ ok: true });
});

/** The trash: families removed from the camps in the user's scope, newest first. */
householdsRouter.get('/trash/list', allow('trash.view'), async (req, res) => {
  const { q, page } = z.object({ q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const where: Prisma.HouseholdWhereInput = { campId: { in: camps }, deletedAt: { not: null }, ...(q ? { OR: [{ headName: { contains: q } }, { code: { contains: q.toUpperCase() } }, { headNationalId: { startsWith: q } }] } : {}) };
  const take = 30;
  const [total, rows] = await Promise.all([
    prisma.household.count({ where }),
    prisma.household.findMany({ where, include: { camp: { select: { name: true } }, _count: { select: { deliveries: true } } }, orderBy: { deletedAt: 'desc' }, skip: (page - 1) * take, take }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: rows.map((r) => r.deletedById ?? 0) } }, select: { id: true, name: true } });
  res.json({
    total, pages: Math.max(1, Math.ceil(total / take)), page, canRestore: can(req.user!.role, 'households.delete'),
    rows: rows.map((h) => ({ id: h.id, code: h.code, headName: h.headName, camp: h.camp.name, size: h.size, deliveries: h._count.deliveries, deletedAt: h.deletedAt, reason: h.deleteReason, by: users.find((x) => x.id === h.deletedById)?.name ?? '—' })),
  });
});

/** Brings a family back from the trash with everything it had; it then waits for the camp's oversight member. */
householdsRouter.post('/:id/restore', allow('households.delete'), async (req, res) => {
  const u = req.user!;
  const camps = await scopedCampIds(u);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps }, deletedAt: { not: null } }, include: { camp: true, members: true } });
  if (!h) throw notFound('هذه الأسرة ليست في المحذوفات أو خارج نطاقك.');
  // Its people must not have been registered elsewhere meanwhile.
  const ids = h.members.map((m) => m.nationalId).filter((x): x is string => !!x);
  const taken = await prisma.person.findFirst({ where: { nationalId: { in: ids }, householdId: { not: h.id } }, include: { household: { include: { camp: true } } } });
  if (taken) throw new HttpError(409, `لا يمكن الاسترجاع: ${taken.name} مسجّل الآن في أسرة ${taken.household.headName} (${taken.household.code} — ${taken.household.camp.name}).`);
  await prisma.household.update({ where: { id: h.id }, data: { deletedAt: null, deletedById: null, deleteReason: null, verification: 'PENDING' } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'household.restore', entity: 'household', entityId: h.id, data: { code: h.code, deletedReason: h.deleteReason } } });
  void notify(await campMonitors(h.campId), { campId: h.campId, kind: 'household', title: `أسرة مسترجعة بانتظار اعتمادك — ${h.camp.name}`, body: `${h.headName} (${h.code}) استُرجعت من المحذوفات بواسطة ${u.name}.`, link: `/households/${h.id}` });
  res.json({ ok: true });
});

/**
 * Moves a family (and its tent) to another camp: closes its stay in the old camp and opens one in the
 * new, takes it off the old camp's open beneficiary lists, places its tent in the new camp until it is
 * scanned on site, and sends it to the new camp's oversight member for approval.
 */
householdsRouter.post('/:id/transfer', allow('households.transfer'), async (req, res) => {
  const u = req.user!;
  const { campId, reason, sectionId } = z.object({ campId: z.number().int(), reason: z.preprocess((v) => v ?? '', z.string().trim().min(3, 'اكتب سبب النقل').max(300)), sectionId: z.number().int().nullish() }).parse(req.body);
  const camps = await scopedCampIds(u);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps } }, include: { camp: true } });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  if (h.campId === campId) throw new HttpError(422, 'الأسرة في هذا المخيم أصلًا.');
  const to = await prisma.camp.findFirst({ where: { id: campId, active: true }, include: { sections: true } });
  if (!to) throw notFound('المخيم المنقول إليه غير موجود.');
  const sec = sectionId ? to.sections.find((x) => x.id === sectionId) : null;
  // Until scanned on site, the tent stands at the middle of the chosen section (or somewhere in the camp).
  const ring = sec?.boundary ? (sec.boundary as { coordinates: [number, number][][] }).coordinates[0]!.slice(0, -1) : null;
  const spot = ring ? { latitude: ring.reduce((a, p) => a + p[1], 0) / ring.length, longitude: ring.reduce((a, p) => a + p[0], 0) / ring.length } : placeInCamp(to);
  await prisma.$transaction([
    prisma.household.update({ where: { id: h.id }, data: { campId: to.id, sectionId: sec?.id ?? null, latitude: spot.latitude, longitude: spot.longitude, approxPosition: true, shelterUnit: null, verification: 'PENDING' } }),
    prisma.residence.updateMany({ where: { householdId: h.id, until: null }, data: { until: new Date() } }),
    prisma.residence.create({ data: { householdId: h.id, campId: to.id, byId: u.id } }),
    prisma.nomination.updateMany({ where: { householdId: h.id, campId: h.campId, status: { in: ['NOMINATED', 'APPROVED'] } }, data: { status: 'EXCLUDED', note: `نُقلت إلى ${to.name}` } }),
    // Their role in the old camp's team ends with the move.
    prisma.campStaff.updateMany({ where: { householdId: h.id, campId: h.campId, active: true }, data: { active: false, note: `انتقلت أسرته إلى ${to.name}` } }),
    prisma.auditLog.create({ data: { userId: u.id, action: 'household.transfer', entity: 'household', entityId: h.id, data: { from: h.camp.name, fromId: h.campId, to: to.name, toId: to.id, reason } } }),
  ]);
  const both = new Set([...(await campStaff(h.campId, u.id)), ...(await campStaff(to.id, u.id)), ...(await campMonitors(h.campId)), ...(await campMonitors(to.id))]);
  both.delete(u.id);
  void notify(both, { kind: 'household', title: `نقل أسرة: ${h.camp.name} ← ${to.name}`, body: `${h.headName} (${h.code}) — ${reason}. بانتظار اعتماد رقابة ${to.name}، وتثبيت خيمتها بالمسح.`, link: `/households/${h.id}` });
  res.json({ ok: true, camp: to.name });
});

/** Where a family can be moved to (every active camp but its own), with their sections. */
householdsRouter.get('/:id/transfer-options', allow('households.transfer'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: { active: true, NOT: { households: { some: { id: Number(req.params.id) } } } }, include: { org: { select: { name: true } }, sections: { select: { id: true, name: true }, orderBy: { name: 'asc' } } }, orderBy: { name: 'asc' } });
  res.json({ camps: camps.map((c) => ({ id: c.id, name: c.name, org: c.org.name, sections: c.sections })) });
});

const ACTION: Record<string, string> = {
  'household.create.form': 'سُجّلت الأسرة', 'household.create.import': 'سُجّلت الأسرة من ملف استيراد', 'household.update': 'عُدّلت بيانات الأسرة',
  'household.verification.VERIFIED': 'اعتمدتها الرقابة', 'household.verification.REJECTED': 'رفضتها الرقابة', 'household.verification.PENDING': 'أُعيدت للمراجعة',
  'household.location': 'ثُبّت مكان الخيمة بالمسح', 'household.transfer': 'نُقلت إلى مخيم آخر', 'household.delete': 'نُقلت إلى المحذوفات', 'household.restore': 'استُرجعت من المحذوفات',
  'project.add-manual': 'أُضيفت يدويًا لكشف مشروع', delivery: 'استلمت مساعدة',
  'portal.activate': 'فُعّلت بوابة الأسرة (رقم سري جديد)', 'portal.lock': 'أُوقف دخول الأسرة لبوابتها', 'portal.unlock': 'أُعيد تفعيل دخول بوابة الأسرة', 'portal.link': 'أُنشئ رمز ربط تيليجرام للأسرة', 'portal.unlink': 'فُك ربط تيليجرام الأسرة',
  'request.approve': 'قُبل طلب تحديث من الأسرة', 'request.reject': 'رُفض طلب تحديث من الأسرة', 'photo.set': 'أُضيفت صورة لأحد أفراد الأسرة', 'photo.remove': 'حُذفت صورة أحد أفراد الأسرة', 'history.import': 'سُجّل استلام سابق من كشف ورقي',
};

/** The family's whole story: registration, edits, decisions, moves between camps, tent, aid, trash. */
householdsRouter.get('/:id/timeline', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps }, OR: [{ deletedAt: null }, { deletedAt: { not: null } }] } });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاقك.');
  const [logs, deliveries, stays] = await Promise.all([
    prisma.auditLog.findMany({ where: { OR: [{ entity: 'household', entityId: h.id }, { entity: 'person', entityId: { in: (await prisma.person.findMany({ where: { householdId: h.id }, select: { id: true } })).map((p) => p.id) } }], action: { not: 'delivery' } }, include: { user: { select: { name: true, role: true } } }, orderBy: { createdAt: 'asc' } }),
    prisma.delivery.findMany({ where: { householdId: h.id }, include: { project: true, agent: { select: { name: true } }, camp: { select: { name: true } } }, orderBy: { deliveredAt: 'asc' } }),
    prisma.residence.findMany({ where: { householdId: h.id }, include: { camp: { select: { name: true } } }, orderBy: { since: 'asc' } }),
  ]);
  type Ev = { at: Date; kind: string; title: string; detail?: string; lines?: string[]; by?: string };
  const ev: Ev[] = [];
  for (const l of logs) {
    const d = (l.data ?? {}) as Record<string, unknown>;
    const detail = l.action === 'household.transfer' ? `من ${d.from} إلى ${d.to} — ${d.reason}` : l.action === 'household.delete' ? `السبب: ${d.reason}` : l.action.startsWith('household.verification') && d.note ? `السبب: ${d.note}` : l.action === 'project.add-manual' && d.note ? String(d.note) : undefined;
    const lines = Array.isArray(d.changes) ? (d.changes as string[]) : undefined;
    ev.push({ at: l.createdAt, kind: l.action.split('.').slice(0, 2).join('.'), title: ACTION[l.action] ?? l.action, detail, lines, by: l.user ? `${l.user.name} · ${ROLE_LABEL[l.user.role]}` : undefined });
  }
  for (const d of deliveries) ev.push({ at: d.deliveredAt, kind: 'delivery', title: `استلمت: ${d.project.name}`, detail: `${d.camp.name}${d.method === 'QR' ? ' · بمسح البطاقة' : d.method === 'PAPER' ? ' · كشف ورقي سابق' : ''}`, by: d.agent?.name });
  ev.sort((a, b) => +a.at - +b.at);
  res.json({
    stays: stays.map((s) => ({ camp: s.camp.name, since: s.since, until: s.until })),
    events: ev.reverse(),
    status: { verification: h.verification, deleted: !!h.deletedAt, residesInCamp: h.residesInCamp },
  });
});
