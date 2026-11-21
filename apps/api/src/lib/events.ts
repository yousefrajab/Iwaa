import type { Request, Response } from 'express';

/**
 * Live updates over Server-Sent Events. Each signed-in tab keeps GET /api/v1/events open; an event
 * about a camp reaches only the users whose scope includes that camp.
 */
type Client = { res: Response; camps: Set<number> | null };
const clients = new Set<Client>();

export type LiveEvent = {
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

export function subscribe(req: Request, res: Response, camps: number[] | null) {
  res.set({ 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no' });
  res.flushHeaders();
  res.write('retry: 4000\n\n');
  const c: Client = { res, camps: camps ? new Set(camps) : null };
  clients.add(c);
  const ping = setInterval(() => res.write(': ping\n\n'), 25_000);
  req.on('close', () => { clearInterval(ping); clients.delete(c); });
}

export function publish(e: LiveEvent) {
  const payload = `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`;
  for (const c of clients) if (!c.camps || c.camps.has(e.campId)) c.res.write(payload);
}

export const liveClients = () => clients.size;
