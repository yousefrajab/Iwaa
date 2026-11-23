import { AID_LABEL, AID_TYPES, CURRENCY_LABEL, intakeSchema, REVIEW_LABEL, transactionSchema, type ReviewStatus } from '@iwaa/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { campMonitors } from '../services/geo.ts';
import { campStaff, notify } from '../services/notify.ts';

/**
 * Two ledgers per camp, kept by the camp and checked by oversight:
 *  - finance: money in (IN) and out (OUT), by currency and category;
 *  - intake: aid received in kind (who gave what, how much).
 * A record oversight has marked «checked» is locked; a record with a query goes back to the camp, and
 * editing it sends it back to oversight. Nothing is deleted once checked, and every change is audited.
 */
export const financeRouter = Router();
export const intakeRouter = Router();

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const filters = z.object({
  camp: z.coerce.number().int().optional(), from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  status: z.enum(['RECORDED', 'REVIEWED', 'QUERIED']).optional(), q: z.string().trim().max(60).optional(), page: z.coerce.number().int().min(1).default(1),
});
async function campsFor(req: Request, camp?: number) {
  const scoped = await scopedCampIds(req.user!);
  if (camp && !scoped.includes(camp)) throw new HttpError(403, 'هذا المخيم خارج نطاق صلاحياتك.');
  return camp ? [camp] : scoped;
}
const reviewBody = z.object({ status: z.enum(['REVIEWED', 'QUERIED', 'RECORDED']), note: z.string().trim().max(300).optional() });

// ───────────── Money ─────────────

financeRouter.use(allow('finance.view'));

financeRouter.get('/', async (req, res) => {
  const f = filters.extend({ kind: z.enum(['IN', 'OUT']).optional(), currency: z.string().max(3).optional() }).parse(req.query);
  const camps = await campsFor(req, f.camp);
  const where: Prisma.CampTransactionWhereInput = {
    campId: { in: camps }, ...(f.kind ? { kind: f.kind } : {}), ...(f.status ? { status: f.status } : {}), ...(f.currency ? { currency: f.currency } : {}),
    ...(f.from || f.to ? { date: { ...(f.from ? { gte: day(f.from) } : {}), ...(f.to ? { lte: day(f.to) } : {}) } } : {}),
    ...(f.q ? { OR: [{ party: { contains: f.q } }, { category: { contains: f.q } }, { receiptNo: { contains: f.q } }, { note: { contains: f.q } }] } : {}),
  };
  const take = 40;
  const [total, rows, sums, cats, byStatus] = await Promise.all([
    prisma.campTransaction.count({ where }),
    prisma.campTransaction.findMany({ where, include: { camp: { select: { name: true } } }, orderBy: [{ date: 'desc' }, { id: 'desc' }], skip: (f.page - 1) * take, take }),
    prisma.campTransaction.groupBy({ by: ['currency', 'kind'], where, _sum: { amount: true } }),
    prisma.campTransaction.groupBy({ by: ['kind', 'category', 'currency'], where, _sum: { amount: true }, _count: true }),
    prisma.campTransaction.groupBy({ by: ['status'], where: { campId: { in: camps } }, _count: true }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.byId, r.reviewedById ?? 0]))] } }, select: { id: true, name: true } });
  const nameOf = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
  const currencies = [...new Set(sums.map((s) => s.currency))];
  res.json({
    total, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
    balances: currencies.map((c) => { const inn = Number(sums.find((s) => s.currency === c && s.kind === 'IN')?._sum.amount ?? 0), out = Number(sums.find((s) => s.currency === c && s.kind === 'OUT')?._sum.amount ?? 0); return { currency: c, in: inn, out, balance: inn - out }; }),
    categories: cats.map((c) => ({ kind: c.kind, category: c.category, currency: c.currency, amount: Number(c._sum.amount ?? 0), count: c._count })).sort((a, b) => b.amount - a.amount),
    status: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
    rows: rows.map((r) => ({ ...r, amount: Number(r.amount), date: r.date.toISOString().slice(0, 10), camp: r.camp.name, by: nameOf(r.byId), reviewedBy: nameOf(r.reviewedById) })),
  });
});

