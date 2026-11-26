import { randomBytes } from 'node:crypto';
import { aidName, LEVEL_RANGE } from '@iwaa/shared';
import { Prisma } from '../generated/prisma/client.ts';
import { prisma } from '../db.ts';
import { HttpError } from '../lib/errors.ts';
import { buildAidReport } from '../routes/received.ts';

/** Builds the frozen figures of an official report: one project across the camps in scope, or a period across all aid. */
const pct = (a: number, b: number) => (b > 0 ? Math.min(100, Math.round((a / b) * 100)) : 0);
type R = Record<string, unknown>;
const n = (v: unknown) => Number(v ?? 0);

export async function projectSnapshot(projectId: number, camps: number[]) {
  const p = await prisma.project.findFirst({ where: { id: projectId, quotas: { some: { campId: { in: camps } } } }, include: { donor: { select: { name: true } }, quotas: { where: { campId: { in: camps } }, include: { camp: { select: { name: true } } } } } });
  if (!p) throw new HttpError(404, 'المشروع غير موجود أو خارج نطاقك.');
  const inCamps = Prisma.join(camps);
  const reached = Prisma.sql`SELECT DISTINCT householdId FROM Delivery WHERE projectId = ${projectId} AND campId IN (${inCamps})`;
  const [byCamp, fam, persons, weeks, methods, range] = await Promise.all([
    prisma.$queryRaw<R[]>`SELECT campId, COUNT(*) delivered, COUNT(DISTINCT householdId) families FROM Delivery WHERE projectId = ${projectId} AND campId IN (${inCamps}) GROUP BY campId`,
    prisma.$queryRaw<R[]>`SELECT COUNT(*) families, COALESCE(SUM(size), 0) persons, COALESCE(SUM(femaleHeaded), 0) femaleHeaded, COALESCE(SUM(vulnerability >= ${LEVEL_RANGE.CRITICAL[0]}), 0) critical, COALESCE(SUM(vulnerability BETWEEN ${LEVEL_RANGE.HIGH[0]} AND ${LEVEL_RANGE.HIGH[1]}), 0) high, COALESCE(SUM(vulnerability BETWEEN ${LEVEL_RANGE.MEDIUM[0]} AND ${LEVEL_RANGE.MEDIUM[1]}), 0) medium, COALESCE(SUM(vulnerability < ${LEVEL_RANGE.MEDIUM[0]}), 0) low FROM Household WHERE id IN (${reached})`,
    prisma.$queryRaw<R[]>`SELECT COUNT(DISTINCT CASE WHEN disability IS NOT NULL AND disability <> '' THEN householdId END) disabled, COUNT(DISTINCT CASE WHEN orphan = 1 THEN householdId END) orphans, COUNT(DISTINCT CASE WHEN pregnant = 1 THEN householdId END) pregnant, COUNT(DISTINCT CASE WHEN chronic IS NOT NULL AND chronic <> '' THEN householdId END) chronic FROM Person WHERE householdId IN (${reached})`,
    prisma.$queryRaw<R[]>`SELECT MIN(DATE(deliveredAt)) start, COUNT(*) n FROM Delivery WHERE projectId = ${projectId} AND campId IN (${inCamps}) GROUP BY YEARWEEK(deliveredAt, 3) ORDER BY start`,
    prisma.$queryRaw<R[]>`SELECT method, COUNT(*) n FROM Delivery WHERE projectId = ${projectId} AND campId IN (${inCamps}) GROUP BY method`,
    prisma.$queryRaw<R[]>`SELECT MIN(deliveredAt) first, MAX(deliveredAt) last FROM Delivery WHERE projectId = ${projectId} AND campId IN (${inCamps})`,
  ]);
  const rows = p.quotas.map((q) => {
    const d = byCamp.find((x) => n(x.campId) === q.campId);
    const delivered = n(d?.delivered);
    return { id: q.campId, name: q.camp.name, quota: q.quota, accepted: q.accepted, delivered, families: n(d?.families), pct: pct(delivered, Math.max(q.accepted, q.quota)) };
  });
  const quota = rows.reduce((a, r) => a + r.quota, 0), delivered = rows.reduce((a, r) => a + r.delivered, 0);
  const f = fam[0] ?? {}, x = persons[0] ?? {};
  return {
    kind: 'PROJECT' as const, generatedAt: new Date().toISOString(),
    project: { id: p.id, name: p.name, donor: p.donor.name, aid: aidName(p.aidType, p.aidLabel), unit: p.unit, stage: p.stage, startsAt: p.startsAt, endsAt: p.endsAt, note: p.note },
    totals: { quota, delivered, pct: pct(delivered, quota), remaining: Math.max(0, quota - delivered), families: n(f.families), persons: n(f.persons), camps: rows.length },
    camps: rows,
    beneficiaries: { families: n(f.families), persons: n(f.persons), femaleHeaded: n(f.femaleHeaded), disabled: n(x.disabled), orphans: n(x.orphans), pregnant: n(x.pregnant), chronic: n(x.chronic), levels: { CRITICAL: n(f.critical), HIGH: n(f.high), MEDIUM: n(f.medium), LOW: n(f.low) } },
    timeline: weeks.map((w) => ({ weekStart: w.start, count: n(w.n) })),
    methods: Object.fromEntries(methods.map((m) => [String(m.method), n(m.n)])),
    firstDeliveryAt: range[0]?.first ?? null, lastDeliveryAt: range[0]?.last ?? null,
  };
}

