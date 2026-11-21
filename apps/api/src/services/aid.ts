import { ageOf, AID_LABEL, criteriaSchema, defaultCriteria, isLiving, needsMet, NEEDS, type Criteria } from '@iwaa/shared';
import { prisma } from '../db.ts';
import type { Project } from '../generated/prisma/client.ts';

/**
 * Aid distribution: turns a project's rules into a ranked beneficiary list for each camp, without
 * giving twice what another organization has just given.
 */

export const criteriaOf = (p: Pick<Project, 'criteria' | 'aidType'>): Criteria =>
  p.criteria ? criteriaSchema.parse({ ...defaultCriteria(p.aidType), ...(p.criteria as object) }) : defaultCriteria(p.aidType);

const DAY = 86400000;

/** Why households did not make the list, step by step (the "funnel"), so the list can be explained. */
export type Funnel = { total: number; notVerified: number; lowScore: number; small: number; noNeed: number; sameAid: number; anyAid: number; already: number; eligible: number };

type Candidate = { householdId: number; score: number; reasons: { needs: string[]; score: number; daysSinceAid: number | null; size: number; femaleHeaded: boolean } };

export async function eligibleIn(project: Project, campId: number, c: Criteria) {
  const households = await prisma.household.findMany({
    where: { campId },
    select: { id: true, verification: true, vulnerability: true, size: true, femaleHeaded: true, lastAidAt: true, members: { select: { birthYear: true, birthDate: true, sex: true, lifeStatus: true, pregnant: true, disability: true, injury: true, chronic: true, orphan: true } } },
  });
  const ids = households.map((h) => h.id);
  const windowDays = Math.max(c.sameAidDays, c.anyAidDays);
  // Every hand-over these families got recently, from any project of any organization.
  const recent = windowDays ? await prisma.delivery.findMany({
    where: { householdId: { in: ids }, deliveredAt: { gte: new Date(Date.now() - windowDays * DAY) } },
    select: { householdId: true, deliveredAt: true, projectId: true, project: { select: { aidType: true } } },
  }) : [];
  const done = new Set((await prisma.delivery.findMany({ where: { projectId: project.id, householdId: { in: ids } }, select: { householdId: true } })).map((d) => d.householdId));
  const sameCut = Date.now() - c.sameAidDays * DAY, anyCut = Date.now() - c.anyAidDays * DAY;
  const sameAid = new Set(recent.filter((d) => c.sameAidDays && d.project.aidType === project.aidType && d.projectId !== project.id && +d.deliveredAt >= sameCut).map((d) => d.householdId));
  const anyAid = new Set(recent.filter((d) => c.anyAidDays && d.projectId !== project.id && +d.deliveredAt >= anyCut).map((d) => d.householdId));

  const f: Funnel = { total: households.length, notVerified: 0, lowScore: 0, small: 0, noNeed: 0, sameAid: 0, anyAid: 0, already: 0, eligible: 0 };
  const out: Candidate[] = [];
  for (const h of households) {
    if (done.has(h.id)) { f.already++; continue; }
    if (c.verifiedOnly && h.verification !== 'VERIFIED') { f.notVerified++; continue; }
    if (h.vulnerability < c.minScore) { f.lowScore++; continue; }
    if (h.size < c.minSize) { f.small++; continue; }
    const met = c.needs.length ? needsMet({ femaleHeaded: h.femaleHeaded, members: h.members.filter(isLiving).map((m) => ({ ...m, age: ageOf(m) })) }, c.needs) : [];
    if (c.needs.length && !met.length) { f.noNeed++; continue; }
    if (sameAid.has(h.id)) { f.sameAid++; continue; }
    if (anyAid.has(h.id)) { f.anyAid++; continue; }
    f.eligible++;
    const days = h.lastAidAt ? Math.floor((Date.now() - +h.lastAidAt) / DAY) : null;
    out.push({ householdId: h.id, score: h.vulnerability, reasons: { needs: met.map((n) => NEEDS[n]), score: h.vulnerability, daysSinceAid: days, size: h.size, femaleHeaded: h.femaleHeaded } });
  }
  // Most vulnerable first; among equals, whoever waited longest, then the larger family.
  out.sort((a, b) => b.score - a.score || (b.reasons.daysSinceAid ?? 9999) - (a.reasons.daysSinceAid ?? 9999) || b.reasons.size - a.reasons.size);
  return { candidates: out, funnel: f };
}

/** Recounts a camp's quota figures from its list. */
export async function syncQuota(projectId: number, campId: number) {
  const rows = await prisma.nomination.groupBy({ by: ['status'], where: { projectId, campId }, _count: true });
  const n = (s: string) => rows.find((r) => r.status === s)?._count ?? 0;
  await prisma.projectQuota.updateMany({ where: { projectId, campId }, data: { nominated: n('NOMINATED') + n('APPROVED') + n('DELIVERED'), accepted: n('APPROVED') + n('DELIVERED') } });
}

/**
 * Fills a camp's list up to its quota with the best-ranked eligible families. Families already approved,
 * delivered, excluded by a person or added by hand are kept as they are; only automatic nominations
 * still awaiting review are recomputed.
 */
export async function nominate(project: Project, campId: number, userId: number) {
  const quota = await prisma.projectQuota.findUnique({ where: { projectId_campId: { projectId: project.id, campId } } });
  if (!quota) throw new Error('no quota');
  const c = criteriaOf(project);
  await prisma.nomination.deleteMany({ where: { projectId: project.id, campId, status: 'NOMINATED', manual: false } });
  const kept = await prisma.nomination.findMany({ where: { projectId: project.id, campId }, select: { householdId: true, status: true } });
  const taken = new Set(kept.map((k) => k.householdId));
  const seats = Math.max(0, quota.quota - kept.filter((k) => k.status !== 'EXCLUDED').length);
  const { candidates, funnel } = await eligibleIn(project, campId, c);
  const picks = candidates.filter((x) => !taken.has(x.householdId)).slice(0, seats);
  const start = kept.length;
  await prisma.nomination.createMany({ data: picks.map((x, i) => ({ projectId: project.id, householdId: x.householdId, campId, rank: start + i + 1, score: x.score, reasons: x.reasons, byId: userId })) });
  await syncQuota(project.id, campId);
  return { funnel, nominated: picks.length, seats, waiting: Math.max(0, funnel.eligible - picks.length) };
}

/** The appointment message a family receives, ready for WhatsApp or SMS. */
export function noticeText(o: { head: string; project: string; unit: string; camp: string; org: string; code: string; slotAt: Date | null; aid: keyof typeof AID_LABEL }) {
  const when = o.slotAt
    ? `يوم ${o.slotAt.toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long' })} الساعة ${o.slotAt.toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' })}`
    : 'وسنبلغكم بالموعد قريبًا';
  return `السلام عليكم، أسرة ${o.head}. تم اعتمادكم لاستلام ${o.unit} (${AID_LABEL[o.aid]}) ضمن «${o.project}» ${when} في ${o.camp}. يرجى إحضار بطاقة الأسرة (الرمز ${o.code}) أو هوية رب الأسرة. — ${o.org}`;
}

/** Palestinian mobile 059xxxxxxx → 97059xxxxxxx for WhatsApp links. */
export const intlPhone = (p: string | null | undefined) => (p && /^0\d{9}$/.test(p) ? `970${p.slice(1)}` : null);
