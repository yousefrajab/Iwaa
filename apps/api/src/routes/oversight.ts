import { Router } from 'express';
import { prisma } from '../db.ts';
import { allow, campScope, scopedCampIds } from '../lib/auth.ts';

/** The oversight body's overview: per camp, what waits for a decision and where money and aid went. */
export const oversightRouter = Router();
oversightRouter.use(allow('oversight.review'));

oversightRouter.get('/summary', async (req, res) => {
  const ids = await scopedCampIds(req.user!);
  const since = new Date(Date.now() - 30 * 86400000);
  const [camps, pending, rejected, fin, fin30, finQ, intake30, intakeQ, del30, finOpen, intakeOpen, complaints, reports] = await Promise.all([
    prisma.camp.findMany({ where: { id: { in: ids } }, include: { org: true }, orderBy: { id: 'asc' } }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: ids }, verification: 'PENDING' }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: ids }, verification: 'REJECTED' }, _count: true }),
    prisma.campTransaction.groupBy({ by: ['campId', 'currency', 'kind'], where: { campId: { in: ids } }, _sum: { amount: true } }),
    prisma.campTransaction.groupBy({ by: ['campId', 'currency', 'kind'], where: { campId: { in: ids }, date: { gte: since } }, _sum: { amount: true } }),
    prisma.campTransaction.groupBy({ by: ['campId'], where: { campId: { in: ids }, status: 'QUERIED' }, _count: true }),
    prisma.aidIntake.groupBy({ by: ['campId'], where: { campId: { in: ids }, receivedAt: { gte: since } }, _count: true }),
    prisma.aidIntake.groupBy({ by: ['campId'], where: { campId: { in: ids }, status: 'QUERIED' }, _count: true }),
    prisma.delivery.groupBy({ by: ['campId'], where: { campId: { in: ids }, deliveredAt: { gte: since } }, _count: true }),
    prisma.campTransaction.groupBy({ by: ['campId'], where: { campId: { in: ids }, status: 'RECORDED' }, _count: true }),
    prisma.aidIntake.groupBy({ by: ['campId'], where: { campId: { in: ids }, status: 'RECORDED' }, _count: true }),
    prisma.complaint.groupBy({ by: ['campId'], where: { campId: { in: ids }, status: { in: ['OPEN', 'IN_REVIEW'] } }, _count: true }),
    prisma.oversightReport.count({ where: { status: 'SUBMITTED', OR: [{ campId: { in: ids } }, { campId: null }] } }),
  ]);
  const n = (rows: { campId: number; _count: number }[], id: number) => rows.find((r) => r.campId === id)?._count ?? 0;
  const money = (rows: typeof fin, id: number) => {
    const cur = [...new Set(rows.filter((r) => r.campId === id).map((r) => r.currency))];
    return cur.map((c) => { const i = Number(rows.find((r) => r.campId === id && r.currency === c && r.kind === 'IN')?._sum.amount ?? 0), o = Number(rows.find((r) => r.campId === id && r.currency === c && r.kind === 'OUT')?._sum.amount ?? 0); return { currency: c, in: i, out: o, balance: i - o }; });
  };
  const rows = camps.map((c) => ({
    id: c.id, name: c.name, org: { name: c.org.name, color: c.org.color },
    pending: n(pending, c.id), rejected: n(rejected, c.id),
    money: money(fin, c.id), money30: money(fin30, c.id),
    toReview: n(finOpen, c.id) + n(intakeOpen, c.id), queried: n(finQ, c.id) + n(intakeQ, c.id),
    complaints: n(complaints, c.id), intake30: n(intake30, c.id), delivered30: n(del30, c.id),
  }));
  const totals = rows.reduce((a, r) => ({ complaints: a.complaints + r.complaints, pending: a.pending + r.pending, toReview: a.toReview + r.toReview, queried: a.queried + r.queried, intake30: a.intake30 + r.intake30, delivered30: a.delivered30 + r.delivered30 }), { complaints: 0, pending: 0, toReview: 0, queried: 0, intake30: 0, delivered30: 0 });
  res.json({ camps: rows, totals: { ...totals, reportsToReview: reports } });
});

/** Higher oversight's overview: each camp's team size, who lives outside, and its accounts. */
oversightRouter.get('/staff', async (req, res) => {
  const ids = (await prisma.camp.findMany({ where: campScope(req.user!), select: { id: true } })).map((c) => c.id);
  const [camps, staff, staffOut, outside, accounts] = await Promise.all([
    prisma.camp.findMany({ where: { id: { in: ids } }, select: { id: true, name: true, managerName: true, org: { select: { name: true } } }, orderBy: { id: 'asc' } }),
    prisma.campStaff.groupBy({ by: ['campId'], where: { campId: { in: ids }, active: true }, _count: true }),
    // Team members living outside who are not already counted as a registered outside family.
    prisma.campStaff.groupBy({ by: ['campId'], where: { campId: { in: ids }, active: true, livesInCamp: false, householdId: null }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: ids }, residesInCamp: false }, _count: true }),
    prisma.user.groupBy({ by: ['campId'], where: { campId: { in: ids }, active: true }, _count: true }),
  ]);
  const n = (rows: { campId: number | null; _count: number }[], id: number) => rows.find((r) => r.campId === id)?._count ?? 0;
  const managers = await prisma.campStaff.findMany({ where: { campId: { in: ids }, active: true, position: 'مدير المخيم' }, select: { campId: true, name: true, livesInCamp: true } });
  res.json({ camps: camps.map((c) => ({ id: c.id, name: c.name, org: c.org.name, manager: managers.find((m) => m.campId === c.id) ?? { name: c.managerName, livesInCamp: null }, staff: n(staff, c.id), staffOutside: n(staffOut, c.id), outsideFamilies: n(outside, c.id), accounts: n(accounts, c.id) })) });
});
