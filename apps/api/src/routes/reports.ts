import { AID_LABEL, LEVEL_LABEL, LEVELS, LEVEL_RANGE, type AidType } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope } from '../lib/auth.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { campStats } from '../services/stats.ts';

export const reportsRouter = Router();

const query = z.object({ from: z.coerce.date().optional(), to: z.coerce.date().optional(), camp: z.coerce.number().optional() });

/** Everything the reports page charts, for the user's camps (or one of them) and a date range. */
async function build(user: Parameters<typeof campScope>[0], raw: unknown) {
  const q = query.parse(raw);
  const to = q.to ?? new Date();
  const from = q.from ?? new Date(to.getTime() - 180 * 86400000);
  const all = await prisma.camp.findMany({ where: campScope(user), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const camps = q.camp ? all.filter((c) => c.id === q.camp) : all;
  const ids = camps.length ? camps.map((c) => c.id) : [-1];
  const year = new Date().getFullYear();
  const [stats, demo, needs, levels, hist, monthly, byType, byDonor, byCampDel, reg, verification, stale] = await Promise.all([
    campStats(ids),
    prisma.$queryRaw<{ band: string; sex: string; n: bigint }[]>`
      SELECT CASE WHEN ${year} - p.birthYear < 5 THEN '0–4' WHEN ${year} - p.birthYear < 12 THEN '5–11' WHEN ${year} - p.birthYear < 18 THEN '12–17'
        WHEN ${year} - p.birthYear < 60 THEN '18–59' ELSE '60+' END band, p.sex, COUNT(*) n
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId IN (${Prisma.join(ids)}) AND h.deletedAt IS NULL GROUP BY band, p.sex`,
    prisma.$queryRaw<{ disability: bigint; chronic: bigint; pregnant: bigint; nursing: bigint; orphan: bigint; infants: bigint; fh: bigint; ni: bigint }[]>`
      SELECT SUM(p.disability IS NOT NULL) disability, SUM(p.chronic IS NOT NULL) chronic, SUM(p.pregnant) pregnant, SUM(p.nursing) nursing, SUM(p.orphan) orphan, SUM(${year} - p.birthYear < 2) infants,
        (SELECT SUM(femaleHeaded) FROM Household WHERE campId IN (${Prisma.join(ids)}) AND deletedAt IS NULL) fh, (SELECT SUM(noIncome) FROM Household WHERE campId IN (${Prisma.join(ids)}) AND deletedAt IS NULL) ni
      FROM Person p JOIN Household h ON h.id = p.householdId WHERE h.campId IN (${Prisma.join(ids)}) AND h.deletedAt IS NULL`,
    Promise.all(LEVELS.map((l) => prisma.household.count({ where: { campId: { in: ids }, vulnerability: { gte: LEVEL_RANGE[l][0], lte: LEVEL_RANGE[l][1] } } }))),
    prisma.$queryRaw<{ b: number; n: bigint }[]>`SELECT LEAST(9, FLOOR(vulnerability / 10)) b, COUNT(*) n FROM Household WHERE campId IN (${Prisma.join(ids)}) AND deletedAt IS NULL GROUP BY b`,
    prisma.$queryRaw<{ ym: string; n: bigint; hh: bigint }[]>`
      SELECT DATE_FORMAT(deliveredAt, '%Y-%m') ym, COUNT(*) n, COUNT(DISTINCT householdId) hh FROM Delivery
      WHERE campId IN (${Prisma.join(ids)}) AND deliveredAt BETWEEN ${from} AND ${to} GROUP BY ym ORDER BY ym`,
    prisma.$queryRaw<{ aidType: AidType; n: bigint }[]>`
      SELECT p.aidType, COUNT(*) n FROM Delivery d JOIN Project p ON p.id = d.projectId
      WHERE d.campId IN (${Prisma.join(ids)}) AND d.deliveredAt BETWEEN ${from} AND ${to} GROUP BY p.aidType ORDER BY n DESC`,
    prisma.$queryRaw<{ name: string; n: bigint }[]>`
      SELECT o.name, COUNT(*) n FROM Delivery d JOIN Project p ON p.id = d.projectId JOIN Donor o ON o.id = p.donorId
      WHERE d.campId IN (${Prisma.join(ids)}) AND d.deliveredAt BETWEEN ${from} AND ${to} GROUP BY o.id, o.name ORDER BY n DESC`,
    prisma.delivery.groupBy({ by: ['campId'], where: { campId: { in: ids }, deliveredAt: { gte: from, lte: to } }, _count: true }),
    prisma.$queryRaw<{ ym: string; n: bigint }[]>`
      SELECT DATE_FORMAT(createdAt, '%Y-%m') ym, COUNT(*) n FROM Household WHERE campId IN (${Prisma.join(ids)}) AND deletedAt IS NULL AND createdAt BETWEEN ${new Date(to.getTime() - 365 * 86400000)} AND ${to} GROUP BY ym ORDER BY ym`,
    prisma.household.groupBy({ by: ['verification'], where: { campId: { in: ids } }, _count: true }),
    prisma.household.count({ where: { campId: { in: ids }, OR: [{ lastAidAt: null }, { lastAidAt: { lt: new Date(to.getTime() - 30 * 86400000) } }] } }),
  ]);
  const n = (v: bigint | null | undefined) => Number(v ?? 0);
  const s = (k: 'households' | 'persons' | 'critical') => ids.reduce((a, id) => a + (stats.get(id)?.[k] ?? 0), 0);
  const deliveries = byCampDel.reduce((a, d) => a + d._count, 0);
  const N = needs[0];
  return {
    range: { from, to }, scope: { camps: all.map((c) => ({ id: c.id, name: c.name })), selected: q.camp ?? null },
    kpis: { camps: camps.length, households: s('households'), persons: s('persons'), capacity: camps.reduce((a, c) => a + c.capacity, 0), critical: s('critical'), deliveries, reached: monthly.reduce((a, m) => Math.max(a, n(m.hh)), 0), withoutAid30: stale },
    demographics: demo.map((d) => ({ band: d.band, sex: d.sex, count: n(d.n) })),
    needs: { disability: n(N?.disability), chronic: n(N?.chronic), pregnant: n(N?.pregnant), nursing: n(N?.nursing), orphan: n(N?.orphan), infants: n(N?.infants), femaleHeaded: n(N?.fh), noIncome: n(N?.ni) },
    levels: LEVELS.map((l, i) => ({ level: l, label: LEVEL_LABEL[l], count: levels[i]! })),
    histogram: Array.from({ length: 10 }, (_, b) => ({ bucket: `${b * 10}–${b * 10 + 9}`, count: n(hist.find((h) => Number(h.b) === b)?.n) })),
    monthly: monthly.map((m) => ({ month: m.ym, deliveries: n(m.n), households: n(m.hh) })),
    byType: byType.map((t) => ({ aidType: t.aidType, label: AID_LABEL[t.aidType], count: n(t.n) })),
    byDonor: byDonor.map((d) => ({ name: d.name, count: n(d.n) })),
    registrations: reg.map((r) => ({ month: r.ym, count: n(r.n) })),
    verification: Object.fromEntries(verification.map((v) => [v.verification, v._count])),
    camps: camps.map((c) => {
      const st = stats.get(c.id)!, del = byCampDel.find((d) => d.campId === c.id)?._count ?? 0;
      return { id: c.id, name: c.name, org: c.org.name, region: c.region.name, capacity: c.capacity, households: st.households, persons: st.persons, critical: st.critical, deliveries: del, perHousehold: st.households ? +(del / st.households).toFixed(2) : 0, sqm: +(c.areaSqm / Math.max(1, st.persons)).toFixed(1), perTap: Math.round(st.persons / c.waterPoints), perLatrine: Math.round(st.persons / c.latrines) };
    }),
  };
}

reportsRouter.get('/', allow('reports.view'), async (req, res) => { res.json(await build(req.user!, req.query)); });

/** The same report as a workbook: one sheet per section, ready to send to a donor. */
reportsRouter.get('/export', allow('reports.view'), async (req, res) => {
  const r = await build(req.user!, req.query);
  const d = (x: Date) => x.toISOString().slice(0, 10);
  const wb = newWorkbook();
  addSheet(wb, 'الملخص', [{ header: 'المؤشر', key: 'k', width: 34 }, { header: 'القيمة', key: 'v', width: 18 }], [
    { k: 'الفترة', v: `${d(r.range.from)} — ${d(r.range.to)}` }, { k: 'مواقع الإيواء', v: r.kpis.camps }, { k: 'الأسر', v: r.kpis.households }, { k: 'الأفراد', v: r.kpis.persons },
    { k: 'السعة', v: r.kpis.capacity }, { k: 'نسبة الإشغال', v: `${Math.round((r.kpis.persons / Math.max(1, r.kpis.capacity)) * 100)}%` }, { k: 'أسر في وضع حرج', v: r.kpis.critical },
    { k: 'عمليات التسليم في الفترة', v: r.kpis.deliveries }, { k: 'أسر بلا مساعدة منذ 30 يومًا', v: r.kpis.withoutAid30 },
    { k: 'أشخاص بإعاقة', v: r.needs.disability }, { k: 'أمراض مزمنة', v: r.needs.chronic }, { k: 'حوامل', v: r.needs.pregnant }, { k: 'أيتام', v: r.needs.orphan }, { k: 'رضّع دون سنتين', v: r.needs.infants },
    { k: 'أسر تعيلها نساء', v: r.needs.femaleHeaded }, { k: 'أسر بلا دخل', v: r.needs.noIncome },
  ], `تقرير إيواء · ${d(r.range.from)} — ${d(r.range.to)}`);
  addSheet(wb, 'المواقع', [{ header: 'الموقع', key: 'name', width: 22 }, { header: 'المؤسسة', key: 'org', width: 22 }, { header: 'السعة', key: 'capacity' }, { header: 'الأسر', key: 'households' }, { header: 'الأفراد', key: 'persons' }, { header: 'حرجة', key: 'critical' }, { header: 'تسليمات', key: 'deliveries' }, { header: 'تسليم لكل أسرة', key: 'perHousehold' }, { header: 'م² للفرد', key: 'sqm' }, { header: 'فرد/حنفية', key: 'perTap' }, { header: 'فرد/مرحاض', key: 'perLatrine' }], r.camps);
  addSheet(wb, 'التسليم الشهري', [{ header: 'الشهر', key: 'month', width: 12 }, { header: 'عمليات التسليم', key: 'deliveries', width: 16 }, { header: 'أسر مستفيدة', key: 'households', width: 14 }], r.monthly);
  addSheet(wb, 'حسب النوع', [{ header: 'نوع المساعدة', key: 'label', width: 18 }, { header: 'عدد', key: 'count' }], r.byType);
  addSheet(wb, 'حسب الممول', [{ header: 'الجهة الممولة', key: 'name', width: 28 }, { header: 'تسليمات', key: 'count' }], r.byDonor);
  addSheet(wb, 'الهشاشة', [{ header: 'المستوى', key: 'label', width: 14 }, { header: 'أسر', key: 'count' }], r.levels);
  addSheet(wb, 'السكان', [{ header: 'الفئة العمرية', key: 'band', width: 14 }, { header: 'الجنس', key: 'sex' }, { header: 'العدد', key: 'count' }], r.demographics.map((x) => ({ ...x, sex: x.sex === 'F' ? 'إناث' : 'ذكور' })));
  await sendWorkbook(res, wb, `تقرير-إيواء-${d(r.range.to)}.xlsx`);
});
