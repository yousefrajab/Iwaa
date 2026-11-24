import { ageOf, vulnerability } from '@iwaa/shared';
import { prisma } from '../db.ts';

/**
 * Which families should be reached first. It starts from the vulnerability score (who is needy), then adds how long the family
 * has waited, and lowers the rank of a family that does not live in the camp. Every point is explained, and the list never
 * contains families the oversight body rejected. Staff decide; this only orders the work.
 */
export type PriorityRow = {
  id: number; code: string; headName: string; phone: string; camp: string; campId: number; size: number; vulnerability: number;
  priority: number; daysSinceAid: number | null; reasons: string[]; action: string; flags: string[];
};

const DAY = 86_400_000;
export function waitingPoints(days: number | null) { return days === null ? 22 : days <= 14 ? 0 : Math.min(22, Math.round(((days - 14) / 46) * 22)); }
export function priorityOf(vuln: number, days: number | null, o: { newcomer?: boolean; outside?: boolean }) {
  return Math.max(0, Math.min(100, Math.round(vuln * 0.65 + waitingPoints(days) + (o.newcomer && days === null ? 6 : 0) - (o.outside ? 15 : 0))));
}
export const actionOf = (p: number, days: number | null) => (p >= 75 ? 'زيارة ميدانية عاجلة وأولوية في أقرب توزيع' : p >= 60 ? 'أولوية في التوزيع القادم' : days === null || days > 45 ? 'إدراجها في الدفعة القادمة' : 'متابعة عادية');

export async function rankFamilies(camps: number[], o: { campId?: number; notReceivedProjectId?: number; limit?: number } = {}): Promise<{ rows: PriorityRow[]; total: number }> {
  const scope = o.campId ? [o.campId] : camps;
  const now = Date.now();
  const hh = await prisma.household.findMany({
    where: { campId: { in: scope }, verification: { not: 'REJECTED' }, ...(o.notReceivedProjectId ? { deliveries: { none: { projectId: o.notReceivedProjectId } } } : {}) },
    select: { id: true, code: true, headName: true, phone: true, campId: true, camp: { select: { name: true } }, size: true, vulnerability: true, lastAidAt: true, createdAt: true, residesInCamp: true, verification: true, incomplete: true, femaleHeaded: true, noIncome: true },
  });
  const scored = hh.map((h) => {
    const days = h.lastAidAt ? Math.floor((now - h.lastAidAt.getTime()) / DAY) : null;
    const newcomer = now - h.createdAt.getTime() < 14 * DAY;
    return { h, days, p: priorityOf(h.vulnerability, days, { newcomer, outside: !h.residesInCamp }) };
  }).sort((a, b) => b.p - a.p || b.h.vulnerability - a.h.vulnerability);
  const top = scored.slice(0, Math.min(o.limit ?? 100, 500));
  const members = await prisma.person.findMany({ where: { householdId: { in: top.map((x) => x.h.id) } }, select: { householdId: true, birthYear: true, birthDate: true, disability: true, injury: true, lifeStatus: true, chronic: true, pregnant: true, orphan: true } });
  const by = new Map<number, typeof members>();
  for (const m of members) (by.get(m.householdId) ?? by.set(m.householdId, []).get(m.householdId)!).push(m);
  const rows = top.map(({ h, days, p }) => {
    const full = explain(h, by.get(h.id) ?? [], days);
    const reasons = full.parts.sort((a, b) => b.points - a.points).slice(0, 4).map((x) => x.label);
    if (waitingPoints(days) >= 10 && !reasons.some((r) => r.includes('مساعدة'))) reasons.push(days === null ? 'لم تستلم أي مساعدة بعد' : `بلا مساعدة منذ ${days} يومًا`);
    const flags = [...(h.verification === 'PENDING' ? ['بانتظار اعتماد الرقابة'] : []), ...(h.residesInCamp ? [] : ['لا تقيم في المخيم']), ...(h.incomplete ? ['بياناتها ناقصة'] : [])];
    return { id: h.id, code: h.code, headName: h.headName, phone: h.phone, camp: h.camp.name, campId: h.campId, size: h.size, vulnerability: h.vulnerability, priority: p, daysSinceAid: days, reasons, action: actionOf(p, days), flags };
  });
  return { rows, total: scored.length };
}

function explain(h: { femaleHeaded: boolean; noIncome: boolean }, ms: { birthYear: number; birthDate: Date | null; disability: string | null; injury: string | null; lifeStatus: string; chronic: string | null; pregnant: boolean; orphan: boolean }[], days: number | null) {
  return vulnerability({ femaleHeaded: h.femaleHeaded, noIncome: h.noIncome, daysSinceAid: days, members: ms.map((m) => ({ age: ageOf(m), disability: m.disability, injury: m.injury, lifeStatus: m.lifeStatus, chronic: m.chronic, pregnant: m.pregnant, orphan: m.orphan })) });
}
