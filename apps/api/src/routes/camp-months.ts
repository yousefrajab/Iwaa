import { aidName, AID_LABEL, can, CURRENCY_LABEL } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { activitiesSnapshot } from '../services/official.ts';

/**
 * A camp's month by month: for every month, everything that happened in the camp in one place — registrations and
 * movements, aid handed out, aid and money received and spent, activities, complaints. Each section appears only if
 * the viewer may see it (money and received aid are for the camp's staff and oversight, not for field agents).
 */
export const campMonthsRouter = Router();

const YM = /^\d{4}-(0[1-9]|1[0-2])$/;
const n = (v: unknown) => Number(v ?? 0);
const ymOf = (d: Date) => `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
const iso = (d: Date) => d.toISOString().slice(0, 10);
type Row = Record<string, unknown>;

async function scoped(user: SessionUser, id: number) {
  const camp = await prisma.camp.findFirst({ where: { AND: [campScope(user), { id }] }, select: { id: true, name: true, capacity: true } });
  if (!camp) throw notFound('هذا المخيم غير موجود أو خارج نطاق صلاحياتك.');
  return camp;
}
const canComplaints = (u: SessionUser) => can(u.role, 'complaints.file') || can(u.role, 'complaints.handle');

// ───────────── The list of months ─────────────

campMonthsRouter.get('/:id/months', async (req, res) => {
  const camp = await scoped(req.user!, Number(req.params.id));
  const u = req.user!, id = camp.id;
  const [deliv, fams, acts, intake, money, compl] = await Promise.all([
    prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(deliveredAt, '%Y-%m') ym, COUNT(*) n, COUNT(DISTINCT householdId) fam FROM Delivery WHERE campId = ${id} GROUP BY ym`,
    prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(createdAt, '%Y-%m') ym, COUNT(*) n FROM Household WHERE campId = ${id} AND deletedAt IS NULL GROUP BY ym`,
    can(u.role, 'activities.view') ? prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(heldOn, '%Y-%m') ym, COUNT(*) n FROM Activity WHERE campId = ${id} AND deletedAt IS NULL GROUP BY ym` : null,
    can(u.role, 'intake.view') ? prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(receivedAt, '%Y-%m') ym, COUNT(*) n FROM AidIntake WHERE campId = ${id} GROUP BY ym` : null,
    can(u.role, 'finance.view') ? prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(\`date\`, '%Y-%m') ym, currency, kind, SUM(amount) a FROM CampTransaction WHERE campId = ${id} GROUP BY ym, currency, kind` : null,
    canComplaints(u) ? prisma.$queryRaw<Row[]>`SELECT DATE_FORMAT(createdAt, '%Y-%m') ym, COUNT(*) n FROM Complaint WHERE campId = ${id} GROUP BY ym` : null,
  ]);
  const seen = new Set<string>();
  for (const l of [deliv, fams, acts, intake, money, compl]) for (const r of l ?? []) if (r.ym) seen.add(String(r.ym));
  const now = new Date(), cur = ymOf(now);
  seen.add(cur);
  // Every month from the first one with anything in it up to now (empty months in between are shown too).
  const first = [...seen].sort()[0]!;
  const months: string[] = [];
  for (let y = Number(first.slice(0, 4)), m = Number(first.slice(5)); `${y}-${String(m).padStart(2, '0')}` <= cur; m++) { if (m > 12) { m = 1; y++; } months.push(`${y}-${String(m).padStart(2, '0')}`); }
  const by = (l: Row[] | null, ym: string) => l?.filter((r) => r.ym === ym) ?? [];
  res.json({
    camp: { id: camp.id, name: camp.name },
    months: months.reverse().slice(0, 48).map((ym) => {
      const cur2 = ym === cur;
      const m = by(money, ym);
      const cs = [...new Set(m.map((r) => String(r.currency)))].map((c) => ({ currency: c, in: n(m.find((r) => r.currency === c && r.kind === 'IN')?.a), out: n(m.find((r) => r.currency === c && r.kind === 'OUT')?.a) }));
      return {
        ym, current: cur2,
        deliveries: n(by(deliv, ym)[0]?.n), families: n(by(deliv, ym)[0]?.fam), newFamilies: n(by(fams, ym)[0]?.n),
        activities: acts ? n(by(acts, ym)[0]?.n) : null, intakes: intake ? n(by(intake, ym)[0]?.n) : null,
        money: money ? cs : null, complaints: compl ? n(by(compl, ym)[0]?.n) : null,
      };
    }),
  });
});

