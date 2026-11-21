import { Router } from 'express';
import { prisma } from '../db.ts';
import { campScope } from '../lib/auth.ts';
import { notFound } from '../lib/errors.ts';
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

campsRouter.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const camp = await prisma.camp.findFirst({ where: { AND: [campScope(req.user!), { id }] }, include: { org: true, region: true } });
  if (!camp) throw notFound('هذا المخيم غير موجود أو خارج نطاق صلاحياتك.');
  const stats = (await campStats([id])).get(id)!;
  const year = new Date().getFullYear();
  const [pyramid, needs, top, points, quotas] = await Promise.all([
    prisma.$queryRaw<{ band: string; sex: string; n: bigint }[]>`
      SELECT CASE WHEN ${year} - p.birthYear < 5 THEN '0–4' WHEN ${year} - p.birthYear < 12 THEN '5–11' WHEN ${year} - p.birthYear < 18 THEN '12–17'
        WHEN ${year} - p.birthYear < 60 THEN '18–59' ELSE '60+' END band, p.sex, COUNT(*) n
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId = ${id} GROUP BY band, p.sex`,
    prisma.$queryRaw<{ disability: bigint; chronic: bigint; pregnant: bigint; orphan: bigint; infants: bigint }[]>`
      SELECT SUM(p.disability IS NOT NULL) disability, SUM(p.chronic IS NOT NULL) chronic, SUM(p.pregnant) pregnant, SUM(p.orphan) orphan, SUM(${year} - p.birthYear < 2) infants
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId = ${id}`,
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
    pyramid: pyramid.map((p) => ({ band: p.band, sex: p.sex, count: Number(p.n) })),
    needs: { disability: Number(n?.disability ?? 0), chronic: Number(n?.chronic ?? 0), pregnant: Number(n?.pregnant ?? 0), orphan: Number(n?.orphan ?? 0), infants: Number(n?.infants ?? 0) },
    top: top.map((h) => ({ id: h.id, code: h.code, headName: h.headName, size: h.size, vulnerability: h.vulnerability, lastAidAt: h.lastAidAt, shelterUnit: h.shelterUnit, femaleHeaded: h.femaleHeaded })),
    points: points.map((p) => [p.id, +p.latitude.toFixed(6), +p.longitude.toFixed(6), p.vulnerability, p.code, p.headName, p.size]),
    projects: quotas.map((q) => ({ id: q.project.id, name: q.project.name, stage: q.project.stage, quota: q.quota, nominated: q.nominated, accepted: q.accepted, delivered: q.project._count.deliveries, unit: q.project.unit })),
  });
});
