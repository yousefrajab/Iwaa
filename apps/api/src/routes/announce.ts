import { announceSchema, AID_LABEL, can, NEEDS, QUOTA_LABEL, type Criteria, type QuotaStage } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, scopedCampIds, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { eligibleIn, syncQuota } from '../services/aid.ts';
import { campMonitors } from '../services/geo.ts';
import { notify } from '../services/notify.ts';

/**
 * Announcing aid. When an aid arrives (e.g. from a donor), the platform or an organization announces it:
 * what it is, how much, the criteria, and how many each camp gets. Camp managers are told at once, prepare
 * their list of names by the criteria and submit it by the deadline; the publisher approves each camp's
 * list (or returns it with a note). When every camp is approved, delivery can start.
 */
export const announceRouter = Router();

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const COLORS = ['#0E9F75', '#1683D8', '#E8930C', '#6D4AE0', '#E0344F', '#0A93A6'];
const rulesText = (c: Criteria) => {
  const r: [string, 'BLOCK' | 'WARN'][] = [];
  if (c.verifiedOnly) r.push(['أسرة معتمدة من الرقابة', 'BLOCK']);
  if (c.needs.length) r.push([`فيها: ${c.needs.map((n) => NEEDS[n]).join(' أو ')}`, 'BLOCK']);
  if (c.minSize > 1) r.push([`عدد الأفراد ${c.minSize} فأكثر`, 'BLOCK']);
  if (c.minScore > 0) r.push([`مؤشر هشاشة ${c.minScore} فأكثر`, 'WARN']);
  if (c.sameAidDays) r.push([`لم تستلم نفس النوع خلال آخر ${c.sameAidDays} يومًا (من أي مؤسسة)`, 'BLOCK']);
  if (c.anyAidDays) r.push([`لم تستلم أي مساعدة خلال آخر ${c.anyAidDays} يومًا`, 'BLOCK']);
  return r.map(([text, kind]) => ({ text, kind }));
};

/** The publisher side: the platform, or an organization for its own projects. */
const publisherOf = (u: SessionUser, p: { orgId: number; createdById: number | null }) => u.role === 'PLATFORM_ADMIN' || (u.role === 'ORG_ADMIN' && u.orgId === p.orgId) || p.createdById === u.id;
async function project(id: number) {
  const p = await prisma.project.findUnique({ where: { id }, include: { org: true, donor: true, quotas: { include: { camp: { select: { name: true, orgId: true } } } } } });
  if (!p || !p.announced || p.initiative) throw notFound('هذا الإعلان غير موجود.');
  return p;
}
/** Everyone on a camp's side who must act: its manager(s) and its oversight member. */
const campTeam = async (campId: number) => [...(await prisma.user.findMany({ where: { active: true, OR: [{ campId, role: { in: ['CAMP_MANAGER', 'DATA_ADMIN'] } }, { role: 'SUPERVISOR', supervised: { some: { campId } } }] }, select: { id: true } })).map((u) => u.id), ...(await campMonitors(campId))];
const publishers = async (p: { orgId: number; createdById: number | null }) => (await prisma.user.findMany({ where: { active: true, OR: [{ role: 'PLATFORM_ADMIN' }, { role: 'ORG_ADMIN', orgId: p.orgId }, ...(p.createdById ? [{ id: p.createdById }] : [])] }, select: { id: true } })).map((u) => u.id);

/** How many families in each camp would qualify, and a fair split of the quantity between camps. */
announceRouter.post('/announce/preview', allow('projects.create'), async (req, res) => {
  const b = announceSchema.pick({ aidType: true, criteria: true, quantity: true }).extend({ campIds: z.array(z.number().int()).optional() }).parse(req.body);
  const scoped = await scopedCampIds(req.user!);
  const ids = b.campIds?.length ? b.campIds.filter((i) => scoped.includes(i)) : scoped;
  const camps = await prisma.camp.findMany({ where: { id: { in: ids } }, include: { org: { select: { name: true } } }, orderBy: { id: 'asc' } });
  const fake = { id: 0, aidType: b.aidType } as never;
  const rows = await Promise.all(camps.map(async (c) => ({ campId: c.id, camp: c.name, org: c.org.name, ...(await eligibleIn(fake, c.id, b.criteria)).funnel })));
  const total = rows.reduce((a, r) => a + r.eligible, 0) || 1;
  // Proportional to eligible families, never above what the camp has.
  let left = b.quantity;
  const split = rows.map((r) => { const q = Math.min(r.eligible, Math.floor((b.quantity * r.eligible) / total)); left -= q; return q; });
  for (let i = 0; left > 0 && i < rows.length * 3; i++) { const k = i % rows.length; if (split[k]! < rows[k]!.eligible) { split[k]!++; left--; } }
  res.json({ camps: rows.map((r, i) => ({ ...r, suggested: split[i]! })), eligible: rows.reduce((a, r) => a + r.eligible, 0), unplaced: Math.max(0, left) });
});

