import { userSchema, type Role } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, hashPassword, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';

/** Accounts: the platform admin manages everyone; an organization admin manages its own staff only. */
export const usersRouter = Router();
usersRouter.use(allow('users.manage'));

const ORG_ROLES: Role[] = ['ORG_ADMIN', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'];
const scope = (u: SessionUser) => (u.role === 'PLATFORM_ADMIN' ? {} : { orgId: u.orgId ?? -1 });

/** Checks role, organization and camp fit together, and that the acting user may grant them. */
async function shape(actor: SessionUser, input: z.infer<typeof userSchema>) {
  if (actor.role !== 'PLATFORM_ADMIN' && !ORG_ROLES.includes(input.role)) throw new HttpError(403, 'لا يمكنك منح هذا الدور.');
  if (input.role === 'PLATFORM_ADMIN') return { orgId: null, campId: null };
  const orgId = actor.role === 'PLATFORM_ADMIN' ? input.orgId : actor.orgId;
  if (!orgId) throw new HttpError(422, 'اختر المؤسسة.');
  if (input.role === 'CAMP_MANAGER' || input.role === 'FIELD_AGENT' || input.role === 'DATA_ADMIN') {
    const camp = input.campId ? await prisma.camp.findFirst({ where: { id: input.campId, orgId } }) : null;
    if (!camp) throw new HttpError(422, 'اختر مخيمًا تابعًا للمؤسسة.');
    return { orgId, campId: camp.id };
  }
  return { orgId, campId: null };
}

usersRouter.get('/', async (req, res) => {
  const [users, orgs, camps] = await Promise.all([
    prisma.user.findMany({ where: scope(req.user!), include: { org: true, camp: true }, orderBy: [{ role: 'asc' }, { name: 'asc' }] }),
    prisma.organization.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { id: req.user!.orgId ?? -1 }, select: { id: true, name: true, color: true } }),
    prisma.camp.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { orgId: req.user!.orgId ?? -1 }, select: { id: true, name: true, orgId: true } }),
  ]);
  const last = await prisma.auditLog.groupBy({ by: ['userId'], where: { action: 'login', userId: { in: users.map((u) => u.id) } }, _max: { createdAt: true } });
  res.json({
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, org: u.org && { id: u.org.id, name: u.org.name, color: u.org.color }, camp: u.camp && { id: u.camp.id, name: u.camp.name }, lastLogin: last.find((l) => l.userId === u.id)?._max.createdAt ?? null, createdAt: u.createdAt })),
    orgs, camps, grantable: req.user!.role === 'PLATFORM_ADMIN' ? ['PLATFORM_ADMIN', ...ORG_ROLES] : ORG_ROLES,
  });
});

usersRouter.post('/', async (req, res) => {
  const input = userSchema.extend({ password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(100) }).parse(req.body);
  if (await prisma.user.findUnique({ where: { email: input.email } })) throw new HttpError(409, 'يوجد حساب بهذا البريد.');
  const place = await shape(req.user!, input);
  const u = await prisma.user.create({ data: { name: input.name, email: input.email, role: input.role, ...place, passwordHash: await hashPassword(input.password) } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'user.create', entity: 'user', entityId: u.id, data: { role: u.role } } });
  res.status(201).json({ id: u.id });
});

usersRouter.patch('/:id', async (req, res) => {
  const target = await prisma.user.findFirst({ where: { id: Number(req.params.id), ...scope(req.user!) } });
  if (!target) throw notFound('هذا الحساب غير موجود أو خارج نطاقك.');
  const input = userSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
  if (target.id === req.user!.id && (input.active === false || (input.role && input.role !== target.role))) throw new HttpError(422, 'لا يمكنك تعطيل حسابك أو تغيير دورك بنفسك.');
  const merged = { name: input.name ?? target.name, email: input.email ?? target.email, role: input.role ?? target.role, orgId: input.orgId ?? target.orgId, campId: input.campId ?? target.campId };
  const place = await shape(req.user!, merged);
  await prisma.user.update({
    where: { id: target.id },
    data: { name: merged.name, email: merged.email, role: merged.role, ...place, ...(input.active !== undefined ? { active: input.active } : {}), ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}) },
  });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: input.password ? 'user.password' : 'user.update', entity: 'user', entityId: target.id } });
  res.json({ ok: true });
});

/** Recent activity across the user's scope (who did what). */
usersRouter.get('/activity', async (req, res) => {
  const logs = await prisma.auditLog.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { user: { orgId: req.user!.orgId ?? -1 } }, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 60 });
  res.json({ logs: logs.map((l) => ({ id: l.id, at: l.createdAt, action: l.action, entity: l.entity, entityId: l.entityId, data: l.data, user: l.user?.name ?? 'النظام' })) });
});
