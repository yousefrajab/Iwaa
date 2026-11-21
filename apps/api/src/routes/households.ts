import { AGE_GROUPS, ageOf, isLiving, LEVEL_RANGE, LEVELS, vulnerability } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope, scopedCampIds } from '../lib/auth.ts';
import { notFound } from '../lib/errors.ts';
import { saveHousehold } from '../services/households.ts';

export const householdsRouter = Router();

const listQuery = z.object({
  q: z.string().trim().max(60).optional(),
  level: z.enum(LEVELS).optional(),
  camp: z.coerce.number().int().optional(),
  verification: z.enum(['PENDING', 'VERIFIED']).optional(),
  stale: z.coerce.number().optional(),
  incomplete: z.coerce.number().optional(),
  page: z.coerce.number().int().min(1).default(1),
});

/** National ID and phone are shown masked in lists; the full values only on the household page. */
const maskId = (s: string) => `${s.slice(0, 1)}•••••${s.slice(-3)}`;

householdsRouter.get('/', async (req, res) => {
  const q = listQuery.parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const where: Prisma.HouseholdWhereInput = { campId: { in: q.camp && camps.includes(q.camp) ? [q.camp] : camps } };
  if (q.level) where.vulnerability = { gte: LEVEL_RANGE[q.level][0], lte: LEVEL_RANGE[q.level][1] };
  if (q.verification) where.verification = q.verification;
  if (q.incomplete) where.incomplete = true;
  if (q.stale) where.OR = [{ lastAidAt: null }, { lastAidAt: { lt: new Date(Date.now() - 30 * 86400000) } }];
  if (q.q) {
    const term = q.q;
    where.AND = [{ OR: [{ headName: { contains: term } }, { code: { contains: term.toUpperCase() } }, ...(/^\d{3,9}$/.test(term) ? [{ headNationalId: { startsWith: term } }] : [])] }];
  }
  const size = 25;
  const [total, rows, counts] = await Promise.all([
    prisma.household.count({ where }),
    prisma.household.findMany({ where, orderBy: [{ vulnerability: 'desc' }, { id: 'asc' }], skip: (q.page - 1) * size, take: size, include: { camp: { select: { name: true } } } }),
    prisma.$transaction(LEVELS.map((l) => prisma.household.count({ where: { campId: { in: camps }, vulnerability: { gte: LEVEL_RANGE[l][0], lte: LEVEL_RANGE[l][1] } } }))),
  ]);
  res.json({
    total, page: q.page, pages: Math.max(1, Math.ceil(total / size)),
    levels: Object.fromEntries(LEVELS.map((l, i) => [l, counts[i]])),
    households: rows.map((h) => ({ id: h.id, code: h.code, headName: h.headName, nationalId: maskId(h.headNationalId), camp: h.camp.name, size: h.size, vulnerability: h.vulnerability, femaleHeaded: h.femaleHeaded, lastAidAt: h.lastAidAt, verification: h.verification })),
  });
});

/** Camps the user may register households in (for the form's camp picker). */
householdsRouter.get('/form-options', allow('households.write'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), select: { id: true, name: true, latitude: true, longitude: true, boundary: true }, orderBy: { name: 'asc' } });
  res.json({ camps });
});

householdsRouter.post('/', allow('households.write'), async (req, res) => {
  const h = await saveHousehold(req.user!, req.body);
  res.status(201).json({ household: { id: h.id, code: h.code } });
});

householdsRouter.put('/:id', allow('households.write'), async (req, res) => {
  const h = await saveHousehold(req.user!, req.body, Number(req.params.id));
  res.json({ household: { id: h.id, code: h.code } });
});

/** Marks a household as checked against the civil registry (or back to pending). */
householdsRouter.patch('/:id/verification', allow('households.write'), async (req, res) => {
  const { verification } = z.object({ verification: z.enum(['VERIFIED', 'PENDING', 'REJECTED']) }).parse(req.body);
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({ where: { id: Number(req.params.id), campId: { in: camps } } });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  await prisma.household.update({ where: { id: h.id }, data: { verification } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: `household.verification.${verification}`, entity: 'household', entityId: h.id } });
  res.json({ ok: true });
});

householdsRouter.get('/:id', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const h = await prisma.household.findFirst({
    where: { id: Number(req.params.id), campId: { in: camps } },
    include: {
      camp: { include: { org: true } }, members: { orderBy: { id: 'asc' } }, createdBy: true,
      residences: { include: { camp: true, by: true }, orderBy: { since: 'desc' } },
      deliveries: { orderBy: { deliveredAt: 'desc' }, include: { project: { include: { donor: true } } } },
    },
  });
  if (!h) throw notFound('هذه الأسرة غير موجودة أو خارج نطاق صلاحياتك.');
  const days = h.lastAidAt ? Math.floor((Date.now() - h.lastAidAt.getTime()) / 86400000) : null;
  const v = vulnerability({ femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, daysSinceAid: days, members: h.members.map((m) => ({ age: ageOf(m), lifeStatus: m.lifeStatus, disability: m.disability, injury: m.injury, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })) });
  const ages = AGE_GROUPS.map(([label, lo, hi]) => ({ label, count: h.members.filter((m) => isLiving(m) && ageOf(m) >= lo && ageOf(m) <= hi).length }));
  const openProjects = await prisma.project.findMany({ where: { stage: 'DELIVERY', quotas: { some: { campId: h.campId } }, deliveries: { none: { householdId: h.id } } }, select: { id: true, name: true } });
  res.json({
    household: {
      id: h.id, code: h.code, headName: h.headName, nationalId: h.headNationalId, phone: h.phone, femaleHeaded: h.femaleHeaded, noIncome: h.noIncome,
      origin: h.origin, displacedOn: h.displacedOn, shelterUnit: h.shelterUnit, latitude: h.latitude, longitude: h.longitude, verification: h.verification,
      lastAidAt: h.lastAidAt, createdAt: h.createdAt, altPhone: h.altPhone, missing: (h.missing as string[] | null) ?? [], createdBy: h.createdBy?.name ?? null,
      camp: { id: h.camp.id, name: h.camp.name, boundary: h.camp.boundary, org: h.camp.org.name },
    },
    vulnerability: v,
    ages,
    residences: h.residences.map((r) => ({ id: r.id, camp: r.camp.name, since: r.since, until: r.until, by: r.by?.name ?? null })),
    members: h.members.map((m) => ({ id: m.id, name: m.name, sex: m.sex, age: ageOf(m), birthYear: m.birthYear, birthDate: m.birthDate, lifeStatus: m.lifeStatus, joinedOn: m.joinedOn, relation: m.relation, nationalId: m.nationalId, maritalStatus: m.maritalStatus, injury: m.injury, disability: m.disability, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })),
    deliveries: h.deliveries.map((d) => ({ id: d.id, at: d.deliveredAt, method: d.method, project: d.project.name, aidType: d.project.aidType, unit: d.project.unit, donor: d.project.donor.name })),
    openProjects,
  });
});