announceRouter.post('/announce', allow('projects.create'), async (req, res) => {
  const u = req.user!;
  const b = announceSchema.parse(req.body);
  const scoped = await scopedCampIds(u);
  const alloc = b.allocations.filter((a) => a.quota > 0);
  if (!alloc.length) throw new HttpError(422, 'وزّع كمية على مخيم واحد على الأقل.');
  if (alloc.some((a) => !scoped.includes(a.campId))) throw new HttpError(403, 'أحد المخيمات خارج نطاقك.');
  const sum = alloc.reduce((a, x) => a + x.quota, 0);
  if (sum > b.quantity) throw new HttpError(422, `مجموع حصص المخيمات (${sum.toLocaleString('en-US')}) أكبر من الكمية الواصلة (${b.quantity.toLocaleString('en-US')}).`);
  if (day(b.endsAt) < day(b.startsAt)) throw new HttpError(422, 'نهاية التوزيع قبل بدايته.');
  if (day(b.deadline) > day(b.endsAt)) throw new HttpError(422, 'موعد رفع الأسماء بعد نهاية التوزيع.');
  const orgId = u.role === 'ORG_ADMIN' ? u.orgId! : b.orgId ?? (await prisma.camp.findUnique({ where: { id: alloc[0]!.campId }, select: { orgId: true } }))!.orgId;
  const donor = (await prisma.donor.findFirst({ where: { name: b.donorName } })) ?? (await prisma.donor.create({ data: { name: b.donorName, kind: 'جهة مانحة', color: COLORS[Math.floor(Math.random() * COLORS.length)]!, funding: 0 } }));
  const p = await prisma.project.create({
    data: {
      name: b.name, orgId, donorId: donor.id, aidType: b.aidType, stage: b.publish ? 'NOMINATION' : 'DRAFT', target: b.quantity, unit: b.unit, budget: 0,
      startsAt: day(b.startsAt), endsAt: day(b.endsAt), rules: rulesText(b.criteria), criteria: b.criteria, announced: true, note: b.note, quantity: b.quantity, deadline: day(b.deadline), createdById: u.id, publishedAt: b.publish ? new Date() : null,
      quotas: { create: alloc.map((a) => ({ campId: a.campId, quota: a.quota, informedAt: b.publish ? new Date() : null })) },
    },
  });
  await prisma.auditLog.create({ data: { userId: u.id, action: b.publish ? 'announce.publish' : 'announce.draft', entity: 'project', entityId: p.id, data: { quantity: b.quantity, camps: alloc.length } } });
  if (b.publish) await tellCamps(p.id, u.id);
  res.status(201).json({ id: p.id, published: b.publish });
});

/** Tells each camp's team what arrived, its share, what to prepare and by when. */
async function tellCamps(projectId: number, byId: number) {
  const p = await project(projectId);
  const when = p.deadline ? p.deadline.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' }) : '';
  for (const q of p.quotas) {
    const team = (await campTeam(q.campId)).filter((id) => id !== byId);
    void notify(team, { campId: q.campId,
      kind: 'delivery', title: `مساعدة جديدة لمخيمك: ${p.name}`,
      body: `${AID_LABEL[p.aidType]} من ${p.donor.name} — حصة ${q.camp.name}: ${q.quota.toLocaleString('en-US')} ${p.unit}. جهّزوا أسماء الأسر المستحقة بحسب المعايير وارفعوها قبل ${when}.`,
      link: `/projects/${p.id}`,
    });
    await prisma.projectQuota.update({ where: { id: q.id }, data: { informedAt: new Date() } });
  }
}

