import { loginSchema } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { clearSession, setSession, verifyPassword } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';
import { photoUrl } from '../lib/photos.ts';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const { email, password, remember } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email }, include: { org: true, camp: true, supervised: { include: { camp: { select: { id: true, name: true } } } } } });
  if (!user || !(await verifyPassword(password, user.passwordHash))) throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحة.');
  if (user.approval === 'PENDING') throw new HttpError(403, 'حسابك بانتظار موافقة أدمن المنصة. سنفعّله حال الموافقة.');
  if (user.approval === 'REJECTED') throw new HttpError(403, 'لم تتم الموافقة على طلب انضمامك. تواصل مع إدارة المنصة.');
  if (!user.active) throw new HttpError(401, 'هذا الحساب معطّل. تواصل مع إدارة المنصة.');
  setSession(res, user.id, !!remember);
  await prisma.auditLog.create({ data: { userId: user.id, action: 'login', ...(remember ? { data: { remember: true } } : {}), entity: 'user', entityId: user.id } });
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