financeRouter.post('/', allow('finance.write'), async (req, res) => {
  const t = transactionSchema.parse(req.body);
  await campsFor(req, t.campId);
  const row = await prisma.campTransaction.create({ data: { ...t, date: day(t.date), byId: req.user!.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'finance.create', entity: 'camp', entityId: t.campId, data: { id: row.id, kind: t.kind, amount: t.amount, currency: t.currency } } });
  res.status(201).json({ id: row.id });
});

async function ownRecord(req: Request, id: number) {
  const r = await prisma.campTransaction.findUnique({ where: { id } });
  if (!r) throw notFound('السجل غير موجود.');
  await campsFor(req, r.campId);
  if (r.status === 'REVIEWED') throw new HttpError(409, 'هذا السجل دقّقته الرقابة وأصبح مقفلًا. اطلب من الرقابة إعادة فتحه إن لزم التصحيح.');
  return r;
}

financeRouter.put('/:id', allow('finance.write'), async (req, res) => {
  const r = await ownRecord(req, Number(req.params.id));
  const t = transactionSchema.parse({ ...req.body, campId: r.campId });
  await prisma.campTransaction.update({ where: { id: r.id }, data: { ...t, date: day(t.date), status: 'RECORDED' } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'finance.update', entity: 'camp', entityId: r.campId, data: { id: r.id, before: { ...r, amount: Number(r.amount) }, after: t } } });
  if (r.status === 'QUERIED') void notify(await campMonitors(r.campId), { campId: r.campId, kind: 'system', title: 'رُدّ على استفسار مالي', body: `عدّل ${req.user!.name} القيد «${t.category} — ${t.party}» بعد استفساركم.`, link: `/oversight?tab=finance&camp=${r.campId}` });
  res.json({ ok: true });
});

financeRouter.delete('/:id', allow('finance.write'), async (req, res) => {
  const r = await ownRecord(req, Number(req.params.id));
  await prisma.campTransaction.delete({ where: { id: r.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'finance.delete', entity: 'camp', entityId: r.campId, data: { ...r, amount: Number(r.amount) } } });
  res.json({ ok: true });
});

financeRouter.post('/:id/review', allow('oversight.review'), async (req, res) => {
  const { status, note } = reviewBody.parse(req.body);
  if (status === 'QUERIED' && !note) throw new HttpError(422, 'اكتب الاستفسار.');
  const r = await prisma.campTransaction.findUnique({ where: { id: Number(req.params.id) } });
  if (!r) throw notFound('السجل غير موجود.');
  await campsFor(req, r.campId);
  await prisma.campTransaction.update({ where: { id: r.id }, data: { status, reviewNote: note ?? null, reviewedById: req.user!.id, reviewedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: `finance.review.${status}`, entity: 'camp', entityId: r.campId, data: { id: r.id, note } } });
  if (status === 'QUERIED') void notify([r.byId, ...(await campStaff(r.campId, req.user!.id))], { campId: r.campId, kind: 'system', title: 'استفسار من الرقابة على قيد مالي', body: `${r.category} — ${r.party} (${Number(r.amount).toLocaleString('en-US')} ${r.currency}): ${note}`, link: `/camps/${r.campId}/finance` });
  res.json({ ok: true });
});

financeRouter.get('/export.xlsx', async (req, res) => {
  const f = filters.parse(req.query);
  const camps = await campsFor(req, f.camp);
  const rows = await prisma.campTransaction.findMany({ where: { campId: { in: camps }, ...(f.from || f.to ? { date: { ...(f.from ? { gte: day(f.from) } : {}), ...(f.to ? { lte: day(f.to) } : {}) } } : {}) }, include: { camp: true }, orderBy: [{ date: 'asc' }, { id: 'asc' }] });
  const wb = newWorkbook();
  addSheet(wb, 'الصادر والوارد', [
    { header: 'التاريخ', key: 'date', width: 12 }, { header: 'المخيم', key: 'camp', width: 18 }, { header: 'النوع', key: 'kind', width: 8 }, { header: 'البند', key: 'category', width: 20 },
    { header: 'الجهة', key: 'party', width: 26 }, { header: 'المبلغ', key: 'amount', width: 14, numFmt: '#,##0.00' }, { header: 'العملة', key: 'currency', width: 10 }, { header: 'طريقة الدفع', key: 'method', width: 14 },
    { header: 'رقم الإيصال', key: 'receiptNo', width: 14 }, { header: 'ملاحظة', key: 'note', width: 30 }, { header: 'حالة التدقيق', key: 'status', width: 14 }, { header: 'ملاحظة الرقابة', key: 'reviewNote', width: 30 },
  ], rows.map((r) => ({ date: r.date.toISOString().slice(0, 10), camp: r.camp.name, kind: r.kind === 'IN' ? 'وارد' : 'صادر', category: r.category, party: r.party, amount: Number(r.amount), currency: CURRENCY_LABEL[r.currency as keyof typeof CURRENCY_LABEL] ?? r.currency, method: r.method, receiptNo: r.receiptNo ?? '', note: r.note ?? '', status: REVIEW_LABEL[r.status as ReviewStatus], reviewNote: r.reviewNote ?? '' })),
  `الصادر والوارد المالي${f.camp && rows[0] ? ` — ${rows[0].camp.name}` : ''}`);
  await sendWorkbook(res, wb, `الصادر والوارد${f.camp && rows[0] ? ` - ${rows[0].camp.name}` : ''}.xlsx`);
});

