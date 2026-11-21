import { useEffect, useSyncExternalStore } from 'react';
import { get, post } from './api';

/**
 * Field hand-over without a network. The approved list of a project is kept on the phone; hand-overs
 * made while offline wait in a queue on the phone and are sent (safely, once) when the network returns.
 */
export type PackHousehold = { code: string; head: string; size: number; slotAt: string | null; delivered: boolean };
export type Pack = { project: { id: number; name: string; unit: string }; at: string; listed: boolean; households: PackHousehold[] };
export type Queued = { clientId: string; projectId: number; code: string; at: string; head?: string; error?: string };

const QKEY = 'iwaa-queue';
const read = <T,>(k: string, d: T): T => { try { const v = localStorage.getItem(k); return v ? (JSON.parse(v) as T) : d; } catch { return d; } };
const write = (k: string, v: unknown) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or private mode */ } };

let queue: Queued[] = read<Queued[]>(QKEY, []);
let syncing = false;
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());
const sub = (l: () => void) => { ls.add(l); return () => ls.delete(l); };
const setQueue = (q: Queued[]) => { queue = q; write(QKEY, q); emit(); };

export const useQueue = () => useSyncExternalStore(sub, () => queue);
export const useSyncing = () => useSyncExternalStore(sub, () => syncing);
export const useOnline = () => useSyncExternalStore((l) => { addEventListener('online', l); addEventListener('offline', l); return () => { removeEventListener('online', l); removeEventListener('offline', l); }; }, () => navigator.onLine);

export const loadPack = (pid: number) => read<Pack | null>(`iwaa-pack-${pid}`, null);
export async function refreshPack(pid: number) {
  const p = await get<Pack>(`/projects/${pid}/offline`);
  write(`iwaa-pack-${pid}`, p);
  return p;
}

/** Records a hand-over on the phone. Returns the family (from the saved list) or throws why it can't. */
export function enqueue(pid: number, code: string) {
  const pack = loadPack(pid);
  const h = pack?.households.find((x) => x.code === code);
  if (pack?.listed && !h) throw new Error(`الرمز ${code} ليس في الكشف المعتمد المحفوظ على الجهاز.`);
  if (h?.delivered) throw new Error(`أسرة ${h.head} استلمت مسبقًا.`);
  if (queue.some((q) => q.projectId === pid && q.code === code)) throw new Error(`أسرة ${h?.head ?? code} مسجّلة على الجهاز وبانتظار الرفع.`);
  const item: Queued = { clientId: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`, projectId: pid, code, at: new Date().toISOString(), head: h?.head };
  setQueue([...queue, item]);
  return { head: h?.head, size: h?.size, slotAt: h?.slotAt ?? null };
}

/** Sends the waiting hand-overs. Accepted ones leave the queue; refused ones stay with the reason. */
export async function syncQueue() {
  const todo = queue.filter((q) => !q.error);
  if (syncing || !todo.length || !navigator.onLine) return null;
  syncing = true; emit();
  try {
    const { results } = await post<{ results: { clientId: string; ok: boolean; error?: string }[] }>('/projects/deliveries/batch', { items: todo.map(({ clientId, projectId, code, at }) => ({ clientId, projectId, code, at })) });
    const ok = new Set(results.filter((r) => r.ok).map((r) => r.clientId));
    const err = new Map(results.filter((r) => !r.ok).map((r) => [r.clientId, r.error ?? 'رُفض']));
    setQueue(queue.filter((q) => !ok.has(q.clientId)).map((q) => (err.has(q.clientId) ? { ...q, error: err.get(q.clientId) } : q)));
    return { sent: ok.size, failed: err.size };
  } catch { return null; } finally { syncing = false; emit(); }
}
export const dropQueued = (clientId: string) => setQueue(queue.filter((q) => q.clientId !== clientId));

/** Keeps trying to send the queue while the page is open. */
export function useAutoSync() {
  useEffect(() => {
    const go = () => void syncQueue();
    go();
    addEventListener('online', go);
    const t = setInterval(go, 20_000);
    return () => { removeEventListener('online', go); clearInterval(t); };
  }, []);
}
