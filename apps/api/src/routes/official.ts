import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { addSheet, newWorkbook, sendWorkbook } from '../services/excel.ts';
import { activitiesSnapshot, newKey, nextCode, periodSnapshot, projectSnapshot, scopedProjects } from '../services/official.ts';

/** Official reports: numbered, frozen at the moment of issue, printable with signatures, and verifiable online by their code. */
export const officialRouter = Router();
officialRouter.use(allow('reports.issue'));

const date = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional();
const body = z.object({
  kind: z.enum(['PROJECT', 'PERIOD']), projectId: z.number().int().optional(), campId: z.number().int().optional(),
  from: date, to: date, aid: z.string().max(10).optional(), title: z.string().trim().min(4, 'اكتب عنوان التقرير').max(200).optional(), notes: z.string().trim().max(1500).optional(),
  /** Add the camps' documented activities (with photo references) for the report's period. */
  includeActivities: z.boolean().optional(),
});
const overlaps = (ids: unknown, scope: number[]) => Array.isArray(ids) && ids.some((i) => scope.includes(Number(i)));

officialRouter.get('/projects', async (req, res) => res.json(await scopedProjects(await scopedCampIds(req.user!))));

officialRouter.post('/', async (req, res) => {
  const b = body.parse(req.body);
  const scoped = await scopedCampIds(req.user!);
  if (b.campId && !scoped.includes(b.campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const camps = b.campId ? [b.campId] : scoped;
  let snapshot: Awaited<ReturnType<typeof projectSnapshot>> | Awaited<ReturnType<typeof periodSnapshot>>;
  let title = b.title;
  if (b.kind === 'PROJECT') {
    if (!b.projectId) throw new HttpError(422, 'اختر المشروع.');
    snapshot = await projectSnapshot(b.projectId, camps);
    title ??= `تقرير تسليم: ${snapshot.project.name}`;
  } else {
    snapshot = await periodSnapshot(camps, b.from, b.to, b.aid);
    if (!snapshot.totals.projects) throw new HttpError(422, 'لا مشاريع ضمن هذه الفترة والنطاق.');
    title ??= `تقرير المساعدات${b.from || b.to ? ` — ${b.from ?? '…'} إلى ${b.to ?? '…'}` : ''}`;
  }
  // Activities in the report's period: a project's delivery window, or the chosen dates.
  if (b.includeActivities !== false) {
    const s = snapshot as Record<string, unknown> & { kind: string; firstDeliveryAt?: unknown; lastDeliveryAt?: unknown };
    const iso = (v: unknown) => (v ? new Date(v as string).toISOString().slice(0, 10) : null);
    const acts = b.kind === 'PROJECT' ? (s.firstDeliveryAt ? await activitiesSnapshot(camps, iso(s.firstDeliveryAt), iso(s.lastDeliveryAt)) : null) : await activitiesSnapshot(camps, b.from, b.to);
    if (acts && acts.total > 0) (snapshot as Record<string, unknown>).activities = acts;
  }
  let created;
  for (let i = 0; i < 3 && !created; i++) {
    try { created = await prisma.issuedReport.create({ data: { code: await nextCode(), verifyKey: newKey(), kind: b.kind, title, projectId: b.projectId ?? null, campIds: camps, notes: b.notes ?? null, snapshot: snapshot as never, issuedById: req.user!.id } }); }
    catch (e) { if (i === 2) throw e; }
  }
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'report.issue', entity: 'report', entityId: created!.id, data: { code: created!.code, kind: b.kind } } });
  res.status(201).json({ id: created!.id, code: created!.code });
});

officialRouter.get('/', async (req, res) => {
  const scoped = await scopedCampIds(req.user!);
  const rows = await prisma.issuedReport.findMany({ orderBy: { id: 'desc' }, take: 200, select: { id: true, code: true, kind: true, title: true, issuedAt: true, revokedAt: true, campIds: true, issuedById: true } });
  const mine = req.user!.role === 'PLATFORM_ADMIN' ? rows : rows.filter((r) => overlaps(r.campIds, scoped));
  const users = await prisma.user.findMany({ where: { id: { in: [...new Set(mine.map((r) => r.issuedById))] } }, select: { id: true, name: true } });
  res.json({ reports: mine.map((r) => ({ id: r.id, code: r.code, kind: r.kind, title: r.title, issuedAt: r.issuedAt, revoked: !!r.revokedAt, by: users.find((u) => u.id === r.issuedById)?.name ?? '—' })) });
});

async function load(req: { params: { id?: string }; user?: { id: number; role: string } }, scoped: number[]) {
  const r = await prisma.issuedReport.findUnique({ where: { id: Number(req.params.id) } });
  if (!r) throw notFound('التقرير غير موجود.');
  if (req.user!.role !== 'PLATFORM_ADMIN' && !overlaps(r.campIds, scoped)) throw new HttpError(403, 'هذا التقرير خارج نطاقك.');
  return r;
}