announceRouter.post('/:id/publish', allow('projects.create'), async (req, res) => {
  const p = await project(Number(req.params.id));
  if (!publisherOf(req.user!, p)) throw new HttpError(403, 'النشر لمن أنشأ الإعلان فقط.');
  if (p.stage !== 'DRAFT') throw new HttpError(409, 'نُشر هذا الإعلان مسبقًا.');
  await prisma.project.update({ where: { id: p.id }, data: { stage: 'NOMINATION', publishedAt: new Date() } });
  await tellCamps(p.id, req.user!.id);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'announce.publish', entity: 'project', entityId: p.id } });
  res.json({ ok: true });
});

/** Reminds the camps that have not submitted yet. */
announceRouter.post('/:id/remind', allow('projects.create'), async (req, res) => {
  const p = await project(Number(req.params.id));
  if (!publisherOf(req.user!, p)) throw new HttpError(403, 'التذكير لناشر الإعلان فقط.');
  const late = p.quotas.filter((q) => ['PENDING', 'PREPARING', 'RETURNED'].includes(q.stage));
  for (const q of late) void notify((await campTeam(q.campId)).filter((id) => id !== req.user!.id), { campId: q.campId, kind: 'delivery', title: `تذكير: أسماء ${p.name}`, body: `لم يُرفع كشف ${q.camp.name} بعد${p.deadline ? ` — الموعد ${p.deadline.toLocaleDateString('ar-EG-u-nu-latn', { day: 'numeric', month: 'long' })}` : ''}.`, link: `/projects/${p.id}` });
  res.json({ reminded: late.length });
});

/** The camp's manager sends its prepared list of names to the publisher. */
announceRouter.post('/:id/camp/:campId/submit', allow('aid.manage'), async (req, res) => {
  const u = req.user!;
  const campId = Number(req.params.campId);
  const p = await project(Number(req.params.id));
  if (!(await scopedCampIds(u)).includes(campId)) throw new HttpError(403, 'هذا المخيم خارج نطاقك.');
  const q = p.quotas.find((x) => x.campId === campId);
  if (!q) throw notFound('المخيم ليس ضمن هذا الإعلان.');
  if (p.stage !== 'NOMINATION' && p.stage !== 'REVIEW') throw new HttpError(409, 'الإعلان ليس في مرحلة تجهيز الأسماء.');
  if (q.stage === 'SUBMITTED' || q.stage === 'APPROVED') throw new HttpError(409, q.stage === 'APPROVED' ? 'اعتُمد كشف المخيم.' : 'رُفع الكشف مسبقًا وبانتظار الاعتماد.');
  const n = await prisma.nomination.count({ where: { projectId: p.id, campId, status: { in: ['NOMINATED', 'APPROVED'] } } });
  if (!n) throw new HttpError(422, 'جهّز الأسماء أولًا (الترشيح التلقائي بالمعايير) ثم ارفعها.');
  await prisma.projectQuota.update({ where: { id: q.id }, data: { stage: 'SUBMITTED', submittedAt: new Date(), submittedBy: u.id, reviewNote: null } });
  await syncQuota(p.id, campId);
  await prisma.auditLog.create({ data: { userId: u.id, action: 'announce.submit', entity: 'project', entityId: p.id, data: { campId, names: n } } });
  void notify(await publishers(p), { campId: q.campId, kind: 'delivery', title: `رفع ${q.camp.name} كشف أسماء ${p.name}`, body: `${n.toLocaleString('en-US')} أسرة من حصة ${q.quota.toLocaleString('en-US')} — بانتظار اعتمادكم.`, link: `/projects/${p.id}` });
  res.json({ ok: true, names: n });
});