// ───────────── One month in full ─────────────

async function buildMonth(user: SessionUser, campId: number, ym: string) {
  if (!YM.test(ym)) throw new HttpError(422, 'الشهر غير صالح. الصيغة: 2026-11.');
  const camp = await scoped(user, campId);
  const y = Number(ym.slice(0, 4)), mo = Number(ym.slice(5));
  const from = new Date(Date.UTC(y, mo - 1, 1)), to = new Date(Date.UTC(y, mo, 1));
  const range = { gte: from, lt: to };
  const lastDay = new Date(to.getTime() - 86400000);
  const id = camp.id;
  const sees = { finance: can(user.role, 'finance.view'), intake: can(user.role, 'intake.view'), acts: can(user.role, 'activities.view'), compl: canComplaints(user) };

  const occ = (t: Date) => prisma.$queryRaw<Row[]>`SELECT COUNT(*) fam, COALESCE(SUM(h.size), 0) pers FROM Residence r JOIN Household h ON h.id = r.householdId WHERE r.campId = ${id} AND r.since < ${t} AND (r.until IS NULL OR r.until >= ${t}) AND h.deletedAt IS NULL AND h.residesInCamp = 1`;
  const [created, arrivals, departures, occStart, occEnd, byProject, dTotals, byDay, activities, intakeRows, intakeAgg, txGroups, txCats, txRows, complaints, oreports, posts] = await Promise.all([
    prisma.household.groupBy({ by: ['verification'], where: { campId: id, deletedAt: null, createdAt: range }, _count: true, _sum: { size: true } }),
    prisma.residence.count({ where: { campId: id, since: range } }),
    prisma.residence.count({ where: { campId: id, until: range } }),
    occ(from), occ(to),
    prisma.$queryRaw<Row[]>`SELECT d.projectId, p.name, p.aidType, p.aidLabel, p.unit, COUNT(*) n, COUNT(DISTINCT d.householdId) fam FROM Delivery d JOIN Project p ON p.id = d.projectId WHERE d.campId = ${id} AND d.deliveredAt >= ${from} AND d.deliveredAt < ${to} GROUP BY d.projectId, p.name, p.aidType, p.aidLabel, p.unit ORDER BY n DESC`,
    prisma.$queryRaw<Row[]>`SELECT COUNT(*) n, COUNT(DISTINCT householdId) fam, COUNT(DISTINCT agentId) agents FROM Delivery WHERE campId = ${id} AND deliveredAt >= ${from} AND deliveredAt < ${to}`,
    prisma.$queryRaw<Row[]>`SELECT DAY(deliveredAt) d, COUNT(*) n FROM Delivery WHERE campId = ${id} AND deliveredAt >= ${from} AND deliveredAt < ${to} GROUP BY d ORDER BY d`,
    sees.acts ? activitiesSnapshot([id], iso(from), iso(lastDay)) : null,
    sees.intake ? prisma.aidIntake.findMany({ where: { campId: id, receivedAt: range }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], take: 60 }) : null,
    sees.intake ? prisma.aidIntake.groupBy({ by: ['aidType'], where: { campId: id, receivedAt: range }, _count: true, _sum: { valueUsd: true } }) : null,
    sees.finance ? prisma.campTransaction.groupBy({ by: ['currency', 'kind'], where: { campId: id, date: range }, _sum: { amount: true }, _count: true }) : null,
    sees.finance ? prisma.campTransaction.groupBy({ by: ['kind', 'category', 'currency'], where: { campId: id, date: range }, _sum: { amount: true }, _count: true }) : null,
    sees.finance ? prisma.campTransaction.findMany({ where: { campId: id, date: range }, orderBy: [{ date: 'desc' }, { id: 'desc' }], take: 40 }) : null,
    sees.compl ? Promise.all([
      prisma.complaint.count({ where: { campId: id, createdAt: range } }),
      prisma.complaint.count({ where: { campId: id, closedAt: range, status: 'RESOLVED' } }),
      prisma.complaint.count({ where: { campId: id, createdAt: range, priority: 'URGENT' } }),
      prisma.complaint.count({ where: { campId: id, status: { in: ['OPEN', 'IN_REVIEW'] } } }),
    ]) : null,
    sees.compl ? prisma.oversightReport.count({ where: { campId: id, createdAt: range } }) : null,
    can(user.role, 'posts.view') ? prisma.campPost.count({ where: { campId: id, deletedAt: null, createdAt: range } }) : null,
  ]);

  const cnt = (v: string) => created.find((c) => c.verification === v)?._count ?? 0;
  const newFamilies = created.reduce((a, c) => a + c._count, 0);
  const o0 = occStart[0] ?? {}, o1 = occEnd[0] ?? {};
  const dt = dTotals[0] ?? {};
  const currencies = txGroups ? [...new Set(txGroups.map((g) => g.currency))] : [];
  return {
    camp: { id, name: camp.name, capacity: camp.capacity },
    ym, label: { year: y, month: mo }, from: iso(from), to: iso(lastDay), isCurrent: ymOf(new Date()) === ym,
    population: {
      newFamilies, newPersons: created.reduce((a, c) => a + (c._sum.size ?? 0), 0),
      verified: cnt('VERIFIED'), pending: cnt('PENDING'), rejected: cnt('REJECTED'),
      arrivals, departures,
      start: { families: n(o0.fam), persons: n(o0.pers) }, end: { families: n(o1.fam), persons: n(o1.pers) },
    },
    distribution: {
      deliveries: n(dt.n), families: n(dt.fam), agents: n(dt.agents),
      byProject: byProject.map((p) => ({ projectId: n(p.projectId), name: String(p.name), aid: aidName(p.aidType as never, (p.aidLabel as string | null) ?? null), unit: String(p.unit), delivered: n(p.n), families: n(p.fam) })),
      byDay: byDay.map((d) => ({ day: n(d.d), count: n(d.n) })),
    },
    intake: intakeRows && intakeAgg ? {
      count: intakeRows.length, valueUsd: intakeAgg.reduce((a, g) => a + n(g._sum.valueUsd), 0),
      byType: intakeAgg.map((g) => ({ type: g.aidType, label: AID_LABEL[g.aidType as keyof typeof AID_LABEL] ?? g.aidType, count: g._count })),
      items: intakeRows.map((r) => ({ id: r.id, date: iso(r.receivedAt), source: r.source, item: r.item, quantity: n(r.quantity), unit: r.unit, status: r.status })),
    } : null,
    finance: txGroups && txCats && txRows ? {
      count: txGroups.reduce((a, g) => a + g._count, 0), queried: txRows.filter((t) => t.status === 'QUERIED').length,
      balances: currencies.map((c) => { const inn = n(txGroups.find((g) => g.currency === c && g.kind === 'IN')?._sum.amount), out = n(txGroups.find((g) => g.currency === c && g.kind === 'OUT')?._sum.amount); return { currency: c, label: CURRENCY_LABEL[c as keyof typeof CURRENCY_LABEL] ?? c, in: inn, out, net: inn - out }; }),
      categories: txCats.map((g) => ({ kind: g.kind, category: g.category, currency: g.currency, amount: n(g._sum.amount), count: g._count })).sort((a, b) => b.amount - a.amount),
      items: txRows.map((t) => ({ id: t.id, date: iso(t.date), kind: t.kind, category: t.category, party: t.party, amount: n(t.amount), currency: t.currency, status: t.status })),
    } : null,
    activities,
    follow: complaints ? { opened: complaints[0], resolved: complaints[1], urgent: complaints[2], openNow: complaints[3], oversightReports: oreports ?? 0, posts: posts ?? null } : null,
  };
}

