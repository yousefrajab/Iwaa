import { Router } from 'express';
import { prisma } from '../db.ts';
import { Prisma } from '../generated/prisma/client.ts';
import { campScope } from '../lib/auth.ts';
import { campStats, monthlyDeliveries } from '../services/stats.ts';

export const dashboardRouter = Router();

/** Everything the home dashboard shows, limited to the user's camps. */
dashboardRouter.get('/', async (req, res) => {
  const u = req.user!;
  const camps = await prisma.camp.findMany({ where: campScope(u), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const ids = camps.map((c) => c.id);
  const stats = await campStats(ids);
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const lastMonthStart = new Date(monthStart); lastMonthStart.setMonth(lastMonthStart.getMonth() - 1);

  const sum = (k: 'households' | 'persons' | 'critical' | 'pending' | 'deliveredMonth') => ids.reduce((a, id) => a + stats.get(id)![k], 0);
  const capacity = camps.reduce((a, c) => a + c.capacity, 0);
  const persons = sum('persons');
  const [lastMonth, monthly, byType, neglected, projects, recent] = await Promise.all([
    prisma.delivery.count({ where: { campId: { in: ids }, deliveredAt: { gte: lastMonthStart, lt: monthStart } } }),
    monthlyDeliveries(ids),
    ids.length ? prisma.$queryRaw<{ aidType: string; n: bigint }[]>`
      SELECT p.aidType, COUNT(*) n FROM Delivery d JOIN Project p ON p.id = d.projectId
      WHERE d.campId IN (${Prisma.join(ids)}) AND d.deliveredAt >= ${new Date(Date.now() - 90 * 86400000)} GROUP BY p.aidType` : [],
    prisma.household.count({ where: { campId: { in: ids }, vulnerability: { gte: 70 }, OR: [{ lastAidAt: null }, { lastAidAt: { lt: new Date(Date.now() - 30 * 86400000) } }] } }),
    prisma.project.findMany({
      where: { stage: { notIn: ['CLOSED'] }, quotas: { some: { campId: { in: ids } } } },
      include: { org: true, donor: true, quotas: true, _count: { select: { deliveries: true } } }, orderBy: { endsAt: 'asc' },
    }),
    prisma.delivery.findMany({ where: { campId: { in: ids } }, orderBy: { deliveredAt: 'desc' }, take: 8, include: { household: true, camp: true, project: true } }),
  ]);

  const over = camps.filter((c) => stats.get(c.id)!.persons > c.capacity);
  const alerts = [
    ...over.slice(0, 2).map((c) => ({ tone: 'rose', icon: 'tent', title: `${c.name} تجاوز السعة (${Math.round((stats.get(c.id)!.persons / c.capacity) * 100)}%)`, text: `${(stats.get(c.id)!.persons - c.capacity).toLocaleString('en-US')} فرد فوق السعة · انقل جزءًا إلى أقرب مخيم متاح`, to: `/camps/${c.id}` })),
    neglected && { tone: 'amber', icon: 'users', title: `${neglected.toLocaleString('en-US')} أسرة حرجة بلا مساعدة منذ 30 يومًا`, text: 'رشّحها لأقرب مشروع مناسب قبل غيرها', to: '/households?level=CRITICAL&stale=1' },
    ...projects.filter((p) => p.stage === 'APPROVAL').map((p) => ({ tone: 'violet', icon: 'project', title: `«${p.name}» بانتظار الاعتماد`, text: `${p.org.name} · ${p.target.toLocaleString('en-US')} ${p.unit}`, to: `/projects/${p.id}` })),
    sum('pending') && { tone: 'sky', icon: 'check', title: `${sum('pending').toLocaleString('en-US')} أسرة بانتظار التحقق من الهوية`, text: 'سجلات جديدة لم تُطابق مع السجل المدني بعد', to: '/households?verification=PENDING' },
  ].filter(Boolean);

  const orgs = u.role === 'PLATFORM_ADMIN'
    ? (await prisma.organization.findMany({ orderBy: { id: 'asc' } })).map((o) => {
      const own = camps.filter((c) => c.orgId === o.id);
      return { id: o.id, name: o.name, short: o.short, color: o.color, camps: own.length, capacity: own.reduce((a, c) => a + c.capacity, 0), households: own.reduce((a, c) => a + stats.get(c.id)!.households, 0), persons: own.reduce((a, c) => a + stats.get(c.id)!.persons, 0), deliveredMonth: own.reduce((a, c) => a + stats.get(c.id)!.deliveredMonth, 0), activeProjects: projects.filter((p) => p.orgId === o.id && p.stage !== 'DRAFT').length };
    })
    : [];

  res.json({
    scope: { role: u.role, orgs: new Set(camps.map((c) => c.orgId)).size, camps: camps.length },
    kpis: { persons, households: sum('households'), capacity, critical: sum('critical'), pending: sum('pending'), deliveredMonth: sum('deliveredMonth'), deliveredLastMonth: lastMonth, overCapacity: over.length, activeProjects: projects.filter((p) => p.stage !== 'DRAFT').length },
    monthly,
    byType: byType.map((r) => ({ aidType: r.aidType, count: Number(r.n) })),
    alerts,
    camps: camps.map((c) => ({ id: c.id, name: c.name, type: c.type, org: c.org.name, region: c.region.name, capacity: c.capacity, ...stats.get(c.id)! })),
    orgs,
    projects: projects.slice(0, 8).map((p) => ({ id: p.id, name: p.name, stage: p.stage, org: p.org.name, donor: p.donor.name, target: p.target, unit: p.unit, endsAt: p.endsAt, delivered: p._count.deliveries, nominated: p.quotas.reduce((a, q) => a + q.nominated, 0), accepted: p.quotas.reduce((a, q) => a + q.accepted, 0) })),
    recent: recent.map((d) => ({ id: d.id, at: d.deliveredAt, method: d.method, household: { id: d.householdId, code: d.household.code, headName: d.household.headName }, camp: d.camp.name, project: d.project.name })),
  });
});
