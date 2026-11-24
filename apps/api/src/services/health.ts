import { prisma } from '../db.ts';
import { computeAlerts } from './alerts.ts';

/**
 * Camp health: a handful of indicators per camp, each green / amber / red, and one score. They answer "where should oversight look
 * first?": data quality, approvals waiting, rejected families not fixed, aid lists late, complaints, unreviewed money and aid,
 * families' messages and requests unanswered, open fraud alerts, and whether the camp has a manager at all.
 */
export type Status = 'green' | 'amber' | 'red';
export type Indicator = { key: string; label: string; value: number; display: string; status: Status; hint: string; link?: string };
export type CampHealth = { campId: number; camp: string; score: number; status: Status; indicators: Indicator[]; families: number; delivered7d: number; registered7d: number };

const rate = (v: number, amber: number, red: number): Status => (v >= red ? 'red' : v >= amber ? 'amber' : 'green');
const WEIGHT: Record<Status, number> = { green: 0, amber: 8, red: 18 };
const days = (d: Date | null | undefined) => (d ? Math.floor((Date.now() - d.getTime()) / 86400000) : 0);

export async function campsHealth(campIds: number[]): Promise<CampHealth[]> {
  const ago = (d: number) => new Date(Date.now() - d * 86400000);
  const [camps, fam, incomplete, pendingOldest, pendingN, rejectedN, quotas, complaints, tx, intake, tickets, requests, managers, deliv7, reg7, alerts] = await Promise.all([
    prisma.camp.findMany({ where: { id: { in: campIds } }, select: { id: true, name: true }, orderBy: { id: 'asc' } }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds } }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds }, incomplete: true }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds }, verification: 'PENDING' }, _min: { createdAt: true } }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds }, verification: 'PENDING' }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds }, verification: 'REJECTED' }, _count: true }),
    prisma.projectQuota.findMany({ where: { campId: { in: campIds }, project: { announced: true, deadline: { lt: new Date() }, stage: { in: ['NOMINATION', 'REVIEW'] } }, stage: { in: ['PENDING', 'PREPARING', 'RETURNED'] } }, select: { campId: true } }),
    prisma.complaint.groupBy({ by: ['campId'], where: { campId: { in: campIds }, status: { in: ['OPEN', 'IN_REVIEW'] } }, _count: true, _min: { createdAt: true } }),
    prisma.campTransaction.groupBy({ by: ['campId'], where: { campId: { in: campIds }, status: 'RECORDED', createdAt: { lt: ago(14) } }, _count: true }),
    prisma.aidIntake.groupBy({ by: ['campId'], where: { campId: { in: campIds }, status: 'RECORDED', createdAt: { lt: ago(14) } }, _count: true }),
    prisma.familyTicket.groupBy({ by: ['campId'], where: { campId: { in: campIds }, status: 'OPEN', createdAt: { lt: ago(2) } }, _count: true }),
    prisma.familyRequest.groupBy({ by: ['campId'], where: { campId: { in: campIds }, status: 'PENDING', createdAt: { lt: ago(3) } }, _count: true }),
    prisma.user.groupBy({ by: ['campId'], where: { campId: { in: campIds }, role: 'CAMP_MANAGER', active: true }, _count: true }),
    prisma.delivery.groupBy({ by: ['campId'], where: { campId: { in: campIds }, deliveredAt: { gte: ago(7) } }, _count: true }),
    prisma.household.groupBy({ by: ['campId'], where: { campId: { in: campIds }, createdAt: { gte: ago(7) } }, _count: true }),
    computeAlerts().then(async (all) => {
      const reviewed = new Set((await prisma.alertReview.findMany({ select: { key: true } })).map((r) => r.key));
      const open = all.filter((a) => !reviewed.has(a.key));
      const hh = await prisma.household.findMany({ where: { id: { in: [...new Set(open.flatMap((a) => a.households))] } }, select: { id: true, campId: true } });
      const camp = new Map(hh.map((h) => [h.id, h.campId]));
      const per = new Map<number, number>();
      for (const a of open) for (const c of new Set(a.households.map((i) => camp.get(i)).filter((x): x is number => !!x))) per.set(c, (per.get(c) ?? 0) + 1);
      return per;
    }),
  ]);
  const cnt = (rows: { campId: number | null; _count: number }[], id: number) => rows.find((r) => r.campId === id)?._count ?? 0;
  return camps.map((c) => {
    const total = cnt(fam, c.id), inc = cnt(incomplete, c.id), pend = cnt(pendingN, c.id), rej = cnt(rejectedN, c.id);
    const oldest = days(pendingOldest.find((r) => r.campId === c.id)?._min.createdAt);
    const late = quotas.filter((q) => q.campId === c.id).length;
    const comp = complaints.find((r) => r.campId === c.id);
    const unrev = cnt(tx, c.id) + cnt(intake, c.id);
    const unanswered = cnt(tickets, c.id) + cnt(requests, c.id);
    const mgr = cnt(managers, c.id);
    const incPct = total ? Math.round((inc / total) * 100) : 0;
    const open = alerts.get(c.id) ?? 0;
    const ind: Indicator[] = [
      { key: 'quality', label: 'جودة بيانات الأسر', value: incPct, display: `${incPct}% ناقصة (${inc} من ${total})`, status: rate(incPct, 5, 15), hint: 'أسر بيانات ناقصة لا يمكن اعتمادها.', link: `/households?camp=${c.id}&incomplete=1` },
      { key: 'approvals', label: 'اعتماد الأسر الجديدة', value: pend, display: pend ? `${pend} بانتظار الاعتماد · أقدمها ${oldest} يوم` : 'لا شيء ينتظر', status: !pend ? 'green' : oldest > 7 ? 'red' : oldest > 3 ? 'amber' : 'green', hint: 'أسر مسجّلة لم تعتمدها الرقابة بعد.', link: '/oversight?tab=families' },
      { key: 'rejected', label: 'أسر مرفوضة لم تُصحَّح', value: rej, display: rej ? `${rej} أسرة` : 'لا شيء', status: rate(rej, 1, 6), hint: 'رُفضت وتنتظر التصحيح من المخيم.', link: `/households?camp=${c.id}&verification=REJECTED` },
      { key: 'lists', label: 'كشوف المساعدات المتأخرة', value: late, display: late ? `${late} كشف تجاوز موعده` : 'لا تأخير', status: late ? 'red' : 'green', hint: 'مساعدات معلنة لم يرفع المخيم أسماءها في الموعد.', link: '/projects' },
      { key: 'complaints', label: 'الشكاوى المفتوحة', value: comp?._count ?? 0, display: comp ? `${comp._count} مفتوحة · أقدمها ${days(comp._min.createdAt)} يوم` : 'لا شيء', status: !comp ? 'green' : days(comp._min.createdAt) > 7 ? 'red' : 'amber', hint: 'شكاوى من المخيم لم تُعالج.', link: '/complaints' },
      { key: 'money', label: 'الصادر والوارد دون تدقيق', value: unrev, display: unrev ? `${unrev} سجل أقدم من 14 يومًا` : 'مدقَّق', status: rate(unrev, 1, 6), hint: 'قيود مالية أو مساعدات واردة لم تدقّقها الرقابة.', link: '/oversight?tab=finance' },
      { key: 'families-msgs', label: 'رسائل وطلبات الأسر بلا رد', value: unanswered, display: unanswered ? `${unanswered} بلا رد` : 'مُجاب عنها', status: rate(unanswered, 1, 6), hint: 'رسائل (أكثر من يومين) أو طلبات تحديث (أكثر من 3 أيام) لم يُرد عليها.', link: '/family-requests' },
      { key: 'alerts', label: 'تنبيهات الاشتباه', value: open, display: open ? `${open} تنبيه مفتوح` : 'لا تنبيهات', status: rate(open, 1, 20), hint: 'أنماط مريبة (جوال مشترك، تكرار…) تنتظر التحقق.', link: '/alerts' },
      { key: 'manager', label: 'مدير المخيم', value: mgr, display: mgr ? 'معيَّن' : 'لا يوجد مدير نشط', status: mgr ? 'green' : 'red', hint: 'مخيم بلا مدير حساب نشط لا يستطيع التسجيل أو التسليم.' },
    ];
    const score = Math.max(0, 100 - ind.reduce((a, i) => a + WEIGHT[i.status], 0));
    return { campId: c.id, camp: c.name, score, status: score >= 85 ? 'green' : score >= 60 ? 'amber' : 'red', indicators: ind, families: total, delivered7d: cnt(deliv7, c.id), registered7d: cnt(reg7, c.id) } as CampHealth;
  }).sort((a, b) => a.score - b.score);
}
