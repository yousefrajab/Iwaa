import { deriveFamily } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { placeInCamp } from './households.ts';

/**
 * Facts that follow from a family's own data and from the passing of time: a nursing mother stops being one when her
 * child passes 18 months, an orphan is a child of a widow. Saving a family derives them; this keeps them true afterwards.
 * `all` re-derives every family (after a rule changes); otherwise only the families a birthday can have changed.
 */
export async function recomputeDerived(opts: { all?: boolean } = {}) {
  const since = new Date(); since.setMonth(since.getMonth() - 21);
  const ids = (await prisma.household.findMany({
    where: { deletedAt: null, ...(opts.all ? {} : { OR: [{ members: { some: { nursing: true } } }, { members: { some: { birthDate: { gte: since } } } }] }) },
    select: { id: true },
  })).map((h) => h.id);
  let changed = 0;
  for (let i = 0; i < ids.length; i += 300) {
    const hhs = await prisma.household.findMany({ where: { id: { in: ids.slice(i, i + 300) } }, select: { members: { orderBy: { id: 'asc' } } } });
    for (const h of hhs) {
      const before = h.members;
      const after = deriveFamily(before.map((m) => ({ ...m })));
      for (let k = 0; k < before.length; k++) {
        const b = before[k]!, a = after[k]!;
        if (b.nursing !== !!a.nursing || b.orphan !== !!a.orphan || (b.maritalStatus ?? null) !== (a.maritalStatus ?? null)) {
          await prisma.person.update({ where: { id: b.id }, data: { nursing: !!a.nursing, orphan: !!a.orphan, maritalStatus: a.maritalStatus ?? null } });
          changed++;
        }
      }
    }
  }
  return { households: ids.length, changed };
}

/** Runs the full re-derivation once per rule version (so existing data follows a new rule without a manual step). */
export async function ensureDerivedRules(version = 'v2-nursing-orphan') {
  const done = await prisma.auditLog.findFirst({ where: { action: `system.derived.${version}` }, select: { id: true } });
  if (done) return null;
  const r = await recomputeDerived({ all: true });
  await prisma.auditLog.create({ data: { userId: null, action: `system.derived.${version}`, entity: 'system', entityId: 0, data: r } });
  return r;
}

/** Puts every tent that has no real position inside its camp's outline (or its declared section): after the outline is drawn or changed. */
export async function reseatApprox(campId?: number) {
  const camps = await prisma.camp.findMany({ where: campId ? { id: campId } : {}, include: { sections: true } });
  let moved = 0;
  for (const c of camps) {
    const hhs = await prisma.household.findMany({ where: { campId: c.id, approxPosition: true, deletedAt: null }, select: { id: true, sectionId: true } });
    for (const h of hhs) {
      const p = placeInCamp(c, c.sections.find((x) => x.id === h.sectionId) ?? null);
      await prisma.household.update({ where: { id: h.id }, data: { latitude: p.latitude, longitude: p.longitude } });
      moved++;
    }
  }
  return { moved };
}

/** Runs a one-time data step once per name (recorded in the audit log). */
export async function runOnce<T>(name: string, fn: () => Promise<T>) {
  if (await prisma.auditLog.findFirst({ where: { action: `system.once.${name}` }, select: { id: true } })) return null;
  const r = await fn();
  await prisma.auditLog.create({ data: { userId: null, action: `system.once.${name}`, entity: 'system', entityId: 0, data: r as never } });
  return r;
}