// ───────────── Aid received (in kind) ─────────────

intakeRouter.use(allow('intake.view'));

intakeRouter.get('/', async (req, res) => {
  const f = filters.extend({ aidType: z.enum(AID_TYPES).optional() }).parse(req.query);
  const camps = await campsFor(req, f.camp);
  const where: Prisma.AidIntakeWhereInput = {
    campId: { in: camps }, ...(f.aidType ? { aidType: f.aidType } : {}), ...(f.status ? { status: f.status } : {}),
    ...(f.from || f.to ? { receivedAt: { ...(f.from ? { gte: day(f.from) } : {}), ...(f.to ? { lte: day(f.to) } : {}) } } : {}),
    ...(f.q ? { OR: [{ source: { contains: f.q } }, { item: { contains: f.q } }, { note: { contains: f.q } }] } : {}),
  };
  const take = 40;
  const [total, rows, byType, bySource, byStatus] = await Promise.all([
    prisma.aidIntake.count({ where }),
    prisma.aidIntake.findMany({ where, include: { camp: { select: { name: true } } }, orderBy: [{ receivedAt: 'desc' }, { id: 'desc' }], skip: (f.page - 1) * take, take }),
    prisma.aidIntake.groupBy({ by: ['aidType'], where, _count: true }),
    prisma.aidIntake.groupBy({ by: ['source'], where, _count: true, orderBy: { _count: { source: 'desc' } }, take: 8 }),
    prisma.aidIntake.groupBy({ by: ['status'], where: { campId: { in: camps } }, _count: true }),
  ]);
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(rows.flatMap((r) => [r.byId, r.reviewedById ?? 0]))] } }, select: { id: true, name: true } });
  const nameOf = (id: number | null) => users.find((u) => u.id === id)?.name ?? null;
  res.json({
    total, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
    byType: byType.map((t) => ({ aidType: t.aidType, label: AID_LABEL[t.aidType], count: t._count })),
    bySource: bySource.map((s) => ({ source: s.source, count: s._count })),
    status: Object.fromEntries(byStatus.map((s) => [s.status, s._count])),
    rows: rows.map(({ valueUsd: _v, ...r }) => ({ ...r, quantity: Number(r.quantity), receivedAt: r.receivedAt.toISOString().slice(0, 10), camp: r.camp.name, by: nameOf(r.byId), reviewedBy: nameOf(r.reviewedById) })),
  });
});

intakeRouter.post('/', allow('intake.write'), async (req, res) => {
  const t = intakeSchema.parse(req.body);
  await campsFor(req, t.campId);
  const row = await prisma.aidIntake.create({ data: { ...t, receivedAt: day(t.receivedAt), byId: req.user!.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'intake.create', entity: 'camp', entityId: t.campId, data: { id: row.id, item: t.item, quantity: t.quantity } } });
  const camp = await prisma.camp.findUnique({ where: { id: t.campId }, select: { name: true } });
  void notify(await campMonitors(t.campId), { campId: t.campId, kind: 'delivery', title: `مساعدة واردة إلى ${camp?.name ?? 'المخيم'}`, body: `${t.quantity.toLocaleString('en-US')} ${t.unit} ${t.item} من ${t.source}`, link: `/oversight?tab=aid&camp=${t.campId}` });
  res.status(201).json({ id: row.id });
});

