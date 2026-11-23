import type { Request, Response } from 'express';

/**
 * Live updates over Server-Sent Events. Each signed-in tab keeps GET /api/v1/events open. Camp events
 * (deliveries) reach users whose scope includes the camp; personal events (notifications, chat
 * messages) reach only the users they are addressed to, on every tab and device they have open.
 */
type Client = { res: Response; userId: number; camps: Set<number> | null };
const clients = new Set<Client>();

export type DeliveryEvent = {
  type: 'delivery';
  id: number;
  campId: number;
  campName: string;
  householdId: number;
  householdCode: string;
  headName: string;
  projectName: string;
  latitude: number;
  longitude: number;
  at: string;
};
export type NotificationEvent = { type: 'notification'; id: number; kind: string; title: string; body: string; link: string | null; at: string };
export type ChatEvent = { type: 'message'; conversationId: number; id: number; senderId: number; senderName: string; senderRole: string; body: string; at: string; conversationTitle: string };
export type ReadEvent = { type: 'read'; conversationId: number; userId: number; at: string };
export type EditEvent = { type: 'message-edit'; conversationId: number; id: number; body: string; editedAt: string };
export type DeleteEvent = { type: 'message-delete'; conversationId: number; id: number };
export type PresenceEvent = { type: 'presence'; userId: number; online: boolean; at: string };
export type LiveEvent = DeliveryEvent;

export function subscribe(req: Request, res: Response, userId: number, camps: number[] | null, onGone?: () => void) {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 4000\n\n');
  const c: Client = { res, userId, camps: camps ? new Set(camps) : null };
  const wasOnline = [...clients].some((x) => x.userId === userId);
  clients.add(c);
  if (!wasOnline) broadcastPresence(userId, true);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => {
    clearInterval(ping); clients.delete(c);
    // Offline only when the user's last open tab is gone.
    if (![...clients].some((x) => x.userId === userId)) { broadcastPresence(userId, false); onGone?.(); }
  });
}

const frame = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

/** A delivery, to everyone watching that camp. */
export function publish(e: DeliveryEvent) {
  const payload = frame(e);
  for (const c of clients) if (!c.camps || c.camps.has(e.campId)) c.res.write(payload);
}

/** A personal event, to the listed users only. Returns the users who had a tab open. */
export function publishTo(userIds: Iterable<number>, e: NotificationEvent | ChatEvent | ReadEvent | EditEvent | DeleteEvent) {
  const ids = new Set(userIds);
  const payload = frame(e);
  const reached = new Set<number>();
  for (const c of clients) if (ids.has(c.userId)) { c.res.write(payload); reached.add(c.userId); }
  return reached;
}

export const onlineUsers = () => new Set([...clients].map((c) => c.userId));
export const liveClients = () => clients.size;

/** Who is online: told to every open tab (the team is small), so the green dots change by themselves. */
function broadcastPresence(userId: number, online: boolean) {
  const payload = frame({ type: 'presence', userId, online, at: new Date().toISOString() } as PresenceEvent);
  for (const c of clients) c.res.write(payload);
}
