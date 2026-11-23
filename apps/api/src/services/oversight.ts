import { prisma } from '../db.ts';

/** The camp's figures for a period, frozen into a report when it is submitted. */
export async function campStatsFor(campId: number, from: Date, to: Date) {
  const end = new Date(+to + 86400000);
  const period = { gte: from, lt: end };
  const [households, persons, pending, rejected, newFamilies, fin, intake, deliveries, complaintsOpened, complaintsClosed, camp] = await Promise.all([
    prisma.household.count({ where: { campId } }),
    prisma.household.aggregate({ where: { campId }, _sum: { size: true } }),
    prisma.household.count({ where: { campId, verification: 'PENDING' } }),
    prisma.household.count({ where: { campId, verification: 'REJECTED' } }),
    prisma.household.count({ where: { campId, createdAt: period } }),
    prisma.campTransaction.groupBy({ by: ['currency', 'kind'], where: { campId, date: period }, _sum: { amount: true }, _count: true }),
    prisma.aidIntake.count({ where: { campId, receivedAt: period } }),
    prisma.delivery.count({ where: { campId, deliveredAt: period } }),
    prisma.complaint.count({ where: { campId, createdAt: period } }),
    prisma.complaint.count({ where: { campId, closedAt: period } }),
    prisma.camp.findUnique({ where: { id: campId }, select: { name: true, capacity: true } }),
  ]);
  const currencies = [...new Set(fin.map((f) => f.currency))];
  return {
    camp: camp?.name, capacity: camp?.capacity ?? 0, households, persons: persons._sum.size ?? 0, pending, rejected, newFamilies,
    money: currencies.map((c) => ({ currency: c, in: Number(fin.find((f) => f.currency === c && f.kind === 'IN')?._sum.amount ?? 0), out: Number(fin.find((f) => f.currency === c && f.kind === 'OUT')?._sum.amount ?? 0) })),
    intakes: intake, deliveries, complaintsOpened, complaintsClosed,
  };
}