async function ownIntake(req: Request, id: number) {
  const r = await prisma.aidIntake.findUnique({ where: { id } });
  if (!r) throw notFound('السجل غير موجود.');
  await campsFor(req, r.campId);
  if (r.status === 'REVIEWED') throw new HttpError(409, 'هذا السجل دقّقته الرقابة وأصبح مقفلًا.');
  return r;
}

intakeRouter.put('/:id', allow('intake.write'), async (req, res) => {
  const r = await ownIntake(req, Number(req.params.id));
  const t = intakeSchema.parse({ ...req.body, campId: r.campId });
  await prisma.aidIntake.update({ where: { id: r.id }, data: { ...t, receivedAt: day(t.receivedAt), status: 'RECORDED' } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'intake.update', entity: 'camp', entityId: r.campId, data: { id: r.id, after: t } } });
  res.json({ ok: true });
});

intakeRouter.delete('/:id', allow('intake.write'), async (req, res) => {
  const r = await ownIntake(req, Number(req.params.id));
  await prisma.aidIntake.delete({ where: { id: r.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'intake.delete', entity: 'camp', entityId: r.campId, data: { ...r, quantity: Number(r.quantity), valueUsd: undefined } } });
  res.json({ ok: true });
});

intakeRouter.post('/:id/review', allow('oversight.review'), async (req, res) => {
  const { status, note } = reviewBody.parse(req.body);
  if (status === 'QUERIED' && !note) throw new HttpError(422, 'اكتب الاستفسار.');
  const r = await prisma.aidIntake.findUnique({ where: { id: Number(req.params.id) } });
  if (!r) throw notFound('السجل غير موجود.');
  await campsFor(req, r.campId);
  await prisma.aidIntake.update({ where: { id: r.id }, data: { status, reviewNote: note ?? null, reviewedById: req.user!.id, reviewedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: `intake.review.${status}`, entity: 'camp', entityId: r.campId, data: { id: r.id, note } } });
  if (status === 'QUERIED') void notify([r.byId, ...(await campStaff(r.campId, req.user!.id))], { campId: r.campId, kind: 'system', title: 'استفسار من الرقابة على مساعدة واردة', body: `${r.item} من ${r.source}: ${note}`, link: `/camps/${r.campId}/aid` });
  res.json({ ok: true });
});

intakeRouter.get('/export.xlsx', async (req, res) => {
  const f = filters.parse(req.query);
  const camps = await campsFor(req, f.camp);
  const rows = await prisma.aidIntake.findMany({ where: { campId: { in: camps } }, include: { camp: true }, orderBy: [{ receivedAt: 'asc' }, { id: 'asc' }] });
  const wb = newWorkbook();
  addSheet(wb, 'المساعدات الواردة', [
    { header: 'التاريخ', key: 'date', width: 12 }, { header: 'المخيم', key: 'camp', width: 18 }, { header: 'الجهة المانحة', key: 'source', width: 26 }, { header: 'النوع', key: 'type', width: 14 },
    { header: 'الصنف', key: 'item', width: 24 }, { header: 'الكمية', key: 'quantity', width: 10, numFmt: '#,##0.##' }, { header: 'الوحدة', key: 'unit', width: 10 }, { header: 'القيمة التقديرية $', key: 'value', width: 14, numFmt: '#,##0' },
    { header: 'ملاحظة', key: 'note', width: 30 }, { header: 'حالة التدقيق', key: 'status', width: 14 }, { header: 'ملاحظة الرقابة', key: 'reviewNote', width: 30 },
  ], rows.map((r) => ({ date: r.receivedAt.toISOString().slice(0, 10), camp: r.camp.name, source: r.source, type: AID_LABEL[r.aidType], item: r.item, quantity: Number(r.quantity), unit: r.unit, note: r.note ?? '', status: REVIEW_LABEL[r.status as ReviewStatus], reviewNote: r.reviewNote ?? '' })),
  'المساعدات الواردة إلى المخيمات');
  await sendWorkbook(res, wb, `المساعدات الواردة${f.camp && rows[0] ? ` - ${rows[0].camp.name}` : ''}.xlsx`);
});
