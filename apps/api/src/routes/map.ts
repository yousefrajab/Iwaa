import { Router } from 'express';
import { prisma } from '../db.ts';
import { campScope } from '../lib/auth.ts';
import { campStats } from '../services/stats.ts';

export const mapRouter = Router();

/**
 * The live operations map: every camp boundary with its occupancy, every household (compact rows:
 * [id, lat, lng, score]) for the clusters and the vulnerability heat map, and the last day's deliveries.
 */
mapRouter.get('/', async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), include: { org: true } });
  const ids = camps.map((c) => c.id);
  const [stats, households, deliveries] = await Promise.all([
    campStats(ids),
    prisma.household.findMany({ where: { campId: { in: ids } }, select: { id: true, latitude: true, longitude: true, vulnerability: true } }),
    prisma.delivery.findMany({ where: { campId: { in: ids }, deliveredAt: { gte: new Date(Date.now() - 24 * 3600_000) } }, orderBy: { deliveredAt: 'desc' }, take: 400, include: { household: { select: { latitude: true, longitude: true, code: true, headName: true } }, project: { select: { name: true } }, camp: { select: { name: true } } } }),
  ]);
  res.json({
    camps: camps.map((c) => ({ id: c.id, name: c.name, type: c.type, org: c.org.name, color: c.org.color, capacity: c.capacity, latitude: c.latitude, longitude: c.longitude, boundary: c.boundary, ...stats.get(c.id)! })),
    households: households.map((h) => [h.id, +h.latitude.toFixed(6), +h.longitude.toFixed(6), h.vulnerability]),
    deliveries: deliveries.map((d) => ({ id: d.id, campId: d.campId, campName: d.camp.name, householdId: d.householdId, householdCode: d.household.code, headName: d.household.headName, projectName: d.project.name, latitude: d.household.latitude, longitude: d.household.longitude, at: d.deliveredAt })),
  });
});
