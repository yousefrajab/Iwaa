import { loginSchema } from '@iwaa/shared';
import { Router } from 'express';
import { prisma } from '../db.ts';
import { clearSession, setSession, verifyPassword } from '../lib/auth.ts';
import { HttpError } from '../lib/errors.ts';

export const authRouter = Router();

authRouter.post('/login', async (req, res) => {
  const { email, password } = loginSchema.parse(req.body);
  const user = await prisma.user.findUnique({ where: { email }, include: { org: true, camp: true } });
  if (!user || !user.active || !(await verifyPassword(password, user.passwordHash))) {
    throw new HttpError(401, 'البريد أو كلمة المرور غير صحيحة.');
  }
  setSession(res, user.id);
  await prisma.auditLog.create({ data: { userId: user.id, action: 'login', entity: 'user', entityId: user.id } });
  res.json({ user: present(user) });
});

authRouter.post('/logout', (_req, res) => { clearSession(res); res.json({ ok: true }); });

authRouter.get('/me', async (req, res) => {
  if (!req.user) { res.json({ user: null }); return; }
  const user = await prisma.user.findUnique({ where: { id: req.user.id }, include: { org: true, camp: true } });
  res.json({ user: user ? present(user) : null });
});

function present(u: { id: number; name: string; email: string; role: string; org: { id: number; name: string; color: string } | null; camp: { id: number; name: string } | null }) {
  return { id: u.id, name: u.name, email: u.email, role: u.role, org: u.org && { id: u.org.id, name: u.org.name, color: u.org.color }, camp: u.camp && { id: u.camp.id, name: u.camp.name } };
}
