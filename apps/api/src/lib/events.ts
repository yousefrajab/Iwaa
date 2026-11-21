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
export type LiveEvent = DeliveryEvent;

export function subscribe(req: Request, res: Response, userId: number, camps: number[] | null) {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 4000\n\n');
  const c: Client = { res, userId, camps: camps ? new Set(camps) : null };
  clients.add(c);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => { clearInterval(ping); clients.delete(c); });
}

const frame = (e: { type: string }) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;

/** A delivery, to everyone watching that camp. */
export function publish(e: DeliveryEvent) {
  const payload = frame(e);
  for (const c of clients) if (!c.camps || c.camps.has(e.campId)) c.res.write(payload);
}

/** A personal event, to the listed users only. Returns the users who had a tab open. */
export function publishTo(userIds: Iterable<number>, e: NotificationEvent | ChatEvent | ReadEvent) {
  const ids = new Set(userIds);
  const payload = frame(e);
  const reached = new Set<number>();
  for (const c of clients) if (ids.has(c.userId)) { c.res.write(payload); reached.add(c.userId); }
  return reached;
}

export const onlineUsers = () => new Set([...clients].map((c) => c.userId));
export const liveClients = () => clients.size;
