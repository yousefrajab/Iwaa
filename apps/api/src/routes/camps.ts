import { areaSqm, campSchema, can, distanceToPolygonM, OUTSIDE_TOLERANCE_M, polygonSchema, ROLE_LABEL, sectionSchema, staffSchema } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { reseatApprox } from '../services/derived.ts';
import { campMonitors, reassignSections } from '../services/geo.ts';
import { notify } from '../services/notify.ts';
import { campStats } from '../services/stats.ts';

export const campsRouter = Router();

campsRouter.get('/', async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const stats = await campStats(camps.map((c) => c.id));
  res.json({
    camps: camps.map((c) => ({
      id: c.id, name: c.name, type: c.type, org: { id: c.org.id, name: c.org.name, color: c.org.color }, region: c.region.name, governorate: c.region.governorate,
      capacity: c.capacity, areaSqm: c.areaSqm, waterPoints: c.waterPoints, latrines: c.latrines, latitude: c.latitude, longitude: c.longitude,
      boundary: c.boundary, managerName: c.managerName, ...stats.get(c.id)!,
    })),
  });
});

/** The single hidden organization every camp belongs to (the platform works as one body; organizations are not shown). */
async function defaultOrg() {
  return (await prisma.organization.findFirst({ orderBy: { id: 'asc' } })) ?? prisma.organization.create({ data: { name: 'المنصة', short: 'إيو', color: '#0E9F75' } });
}
async function regionOf(name: string, governorate: string) {
  return (await prisma.region.findFirst({ where: { name, governorate } })) ?? prisma.region.create({ data: { name, governorate } });
}
/** A small square (≈ 120 m) around the chosen point, so the camp shows on the map until its real outline is drawn. */
function startBoundary(lat: number, lng: number) {
  const dLat = 60 / 111320, dLng = 60 / (111320 * Math.cos((lat * Math.PI) / 180));
  return { type: 'Polygon', coordinates: [[[lng - dLng, lat - dLat], [lng + dLng, lat - dLat], [lng + dLng, lat + dLat], [lng - dLng, lat + dLat], [lng - dLng, lat - dLat]]] };
}

