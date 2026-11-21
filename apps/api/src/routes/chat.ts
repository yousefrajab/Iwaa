import { ROLE_LABEL } from '@iwaa/shared';
import { Router } from 'express';
import { z } from 'zod';
import { prisma } from '../db.ts';
import type { Conversation, Prisma } from '../generated/prisma/client.ts';
import type { SessionUser } from '../lib/auth.ts';
import { HttpError, notFound } from '../lib/errors.ts';
import { publishTo } from '../lib/events.ts';
import { notify } from '../services/notify.ts';

/**
 * Chat between departments. Channels follow the organization chart (one for the platform's admins, one
 * per organization, one per camp team) and their membership follows people's roles, so nobody has to
 * add anyone. People can also talk one to one. Messages arrive live and as push notifications.
 */
export const chatRouter = Router();

type Channel = { key: string; kind: 'platform' | 'org' | 'camp'; title: string; orgId: number | null; campId: number | null };

/** The department channels this user belongs to. */
async function channelsFor(u: SessionUser): Promise<Channel[]> {
  const out: Channel[] = [];
  if (u.role === 'PLATFORM_ADMIN' || u.role === 'ORG_ADMIN') out.push({ key: 'platform', kind: 'platform', title: 'إدارة المنصة والمؤسسات', orgId: null, campId: null });
  const orgs = u.role === 'PLATFORM_ADMIN' ? await prisma.organization.findMany({ orderBy: { id: 'asc' } }) : u.orgId ? await prisma.organization.findMany({ where: { id: u.orgId } }) : [];
  for (const o of orgs) out.push({ key: `org:${o.id}`, kind: 'org', title: `${o.name} · كل الفريق`, orgId: o.id, campId: null });
  const camps = u.role === 'PLATFORM_ADMIN' ? await prisma.camp.findMany({ orderBy: { id: 'asc' } })
    : u.role === 'ORG_ADMIN' ? await prisma.camp.findMany({ where: { orgId: u.orgId ?? -1 }, orderBy: { id: 'asc' } })
      : u.campId ? await prisma.camp.findMany({ where: { id: u.campId } }) : [];
  for (const c of camps) out.push({ key: `camp:${c.id}`, kind: 'camp', title: `فريق ${c.name}`, orgId: c.orgId, campId: c.id });
  return out;
}

/** Everyone a channel reaches (by role), or both people of a direct chat. */
async function audience(c: Conversation): Promise<number[]> {
  if (c.kind === 'direct') return (await prisma.conversationMember.findMany({ where: { conversationId: c.id } })).map((m) => m.userId);
  const where: Prisma.UserWhereInput = c.kind === 'platform' ? { role: { in: ['PLATFORM_ADMIN', 'ORG_ADMIN'] } }
    : c.kind === 'org' ? { OR: [{ orgId: c.orgId }, { role: 'PLATFORM_ADMIN' }] }
      : { OR: [{ campId: c.campId }, { role: 'ORG_ADMIN', orgId: c.orgId }, { role: 'PLATFORM_ADMIN' }] };
  return (await prisma.user.findMany({ where: { active: true, ...where }, select: { id: true } })).map((u) => u.id);
}

async function ensureChannel(ch: Channel) {
  return prisma.conversation.upsert({ where: { key: ch.key }, update: { title: ch.title }, create: { key: ch.key, kind: ch.kind, title: ch.title, orgId: ch.orgId, campId: ch.campId } });
}

async function open(u: SessionUser, id: number) {
  const c = await prisma.conversation.findUnique({ where: { id } });
  if (!c) throw notFound('هذه المحادثة غير موجودة.');
  if (!(await audience(c)).includes(u.id)) throw new HttpError(403, 'لست عضوًا في هذه المحادثة.');
  return c;
}

const lastRead = async (conversationId: number, userId: number) =>
  (await prisma.conversationMember.findUnique({ where: { conversationId_userId: { conversationId, userId } } }))?.lastReadAt ?? new Date(0);

chatRouter.get('/conversations', async (req, res) => {
  const u = req.user!;
  const channels = await Promise.all((await channelsFor(u)).map(ensureChannel));
  const directs = await prisma.conversation.findMany({ where: { kind: 'direct', members: { some: { userId: u.id } } }, include: { members: { include: { user: true } } } });
  const all = [...channels, ...directs];
  const rows = await Promise.all(all.map(async (c) => {
    const since = await lastRead(c.id, u.id);
    const [last, unread] = await Promise.all([
      prisma.message.findFirst({ where: { conversationId: c.id }, orderBy: { id: 'desc' }, include: { sender: true } }),
      prisma.message.count({ where: { conversationId: c.id, createdAt: { gt: since }, senderId: { not: u.id } } }),
    ]);
    const other = 'members' in c ? (c.members as { user: { id: number; name: string; role: string } }[]).find((m) => m.user.id !== u.id)?.user : undefined;
    return {
      id: c.id, kind: c.kind, title: c.kind === 'direct' ? other?.name ?? 'محادثة' : c.title, subtitle: c.kind === 'direct' && other ? ROLE_LABEL[other.role as keyof typeof ROLE_LABEL] : null,
      unread, last: last && { body: last.body, at: last.createdAt, sender: last.sender.name, mine: last.senderId === u.id },
    };
  }));
  rows.sort((a, b) => (b.last ? +new Date(b.last.at) : 0) - (a.last ? +new Date(a.last.at) : 0) || a.id - b.id);
  res.json({ conversations: rows, unread: rows.reduce((a, r) => a + r.unread, 0) });
});

