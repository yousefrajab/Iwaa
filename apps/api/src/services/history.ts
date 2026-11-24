import { prisma } from '../db.ts';
import { rescore } from './delivery.ts';

/**
 * Past deliveries waiting for a family: when a family holding one of these ID numbers (head or any member) is registered,
 * each waiting record becomes a real delivery dated as on the paper list, and the family's file shows it.
 */
export async function applyPendingDeliveries(householdId: number) {
  const h = await prisma.household.findUnique({ where: { id: householdId }, select: { id: true, campId: true, headNationalId: true, members: { select: { nationalId: true } } } });
  if (!h) return 0;
  const ids = [h.headNationalId, ...h.members.map((m) => m.nationalId)].filter((x): x is string => !!x);
  const pending = await prisma.pendingDelivery.findMany({ where: { nationalId: { in: ids } } });
  if (!pending.length) return 0;
  let made = 0, last: Date | null = null;
  for (const p of pending) {
    const done = await prisma.delivery.findUnique({ where: { projectId_householdId: { projectId: p.projectId, householdId: h.id } } });
    if (!done) {
      await prisma.delivery.create({ data: { projectId: p.projectId, householdId: h.id, campId: h.campId, method: 'PAPER', deliveredAt: p.receivedAt } });
      const q = await prisma.projectQuota.findUnique({ where: { projectId_campId: { projectId: p.projectId, campId: h.campId } } });
      if (!q) await prisma.projectQuota.create({ data: { projectId: p.projectId, campId: h.campId, quota: 1 } });
      else await prisma.projectQuota.update({ where: { id: q.id }, data: { quota: Math.max(q.quota, await prisma.delivery.count({ where: { projectId: p.projectId, campId: h.campId } })) } });
      made++;
      if (!last || p.receivedAt > last) last = p.receivedAt;
    }
    await prisma.pendingDelivery.delete({ where: { id: p.id } });
  }
  if (last) {
    const cur = await prisma.household.findUnique({ where: { id: h.id }, select: { lastAidAt: true } });
    if (!cur?.lastAidAt || cur.lastAidAt < last) await prisma.household.update({ where: { id: h.id }, data: { lastAidAt: last } });
    await rescore(h.id);
  }
  return made;
}