campsRouter.post('/', allow('camps.manage'), async (req, res) => {
  const b = campSchema.parse(req.body);
  if (await prisma.camp.findFirst({ where: { name: b.name } })) throw new HttpError(409, `يوجد مخيم باسم «${b.name}».`);
  const [org, region] = await Promise.all([defaultOrg(), regionOf(b.region, b.governorate)]);
  const camp = await prisma.camp.create({ data: { name: b.name, type: b.type, orgId: org.id, regionId: region.id, capacity: b.capacity, areaSqm: 14400, waterPoints: b.waterPoints, latrines: b.latrines, latitude: b.latitude, longitude: b.longitude, boundary: startBoundary(b.latitude, b.longitude), managerName: b.managerName, phone: b.phone } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.create', entity: 'camp', entityId: camp.id, data: { name: camp.name } } });
  res.status(201).json({ id: camp.id });
});

campsRouter.patch('/:id', allow('camps.manage'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const { region: rName, governorate: gName, latitude, longitude, ...rest } = campSchema.partial().parse(req.body);
  if ((latitude === undefined) !== (longitude === undefined)) throw new HttpError(422, 'حدّد خط العرض وخط الطول معًا.');
  if (rest.name && rest.name !== camp.name && (await prisma.camp.findFirst({ where: { name: rest.name, id: { not: camp.id } } }))) throw new HttpError(409, `يوجد مخيم باسم «${rest.name}».`);
  let regionId = camp.regionId;
  if (rName || gName) { const cur = await prisma.region.findUniqueOrThrow({ where: { id: camp.regionId } }); regionId = (await regionOf(rName ?? cur.name, gName ?? cur.governorate)).id; }
  // Moving the camp: its outline travels with it (same shape, new place); redraw it on the map if it needs adjusting.
  let moved: { latitude: number; longitude: number; boundary: object } | null = null;
  if (latitude !== undefined && longitude !== undefined && (latitude !== camp.latitude || longitude !== camp.longitude)) {
    const dLat = latitude - camp.latitude, dLng = longitude - camp.longitude;
    const b = camp.boundary as { type: string; coordinates: [number, number][][] };
    moved = { latitude, longitude, boundary: { type: b.type, coordinates: b.coordinates.map((ring) => ring.map(([lng, lat]) => [lng + dLng, lat + dLat])) } };
  }
  await prisma.camp.update({ where: { id: camp.id }, data: { ...rest, regionId, ...(moved ?? {}) } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.update', entity: 'camp', entityId: camp.id, data: { fields: Object.keys(req.body ?? {}), ...(moved ? { movedFrom: [camp.latitude, camp.longitude], movedTo: [moved.latitude, moved.longitude] } : {}) } } });
  res.json({ ok: true });
});

campsRouter.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const camp = await prisma.camp.findFirst({ where: { AND: [campScope(req.user!), { id }] }, include: { org: true, region: true } });
  if (!camp) throw notFound('هذا المخيم غير موجود أو خارج نطاق صلاحياتك.');
  const stats = (await campStats([id])).get(id)!;
  const year = new Date().getFullYear();
  const sections = await prisma.campSection.findMany({ where: { campId: id }, orderBy: { name: 'asc' }, include: { _count: { select: { households: { where: { deletedAt: null } } } } } });
  const [pyramid, needs, top, points, quotas] = await Promise.all([
    prisma.$queryRaw<{ band: string; sex: string; n: bigint }[]>`
      SELECT CASE WHEN ${year} - p.birthYear < 5 THEN '0–4' WHEN ${year} - p.birthYear < 12 THEN '5–11' WHEN ${year} - p.birthYear < 18 THEN '12–17'
        WHEN ${year} - p.birthYear < 60 THEN '18–59' ELSE '60+' END band, p.sex, COUNT(*) n
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId = ${id} AND h.deletedAt IS NULL GROUP BY band, p.sex`,
    prisma.$queryRaw<{ disability: bigint; chronic: bigint; pregnant: bigint; nursing: bigint; orphan: bigint; infants: bigint }[]>`
      SELECT SUM(p.disability IS NOT NULL) disability, SUM(p.chronic IS NOT NULL) chronic, SUM(p.pregnant) pregnant, SUM(p.nursing) nursing, SUM(p.orphan) orphan, SUM(${year} - p.birthYear < 2) infants
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId = ${id} AND h.deletedAt IS NULL`,
    prisma.household.findMany({ where: { campId: id }, orderBy: [{ vulnerability: 'desc' }, { id: 'asc' }], take: 10 }),
    prisma.household.findMany({ where: { campId: id }, select: { id: true, latitude: true, longitude: true, vulnerability: true, code: true, headName: true, size: true } }),
    prisma.projectQuota.findMany({ where: { campId: id, project: { stage: { not: 'CLOSED' } } }, include: { project: { include: { _count: { select: { deliveries: { where: { campId: id } } } } } } } }),
  ]);
  const n = needs[0];
  res.json({
    camp: {
      id: camp.id, name: camp.name, type: camp.type, org: { id: camp.org.id, name: camp.org.name, color: camp.org.color }, region: camp.region.name, governorate: camp.region.governorate,
      capacity: camp.capacity, areaSqm: camp.areaSqm, waterPoints: camp.waterPoints, latrines: camp.latrines, latitude: camp.latitude, longitude: camp.longitude,
      boundary: camp.boundary, managerName: camp.managerName, phone: camp.phone, ...stats,
    },
    sections: sections.map((x) => ({ id: x.id, name: x.name, color: x.color, households: x._count.households, boundary: x.boundary })),
    pyramid: pyramid.map((p) => ({ band: p.band, sex: p.sex, count: Number(p.n) })),
    needs: { disability: Number(n?.disability ?? 0), chronic: Number(n?.chronic ?? 0), pregnant: Number(n?.pregnant ?? 0), nursing: Number(n?.nursing ?? 0), orphan: Number(n?.orphan ?? 0), infants: Number(n?.infants ?? 0) },
    top: top.map((h) => ({ id: h.id, code: h.code, headName: h.headName, size: h.size, vulnerability: h.vulnerability, lastAidAt: h.lastAidAt, shelterUnit: h.shelterUnit, femaleHeaded: h.femaleHeaded })),
    points: points.map((p) => [p.id, +p.latitude.toFixed(6), +p.longitude.toFixed(6), p.vulnerability, p.code, p.headName, p.size]),
    projects: quotas.map((q) => ({ id: q.project.id, name: q.project.name, stage: q.project.stage, quota: q.quota, nominated: q.nominated, accepted: q.accepted, delivered: q.project._count.deliveries, unit: q.project.unit })),
  });
});

// ── Boundary and sections (قواطع) ──

async function scopedCamp(u: SessionUser, id: number) {
  const camp = await prisma.camp.findFirst({ where: { AND: [campScope(u), { id }] } });
  if (!camp) throw notFound('هذا المخيم غير موجود أو خارج نطاق صلاحياتك.');
  return camp;
}
const ringPoints = (b: { coordinates: [number, number][][] }) => b.coordinates[0]!.slice(0, -1).map(([lng, lat]) => [lat, lng] as [number, number]);

/** Everything the map editor needs: the outline, the sections and every tent with its section. */
campsRouter.get('/:id/geo', async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const [sections, tents] = await Promise.all([
    prisma.campSection.findMany({ where: { campId: camp.id }, orderBy: { name: 'asc' }, include: { _count: { select: { households: { where: { deletedAt: null } } } } } }),
    prisma.household.findMany({ where: { campId: camp.id }, select: { id: true, latitude: true, longitude: true, sectionId: true, code: true } }),
  ]);
  res.json({
    camp: { id: camp.id, name: camp.name, boundary: camp.boundary, areaSqm: camp.areaSqm, latitude: camp.latitude, longitude: camp.longitude },
    sections: sections.map((s) => ({ id: s.id, name: s.name, color: s.color, boundary: s.boundary, households: s._count.households, areaSqm: s.boundary ? Math.round(areaSqm(ringPoints(s.boundary as never))) : null })),
    tents: tents.map((t) => [t.id, +t.latitude.toFixed(6), +t.longitude.toFixed(6), t.sectionId ?? 0]),
    canEdit: can(req.user!.role, 'camps.geo'),
  });
});

campsRouter.put('/:id/boundary', allow('camps.geo'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const { boundary, method } = z.object({ boundary: polygonSchema, method: z.enum(['draw', 'walk']).default('draw') }).parse(req.body);
  const pts = ringPoints(boundary);
  if (pts.length < 3) throw new HttpError(422, 'الحدود تحتاج 3 نقاط على الأقل.');
  const area = Math.round(areaSqm(pts));
  const center = [pts.reduce((a, p) => a + p[0], 0) / pts.length, pts.reduce((a, p) => a + p[1], 0) / pts.length];
  await prisma.camp.update({ where: { id: camp.id }, data: { boundary, areaSqm: area, latitude: center[0]!, longitude: center[1]! } });
  // Tents without a real position are placed inside the new outline; tents standing a little outside it (≤ the tolerance) are normal.
  await reseatApprox(camp.id);
  const outside = (await prisma.household.findMany({ where: { campId: camp.id, residesInCamp: true }, select: { latitude: true, longitude: true } })).filter((h) => distanceToPolygonM([h.latitude, h.longitude], boundary) > OUTSIDE_TOLERANCE_M).length;
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.boundary', entity: 'camp', entityId: camp.id, data: { method, points: pts.length, areaSqm: area, before: camp.boundary as object } } });
  res.json({ areaSqm: area, points: pts.length, outside });
});

campsRouter.post('/:id/sections', allow('camps.geo'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const s = sectionSchema.parse(req.body);
  if (await prisma.campSection.findUnique({ where: { campId_name: { campId: camp.id, name: s.name } } })) throw new HttpError(409, `القاطع «${s.name}» موجود في هذا المخيم.`);
  const created = await prisma.campSection.create({ data: { campId: camp.id, name: s.name, color: s.color, boundary: s.boundary ?? undefined } });
  const moved = s.boundary ? await reassignSections(camp.id) : null;
  if (s.boundary) await reseatApprox(camp.id);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.section.create', entity: 'camp', entityId: camp.id, data: { name: s.name } } });
  res.status(201).json({ id: created.id, ...moved });
});

campsRouter.put('/:id/sections/:sid', allow('camps.geo'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const sec = await prisma.campSection.findFirst({ where: { id: Number(req.params.sid), campId: camp.id } });
  if (!sec) throw notFound('القاطع غير موجود.');
  const s = sectionSchema.partial().parse(req.body);
  if (s.name && s.name !== sec.name && (await prisma.campSection.findUnique({ where: { campId_name: { campId: camp.id, name: s.name } } }))) throw new HttpError(409, `القاطع «${s.name}» موجود.`);
  await prisma.campSection.update({ where: { id: sec.id }, data: { ...(s.name ? { name: s.name } : {}), ...(s.color ? { color: s.color } : {}), ...(s.boundary !== undefined ? { boundary: s.boundary ?? (null as never) } : {}) } });
  const moved = s.boundary ? await reassignSections(camp.id) : null;
  if (s.boundary) await reseatApprox(camp.id);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.section.update', entity: 'camp', entityId: camp.id, data: { section: sec.name, boundary: s.boundary !== undefined } } });
  res.json({ ok: true, ...moved });
});

campsRouter.delete('/:id/sections/:sid', allow('camps.geo'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const sec = await prisma.campSection.findFirst({ where: { id: Number(req.params.sid), campId: camp.id }, include: { _count: { select: { households: { where: { deletedAt: null } } } } } });
  if (!sec) throw notFound('القاطع غير موجود.');
  await prisma.campSection.delete({ where: { id: sec.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.section.delete', entity: 'camp', entityId: camp.id, data: { name: sec.name, households: sec._count.households } } });
  res.json({ ok: true, released: sec._count.households });
});

/** Re-files every tent into the section drawn around it. */
campsRouter.post('/:id/sections/assign', allow('camps.geo'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  res.json(await reassignSections(camp.id));
});

/** QR labels to print and fix on the tents: one card per family, optionally one section only. */
campsRouter.get('/:id/labels', async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const { section, ids } = z.object({ section: z.coerce.number().int().optional(), ids: z.string().max(4000).optional() }).parse(req.query);
  const idList = ids ? ids.split(',').map(Number).filter(Boolean) : undefined;
  const hh = await prisma.household.findMany({
    where: { campId: camp.id, verification: { not: 'REJECTED' }, ...(section !== undefined ? { sectionId: section || null } : {}), ...(idList ? { id: { in: idList } } : {}) },
    select: { code: true, headName: true, size: true, shelterUnit: true, section: { select: { name: true, color: true } } },
    orderBy: [{ section: { name: 'asc' } }, { shelterUnit: 'asc' }, { code: 'asc' }],
  });
  const org = await prisma.organization.findUnique({ where: { id: camp.orgId }, select: { name: true } });
  const sections = await prisma.campSection.findMany({ where: { campId: camp.id }, orderBy: { name: 'asc' }, select: { id: true, name: true, _count: { select: { households: { where: { deletedAt: null } } } } } });
  res.json({ camp: camp.name, org: org?.name ?? '', sections: sections.map((s) => ({ id: s.id, name: s.name, households: s._count.households })), labels: hh.map((h) => ({ code: h.code, headName: h.headName, size: h.size, shelterUnit: h.shelterUnit, section: h.section?.name ?? null, color: h.section?.color ?? null })) });
});

// ── Aid entering the camp ──

/** All aid into the camp: received in kind (intake log) and handed to families (project deliveries). */
campsRouter.get('/:id/aid', allow('intake.view'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const { days } = z.object({ days: z.coerce.number().int().min(1).max(730).default(90) }).parse(req.query);
  const since = new Date(Date.now() - days * 86400000);
  const [intake, deliveries] = await Promise.all([
    prisma.aidIntake.findMany({ where: { campId: camp.id, receivedAt: { gte: since } }, orderBy: { receivedAt: 'desc' } }),
    prisma.delivery.groupBy({ by: ['projectId'], where: { campId: camp.id, deliveredAt: { gte: since } }, _count: true, _max: { deliveredAt: true }, _min: { deliveredAt: true } }),
  ]);
  const projects = await prisma.project.findMany({ where: { id: { in: deliveries.map((d) => d.projectId) } }, include: { org: true, donor: true } });
  const byType = new Map<string, { received: number; delivered: number }>();
  for (const i of intake) { const v = byType.get(i.aidType) ?? { received: 0, delivered: 0 }; v.received += 1; byType.set(i.aidType, v); }
  for (const d of deliveries) { const p = projects.find((x) => x.id === d.projectId); if (!p) continue; const v = byType.get(p.aidType) ?? { received: 0, delivered: 0 }; v.delivered += d._count; byType.set(p.aidType, v); }
  res.json({
    camp: { id: camp.id, name: camp.name },
    totals: { intakes: intake.length, handedOut: deliveries.reduce((a, d) => a + d._count, 0), sources: new Set(intake.map((i) => i.source)).size },
    byType: [...byType.entries()].map(([aidType, v]) => ({ aidType, ...v })),
    projects: deliveries.map((d) => { const p = projects.find((x) => x.id === d.projectId)!; return { id: p.id, name: p.name, org: p.org.name, donor: p.donor.name, aidType: p.aidType, unit: p.unit, delivered: d._count, from: d._min.deliveredAt, to: d._max.deliveredAt }; }),
  });
});

// ── The people running the camp (for oversight) ──

/**
 * The camp's roster: its team (manager, deputy, data, logistics…) with who lives outside the camp, the
 * families registered with the camp while living outside it and why, and the camp's accounts on the platform.
 */
campsRouter.get('/:id/staff', allow('staff.view'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const [staff, outside, accounts, sections] = await Promise.all([
    prisma.campStaff.findMany({ where: { campId: camp.id }, orderBy: [{ active: 'desc' }, { position: 'asc' }, { name: 'asc' }] }),
    prisma.household.findMany({ where: { campId: camp.id, residesInCamp: false }, select: { id: true, code: true, headName: true, phone: true, size: true, outsideRole: true, outsideNote: true, verification: true }, orderBy: { headName: 'asc' } }),
    prisma.user.findMany({ where: { campId: camp.id }, select: { id: true, name: true, email: true, role: true, active: true }, orderBy: { role: 'asc' } }),
    prisma.campSection.findMany({ where: { campId: camp.id }, select: { id: true, name: true } }),
  ]);
  const hh = await prisma.household.findMany({ where: { id: { in: staff.map((s) => s.householdId ?? 0) } }, select: { id: true, code: true } });
  res.json({
    camp: { id: camp.id, name: camp.name }, canManage: can(req.user!.role, 'staff.manage'), sections,
    staff: staff.map((s) => ({ ...s, since: s.since?.toISOString().slice(0, 10) ?? null, section: sections.find((x) => x.id === s.sectionId)?.name ?? null, household: hh.find((x) => x.id === s.householdId) ?? null })),
    outside, accounts: accounts.map((a) => ({ ...a, roleLabel: ROLE_LABEL[a.role] })),
  });
});

async function staffInput(u: SessionUser, campId: number, raw: unknown) {
  const s = staffSchema.parse(raw);
  if (s.householdId && !(await prisma.household.findFirst({ where: { id: s.householdId, campId } }))) throw new HttpError(422, 'الأسرة المرتبطة ليست في هذا المخيم.');
  if (s.sectionId && !(await prisma.campSection.findFirst({ where: { id: s.sectionId, campId } }))) throw new HttpError(422, 'القاطع ليس في هذا المخيم.');
  return { ...s, since: s.since ? new Date(`${s.since}T00:00:00Z`) : null, campId, byId: u.id };
}

campsRouter.post('/:id/staff', allow('staff.manage'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const row = await prisma.campStaff.create({ data: await staffInput(req.user!, camp.id, req.body) });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.staff.create', entity: 'camp', entityId: camp.id, data: { id: row.id, name: row.name, position: row.position } } });
  void notify(await campMonitors(camp.id), { campId: camp.id, kind: 'system', title: `تغيير في طاقم ${camp.name}`, body: `أُضيف ${row.name} — ${row.position}${row.livesInCamp ? '' : ' (يقيم خارج المخيم)'} بواسطة ${req.user!.name}.`, link: `/camps/${camp.id}/staff` });
  res.status(201).json({ id: row.id });
});

campsRouter.put('/:id/staff/:sid', allow('staff.manage'), async (req, res) => {
  const camp = await scopedCamp(req.user!, Number(req.params.id));
  const old = await prisma.campStaff.findFirst({ where: { id: Number(req.params.sid), campId: camp.id } });
  if (!old) throw notFound('غير موجود في طاقم المخيم.');
  const data = await staffInput(req.user!, camp.id, req.body);
  await prisma.campStaff.update({ where: { id: old.id }, data });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'camp.staff.update', entity: 'camp', entityId: camp.id, data: { id: old.id, before: { position: old.position, active: old.active, livesInCamp: old.livesInCamp }, after: { position: data.position, active: data.active, livesInCamp: data.livesInCamp } } } });
  if (old.active !== data.active || old.position !== data.position) void notify(await campMonitors(camp.id), { campId: camp.id, kind: 'system', title: `تغيير في طاقم ${camp.name}`, body: `${old.name}: ${data.active ? data.position : 'انتهى عمله'} (${req.user!.name})`, link: `/camps/${camp.id}/staff` });
  res.json({ ok: true });
});