officialRouter.get('/:id', async (req, res) => {
  const r = await load(req, await scopedCampIds(req.user!));
  const by = await prisma.user.findUnique({ where: { id: r.issuedById }, select: { name: true, role: true } });
  res.json({ id: r.id, code: r.code, verifyKey: r.verifyKey, kind: r.kind, title: r.title, notes: r.notes, issuedAt: r.issuedAt, revoked: !!r.revokedAt, by, snapshot: r.snapshot });
});

officialRouter.post('/:id/revoke', async (req, res) => {
  const r = await load(req, await scopedCampIds(req.user!));
  if (r.issuedById !== req.user!.id && req.user!.role !== 'PLATFORM_ADMIN') throw new HttpError(403, 'يلغي التقرير من أصدره أو الأدمن.');
  await prisma.issuedReport.update({ where: { id: r.id }, data: { revokedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'report.revoke', entity: 'report', entityId: r.id, data: { code: r.code } } });
  res.json({ ok: true });
});

officialRouter.get('/:id/export', async (req, res) => {
  const r = await load(req, await scopedCampIds(req.user!));
  const s = r.snapshot as Record<string, any>;
  const wb = newWorkbook();
  if (s.kind === 'PROJECT') {
    addSheet(wb, 'الملخص', [{ header: 'البند', key: 'k', width: 30 }, { header: 'القيمة', key: 'v', width: 30 }], [
      { k: 'رقم التقرير', v: r.code }, { k: 'المشروع', v: s.project.name }, { k: 'الجهة المانحة', v: s.project.donor }, { k: 'نوع المساعدة', v: s.project.aid },
      { k: 'الحصة', v: s.totals.quota }, { k: 'المسلَّم', v: s.totals.delivered }, { k: 'نسبة الإنجاز %', v: s.totals.pct }, { k: 'أسر استفادت', v: s.beneficiaries.families }, { k: 'أفراد', v: s.beneficiaries.persons },
      { k: 'أسر تعيلها نساء', v: s.beneficiaries.femaleHeaded }, { k: 'أسر فيها ذوو إعاقة', v: s.beneficiaries.disabled }, { k: 'أسر فيها أيتام', v: s.beneficiaries.orphans }, { k: 'أسر فيها حوامل', v: s.beneficiaries.pregnant },
    ], r.title);
    addSheet(wb, 'حسب المخيم', [{ header: 'المخيم', key: 'name', width: 26 }, { header: 'الحصة', key: 'quota', width: 10 }, { header: 'المسلَّم', key: 'delivered', width: 10 }, { header: 'أسر', key: 'families', width: 10 }, { header: 'الإنجاز %', key: 'pct', width: 10 }], s.camps);
    if (s.activities?.items?.length) addSheet(wb, 'الأنشطة', [{ header: 'التاريخ', key: 'heldOn', width: 14 }, { header: 'المخيم', key: 'camp', width: 22 }, { header: 'النوع', key: 'kind', width: 16 }, { header: 'النشاط', key: 'title', width: 40 }, { header: 'المشاركون', key: 'participants', width: 12 }, { header: 'الصور', key: 'photoCount', width: 10 }], s.activities.items);
    addSheet(wb, 'الجدول الزمني', [{ header: 'بداية الأسبوع', key: 'weekStart', width: 16 }, { header: 'عدد التسليمات', key: 'count', width: 14 }], s.timeline.map((t: any) => ({ weekStart: String(t.weekStart).slice(0, 10), count: t.count })));
  } else {
    if (s.activities?.items?.length) addSheet(wb, 'الأنشطة', [{ header: 'التاريخ', key: 'heldOn', width: 14 }, { header: 'المخيم', key: 'camp', width: 22 }, { header: 'النوع', key: 'kind', width: 16 }, { header: 'النشاط', key: 'title', width: 40 }, { header: 'المشاركون', key: 'participants', width: 12 }, { header: 'الصور', key: 'photoCount', width: 10 }], s.activities.items);
    addSheet(wb, 'المشاريع', [{ header: 'المشروع', key: 'name', width: 34 }, { header: 'الجهة المانحة', key: 'donor', width: 22 }, { header: 'النوع', key: 'aid', width: 14 }, { header: 'الحصة', key: 'quota', width: 10 }, { header: 'المسلَّم', key: 'delivered', width: 10 }, { header: 'الإنجاز %', key: 'pct', width: 10 }], s.projects, r.title);
    addSheet(wb, 'حسب الجهة المانحة', [{ header: 'الجهة', key: 'name', width: 28 }, { header: 'المشاريع', key: 'projects', width: 10 }, { header: 'الحصص', key: 'quota', width: 10 }, { header: 'المسلَّم', key: 'delivered', width: 10 }], s.byDonor);
  }
  await sendWorkbook(res, wb, `${r.code}.xlsx`);
});
