import { vulnerability } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { publish } from '../lib/events.ts';
import { HttpError } from '../lib/errors.ts';
import type { ProofMethod } from '../generated/prisma/client.ts';

/** Recomputes a household's score from its members and last aid date. */
export async function rescore(householdId: number) {
  const h = await prisma.household.findUniqueOrThrow({ where: { id: householdId }, include: { members: true } });
  const days = h.lastAidAt ? Math.floor((Date.now() - h.lastAidAt.getTime()) / 86400000) : null;
  const v = vulnerability({
    femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, daysSinceAid: days,
    members: h.members.map((m) => ({ age: new Date().getFullYear() - m.birthYear, disability: m.disability, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })),
  });
  await prisma.household.update({ where: { id: householdId }, data: { vulnerability: v.score, size: h.members.length } });
  return v;
}

/**
 * Hands one project's aid to one household: checks the project is delivering in that household's
 * camp and that it has not received this aid already, records it, and tells every live map.
 */
export async function recordDelivery(projectId: number, householdId: number, agentId: number | null, method: ProofMethod = 'QR') {
  const [project, household] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, include: { quotas: true } }),
    prisma.household.findUnique({ where: { id: householdId }, include: { camp: true } }),
  ]);
  if (!project || !household) throw new HttpError(404, 'المشروع أو الأسرة غير موجودة.');
  if (project.stage !== 'DELIVERY') throw new HttpError(409, 'هذا المشروع ليس في مرحلة التسليم.');
  if (!project.quotas.some((q) => q.campId === household.campId)) throw new HttpError(409, 'مخيم هذه الأسرة خارج حصص هذا المشروع.');
  const done = await prisma.delivery.findUnique({ where: { projectId_householdId: { projectId, householdId } } });
  if (done) throw new HttpError(409, `استلمت هذه الأسرة مساعدة هذا المشروع بتاريخ ${done.deliveredAt.toLocaleDateString('en-CA')}.`);

  const d = await prisma.delivery.create({ data: { projectId, householdId, campId: household.campId, agentId, method } });
  await prisma.household.update({ where: { id: householdId }, data: { lastAidAt: d.deliveredAt } });
  await rescore(householdId);
  publish({
    type: 'delivery', id: d.id, campId: household.campId, campName: household.camp.name, householdId,
    householdCode: household.code, headName: household.headName, projectName: project.name,
    latitude: household.latitude, longitude: household.longitude, at: d.deliveredAt.toISOString(),
  });
  return { delivery: d, household, project };
}

/**
 * Demo only (LIVE_DEMO=true): records a real delivery every few seconds for a project in its delivery
 * stage, so the dashboards and live map move the way they would during a distribution day.
 */
export function startLiveDemo() {
  const tick = async () => {
    try {
      const projects = await prisma.project.findMany({ where: { stage: 'DELIVERY' }, include: { quotas: true } });
      const p = projects[Math.floor(Math.random() * projects.length)];
      if (!p) return;
      const campIds = p.quotas.map((q) => q.campId);
      const where = { campId: { in: campIds }, verification: 'VERIFIED' as const, deliveries: { none: { projectId: p.id } } };
      const left = await prisma.household.count({ where });
      if (!left) return;
      const h = await prisma.household.findFirst({ where, skip: Math.floor(Math.random() * left), select: { id: true } });
      if (h) await recordDelivery(p.id, h.id, null, Math.random() < 0.85 ? 'QR' : 'SMS');
    } catch (e) { console.error('live demo', e); }
  };
  const timer = setInterval(tick, 6000);
  return () => clearInterval(timer);
}
