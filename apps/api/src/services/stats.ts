import { prisma } from '../db.ts';
import { Prisma } from '../generated/prisma/client.ts';

/** People, households, critical households and pending checks for each camp, in one pass. */
export async function campStats(campIds: number[]) {
  const map = new Map<number, { households: number; persons: number; critical: number; pending: number; deliveredMonth: number }>();
  for (const id of campIds) map.set(id, { households: 0, persons: 0, critical: 0, pending: 0, deliveredMonth: 0 });
  if (!campIds.length) return map;
  const monthStart = new Date(); monthStart.setDate(1); monthStart.setHours(0, 0, 0, 0);
  const rows = await prisma.$queryRaw<{ campId: number; households: bigint; persons: bigint | null; critical: bigint | null; pending: bigint | null }[]>`
    SELECT campId, COUNT(*) households, SUM(size) persons, SUM(vulnerability >= 70) critical, SUM(verification = 'PENDING') pending
    FROM Household WHERE campId IN (${Prisma.join(campIds)}) AND deletedAt IS NULL GROUP BY campId`;
  for (const r of rows) Object.assign(map.get(r.campId)!, { households: Number(r.households), persons: Number(r.persons ?? 0), critical: Number(r.critical ?? 0), pending: Number(r.pending ?? 0) });
  const del = await prisma.delivery.groupBy({ by: ['campId'], where: { campId: { in: campIds }, deliveredAt: { gte: monthStart } }, _count: true });
  for (const d of del) map.get(d.campId)!.deliveredMonth = d._count;
  return map;
}

/** Deliveries per month for the last 12 months (oldest first), within the given camps. */
export async function monthlyDeliveries(campIds: number[]) {
  const from = new Date(); from.setMonth(from.getMonth() - 11, 1); from.setHours(0, 0, 0, 0);
  const rows = campIds.length
    ? await prisma.$queryRaw<{ ym: string; n: bigint }[]>`
      SELECT DATE_FORMAT(deliveredAt, '%Y-%m') ym, COUNT(*) n FROM Delivery
      WHERE campId IN (${Prisma.join(campIds)}) AND deliveredAt >= ${from} GROUP BY ym`
    : [];
  const by = new Map(rows.map((r) => [r.ym, Number(r.n)]));
  return Array.from({ length: 12 }, (_, i) => {
    const d = new Date(from); d.setMonth(from.getMonth() + i);
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    return { month: ym, count: by.get(ym) ?? 0 };
  });
}