export async function periodSnapshot(camps: number[], from: string | undefined, to: string | undefined, aid?: string) {
  const r = await buildAidReport(camps, { from, to, aid: aid as never });
  const names = await prisma.camp.findMany({ where: { id: { in: camps } }, select: { id: true, name: true } });
  return {
    kind: 'PERIOD' as const, generatedAt: new Date().toISOString(), period: { from: from ?? null, to: to ?? null }, camps: names,
    totals: r.totals, byAid: r.byAid, byDonor: r.byDonor,
    projects: r.rows.map((p) => ({ name: p.name, donor: p.donor, aid: p.aid, unit: p.unit, stage: p.stage, startsAt: p.startsAt, endsAt: p.endsAt, quota: p.quota, delivered: p.delivered, pct: p.pct })),
  };
}

/**
 * The camps' documented activities in the report's period (what happened beside the aid): totals, by kind, and the
 * list with up to three photo ids each. The photos themselves stay in the checked photo store, not in the snapshot.
 */
export async function activitiesSnapshot(camps: number[], from: string | null | undefined, to: string | null | undefined) {
  const day = (d: string, end = false) => new Date(`${d.slice(0, 10)}T${end ? '23:59:59' : '00:00:00'}Z`);
  const where = { deletedAt: null, campId: { in: camps }, ...(from || to ? { heldOn: { ...(from ? { gte: day(from) } : {}), ...(to ? { lte: day(to, true) } : {}) } } : {}) };
  const LIMIT = 40;
  const [total, rows, agg, kinds, photos] = await Promise.all([
    prisma.activity.count({ where }),
    prisma.activity.findMany({ where, orderBy: [{ heldOn: 'asc' }, { id: 'asc' }], take: LIMIT, include: { camp: { select: { name: true } }, photos: { orderBy: { id: 'asc' }, select: { id: true } } } }),
    prisma.activity.aggregate({ where, _sum: { participants: true } }),
    prisma.activity.groupBy({ by: ['kind'], where, _count: { _all: true }, orderBy: { _count: { kind: 'desc' } } }),
    prisma.activityPhoto.count({ where: { activity: where } }),
  ]);
  return {
    total, participants: agg._sum.participants ?? 0, photos, truncated: total > LIMIT,
    byKind: kinds.map((k) => ({ kind: k.kind, count: k._count._all })),
    items: rows.map((a) => ({ id: a.id, camp: a.camp.name, kind: a.kind, title: a.title, heldOn: a.heldOn.toISOString().slice(0, 10), participants: a.participants, notes: a.notes ? a.notes.slice(0, 300) : null, photoCount: a.photos.length, photos: a.photos.slice(0, 3).map((p) => p.id) })),
  };
}

/** The next report number: IWR-2026-0001, IWR-2026-0002 … */
export async function nextCode() {
  const year = new Date().getFullYear();
  const count = await prisma.issuedReport.count({ where: { code: { startsWith: `IWR-${year}-` } } });
  return `IWR-${year}-${String(count + 1).padStart(4, '0')}`;
}
export const newKey = () => randomBytes(5).toString('hex');

/** The projects with a quota in the user's camps, for the pickers on the report and priority pages. */
export async function scopedProjects(camps: number[]) {
  const ps = await prisma.project.findMany({ where: { quotas: { some: { campId: { in: camps } } } }, select: { id: true, name: true, aidType: true, aidLabel: true, stage: true }, orderBy: { id: 'desc' }, take: 120 });
  return { projects: ps.map((p) => ({ id: p.id, name: p.name, aid: aidName(p.aidType, p.aidLabel), stage: p.stage })) };
}
