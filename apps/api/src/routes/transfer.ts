import { LEVEL_LABEL, levelOf } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, campScope, scopedCampIds } from '../lib/auth.ts';
import { addSheet, newWorkbook, sendCsv, sendWorkbook, type Col } from '../services/excel.ts';

/** Every export (households, members, camps, deliveries). Imports live in importer.ts. */
export const transferRouter = Router();

// ───────── Exports ─────────

async function householdWhere(req: express.Request): Promise<Prisma.HouseholdWhereInput> {
  const q = z.object({ camp: z.coerce.number().optional(), level: z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']).optional(), verification: z.enum(['PENDING', 'VERIFIED']).optional() }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const ranges = { CRITICAL: [70, 100], HIGH: [50, 69], MEDIUM: [30, 49], LOW: [0, 29] } as const;
  return { campId: { in: q.camp && camps.includes(q.camp) ? [q.camp] : camps }, ...(q.level ? { vulnerability: { gte: ranges[q.level][0], lte: ranges[q.level][1] } } : {}), ...(q.verification ? { verification: q.verification } : {}) };
}
const VER = { VERIFIED: 'متحقق', PENDING: 'قيد المراجعة', REJECTED: 'مرفوض' } as const;
const stamp = () => new Date().toISOString().slice(0, 10);

transferRouter.get('/export/households', allow('data.export'), async (req, res) => {
  const where = await householdWhere(req);
  const year = new Date().getFullYear();
  const hh = await prisma.household.findMany({ where, include: { camp: { include: { org: true } }, members: true }, orderBy: [{ campId: 'asc' }, { vulnerability: 'desc' }], take: 50000 });
  const cols: Col[] = [
    { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'رب الأسرة', key: 'head', width: 28 }, { header: 'رقم الهوية', key: 'nid', width: 13 }, { header: 'الجوال', key: 'phone', width: 13 },
    { header: 'المخيم', key: 'camp', width: 20 }, { header: 'المؤسسة', key: 'org', width: 22 }, { header: 'الخيمة/الغرفة', key: 'unit' }, { header: 'عدد الأفراد', key: 'size' },
    { header: 'أطفال دون 18', key: 'kids' }, { header: 'كبار سن 60+', key: 'old' }, { header: 'ذوو إعاقة', key: 'dis' }, { header: 'أمراض مزمنة', key: 'chr' },
    { header: 'تعيلها امرأة', key: 'fh' }, { header: 'بلا دخل', key: 'ni' }, { header: 'مؤشر الهشاشة', key: 'score' }, { header: 'مستوى الهشاشة', key: 'level' },
    { header: 'آخر مساعدة', key: 'last', width: 13, numFmt: 'yyyy-mm-dd' }, { header: 'السكن الأصلي', key: 'origin' }, { header: 'تاريخ النزوح', key: 'disp', width: 13, numFmt: 'yyyy-mm-dd' }, { header: 'التحقق', key: 'ver' },
  ];
  const rows = hh.map((h) => ({
    code: h.code, head: h.headName, nid: h.headNationalId, phone: h.phone, camp: h.camp.name, org: h.camp.org.name, unit: h.shelterUnit, size: h.size,
    kids: h.members.filter((m) => year - m.birthYear < 18).length, old: h.members.filter((m) => year - m.birthYear >= 60).length, dis: h.members.filter((m) => m.disability).length, chr: h.members.filter((m) => m.chronic).length,
    fh: h.femaleHeaded ? 'نعم' : 'لا', ni: h.noIncome ? 'نعم' : 'لا', score: h.vulnerability, level: LEVEL_LABEL[levelOf(h.vulnerability)], last: h.lastAidAt ?? '', origin: h.origin, disp: h.displacedOn, ver: VER[h.verification],
  }));
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `الأسر-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'الأسر', cols, rows, `كشف الأسر · ${rows.length.toLocaleString('en-US')} أسرة · ${stamp()}`);
  addSheet(wb, 'الأفراد', [
    { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'الاسم', key: 'name', width: 28 }, { header: 'صلة القرابة', key: 'rel', width: 14 }, { header: 'الجنس', key: 'sex' },
    { header: 'سنة الميلاد', key: 'by' }, { header: 'العمر', key: 'age' }, { header: 'إعاقة', key: 'dis', width: 14 }, { header: 'مرض مزمن', key: 'chr' }, { header: 'حامل', key: 'preg' }, { header: 'يتيم', key: 'orph' }, { header: 'المخيم', key: 'camp', width: 20 },
  ], hh.flatMap((h) => h.members.map((m) => ({ code: h.code, name: m.name, rel: m.relation, sex: m.sex === 'F' ? 'أنثى' : 'ذكر', by: m.birthYear, age: year - m.birthYear, dis: m.disability ?? '', chr: m.chronic ?? '', preg: m.pregnant ? 'نعم' : '', orph: m.orphan ? 'نعم' : '', camp: h.camp.name }))));
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'export.households', entity: 'file', data: { rows: rows.length } } });
  await sendWorkbook(res, wb, `الأسر-${stamp()}.xlsx`);
});

transferRouter.get('/export/deliveries', allow('data.export'), async (req, res) => {
  const q = z.object({ project: z.coerce.number().optional(), from: z.coerce.date().optional(), to: z.coerce.date().optional() }).parse(req.query);
  const camps = await scopedCampIds(req.user!);
  const ds = await prisma.delivery.findMany({
    where: { campId: { in: camps }, ...(q.project ? { projectId: q.project } : {}), deliveredAt: { gte: q.from ?? new Date(Date.now() - 90 * 86400000), lte: q.to ?? new Date() } },
    include: { household: true, camp: true, project: { include: { donor: true } }, agent: true }, orderBy: { deliveredAt: 'desc' }, take: 100000,
  });
  const METHOD = { QR: 'مسح QR', SMS: 'رمز SMS', SIGNATURE: 'توقيع', PAPER: 'كشف ورقي سابق' } as const;
  const cols: Col[] = [{ header: 'رقم العملية', key: 'id', width: 11 }, { header: 'التاريخ', key: 'at', width: 18, numFmt: 'yyyy-mm-dd hh:mm' }, { header: 'المشروع', key: 'project', width: 30 }, { header: 'الممول', key: 'donor', width: 22 }, { header: 'رمز الأسرة', key: 'code', width: 12 }, { header: 'رب الأسرة', key: 'head', width: 28 }, { header: 'الأفراد', key: 'size' }, { header: 'المخيم', key: 'camp', width: 20 }, { header: 'الإثبات', key: 'method' }, { header: 'المندوب', key: 'agent', width: 18 }];
  const rows = ds.map((d) => ({ id: `TX-${d.id}`, at: d.deliveredAt, project: d.project.name, donor: d.project.donor.name, code: d.household.code, head: d.household.headName, size: d.household.size, camp: d.camp.name, method: METHOD[d.method], agent: d.agent?.name ?? 'النظام' }));
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `التسليمات-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'التسليمات', cols, rows, `سجل التسليمات · ${rows.length.toLocaleString('en-US')} عملية · ${stamp()}`);
  await sendWorkbook(res, wb, `التسليمات-${stamp()}.xlsx`);
});

transferRouter.get('/export/camps', allow('data.export'), async (req, res) => {
  const camps = await prisma.camp.findMany({ where: campScope(req.user!), include: { org: true, region: true }, orderBy: { id: 'asc' } });
  const { campStats } = await import('../services/stats.ts');
  const st = await campStats(camps.map((c) => c.id));
  const rows = camps.map((c) => { const s = st.get(c.id)!; return { name: c.name, org: c.org.name, region: `${c.region.name}، ${c.region.governorate}`, cap: c.capacity, hh: s.households, persons: s.persons, occ: Math.round((s.persons / c.capacity) * 100) / 100, sqm: Math.round((c.areaSqm / Math.max(1, s.persons)) * 10) / 10, tap: Math.round(s.persons / c.waterPoints), lat: Math.round(s.persons / c.latrines), crit: s.critical, month: s.deliveredMonth }; });
  const cols: Col[] = [{ header: 'الموقع', key: 'name', width: 22 }, { header: 'المؤسسة', key: 'org', width: 22 }, { header: 'المنطقة', key: 'region', width: 22 }, { header: 'السعة', key: 'cap' }, { header: 'الأسر', key: 'hh' }, { header: 'الأفراد', key: 'persons' }, { header: 'الإشغال', key: 'occ', numFmt: '0%' }, { header: 'م² للفرد', key: 'sqm' }, { header: 'فرد لكل حنفية', key: 'tap' }, { header: 'فرد لكل مرحاض', key: 'lat' }, { header: 'أسر حرجة', key: 'crit' }, { header: 'تسليمات الشهر', key: 'month' }];
  if (req.query.format === 'csv') return sendCsv(res, cols, rows, `المواقع-${stamp()}.csv`);
  const wb = newWorkbook();
  addSheet(wb, 'المواقع', cols, rows, `مواقع الإيواء · ${stamp()}`);
  await sendWorkbook(res, wb, `المواقع-${stamp()}.xlsx`);
});
