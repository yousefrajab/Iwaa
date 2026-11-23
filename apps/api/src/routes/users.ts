import { userSchema, type Role } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import { allow, hashPassword, type SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';

/**
 * Accounts: the platform admin manages everyone; an organization admin manages its own staff only, and
 * can neither create nor change oversight (MONITOR) or platform accounts.
 */
export const usersRouter = Router();
usersRouter.use(allow('users.manage'));

const ORG_ROLES: Role[] = ['ORG_ADMIN', 'SUPERVISOR', 'DATA_ADMIN', 'CAMP_MANAGER', 'FIELD_AGENT'];
const scope = (u: SessionUser) => (u.role === 'PLATFORM_ADMIN' ? {} : { orgId: u.orgId ?? -1 });

/** Checks role, organization and camp fit together, and that the acting user may grant them. */
async function shape(actor: SessionUser, input: z.infer<typeof userSchema>): Promise<{ orgId: number | null; campId: number | null; campIds?: number[] }> {
  if (actor.role !== 'PLATFORM_ADMIN' && !ORG_ROLES.includes(input.role)) throw new HttpError(403, 'لا يمكنك منح هذا الدور.');
  if (input.role === 'PLATFORM_ADMIN') return { orgId: null, campId: null };
  // A supervisor heads several camps (and their managers): the admin picks which.
  if (input.role === 'SUPERVISOR') {
    const ids = [...new Set(input.campIds ?? [])];
    const camps = ids.length ? await prisma.camp.findMany({ where: { id: { in: ids }, ...(actor.role === 'PLATFORM_ADMIN' ? {} : { orgId: actor.orgId ?? -1 }) }, select: { id: true } }) : [];
    if (!camps.length || camps.length !== ids.length) throw new HttpError(422, 'اختر مخيمًا واحدًا على الأقل من المخيمات المسموحة لتشرف عليها.');
    return { orgId: null, campId: null, campIds: camps.map((c) => c.id) };
  }
  // Oversight is appointed by the platform only (never by the organization it watches): all camps, or one organization's.
  if (input.role === 'MONITOR') return { orgId: input.orgId ?? null, campId: null };
  if (input.role === 'CAMP_MONITOR') {
    const camp = input.campId ? await prisma.camp.findUnique({ where: { id: input.campId } }) : null;
    if (!camp) throw new HttpError(422, 'اختر المخيم الذي يراقبه العضو.');
    return { orgId: null, campId: camp.id };
  }
  // The platform admin may name just the camp: its organization follows from it.
  const orgId = actor.role === 'PLATFORM_ADMIN' ? input.orgId ?? (input.campId ? (await prisma.camp.findUnique({ where: { id: input.campId }, select: { orgId: true } }))?.orgId : null) : actor.orgId;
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
    prisma.user.findMany({ where: { ...scope(req.user!), approval: 'APPROVED' }, include: { org: true, camp: true, supervised: { include: { camp: { select: { id: true, name: true } } } } }, orderBy: [{ role: 'asc' }, { name: 'asc' }] }),
    prisma.organization.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { id: req.user!.orgId ?? -1 }, select: { id: true, name: true, color: true } }),
    prisma.camp.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { orgId: req.user!.orgId ?? -1 }, select: { id: true, name: true, orgId: true } }),
  ]);
  const last = await prisma.auditLog.groupBy({ by: ['userId'], where: { action: 'login', userId: { in: users.map((u) => u.id) } }, _max: { createdAt: true } });
  const pending = req.user!.role === 'PLATFORM_ADMIN' ? await prisma.user.findMany({ where: { approval: 'PENDING' }, orderBy: { createdAt: 'asc' } }) : [];
  res.json({
    pending: pending.map((u) => ({ id: u.id, name: u.name, email: u.email, phone: u.phone, requestedRole: u.requestedRole, note: u.requestNote, at: u.createdAt })),
    users: users.map((u) => ({ id: u.id, name: u.name, email: u.email, role: u.role, active: u.active, org: u.org && { id: u.org.id, name: u.org.name, color: u.org.color }, camp: u.camp && { id: u.camp.id, name: u.camp.name }, camps: u.supervised.map((x) => x.camp), lastLogin: last.find((l) => l.userId === u.id)?._max.createdAt ?? null, createdAt: u.createdAt })),
    orgs, camps, grantable: req.user!.role === 'PLATFORM_ADMIN' ? ['PLATFORM_ADMIN', 'MONITOR', 'CAMP_MONITOR', ...ORG_ROLES] : ORG_ROLES,
  });
});

