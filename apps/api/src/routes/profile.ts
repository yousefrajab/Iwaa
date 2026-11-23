import { ROLE_HINT, ROLE_LABEL } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { hashPassword, verifyPassword } from '../lib/auth.ts';
import { onlineUsers } from '../lib/events.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { photoUrl } from '../lib/photos.ts';
import { peopleWhere } from './chat.ts';

/** The staff member's own profile (photo, contact, password), and a read-only card for colleagues they may talk to. */
export const profileRouter = Router();

const include = { org: true, camp: true, supervised: { include: { camp: { select: { id: true, name: true } } } } } as const;
const place = (u: { camp: { name: string } | null; org: { name: string } | null; supervised: { camp: { name: string } }[] }) => u.camp?.name ?? (u.supervised.length ? `${u.supervised.length} مخيمات: ${u.supervised.map((s) => s.camp.name).slice(0, 3).join('، ')}${u.supervised.length > 3 ? '…' : ''}` : u.org?.name ?? 'المنصة');

profileRouter.get('/', async (req, res) => {
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id }, include });
  const since = new Date(Date.now() - 30 * 86400000);
  const [actions, logins, lastLogin] = await Promise.all([
    prisma.auditLog.count({ where: { userId: u.id, createdAt: { gte: since }, NOT: { action: 'login' } } }),
    prisma.auditLog.count({ where: { userId: u.id, action: 'login', createdAt: { gte: since } } }),
    prisma.auditLog.findMany({ where: { userId: u.id, action: 'login' }, orderBy: { createdAt: 'desc' }, take: 2, select: { createdAt: true } }),
  ]);
  res.json({
    id: u.id, name: u.name, email: u.email, phone: u.phone, jobTitle: u.jobTitle, bio: u.bio, role: u.role, roleLabel: ROLE_LABEL[u.role], roleHint: ROLE_HINT[u.role], place: place(u),
    camps: u.supervised.map((s) => s.camp), photo: photoUrl('user', u.id, u.photoAt), createdAt: u.createdAt,
    stats: { actions30d: actions, logins30d: logins, previousLogin: lastLogin[1]?.createdAt ?? null },
  });
});

profileRouter.patch('/', async (req, res) => {
  const b = z.object({
    name: z.string().trim().min(3, 'اكتب اسمك').max(80),
    phone: z.string().trim().max(20).nullish().transform((v) => v || null).refine((v) => !v || /^[0-9+\-\s]{7,20}$/.test(v), 'رقم الجوال غير صحيح'),
    jobTitle: z.string().trim().max(80).nullish().transform((v) => v || null),
    bio: z.string().trim().max(300).nullish().transform((v) => v || null),
  }).parse(req.body);
  await prisma.user.update({ where: { id: req.user!.id }, data: b });
  res.json({ ok: true });
});

profileRouter.post('/password', async (req, res) => {
  const b = z.object({ current: z.string().min(1), next: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(100) }).parse(req.body);
  const u = await prisma.user.findUniqueOrThrow({ where: { id: req.user!.id } });
  if (!(await verifyPassword(b.current, u.passwordHash))) throw new HttpError(401, 'كلمة المرور الحالية غير صحيحة.');
  if (b.next === b.current) throw new HttpError(422, 'اختر كلمة مرور مختلفة عن الحالية.');
  await prisma.user.update({ where: { id: u.id }, data: { passwordHash: await hashPassword(b.next) } });
  await prisma.auditLog.create({ data: { userId: u.id, action: 'user.password', entity: 'user', entityId: u.id } });
  res.json({ ok: true });
});

/** A colleague's card: only for people this user may message (or an admin managing accounts). */
profileRouter.get('/:id', async (req, res) => {
  const id = Number(req.params.id);
  const me = req.user!;
  const u = await prisma.user.findFirst({ where: { id, active: true, ...(me.id === id || me.role === 'PLATFORM_ADMIN' ? {} : peopleWhere(me)) }, include });
  if (!u) throw notFound('هذا الملف غير متاح.');
  res.json({
    id: u.id, name: u.name, phone: u.phone, jobTitle: u.jobTitle, bio: u.bio, role: u.role, roleLabel: ROLE_LABEL[u.role], place: place(u),
    photo: photoUrl('user', u.id, u.photoAt), online: onlineUsers().has(u.id), lastSeenAt: u.lastSeenAt, self: u.id === me.id,
  });
});