campMonthsRouter.get('/:id/months/:ym', async (req, res) => { res.json(await buildMonth(req.user!, Number(req.params.id), String(req.params.ym))); });

campMonthsRouter.get('/:id/months/:ym/export', async (req, res) => {
  const m = await buildMonth(req.user!, Number(req.params.id), String(req.params.ym));
  const wb = newWorkbook();
  const title = `حصيلة ${m.camp.name} — ${m.ym}`;
  const kv = (k: string, v: unknown) => ({ k, v });
  addSheet(wb, 'الملخص', [{ header: 'البند', key: 'k', width: 34 }, { header: 'القيمة', key: 'v', width: 22 }], [
    kv('المخيم', m.camp.name), kv('الشهر', m.ym),
    kv('أسر جديدة', m.population.newFamilies), kv('أفراد جدد', m.population.newPersons), kv('اعتُمدت', m.population.verified), kv('بانتظار الاعتماد', m.population.pending), kv('رُفضت', m.population.rejected),
    kv('وصلت إلى المخيم (أسر)', m.population.arrivals), kv('غادرت المخيم (أسر)', m.population.departures),
    kv('أسر المخيم أول الشهر', m.population.start.families), kv('أسر المخيم آخر الشهر', m.population.end.families),
    kv('تسليمات الشهر', m.distribution.deliveries), kv('أسر استلمت', m.distribution.families),
    ...(m.activities ? [kv('أنشطة موثّقة', m.activities.total), kv('مشاركون في الأنشطة', m.activities.participants)] : []),
    ...(m.intake ? [kv('إدخالات مساعدات واردة', m.intake.count)] : []),
    ...(m.finance ? m.finance.balances.flatMap((b) => [kv(`وارد (${b.currency})`, b.in), kv(`صادر (${b.currency})`, b.out), kv(`الصافي (${b.currency})`, b.net)]) : []),
    ...(m.follow ? [kv('شكاوى مرفوعة', m.follow.opened), kv('شكاوى حُلّت', m.follow.resolved)] : []),
  ], title);
  addSheet(wb, 'التسليم', [{ header: 'المشروع', key: 'name', width: 34 }, { header: 'نوع المساعدة', key: 'aid', width: 18 }, { header: 'الوحدة', key: 'unit', width: 12 }, { header: 'التسليمات', key: 'delivered', width: 12 }, { header: 'أسر', key: 'families', width: 10 }], m.distribution.byProject);
  if (m.intake) addSheet(wb, 'المساعدات الواردة', [{ header: 'التاريخ', key: 'date', width: 14 }, { header: 'الجهة', key: 'source', width: 28 }, { header: 'الصنف', key: 'item', width: 28 }, { header: 'الكمية', key: 'quantity', width: 12 }, { header: 'الوحدة', key: 'unit', width: 12 }], m.intake.items);
  if (m.finance) addSheet(wb, 'المالية', [{ header: 'التاريخ', key: 'date', width: 14 }, { header: 'النوع', key: 'kind', width: 10 }, { header: 'البند', key: 'category', width: 22 }, { header: 'الجهة', key: 'party', width: 26 }, { header: 'المبلغ', key: 'amount', width: 14 }, { header: 'العملة', key: 'currency', width: 10 }], m.finance.items.map((t) => ({ ...t, kind: t.kind === 'IN' ? 'وارد' : 'صادر' })));
  if (m.activities?.items.length) addSheet(wb, 'الأنشطة', [{ header: 'التاريخ', key: 'heldOn', width: 14 }, { header: 'النوع', key: 'kind', width: 16 }, { header: 'النشاط', key: 'title', width: 40 }, { header: 'المشاركون', key: 'participants', width: 12 }, { header: 'الصور', key: 'photoCount', width: 10 }], m.activities.items);
  await sendWorkbook(res, wb, `حصيلة-${m.camp.name}-${m.ym}.xlsx`);
});

