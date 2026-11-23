import { ageOf, isLiving, vulnerability } from '@iwaa/shared';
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
    members: h.members.map((m) => ({ age: ageOf(m), lifeStatus: m.lifeStatus, disability: m.disability, injury: m.injury, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })),
  });
  await prisma.household.update({ where: { id: householdId }, data: { vulnerability: v.score, size: h.members.filter(isLiving).length } });
  return v;
}

/**
 * Hands one project's aid to one household: checks the project is delivering in that household's
 * camp and that it has not received this aid already, records it, and tells every live map.
 */
export async function recordDelivery(projectId: number, householdId: number, agentId: number | null, method: ProofMethod = 'QR', opts: { at?: Date; clientId?: string } = {}) {
  const [project, household] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, include: { quotas: true } }),
    prisma.household.findUnique({ where: { id: householdId }, include: { camp: true } }),
  ]);
  if (!project || !household) throw new HttpError(404, 'المشروع أو الأسرة غير موجودة.');
  if (household.deletedAt) throw new HttpError(409, `أسرة ${household.headName} في المحذوفات ولا تستلم مساعدات.`);
  // Rejected by oversight: no aid, whatever list the family may still be in.
  if (household.verification === 'REJECTED') throw new HttpError(409, `أسرة ${household.headName} مرفوضة من الرقابة (${household.verifyNote ?? 'بدون سبب'}) ولا تستلم مساعدات حتى تُصحَّح وتُعتمد.`);
  if (project.stage !== 'DELIVERY') throw new HttpError(409, 'هذا المشروع ليس في مرحلة التسليم.');
  if (!project.quotas.some((q) => q.campId === household.campId)) throw new HttpError(409, 'مخيم هذه الأسرة خارج حصص هذا المشروع.');
  const done = await prisma.delivery.findUnique({ where: { projectId_householdId: { projectId, householdId } } });
  if (done) throw new HttpError(409, `استلمت هذه الأسرة مساعدة هذا المشروع بتاريخ ${done.deliveredAt.toLocaleDateString('en-CA')}.`);

  // When the camp has a beneficiary list, only approved families receive.
  const listed = await prisma.nomination.count({ where: { projectId, campId: household.campId } });
  if (listed) {
    const n = await prisma.nomination.findUnique({ where: { projectId_householdId: { projectId, householdId } } });
    if (!n || n.status === 'EXCLUDED') throw new HttpError(409, `أسرة ${household.headName} ليست في كشف المستفيدين المعتمد لهذا المشروع.`);
    if (n.status === 'NOMINATED') throw new HttpError(409, `أسرة ${household.headName} مرشحة ولم يُعتمد ترشيحها بعد.`);
  } else if (household.verification !== 'VERIFIED') {
    throw new HttpError(409, `أسرة ${household.headName} غير معتمدة من الرقابة بعد.`);
  }

  // A camp receives no more than its share: its approved list when it has one, otherwise its quota.
  const quota = project.quotas.find((q) => q.campId === household.campId)!;
  const limit = listed ? quota.accepted : quota.quota;
  if (limit && (await prisma.delivery.count({ where: { projectId, campId: household.campId } })) >= limit) {
    throw new HttpError(409, `اكتملت حصة ${household.camp.name} من هذا المشروع (${limit.toLocaleString('en-US')} ${project.unit}).`);
  }

  const d = await prisma.delivery.create({ data: { projectId, householdId, campId: household.campId, agentId, method, ...(opts.at ? { deliveredAt: opts.at } : {}), clientId: opts.clientId ?? null } });
  if (listed) await prisma.nomination.update({ where: { projectId_householdId: { projectId, householdId } }, data: { status: 'DELIVERED' } });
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
      // Camps with a beneficiary list hand over only to approved families.
      const listed = await prisma.nomination.findMany({ where: { projectId: p.id }, distinct: ['campId'], select: { campId: true } });
      const open = campIds.filter((c) => !listed.some((l) => l.campId === c));
      const where = { OR: [{ campId: { in: open }, verification: 'VERIFIED' as const }, { nominations: { some: { projectId: p.id, status: 'APPROVED' } } }], deliveries: { none: { projectId: p.id } } };
      const left = await prisma.household.count({ where });
      if (!left) return;
      const h = await prisma.household.findFirst({ where, skip: Math.floor(Math.random() * left), select: { id: true } });
      if (h) await recordDelivery(p.id, h.id, null, Math.random() < 0.85 ? 'QR' : 'SMS');
    } catch (e) {
      // A camp whose share is complete refuses more hand-overs (409): normal on a demo day, not worth logging.
      if ((e as { status?: number }).status !== 409) console.error('live demo', e);
    }
  };
  const timer = setInterval(tick, 6000);
  return () => clearInterval(timer);
}
