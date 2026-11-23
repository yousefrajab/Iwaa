import { loginSchema, signupSchema } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { clearSession, hashPassword, setSession, verifyPassword } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { photoUrl } from '../lib/photos.ts';
import { notify } from '../services/notify.ts';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email }, include: { org: true, camp: true, supervised: { include: { camp: { select: { id: true, name: true } } } } } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحة.');
  if (user.approval === 'PENDING') throw new HttpError(403, 'حسابك بانتظار موافقة أدمن المنصة. سنفعّله حال الموافقة.');
  if (user.approval === 'REJECTED') throw new HttpError(403, 'لم تتم الموافقة على طلب انضمامك. تواصل مع إدارة المنصة.');
  if (!user.active) throw new HttpError(401, 'هذا الحساب معطّل. تواصل مع إدارة المنصة.');
  setSession(res, user.id);
  await prisma.auditLog.create({ data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id } });
  res.json({ user: present(user) });
});

authRouter.post('/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });

authRouter.get('/me', async (req, res) => {
  if (!req.user) { res.json({ user: null }); return; }
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { org: true, camp: true, supervised: { include: { camp: { select: { id: true, name: true } } } } } });
  res.json({ user: user ? present(user) : null });
});

function present(u: { id: number; name: string; email: string; role: string; photoAt: Date | null; org: { id: number; name: string; color: string } | null; camp: { id: number; name: string } | null; supervised: { camp: { id: number; name: string } }[] }) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, photo: photoUrl('user', u.id, u.photoAt), org: u.org && { id: u.org.id, name: u.org.name, color: u.org.color }, camp: u.camp && { id: u.camp.id, name: u.camp.name }, camps: u.supervised.map((x) => x.camp) };
}

// Requesting an account: open to anyone, but the account stays disabled until the platform admin approves it.
const tries = new Map<string, number[]>();
authRouter.post('/signup', async (req, res) => {
  const now = Date.now();
  const mine = (tries.get(req.ip ?? '') ?? []).filter((t) => now - t < 3600_000);
  if (mine.length >= 5) throw new HttpError(429, 'طلبات كثيرة من هذا الجهاز. حاول بعد ساعة.');
  tries.set(req.ip ?? '', [...mine, now]);
  const b = signupSchema.parse(req.body);
  if (await prisma.user.findUnique({ where: { email: b.email } })) throw new HttpError(409, 'يوجد حساب أو طلب بهذا البريد.');
  const u = await prisma.user.create({ data: { name: b.name, email: b.email, phone: b.phone, role: b.requestedRole, requestedRole: b.requestedRole, requestNote: b.note, passwordHash: await hashPassword(b.password), active: false, approval: 'PENDING' } });
  const admins = await prisma.user.findMany({ where: { role: 'PLATFORM_ADMIN', active: true }, select: { id: true } });
  void notify(admins.map((a) => a.id), { kind: 'user', title: 'طلب انضمام جديد', body: `${b.name} يطلب حسابًا (${b.note}).`, link: '/users' });
  res.status(201).json({ ok: true, id: u.id });
});
