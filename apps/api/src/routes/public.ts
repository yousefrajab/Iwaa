import { Router } from 'express';
import { isProduction } from '../config.ts';
import { prisma } from '../db.ts';
import { notFound } from '../lib/errors.ts';
import { campStats } from '../services/stats.ts';

/**
 * Pages for visitors (donors, partner organizations) without an account. Only totals per camp are
 * returned: no names, ID numbers, phones or household positions ever leave through these routes.
 */
export const publicRouter = Router();

/** Whether this is a demo install (sample accounts exist and it is not production): the login page offers them only then. */
publicRouter.get('/login-hints', async (_req, res) => {
  res.json({ demo: !isProduction && !!(await prisma.user.findUnique({ where: { email: 'admin@iwaa.test' }, select: { id: true } })) });
});

publicRouter.get('/camps', async (_req, res) => {
  const camps = await prisma.camp.findMany({ where: { active: true }, include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const ids = camps.map((c) => c.id);
  const [stats, delivered30] = await Promise.all([
    campStats(ids),
    prisma.delivery.groupBy({ by: ['campId'], where: { deliveredAt: { gte: new Date(Date.now() - 30 * 86400000) } }, _count: true }),
  ]);
  const list = camps.map((c) => {
    const s = stats.get(c.id)!;
    return {
      id: c.id, name: c.name, type: c.type, region: c.region.name, governorate: c.region.governorate,
      org: { name: c.org.name, color: c.org.color }, latitude: c.latitude, longitude: c.longitude, boundary: c.boundary,
      capacity: c.capacity, households: s.households, persons: s.persons, critical: s.critical,
      delivered30: delivered30.find((d) => d.campId === c.id)?._count ?? 0,
    };
  });
  res.json({
    totals: {
      camps: list.length, orgs: new Set(camps.map((c) => c.orgId)).size,
      persons: list.reduce((a, c) => a + c.persons, 0), households: list.reduce((a, c) => a + c.households, 0),
      capacity: list.reduce((a, c) => a + c.capacity, 0), critical: list.reduce((a, c) => a + c.critical, 0),
      delivered30: list.reduce((a, c) => a + c.delivered30, 0),
    },
    camps: list,
  });
});

publicRouter.get('/camps/:id', async (req, res) => {
  const id = Number(req.params.id);
  const c = await prisma.camp.findFirst({ where: { id, active: true }, include: { org: true, region: true } });
  if (!c) throw notFound('هذا الموقع غير موجود.');
  const s = (await campStats([id])).get(id)!;
  const year = new Date().getFullYear();
  const since30 = new Date(Date.now() - 30 * 86400000);
  const [people, hh, stale, aid, projects] = await Promise.all([
    prisma.$queryRaw<{ males: bigint; females: bigint; under5: bigint; children: bigint; elderly: bigint; disability: bigint; chronic: bigint; pregnant: bigint; orphan: bigint; infants: bigint }[]>`
      SELECT SUM(p.sex = 'M') males, SUM(p.sex = 'F') females, SUM(${year} - p.birthYear < 5) under5, SUM(${year} - p.birthYear < 18) children,
        SUM(${year} - p.birthYear >= 60) elderly, SUM(p.disability IS NOT NULL) disability, SUM(p.chronic IS NOT NULL) chronic,
        SUM(p.pregnant) pregnant, SUM(p.orphan) orphan, SUM(${year} - p.birthYear < 2) infants
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId = ${id} AND h.deletedAt IS NULL`,
    prisma.$queryRaw<{ femaleHeaded: bigint; noIncome: bigint; high: bigint; medium: bigint; low: bigint }[]>`
      SELECT SUM(femaleHeaded) femaleHeaded, SUM(noIncome) noIncome, SUM(vulnerability BETWEEN 50 AND 69) high,
        SUM(vulnerability BETWEEN 30 AND 49) medium, SUM(vulnerability < 30) low
      FROM Household WHERE campId = ${id} AND deletedAt IS NULL`,
    prisma.household.count({ where: { campId: id, OR: [{ lastAidAt: null }, { lastAidAt: { lt: since30 } }] } }),
    prisma.$queryRaw<{ aidType: string; n: bigint }[]>`
      SELECT p.aidType, COUNT(*) n FROM Delivery d JOIN Project p ON p.id = d.projectId
      WHERE d.campId = ${id} AND d.deliveredAt >= ${since30} GROUP BY p.aidType`,
    prisma.projectQuota.count({ where: { campId: id, project: { stage: { notIn: ['DRAFT', 'CLOSED'] } } } }),
  ]);
  const n = (v: bigint | null | undefined) => Number(v ?? 0);
  const p = people[0], h = hh[0];
  res.json({
    camp: {
      id: c.id, name: c.name, type: c.type, region: c.region.name, governorate: c.region.governorate, org: { name: c.org.name, color: c.org.color },
      latitude: c.latitude, longitude: c.longitude, boundary: c.boundary, capacity: c.capacity, areaSqm: c.areaSqm, waterPoints: c.waterPoints, latrines: c.latrines,
    },
    population: {
      households: s.households, persons: s.persons, males: n(p?.males), females: n(p?.females), children: n(p?.children), under5: n(p?.under5),
      infants: n(p?.infants), elderly: n(p?.elderly), disability: n(p?.disability), chronic: n(p?.chronic), pregnant: n(p?.pregnant), orphan: n(p?.orphan),
    },
    households: { femaleHeaded: n(h?.femaleHeaded), noIncome: n(h?.noIncome), critical: s.critical, high: n(h?.high), medium: n(h?.medium), low: n(h?.low), withoutAid30: stale },
    aid30: aid.map((a) => ({ aidType: a.aidType, count: Number(a.n) })),
    activeProjects: projects,
  });
});

/** Is this report genuine? Anyone holding the printed code can check it: totals only, never names. */
publicRouter.get('/verify/:code', async (req, res) => {
  const r = await prisma.issuedReport.findUnique({ where: { code: String(req.params.code).toUpperCase() } });
  if (!r || r.verifyKey !== String(req.query.k ?? '')) { res.status(404).json({ valid: false }); return; }
  const s = r.snapshot as { kind: string; totals: Record<string, number>; project?: { name: string; donor: string; aid: string }; period?: { from: string | null; to: string | null } };
  res.json({ valid: true, revoked: !!r.revokedAt, code: r.code, title: r.title, kind: r.kind, issuedAt: r.issuedAt, totals: s.totals, project: s.project ? { name: s.project.name, donor: s.project.donor, aid: s.project.aid } : null, period: s.period ?? null });
});
