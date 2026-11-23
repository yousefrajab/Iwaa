import { areaSqm, pointInPolygon } from '@iwaa/shared';
import { prisma } from '../db.ts';

type Poly = { type: 'Polygon'; coordinates: [number, number][][] };
const area = (b: unknown) => areaSqm((b as Poly).coordinates[0]!.map(([lng, lat]) => [lat, lng] as [number, number]));
/** Sections with a boundary, smallest first: where sections overlap, a tent belongs to the most specific one. */
const bySize = <T extends { boundary: unknown }>(list: T[]) => list.filter((s) => s.boundary).sort((a, b) => area(a.boundary) - area(b.boundary));

/** The section whose boundary contains this tent, or null. */
export async function sectionAt(campId: number, lat: number, lng: number) {
  const sections = bySize(await prisma.campSection.findMany({ where: { campId } }));
  return sections.find((s) => s.boundary && pointInPolygon([lat, lng], s.boundary as Poly))?.id ?? null;
}

/**
 * Re-files every tent of a camp into the section drawn around it. Tents outside every drawn section
 * keep the section they were given by hand.
 */
export async function reassignSections(campId: number) {
  const sections = bySize(await prisma.campSection.findMany({ where: { campId } }));
  if (!sections.length) return { moved: 0, outside: 0 };
  const hh = await prisma.household.findMany({ where: { campId }, select: { id: true, latitude: true, longitude: true, sectionId: true } });
  const by = new Map<number, number[]>();
  let outside = 0;
  for (const h of hh) {
    const s = sections.find((x) => pointInPolygon([h.latitude, h.longitude], x.boundary as Poly));
    if (!s) { outside++; continue; }
    if (s.id !== h.sectionId) by.set(s.id, [...(by.get(s.id) ?? []), h.id]);
  }
  let moved = 0;
  for (const [sectionId, ids] of by) moved += (await prisma.household.updateMany({ where: { id: { in: ids } }, data: { sectionId } })).count;
  return { moved, outside };
}

/** Oversight watching a camp: its own oversight member(s) and higher oversight (platform-wide or for its organization). */
export async function campMonitors(campId: number, opts: { higherOnly?: boolean } = {}) {
  const camp = await prisma.camp.findUnique({ where: { id: campId }, select: { orgId: true } });
  if (!camp) return [];
  return (await prisma.user.findMany({
    where: { active: true, OR: [{ role: 'MONITOR', OR: [{ orgId: null }, { orgId: camp.orgId }] }, ...(opts.higherOnly ? [] : [{ role: 'CAMP_MONITOR' as const, campId }])] },
    select: { id: true },
  })).map((u) => u.id);
}
