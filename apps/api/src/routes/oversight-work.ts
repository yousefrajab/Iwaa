import { can, COMPLAINT_LABEL, complaintSchema, reportSchema, ROLE_LABEL, type ComplaintStatus } from '@iwaa/shared';
import { Router, type Request } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Prisma } from '../generated/prisma/client.ts';
import { scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { campMonitors } from '../services/geo.ts';
import { campStatsFor } from '../services/oversight.ts';
import { notify } from '../services/notify.ts';

/**
 * Oversight's two working tools:
 *  - complaints: a camp manager raises one to oversight; the camp's oversight member (and higher
 *    oversight) follows it up in a thread, may escalate it, and closes it with a written outcome;
 *  - reports: camp oversight members write periodic and field-visit reports, freeze the camp's figures
 *    into them on submission, and higher oversight reviews them. Every report prints.
 */
export const complaintsRouter = Router();
export const oversightReportsRouter = Router();

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const names = async (ids: number[]) => new Map((await prisma.user.findMany({ where: { id: { in: [...new Set(ids)] } }, select: { id: true, name: true, role: true } })).map((u) => [u.id, u]));
const guard = (ok: boolean) => { if (!ok) throw new HttpError(403, 'لا تملك صلاحية تنفيذ هذا الإجراء.'); };
const handler = (u: SessionUser) => can(u.role, 'complaints.handle');

// ───────────── Complaints ─────────────

/** The complaints a user may see: a camp manager or camp oversight member, their camp's; higher oversight, its scope. */
async function complaintScope(u: SessionUser): Promise<Prisma.ComplaintWhereInput> {
  guard(can(u.role, 'complaints.file') || handler(u));
  if (u.role === 'CAMP_MANAGER' || u.role === 'CAMP_MONITOR') return { campId: u.campId ?? -1 };
  return { campId: { in: await scopedCampIds(u) } };
}
async function openComplaint(req: Request, id: number) {
  const c = await prisma.complaint.findFirst({ where: { AND: [{ id }, await complaintScope(req.user!)] }, include: { camp: { select: { name: true } } } });
  if (!c) throw notFound('هذه الشكوى غير موجودة أو خارج نطاقك.');
  return c;
}
/** The camp side of a complaint (its manager(s) and whoever filed it). */
const campSide = async (campId: number, byId: number) => [...new Set([byId, ...(await prisma.user.findMany({ where: { active: true, role: 'CAMP_MANAGER', campId }, select: { id: true } })).map((u) => u.id)])];

complaintsRouter.get('/', async (req, res) => {
  const f = z.object({ status: z.enum(['OPEN', 'IN_REVIEW', 'RESOLVED', 'REJECTED']).optional(), camp: z.coerce.number().int().optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const scope = await complaintScope(req.user!);
  const where: Prisma.ComplaintWhereInput = { AND: [scope, ...(f.status ? [{ status: f.status }] : []), ...(f.camp ? [{ campId: f.camp }] : [])] };
  const take = 30;
  const [total, rows, counts] = await Promise.all([
    prisma.complaint.count({ where }),
    prisma.complaint.findMany({ where, include: { camp: { select: { name: true } }, _count: { select: { replies: true } } }, orderBy: [{ status: 'asc' }, { priority: 'desc' }, { updatedAt: 'desc' }], skip: (f.page - 1) * take, take }),
    prisma.complaint.groupBy({ by: ['status'], where: scope, _count: true }),
  ]);
  const who = await names(rows.map((r) => r.byId));
  res.json({
    total, pages: Math.max(1, Math.ceil(total / take)), page: f.page,
    counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    canFile: can(req.user!.role, 'complaints.file'), canHandle: handler(req.user!),
    rows: rows.map((r) => ({ id: r.id, subject: r.subject, category: r.category, priority: r.priority, status: r.status, escalated: r.escalated, camp: r.camp.name, campId: r.campId, by: who.get(r.byId)?.name ?? '—', replies: r._count.replies, createdAt: r.createdAt, updatedAt: r.updatedAt })),
  });
});

complaintsRouter.post('/', async (req, res) => {
  const u = req.user!;
  guard(can(u.role, 'complaints.file'));
  if (!u.campId) throw new HttpError(422, 'حسابك غير مرتبط بمخيم.');
  const b = complaintSchema.parse(req.body);
  const c = await prisma.complaint.create({ data: { ...b, campId: u.campId, byId: u.id } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'complaint.create', entity: 'complaint', entityId: c.id, data: { subject: b.subject } } });
  const camp = await prisma.camp.findUnique({ where: { id: u.campId }, select: { name: true } });
  void notify(await campMonitors(u.campId), { campId: u.campId, kind: 'system', title: `${b.priority === 'URGENT' ? '⚠️ شكوى عاجلة' : 'شكوى جديدة'} من ${camp?.name ?? 'مخيم'}`, body: `${b.subject} — ${u.name}`, link: `/complaints/${c.id}` });
  res.status(201).json({ id: c.id });
});

complaintsRouter.get('/:id', async (req, res) => {
  const c = await openComplaint(req, Number(req.params.id));
  const replies = await prisma.complaintReply.findMany({ where: { complaintId: c.id }, orderBy: { id: 'asc' } });
  const who = await names([c.byId, ...(c.closedById ? [c.closedById] : []), ...replies.map((r) => r.byId)]);
  const person = (id: number) => { const p = who.get(id); return { id, name: p?.name ?? '—', role: p ? ROLE_LABEL[p.role] : '' }; };
  res.json({
    complaint: { ...c, camp: c.camp.name, by: person(c.byId), closedBy: c.closedById ? person(c.closedById) : null, statusLabel: COMPLAINT_LABEL[c.status as ComplaintStatus] },
    replies: replies.map((r) => ({ id: r.id, body: r.body, at: r.createdAt, by: person(r.byId), mine: r.byId === req.user!.id })),
    canHandle: handler(req.user!), canEscalate: req.user!.role === 'CAMP_MONITOR' && !c.escalated,
  });
});

complaintsRouter.post('/:id/replies', async (req, res) => {
  const u = req.user!;
  const c = await openComplaint(req, Number(req.params.id));
  if (['RESOLVED', 'REJECTED'].includes(c.status)) throw new HttpError(409, 'أُغلقت هذه الشكوى.');
  const { body } = z.object({ body: z.string().trim().min(1, 'اكتب الرد').max(5000) }).parse(req.body);
  await prisma.complaintReply.create({ data: { complaintId: c.id, byId: u.id, body } });
  if (handler(u) && c.status === 'OPEN') await prisma.complaint.update({ where: { id: c.id }, data: { status: 'IN_REVIEW' } });
  else await prisma.complaint.update({ where: { id: c.id }, data: { updatedAt: new Date() } });
  const to = handler(u) ? await campSide(c.campId, c.byId) : await campMonitors(c.campId, { higherOnly: false });
  void notify(to.filter((id) => id !== u.id), { campId: c.campId, kind: 'system', title: `رد على الشكوى: ${c.subject}`, body: `${u.name}: ${body.slice(0, 120)}`, link: `/complaints/${c.id}` });
  res.status(201).json({ ok: true });
});

complaintsRouter.post('/:id/status', async (req, res) => {
  const u = req.user!;
  guard(handler(u));
  const c = await openComplaint(req, Number(req.params.id));
  const { status, resolution } = z.object({ status: z.enum(['IN_REVIEW', 'RESOLVED', 'REJECTED', 'OPEN']), resolution: z.string().trim().max(5000).optional() }).parse(req.body);
  const closing = status === 'RESOLVED' || status === 'REJECTED';
  if (closing && !resolution) throw new HttpError(422, status === 'RESOLVED' ? 'اكتب كيف عولجت الشكوى.' : 'اكتب سبب رفض الشكوى.');
  await prisma.complaint.update({ where: { id: c.id }, data: { status, ...(closing ? { resolution, closedById: u.id, closedAt: new Date() } : { resolution: null, closedById: null, closedAt: null }) } });
  await prisma.auditLog.create({ data: { userId: u.id, action: `complaint.${status}`, entity: 'complaint', entityId: c.id, data: resolution ? { resolution } : undefined } });
  void notify(await campSide(c.campId, c.byId), { campId: c.campId, kind: 'system', title: `الشكوى «${c.subject}»: ${COMPLAINT_LABEL[status]}`, body: resolution ?? `حدّثت الرقابة حالة الشكوى (${u.name}).`, link: `/complaints/${c.id}` });
  res.json({ ok: true });
});

complaintsRouter.post('/:id/escalate', async (req, res) => {
  const u = req.user!;
  guard(u.role === 'CAMP_MONITOR');
  const c = await openComplaint(req, Number(req.params.id));
  const { note } = z.object({ note: z.string().trim().max(2000).optional() }).parse(req.body);
  await prisma.complaint.update({ where: { id: c.id }, data: { escalated: true, status: c.status === 'OPEN' ? 'IN_REVIEW' : c.status } });
  if (note) await prisma.complaintReply.create({ data: { complaintId: c.id, byId: u.id, body: `رُفعت الشكوى إلى الرقابة العليا: ${note}` } });
  void notify(await campMonitors(c.campId, { higherOnly: true }), { campId: c.campId, kind: 'system', title: `شكوى مرفوعة إليكم من ${c.camp.name}`, body: `${c.subject}${note ? ` — ${note}` : ''}`, link: `/complaints/${c.id}` });
  res.json({ ok: true });
});

// ───────────── Oversight reports ─────────────

async function reportScope(u: SessionUser): Promise<Prisma.OversightReportWhereInput> {
  guard(can(u.role, 'reports.write') || can(u.role, 'reports.review'));
  // Authors see their own; reviewers see everything submitted in their scope, plus their own drafts.
  // A camp manager sees the reports they wrote; the camp's oversight member also sees the manager's submitted ones.
  if (u.role === 'CAMP_MANAGER') return { authorId: u.id };
  if (u.role === 'CAMP_MONITOR') return { OR: [{ authorId: u.id }, { campId: u.campId ?? -1, status: { not: 'DRAFT' } }] };
  const camps = await scopedCampIds(u);
  return { OR: [{ authorId: u.id }, { status: { not: 'DRAFT' }, OR: [{ campId: { in: camps } }, { campId: null }] }] };
}
async function openReport(req: Request, id: number) {
  const r = await prisma.oversightReport.findFirst({ where: { AND: [{ id }, await reportScope(req.user!)] }, include: { camp: { select: { name: true } } } });
  if (!r) throw notFound('هذا التقرير غير موجود أو خارج نطاقك.');
  return r;
}
const reportView = async (r: Awaited<ReturnType<typeof openReport>>, me: number) => {
  const who = await names([r.authorId, ...(r.reviewedById ? [r.reviewedById] : [])]);
  return {
    ...r, periodFrom: r.periodFrom.toISOString().slice(0, 10), periodTo: r.periodTo.toISOString().slice(0, 10), camp: r.camp?.name ?? null,
    author: { name: who.get(r.authorId)?.name ?? '—', role: who.get(r.authorId) ? ROLE_LABEL[who.get(r.authorId)!.role] : '' }, reviewedBy: r.reviewedById ? who.get(r.reviewedById)?.name ?? null : null, mine: r.authorId === me,
  };
};

oversightReportsRouter.get('/', async (req, res) => {
  const f = z.object({ status: z.enum(['DRAFT', 'SUBMITTED', 'REVIEWED']).optional(), camp: z.coerce.number().int().optional(), page: z.coerce.number().int().min(1).default(1) }).parse(req.query);
  const scope = await reportScope(req.user!);
  const where: Prisma.OversightReportWhereInput = { AND: [scope, ...(f.status ? [{ status: f.status }] : []), ...(f.camp ? [{ campId: f.camp }] : [])] };
  const take = 30;
  const [total, rows, counts] = await Promise.all([
    prisma.oversightReport.count({ where }),
    prisma.oversightReport.findMany({ where, include: { camp: { select: { name: true } } }, orderBy: [{ updatedAt: 'desc' }], skip: (f.page - 1) * take, take }),
    prisma.oversightReport.groupBy({ by: ['status'], where: scope, _count: true }),
  ]);
  const who = await names(rows.map((r) => r.authorId));
  res.json({
    total, pages: Math.max(1, Math.ceil(total / take)), page: f.page, counts: Object.fromEntries(counts.map((c) => [c.status, c._count])),
    canWrite: can(req.user!.role, 'reports.write'), canReview: can(req.user!.role, 'reports.review'),
    rows: rows.map((r) => ({ id: r.id, title: r.title, kind: r.kind, status: r.status, camp: r.camp?.name ?? 'كل المخيمات', periodFrom: r.periodFrom.toISOString().slice(0, 10), periodTo: r.periodTo.toISOString().slice(0, 10), author: who.get(r.authorId)?.name ?? '—', mine: r.authorId === req.user!.id, submittedAt: r.submittedAt, updatedAt: r.updatedAt })),
  });
});

oversightReportsRouter.get('/:id', async (req, res) => {
  const r = await openReport(req, Number(req.params.id));
  res.json({ report: await reportView(r, req.user!.id), canReview: can(req.user!.role, 'reports.review') && r.status === 'SUBMITTED' && r.authorId !== req.user!.id });
});

async function shapeReport(u: SessionUser, raw: unknown) {
  const b = reportSchema.parse(raw);
  if (b.periodTo < b.periodFrom) throw new HttpError(422, 'نهاية الفترة قبل بدايتها.');
  // A camp oversight member or camp manager reports on their own camp only.
  const campId = u.role === 'CAMP_MONITOR' || u.role === 'CAMP_MANAGER' ? u.campId : b.campId;
  if (campId && !(await scopedCampIds(u)).includes(campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  return { ...b, campId: campId ?? null, periodFrom: day(b.periodFrom), periodTo: day(b.periodTo) };
}

oversightReportsRouter.post('/', async (req, res) => {
  const u = req.user!;
  guard(can(u.role, 'reports.write'));
  const { includeStats, ...data } = await shapeReport(u, req.body);
  const r = await prisma.oversightReport.create({ data: { ...data, authorId: u.id, stats: includeStats ? {} : undefined } });
  res.status(201).json({ id: r.id });
});

oversightReportsRouter.put('/:id', async (req, res) => {
  const u = req.user!;
  const r = await openReport(req, Number(req.params.id));
  if (r.authorId !== u.id) throw new HttpError(403, 'يعدّل التقرير كاتبه فقط.');
  if (r.status !== 'DRAFT') throw new HttpError(409, 'رُفع التقرير؛ لا يمكن تعديله.');
  const { includeStats, ...data } = await shapeReport(u, req.body);
  await prisma.oversightReport.update({ where: { id: r.id }, data: { ...data, stats: includeStats ? {} : (null as never) } });
  res.json({ ok: true });
});

oversightReportsRouter.delete('/:id', async (req, res) => {
  const r = await openReport(req, Number(req.params.id));
  if (r.authorId !== req.user!.id || r.status !== 'DRAFT') throw new HttpError(409, 'تُحذف المسودات فقط، ومن كاتبها.');
  await prisma.oversightReport.delete({ where: { id: r.id } });
  res.json({ ok: true });
});

oversightReportsRouter.post('/:id/submit', async (req, res) => {
  const u = req.user!;
  const r = await openReport(req, Number(req.params.id));
  if (r.authorId !== u.id) throw new HttpError(403, 'يرفع التقرير كاتبه فقط.');
  if (r.status !== 'DRAFT') throw new HttpError(409, 'رُفع هذا التقرير مسبقًا.');
  const stats = r.stats !== null && r.campId ? await campStatsFor(r.campId, r.periodFrom, r.periodTo) : null;
  await prisma.oversightReport.update({ where: { id: r.id }, data: { status: 'SUBMITTED', submittedAt: new Date(), stats: stats ?? (null as never) } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'report.submit', entity: 'report', entityId: r.id } });
  const to = r.campId ? await campMonitors(r.campId, { higherOnly: true }) : (await prisma.user.findMany({ where: { active: true, role: 'MONITOR' }, select: { id: true } })).map((x) => x.id);
  void notify(to.filter((id) => id !== u.id), { campId: r.campId, kind: 'system', title: `تقرير رقابي جديد: ${r.title}`, body: `${r.kind}${r.camp ? ` · ${r.camp.name}` : ''} — ${u.name}`, link: `/oversight/reports/${r.id}` });
  res.json({ ok: true });
});

oversightReportsRouter.post('/:id/review', async (req, res) => {
  const u = req.user!;
  guard(can(u.role, 'reports.review'));
  const r = await openReport(req, Number(req.params.id));
  if (r.status !== 'SUBMITTED') throw new HttpError(409, 'التقرير ليس بانتظار المراجعة.');
  const { note } = z.object({ note: z.string().trim().max(5000).optional() }).parse(req.body);
  await prisma.oversightReport.update({ where: { id: r.id }, data: { status: 'REVIEWED', reviewNote: note || null, reviewedById: u.id, reviewedAt: new Date() } });
  void notify([r.authorId], { campId: r.campId, kind: 'system', title: `اطّلعت الرقابة العليا على تقريرك`, body: `${r.title}${note ? ` — ${note.slice(0, 120)}` : ''}`, link: `/oversight/reports/${r.id}` });
  res.json({ ok: true });
});