chatRouter.get('/conversations/:id/messages', async (req, res) => {
  const c = await open(req.user!, Number(req.params.id));
  const { before } = z.object({ before: z.coerce.number().int().optional() }).parse(req.query);
  const list = await prisma.message.findMany({ where: { conversationId: c.id, ...(before ? { id: { lt: before } } : {}) }, include: { sender: true }, orderBy: { id: 'desc' }, take: 50 });
  const members = await audience(c);
  // When did the others last read? (for the ✓✓ marks on my messages)
  const reads = await prisma.conversationMember.findMany({ where: { conversationId: c.id, userId: { not: req.user!.id } } });
  const seenUpTo = c.kind === 'direct' ? reads[0]?.lastReadAt ?? null : null;
  res.json({
    conversation: { id: c.id, kind: c.kind, title: c.title, members: members.length },
    seenUpTo,
    messages: list.reverse().map((m) => ({ id: m.id, body: m.body, at: m.createdAt, sender: { id: m.senderId, name: m.sender.name, role: m.sender.role }, mine: m.senderId === req.user!.id })),
  });
});

chatRouter.post('/conversations/:id/messages', async (req, res) => {
  const u = req.user!;
  const c = await open(u, Number(req.params.id));
  const { body } = z.object({ body: z.string().trim().min(1, 'اكتب رسالة').max(4000) }).parse(req.body);
  const m = await prisma.message.create({ data: { conversationId: c.id, senderId: u.id, body } });
  await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: c.id, userId: u.id } }, update: { lastReadAt: m.createdAt }, create: { conversationId: c.id, userId: u.id, lastReadAt: m.createdAt } });
  const people = await audience(c);
  const title = c.kind === 'direct' ? u.name : c.title ?? 'محادثة';
  publishTo(people, { type: 'message', conversationId: c.id, id: m.id, senderId: u.id, senderName: u.name, senderRole: u.role, body, at: m.createdAt.toISOString(), conversationTitle: title });
  // Push to phones and computers (not the bell: chats have their own unread counts).
  void notify(people.filter((id) => id !== u.id), { kind: 'message', title: c.kind === 'direct' ? `رسالة من ${u.name}` : `${u.name} · ${c.title}`, body: body.slice(0, 140), link: `/messages?c=${c.id}` }, { store: false });
  res.status(201).json({ message: { id: m.id, body, at: m.createdAt, sender: { id: u.id, name: u.name, role: u.role }, mine: true } });
});

chatRouter.post('/conversations/:id/read', async (req, res) => {
  const u = req.user!;
  const c = await open(u, Number(req.params.id));
  const now = new Date();
  await prisma.conversationMember.upsert({ where: { conversationId_userId: { conversationId: c.id, userId: u.id } }, update: { lastReadAt: now }, create: { conversationId: c.id, userId: u.id, lastReadAt: now } });
  publishTo(await audience(c), { type: 'read', conversationId: c.id, userId: u.id, at: now.toISOString() });
  res.json({ ok: true });
});

/** People this user may message directly: their organization, and the platform's admins. */
chatRouter.get('/people', async (req, res) => {
  const u = req.user!;
  const people = await prisma.user.findMany({
    where: { active: true, id: { not: u.id }, ...(u.role === 'PLATFORM_ADMIN' ? {} : { OR: [{ orgId: u.orgId ?? -1 }, { role: 'PLATFORM_ADMIN' }] }) },
    include: { camp: true, org: true }, orderBy: [{ role: 'asc' }, { name: 'asc' }],
  });
  res.json({ people: people.map((p) => ({ id: p.id, name: p.name, role: p.role, roleLabel: ROLE_LABEL[p.role], place: p.camp?.name ?? p.org?.name ?? 'المنصة' })) });
});

chatRouter.post('/direct', async (req, res) => {
  const u = req.user!;
  const { userId } = z.object({ userId: z.number().int() }).parse(req.body);
  const other = await prisma.user.findFirst({ where: { id: userId, active: true, ...(u.role === 'PLATFORM_ADMIN' ? {} : { OR: [{ orgId: u.orgId ?? -1 }, { role: 'PLATFORM_ADMIN' }] }) } });
  if (!other || other.id === u.id) throw new HttpError(404, 'لا يمكن مراسلة هذا الشخص.');
  const key = `dm:${Math.min(u.id, other.id)}:${Math.max(u.id, other.id)}`;
  const c = await prisma.conversation.upsert({ where: { key }, update: {}, create: { key, kind: 'direct', members: { create: [{ userId: u.id }, { userId: other.id }] } } });
  res.json({ id: c.id });
});