/** The publisher approves a camp's list (the families become entitled) or returns it with a note. */
announceRouter.post('/:id/camp/:campId/review', allow('projects.create'), async (req, res) => {
  const u = req.user!;
  const campId = Number(req.params.campId);
  const p = await project(Number(req.params.id));
  if (!publisherOf(u, p)) throw new HttpError(403, 'الاعتماد لناشر الإعلان فقط.');
  const { decision, note } = z.object({ decision: z.enum(['approve', 'return']), note: z.string().trim().max(400).optional() }).parse(req.body);
  const q = p.quotas.find((x) => x.campId === campId);
  if (!q) throw notFound('المخيم ليس ضمن هذا الإعلان.');
  if (q.stage !== 'SUBMITTED') throw new HttpError(409, 'لم يرفع المخيم كشفه بعد.');
  if (decision === 'return' && !note) throw new HttpError(422, 'اكتب ما المطلوب تعديله.');
  if (decision === 'approve') {
    await prisma.nomination.updateMany({ where: { projectId: p.id, campId, status: 'NOMINATED' }, data: { status: 'APPROVED', byId: u.id } });
    await prisma.projectQuota.update({ where: { id: q.id }, data: { stage: 'APPROVED', reviewedAt: new Date(), reviewedBy: u.id, reviewNote: note ?? null } });
  } else {
    await prisma.projectQuota.update({ where: { id: q.id }, data: { stage: 'RETURNED', reviewedAt: new Date(), reviewedBy: u.id, reviewNote: note } });
  }
  await syncQuota(p.id, campId);
  await prisma.auditLog.create({ data: { userId: u.id, action: `announce.${decision}`, entity: 'project', entityId: p.id, data: { campId, note } } });
  void notify(await campTeam(campId), { campId: campId, kind: 'delivery', title: decision === 'approve' ? `اعتُمد كشف ${q.camp.name}: ${p.name}` : `أُعيد كشف ${q.camp.name} للتعديل: ${p.name}`, body: decision === 'approve' ? 'الأسماء معتمدة وجاهزة للتوزيع عند بدء التسليم.' : `المطلوب: ${note}`, link: `/projects/${p.id}` });
  res.json({ ok: true });
});

/** The publisher changes a camp's share (e.g. after a camp reports it has fewer eligible families). */
announceRouter.put('/:id/camp/:campId/quota', allow('projects.create'), async (req, res) => {
  const p = await project(Number(req.params.id));
  if (!publisherOf(req.user!, p)) throw new HttpError(403, 'تعديل الحصص لناشر الإعلان فقط.');
  const { quota } = z.object({ quota: z.number().int().min(0).max(1_000_000) }).parse(req.body);
  const q = p.quotas.find((x) => x.campId === Number(req.params.campId));
  if (!q) throw notFound('المخيم ليس ضمن هذا الإعلان.');
  const others = p.quotas.filter((x) => x.id !== q.id).reduce((a, x) => a + x.quota, 0);
  if (p.quantity && others + quota > p.quantity) throw new HttpError(422, `المجموع يتجاوز الكمية الواصلة (${p.quantity.toLocaleString('en-US')}).`);
  await prisma.projectQuota.update({ where: { id: q.id }, data: { quota } });
  void notify(await campTeam(q.campId), { campId: q.campId, kind: 'delivery', title: `تعديل حصة ${q.camp.name}: ${p.name}`, body: `الحصة الجديدة ${quota.toLocaleString('en-US')} ${p.unit} (كانت ${q.quota.toLocaleString('en-US')}).`, link: `/projects/${p.id}` });
  res.json({ ok: true });
});

/** The announcement page's data: the message, and each camp's progress. */
announceRouter.get('/:id/announcement', async (req, res) => {
  const u = req.user!;
  const p = await project(Number(req.params.id));
  const scoped = await scopedCampIds(u);
  const publisher = publisherOf(u, p);
  const mine = p.quotas.filter((q) => scoped.includes(q.campId));
  if (!mine.length && !publisher) throw new HttpError(403, 'هذا الإعلان خارج نطاقك.');
  const rows = (publisher ? p.quotas : mine);
  const names = await prisma.nomination.groupBy({ by: ['campId', 'status'], where: { projectId: p.id, campId: { in: rows.map((q) => q.campId) } }, _count: true });
  res.json({
    project: { id: p.id, name: p.name, donor: p.donor.name, org: p.org.name, aidType: p.aidType, unit: p.unit, quantity: p.quantity, note: p.note, deadline: p.deadline, publishedAt: p.publishedAt, stage: p.stage, rules: p.rules },
    publisher, canManage: can(u.role, 'aid.manage'),
    camps: rows.map((q) => {
      const c = (s: string) => names.filter((n) => n.campId === q.campId && n.status === s).reduce((a, n) => a + n._count, 0);
      return { campId: q.campId, camp: q.camp.name, quota: q.quota, stage: q.stage as QuotaStage, label: QUOTA_LABEL[q.stage as QuotaStage], submittedAt: q.submittedAt, reviewNote: q.reviewNote, nominated: c('NOMINATED'), approved: c('APPROVED') + c('DELIVERED'), mine: scoped.includes(q.campId) };
    }),
  });
});
