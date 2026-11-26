import { ACTIVITY_KINDS, activitySchema, can } from '@iwaa/shared';
import express, { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, campScope, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { readActivityPhoto, removeActivityPhoto, saveActivityPhoto, sniff } from '../lib/photos.ts';

/**
 * Camp activities: documentation only (notes, participants, photos). Everyone in scope reads them; the camp's own
 * staff record them. Photos are stored on disk and served only through this checked router (never a public URL).
 */
export const activitiesRouter = Router();
activitiesRouter.use(allow('activities.view'));
const raw = express.raw({ type: () => true, limit: '2mb' });
const MAX_PHOTOS = 20;

async function inScope(user: SessionUser, activityId: number) {
  const a = await prisma.activity.findFirst({ where: { id: activityId, deletedAt: null, camp: campScope(user) }, include: { camp: { select: { id: true, name: true } }, createdBy: { select: { id: true, name: true } } } });
  if (!a) throw notFound('هذا النشاط غير موجود أو خارج نطاق صلاحياتك.');
  return a;
}
/** Who may change an activity: the platform admin, the camp's manager, or whoever recorded it. */
const mayEdit = (u: SessionUser, a: { createdById: number; campId: number }) => can(u.role, 'activities.write') && (u.role === 'PLATFORM_ADMIN' || u.role === 'CAMP_MANAGER' || a.createdById === u.id);

activitiesRouter.get('/', async (req, res) => {
  const q = z.object({ camp: z.coerce.number().int().optional(), kind: z.string().optional(), month: z.string().regex(/^\d{4}-\d{2}$/).optional() }).parse(req.query);
  const where = { deletedAt: null, camp: campScope(req.user!), ...(q.camp ? { campId: q.camp } : {}), ...(q.kind ? { kind: q.kind } : {}) };
  const range = q.month ? { heldOn: { gte: new Date(`${q.month}-01T00:00:00Z`), lt: new Date(new Date(`${q.month}-01T00:00:00Z`).setUTCMonth(Number(q.month.slice(5)))) } } : {};
  const now = new Date(), monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
  const [rows, month, camps] = await Promise.all([
    prisma.activity.findMany({ where: { ...where, ...range }, include: { camp: { select: { name: true } }, createdBy: { select: { id: true, name: true } }, photos: { orderBy: { id: 'asc' }, select: { id: true } } }, orderBy: [{ heldOn: 'desc' }, { id: 'desc' }], take: 300 }),
    prisma.activity.findMany({ where: { deletedAt: null, camp: campScope(req.user!), heldOn: { gte: monthStart } }, select: { participants: true, _count: { select: { photos: true } } } }),
    prisma.camp.findMany({ where: campScope(req.user!), select: { id: true, name: true }, orderBy: { name: 'asc' } }),
  ]);
  res.json({
    activities: rows.map((a) => ({ id: a.id, campId: a.campId, camp: a.camp.name, kind: a.kind, title: a.title, heldOn: a.heldOn.toISOString().slice(0, 10), participants: a.participants, notes: a.notes, photos: a.photos.length, cover: a.photos[0]?.id ?? null, by: a.createdBy.name, canEdit: mayEdit(req.user!, a) })),
    stats: { thisMonth: month.length, participants: month.reduce((n, a) => n + (a.participants ?? 0), 0), photos: month.reduce((n, a) => n + a._count.photos, 0) },
    camps, kinds: ACTIVITY_KINDS, canWrite: can(req.user!.role, 'activities.write'),
  });
});

activitiesRouter.post('/', allow('activities.write'), async (req, res) => {
  const b = activitySchema.parse(req.body);
  const camp = await prisma.camp.findFirst({ where: { AND: [campScope(req.user!), { id: b.campId }] }, select: { id: true } });
  if (!camp) throw new HttpError(403, 'هذا المخيم خارج نطاق صلاحياتك.');
  const a = await prisma.activity.create({ data: { campId: b.campId, kind: b.kind, title: b.title, heldOn: b.heldOn, participants: b.participants, notes: b.notes, createdById: req.user!.id } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'activity.create', entity: 'activity', entityId: a.id, data: { title: a.title, kind: a.kind } } });
  res.status(201).json({ id: a.id });
});

