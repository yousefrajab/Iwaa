import { can, type Permission } from '@iwaa/shared';
import { randomBytes, scrypt, timingSafeEqual } from 'node:crypto';
import type { NextFunction, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { config, isProduction } from '../config.ts';
import { prisma } from '../db.ts';
import type { Prisma, Role } from '../generated/prisma/client.ts';
import { HttpError } from './errors.ts';

export const COOKIE = 'iwaa_session';
const SESSION_HOURS = 12;

export type SessionUser = { id: number; name: string; email: string; role: Role; orgId: number | null; campId: number | null; campIds: number[] };
declare module 'express-serve-static-core' { interface Request { user?: SessionUser } }

const KEY = { N: 2 ** 14, r: 8, p: 1, len: 64 };
const derive = (pw: string, salt: Buffer) =>
  new Promise<Buffer>((ok, no) => scrypt(pw, salt, KEY.len, { N: KEY.N, r: KEY.r, p: KEY.p }, (e, k) => (e ? no(e) : ok(k))));

export async function hashPassword(pw: string) {
  const salt = randomBytes(16);
  return ['scrypt', salt.toString('base64url'), (await derive(pw, salt)).toString('base64url')].join('$');
}
export async function verifyPassword(pw: string, stored: string) {
  const [, salt, hash] = stored.split('$');
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, 'base64url');
  const got = await derive(pw, Buffer.from(salt, 'base64url'));
  return got.length === want.length && timingSafeEqual(got, want);
}

export function setSession(res: Response, userId: number) {
  const token = jwt.sign({ sub: String(userId) }, config.JWT_SECRET, { expiresIn: `${SESSION_HOURS}h` });
  res.cookie(COOKIE, token, { httpOnly: true, secure: isProduction, sameSite: 'lax', path: '/', maxAge: SESSION_HOURS * 3600_000 });
}
export const clearSession = (res: Response) => res.clearCookie(COOKIE, { path: '/' });

/** Reads the session cookie (if any) and loads the user; never fails the request by itself. */
export async function attachUser(req: Request, _res: Response, next: NextFunction) {
  const token = req.cookies?.[COOKIE];
  if (token) {
    try {
      const { sub } = jwt.verify(token, config.JWT_SECRET) as { sub: string };
      const u = await prisma.user.findUnique({ where: { id: Number(sub) }, include: { supervised: { select: { campId: true } } } });
      if (u?.active && u.approval === 'APPROVED') req.user = { id: u.id, name: u.name, email: u.email, role: u.role, orgId: u.orgId, campId: u.campId, campIds: u.supervised.map((x) => x.campId) };
    } catch { /* expired or forged: treated as signed out */ }
  }
  next();
}

export function requireUser(req: Request, _res: Response, next: NextFunction) {
  if (!req.user) return next(new HttpError(401, 'سجّل الدخول للمتابعة.'));
  next();
}

/**
 * The camps a user may see: everything for the platform admin, one organization's camps for its
 * admin, one camp for camp staff. Every query about camps, households or deliveries goes through it.
 */
export function campScope(u: SessionUser): Prisma.CampWhereInput {
  if (u.role === 'PLATFORM_ADMIN') return {};
  if (u.role === 'ORG_ADMIN') return { orgId: u.orgId ?? -1 };
  // A supervisor (head over several camp managers) sees exactly the camps assigned to them.
  if (u.role === 'SUPERVISOR') return { id: { in: u.campIds.length ? u.campIds : [-1] } };
  // Higher oversight watches every camp (or one organization's, when tied to one); a camp oversight member, one camp.
  if (u.role === 'MONITOR') return u.orgId ? { orgId: u.orgId } : {};
  // Data entry, camp managers and field agents each work in one camp.
  return { id: u.campId ?? -1 };
}

/** Refuses the request unless the user's role has this permission (see PERMISSIONS in @iwaa/shared). */
export const allow = (p: Permission) => (req: Request, _res: Response, next: NextFunction) =>
  next(can(req.user?.role, p) ? undefined : new HttpError(403, 'لا تملك صلاحية تنفيذ هذا الإجراء.'));
export async function scopedCampIds(u: SessionUser) {
  return (await prisma.camp.findMany({ where: campScope(u), select: { id: true } })).map((c) => c.id);
}

/** Whether a user (loaded from the database) may see this camp: the same rules as campScope, in memory. */
export function sees(u: { role: Role; orgId: number | null; campId: number | null; supervised?: { campId: number }[] }, camp: { id: number; orgId: number }) {
  switch (u.role) {
    case 'PLATFORM_ADMIN': return true;
    case 'ORG_ADMIN': return u.orgId === camp.orgId;
    case 'SUPERVISOR': return !!u.supervised?.some((x) => x.campId === camp.id);
    case 'MONITOR': return !u.orgId || u.orgId === camp.orgId;
    default: return u.campId === camp.id;
  }
}