usersRouter.post('/', async (req, res) => {
  const input = userSchema.extend({ password: z.string().min(8, 'كلمة المرور 8 أحرف على الأقل').max(100) }).parse(req.body);
  if (await prisma.user.findUnique({ where: { email: input.email } })) throw new HttpError(409, 'يوجد حساب بهذا البريد.');
  const { campIds, ...place } = await shape(req.user!, input);
  const u = await prisma.user.create({ data: { name: input.name, email: input.email, role: input.role, ...place, passwordHash: await hashPassword(input.password), ...(campIds ? { supervised: { create: campIds.map((campId) => ({ campId })) } } : {}) } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'user.create', entity: 'user', entityId: u.id, data: { role: u.role } } });
  res.status(201).json({ id: u.id });
});

usersRouter.patch('/:id', async (req, res) => {
  const target = await prisma.user.findFirst({ where: { id: Number(req.params.id), ...scope(req.user!) } });
  if (!target) throw notFound('هذا الحساب غير موجود أو خارج نطاقك.');
  if (req.user!.role !== 'PLATFORM_ADMIN' && !ORG_ROLES.includes(target.role)) throw new HttpError(403, 'حسابات الرقابة والمنصة تُدار من أدمن المنصة فقط.');
  const input = userSchema.partial().extend({ active: z.boolean().optional() }).parse(req.body);
  if (target.id === req.user!.id && (input.active === false || (input.role && input.role !== target.role))) throw new HttpError(422, 'لا يمكنك تعطيل حسابك أو تغيير دورك بنفسك.');
  const current = (await prisma.userCamp.findMany({ where: { userId: target.id }, select: { campId: true } })).map((x) => x.campId);
  const merged = { name: input.name ?? target.name, email: input.email ?? target.email, role: input.role ?? target.role, orgId: input.orgId ?? target.orgId, campId: input.campId ?? target.campId, campIds: input.campIds ?? current };
  const { campIds, ...place } = await shape(req.user!, merged);
  if (campIds || merged.role !== 'SUPERVISOR') await prisma.userCamp.deleteMany({ where: { userId: target.id } });
  if (campIds) await prisma.userCamp.createMany({ data: campIds.map((campId) => ({ userId: target.id, campId })) });
  await prisma.user.update({
    where: { id: target.id },
    data: { name: merged.name, email: merged.email, role: merged.role, ...place, ...(input.active !== undefined ? { active: input.active } : {}), ...(input.password ? { passwordHash: await hashPassword(input.password) } : {}) },
  });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: input.password ? 'user.password' : 'user.update', entity: 'user', entityId: target.id } });
  res.json({ ok: true });
});

/** Someone who asked for an account (their account stays disabled until the platform admin decides). */
usersRouter.post('/signups/:id/approve', allow('signups.approve'), async (req, res) => {
  const t = await prisma.user.findFirst({ where: { id: Number(req.params.id), approval: 'PENDING' } });
  if (!t) throw notFound('الطلب غير موجود أو تم البت فيه.');
  const input = userSchema.pick({ role: true, orgId: true, campId: true, campIds: true }).parse(req.body);
  if (input.role === 'PLATFORM_ADMIN') throw new HttpError(403, 'لا يُمنح دور أدمن المنصة عبر طلب تسجيل.');
  const { campIds, ...place } = await shape(req.user!, { name: t.name, email: t.email, ...input });
  await prisma.user.update({ where: { id: t.id }, data: { role: input.role, ...place, active: true, approval: 'APPROVED', ...(campIds ? { supervised: { create: campIds.map((campId) => ({ campId })) } } : {}) } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'user.approve', entity: 'user', entityId: t.id, data: { role: input.role } } });
  res.json({ ok: true });
});

usersRouter.post('/signups/:id/reject', allow('signups.approve'), async (req, res) => {
  const t = await prisma.user.findFirst({ where: { id: Number(req.params.id), approval: 'PENDING' } });
  if (!t) throw notFound('الطلب غير موجود أو تم البت فيه.');
  await prisma.user.update({ where: { id: t.id }, data: { approval: 'REJECTED', active: false } });
  await prisma.auditLog.create({ data: { userId: req.user!.id, action: 'user.reject', entity: 'user', entityId: t.id } });
  res.json({ ok: true });
});

/** Recent activity across the user's scope (who did what). */
usersRouter.get('/activity', async (req, res) => {
  const logs = await prisma.auditLog.findMany({ where: req.user!.role === 'PLATFORM_ADMIN' ? {} : { user: { orgId: req.user!.orgId ?? -1 } }, include: { user: true }, orderBy: { createdAt: 'desc' }, take: 60 });
  res.json({ logs: logs.map((l) => ({ id: l.id, at: l.createdAt, action: l.action, entity: l.entity, entityId: l.entityId, data: l.data, user: l.user?.name ?? 'النظام' })) });
});