// Photos first: '/photos/:id' must not be read as an activity id.
activitiesRouter.get('/photos/:id', async (req, res) => {
  const p = await prisma.activityPhoto.findFirst({ where: { id: Number(req.params.id), activity: { deletedAt: null, camp: campScope(req.user!) } }, select: { id: true } });
  const data = p ? await readActivityPhoto(p.id) : null;
  const type = data && sniff(data);
  if (!data || !type) throw notFound('لا توجد صورة.');
  res.set({ 'Content-Type': type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(data);
});
activitiesRouter.delete('/photos/:id', allow('activities.write'), async (req, res) => {
  const p = await prisma.activityPhoto.findFirst({ where: { id: Number(req.params.id), activity: { deletedAt: null, camp: campScope(req.user!) } }, include: { activity: true } });
  if (!p) throw notFound('الصورة غير موجودة.');
  if (!mayEdit(req.user!, p.activity)) throw new HttpError(403, 'لا يمكنك حذف صور هذا النشاط.');
  await prisma.activityPhoto.delete({ where: { id: p.id } });
  await removeActivityPhoto(p.id);
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'activity.photo.delete', entity: 'activity', entityId: p.activityId } });
  res.json({ ok: true });
});

activitiesRouter.get('/:id', async (req, res) => {
  const a = await inScope(req.user!, Number(req.params.id));
  const photos = await prisma.activityPhoto.findMany({ where: { activityId: a.id }, orderBy: { id: 'asc' }, select: { id: true, caption: true } });
  res.json({ activity: { id: a.id, campId: a.campId, camp: a.camp.name, kind: a.kind, title: a.title, heldOn: a.heldOn.toISOString().slice(0, 10), participants: a.participants, notes: a.notes, by: a.createdBy.name, createdAt: a.createdAt, canEdit: mayEdit(req.user!, a) }, photos, kinds: ACTIVITY_KINDS });
});

activitiesRouter.patch('/:id', allow('activities.write'), async (req, res) => {
  const a = await inScope(req.user!, Number(req.params.id));
  if (!mayEdit(req.user!, a)) throw new HttpError(403, 'لا يمكنك تعديل هذا النشاط.');
  const b = activitySchema.omit({ campId: true }).partial().parse(req.body);
  await prisma.activity.update({ where: { id: a.id }, data: b });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'activity.update', entity: 'activity', entityId: a.id } });
  res.json({ ok: true });
});

/** Removed from view, not erased (the audit trail and the photos stay). */
activitiesRouter.delete('/:id', allow('activities.write'), async (req, res) => {
  const a = await inScope(req.user!, Number(req.params.id));
  if (!mayEdit(req.user!, a)) throw new HttpError(403, 'لا يمكنك حذف هذا النشاط.');
  await prisma.activity.update({ where: { id: a.id }, data: { deletedAt: new Date() } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'activity.delete', entity: 'activity', entityId: a.id, data: { title: a.title } } });
  res.json({ ok: true });
});

activitiesRouter.post('/:id/photos', allow('activities.write'), raw, async (req, res) => {
  const a = await inScope(req.user!, Number(req.params.id));
  if (!mayEdit(req.user!, a)) throw new HttpError(403, 'لا يمكنك إضافة صور لهذا النشاط.');
  const b = Buffer.isBuffer(req.body) ? req.body : null;
  if (!b || !b.length) throw new HttpError(422, 'لم تصل صورة.');
  if (!sniff(b)) throw new HttpError(422, 'الملف ليس صورة صالحة (JPG أو PNG أو WebP).');
  if ((await prisma.activityPhoto.count({ where: { activityId: a.id } })) >= MAX_PHOTOS) throw new HttpError(422, `الحد الأقصى ${MAX_PHOTOS} صورة لكل نشاط.`);
  const caption = typeof req.query.caption === 'string' ? req.query.caption.trim().slice(0, 160) || null : null;
  const p = await prisma.activityPhoto.create({ data: { activityId: a.id, caption } });
  await saveActivityPhoto(p.id, b);
  res.status(201).json({ id: p.id });
});
