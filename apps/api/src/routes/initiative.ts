import { AID_LABEL, defaultCriteria, initiativeSchema } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { allow } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { campMonitors } from '../services/geo.ts';
import { notify } from '../services/notify.ts';

/**
 * A camp's own aid initiative: a group or person brought aid to this camp only (not a central aid).
 * The camp manager runs it himself for his camp (names, approval, delivery); it appears in the camp's
 * incoming aid and on the projects page, so higher oversight and the camp's supervisor see it.
 */
export const initiativeRouter = Router();
const day = (s: string) => new Date(`${s}T00:00:00Z`);

initiativeRouter.post('/initiative', allow('initiative.create'), async (req, res) => {
  const u = req.user!;
  if (!u.campId) throw new HttpError(422, 'حسابك غير مرتبط بمخيم.');
  const b = initiativeSchema.parse(req.body);
  if (day(b.endsAt) < day(b.startsAt)) throw new HttpError(422, 'نهاية التوزيع قبل بدايته.');
  const camp = await prisma.camp.findUniqueOrThrow({ where: { id: u.campId } });
  const donor = (await prisma.donor.findFirst({ where: { name: b.donorName } })) ?? (await prisma.donor.create({ data: { name: b.donorName, kind: 'مبادرة', color: '#E8930C', funding: 0 } }));
  const criteria = b.criteria ?? defaultCriteria(b.aidType);
  const p = await prisma.project.create({
    data: {
      name: b.name, orgId: camp.orgId, donorId: donor.id, aidType: b.aidType, stage: 'NOMINATION', target: b.quantity, unit: b.unit, budget: 0,
      startsAt: day(b.startsAt), endsAt: day(b.endsAt), rules: [], criteria, note: b.note ?? null, quantity: b.quantity, initiative: true, campId: camp.id, createdById: u.id, publishedAt: new Date(),
      quotas: { create: [{ campId: camp.id, quota: b.quantity }] },
    },
  });
  // It also enters the camp's incoming-aid register, where oversight audits it.
  await prisma.aidIntake.create({ data: { campId: camp.id, receivedAt: day(b.startsAt), source: `${b.donorName} (مبادرة)`, aidType: b.aidType, item: b.name, quantity: b.quantity, unit: b.unit, projectId: p.id, note: b.note ?? null, byId: u.id } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'initiative.create', entity: 'project', entityId: p.id, data: { quantity: b.quantity } } });
  const sup = (await prisma.user.findMany({ where: { active: true, role: 'SUPERVISOR', supervised: { some: { campId: camp.id } } }, select: { id: true } })).map((x) => x.id);
  void notify([...(await campMonitors(camp.id)), ...sup], {
    campId: camp.id, kind: 'delivery', title: `مبادرة مساعدة في ${camp.name}`,
    body: `${b.donorName}: ${AID_LABEL[b.aidType]} — ${b.quantity.toLocaleString('en-US')} ${b.unit}. أضافها ${u.name} (مبادرة خاصة بالمخيم).`,
    link: `/projects/${p.id}`,
  });
  res.status(201).json({ id: p.id });
});
