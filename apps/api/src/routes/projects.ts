import { deliverySchema } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { canEditProject } from './aid.ts';
import { recordDelivery } from '../services/delivery.ts';
import { findByCodeOrId } from '../services/households.ts';

export const projectsRouter = Router();

/** Projects that touch at least one of the user's camps, with their progress inside that scope. */
projectsRouter.get('/', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const projects = await prisma.project.findMany({
    where: { quotas: { some: { campId: { in: camps } } }, NOT: { stage: 'CLOSED', endsAt: { lt: new Date(Date.now() - 45 * 86400000) } } },
    include: { org: true, donor: true, quotas: { where: { campId: { in: camps } }, include: { camp: { select: { name: true } } } }, _count: { select: { deliveries: { where: { campId: { in: camps } } } } } },
    orderBy: [{ endsAt: 'desc' }],
  });
  res.json({
    projects: projects.map((p) => ({
      id: p.id, name: p.name, stage: p.stage, aidType: p.aidType, org: { name: p.org.name, color: p.org.color }, donor: p.donor.name, target: p.target, unit: p.unit, startsAt: p.startsAt, endsAt: p.endsAt,
      quota: p.quotas.reduce((a, q) => a + q.quota, 0), nominated: p.quotas.reduce((a, q) => a + q.nominated, 0), accepted: p.quotas.reduce((a, q) => a + q.accepted, 0), delivered: p._count.deliveries,
      camps: p.quotas.map((q) => q.camp.name), announced: p.announced, initiative: p.initiative, deadline: p.deadline,
      // What this user's camp(s) must do next on an announcement.
      mine: p.announced ? p.quotas.map((q) => ({ campId: q.campId, camp: q.camp.name, stage: q.stage, reviewNote: q.reviewNote })) : [],
    })),
  });
});

projectsRouter.get('/:id', async (req, res) => {
  const camps = await scopedCampIds(req.user!);
  const p = await prisma.project.findFirst({
    where: { id: Number(req.params.id), quotas: { some: { campId: { in: camps } } } },
    include: { org: true, donor: true, quotas: { where: { campId: { in: camps } }, include: { camp: true } } },
  });
  if (!p) throw notFound('هذا المشروع غير موجود أو خارج نطاق صلاحياتك.');
  const del = await prisma.delivery.groupBy({ by: ['campId'], where: { projectId: p.id, campId: { in: camps } }, _count: true });
  const byDay = await prisma.delivery.findMany({ where: { projectId: p.id, campId: { in: camps } }, select: { deliveredAt: true } });
  const days = new Map<string, number>();
  for (const d of byDay) { const k = d.deliveredAt.toISOString().slice(0, 10); days.set(k, (days.get(k) ?? 0) + 1); }
  res.json({
    project: {
      id: p.id, name: p.name, stage: p.stage, aidType: p.aidType, announced: p.announced, initiative: p.initiative, canEdit: canEditProject(req.user!, p), org: p.org.name, orgId: p.orgId, donor: p.donor.name, target: p.target, unit: p.unit, startsAt: p.startsAt, endsAt: p.endsAt, rules: p.rules,
      quotas: p.quotas.map((q) => ({ campId: q.campId, camp: q.camp.name, latitude: q.camp.latitude, longitude: q.camp.longitude, quota: q.quota, nominated: q.nominated, accepted: q.accepted, delivered: del.find((d) => d.campId === q.campId)?._count ?? 0 })),
      daily: [...days.entries()].sort().map(([day, count]) => ({ day, count })),
    },
  });
});

/** Field hand-over: the agent scans or types a household code. */
projectsRouter.post('/deliveries', allow('deliveries.record'), async (req, res) => {
  const { projectId, code } = deliverySchema.parse(req.body);
  const camps = await scopedCampIds(req.user!);
  const h = await findByCodeOrId(code);
  if (!h || !camps.includes(h.campId)) throw new HttpError(404, `لا توجد أسرة بالرمز ${code} في مخيماتك.`);
  const r = await recordDelivery(projectId, h.id, req.user!.id, 'QR');
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'delivery', entity: 'household', entityId: h.id, data: { projectId } } });
  res.status(201).json({ delivery: { id: r.delivery.id, at: r.delivery.deliveredAt }, household: { id: h.id, code: h.code, headName: h.headName, size: h.size }, project: r.project.name });
});
