import express, { Router } from 'express';
import { can } from '@iwaa/shared';
import { prisma } from '../db.ts';
import { scopedCampIds } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { photoUrl, readPhoto, removePhoto, savePhoto, sniff } from '../lib/photos.ts';

/**
 * Photos: a person's own profile picture, and the photos of family members taken at the camp. The browser sends a
 * ready, cropped image (small JPEG); the server checks it really is an image and stores it on disk.
 */
export const photosRouter = Router();
const raw = express.raw({ type: () => true, limit: '700kb' });

function image(body: unknown) {
  const b = Buffer.isBuffer(body) ? body : null;
  if (!b || !b.length) throw new HttpError(422, 'لم تصل صورة.');
  if (!sniff(b)) throw new HttpError(422, 'الملف ليس صورة صالحة (JPG أو PNG أو WebP).');
  return b;
}
async function send(res: express.Response, data: Buffer | null) {
  const t = data && sniff(data);
  if (!data || !t) throw notFound('لا توجد صورة.');
  res.set({ 'Content-Type': t, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' });
  res.send(data);
}

// ── Staff profile pictures ──
photosRouter.put('/me', raw, async (req, res) => {
  await savePhoto('user', req.user!.id, image(req.body));
  const u = await prisma.user.update({ where: { id: req.user!.id }, data: { photoAt: new Date() }, select: { id: true, photoAt: true } });
  res.json({ photo: photoUrl('user', u.id, u.photoAt) });
});
photosRouter.delete('/me', async (req, res) => {
  await removePhoto('user', req.user!.id);
  await prisma.user.update({ where: { id: req.user!.id }, data: { photoAt: null } });
  res.json({ ok: true });
});
photosRouter.get('/user/:id', async (req, res) => { await send(res, await readPhoto('user', Number(req.params.id))); });

// ── Family members' photos (taken at the camp, for recognising the person at hand-over) ──
async function person(req: express.Request) {
  const p = await prisma.person.findUnique({ where: { id: Number(req.params.id) }, select: { id: true, household: { select: { campId: true } } } });
  if (!p) throw notFound('الفرد غير موجود.');
  if (!(await scopedCampIds(req.user!)).includes(p.household.campId)) throw new HttpError(403, 'هذا الفرد خارج نطاقك.');
  return p;
}
photosRouter.put('/person/:id', raw, async (req, res) => {
  if (!can(req.user!.role, 'photos.write')) throw new HttpError(403, 'لا تملك صلاحية إضافة صور الأفراد.');
  const p = await person(req);
  await savePhoto('person', p.id, image(req.body));
  const x = await prisma.person.update({ where: { id: p.id }, data: { photoAt: new Date() }, select: { id: true, photoAt: true } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'photo.set', entity: 'person', entityId: p.id } });
  res.json({ photo: photoUrl('person', x.id, x.photoAt) });
});
photosRouter.delete('/person/:id', async (req, res) => {
  if (!can(req.user!.role, 'photos.write')) throw new HttpError(403, 'لا تملك صلاحية حذف صور الأفراد.');
  const p = await person(req);
  await removePhoto('person', p.id);
  await prisma.person.update({ where: { id: p.id }, data: { photoAt: null } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'photo.remove', entity: 'person', entityId: p.id } });
  res.json({ ok: true });
});
photosRouter.get('/person/:id', async (req, res) => { const p = await person(req); await send(res, await readPhoto('person', p.id)); });
