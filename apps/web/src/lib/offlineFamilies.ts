import { useSyncExternalStore } from 'react';
import { ApiError } from './api';

/**
 * Registering families without a network. A new family that cannot be sent is kept on the device (with the exact form as it was,
 * so it can be reopened and corrected) and sent by itself, one by one, as soon as the connection is back. A family the server
 * refuses (a duplicate ID, a missing field…) is kept as «failed» with the reason, never lost and never sent twice.
 */
export type QueuedFamily = { id: string; at: string; head: string; camp: string; body: unknown; snapshot: unknown; status: 'pending' | 'failed'; error?: string; attempts: number };
const KEY = 'iwaa-fam-queue';
const read = (): QueuedFamily[] => { try { return JSON.parse(localStorage.getItem(KEY) ?? '[]') as QueuedFamily[]; } catch { return []; } };
const write = (q: QueuedFamily[]) => { try { localStorage.setItem(KEY, JSON.stringify(q)); } catch { /* storage full */ } };

let queue = read();
let syncing = false;
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());
const set = (q: QueuedFamily[]) => { queue = q; write(q); emit(); };
const sub = (l: () => void) => { ls.add(l); return () => ls.delete(l); };

export const useFamilyQueue = () => useSyncExternalStore(sub, () => queue);
export const useFamilySyncing = () => useSyncExternalStore(sub, () => syncing);
export const pendingFamilies = () => queue.filter((q) => q.status === 'pending').length;

/** True when a failed request means «no network» (so the family should wait on the device) rather than «the server said no». */
export const isNetworkError = (e: unknown) => (e instanceof ApiError && e.status === 0) || e instanceof TypeError || !navigator.onLine;

export function enqueueFamily(body: unknown, snapshot: unknown, head: string, camp: string) {
  const id = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  set([...queue, { id, at: new Date().toISOString(), head, camp, body, snapshot, status: 'pending', attempts: 0 }]);
  return id;
}
export const removeFamily = (id: string) => set(queue.filter((q) => q.id !== id));
export const getQueued = (id: string) => queue.find((q) => q.id === id) ?? null;
export const retryFamily = (id: string) => set(queue.map((q) => (q.id === id ? { ...q, status: 'pending', error: undefined } : q)));

/** Sends the waiting families in order; stops at the first network failure. Returns how many were saved. */
export async function syncFamilies(onSaved?: (head: string) => void) {
  if (syncing || !navigator.onLine) return 0;
  syncing = true; emit();
  let saved = 0;
  try {
    for (const q of queue.filter((x) => x.status === 'pending')) {
      let r: Response;
      try { r = await fetch('/api/v1/households', { method: 'POST', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(q.body) }); }
      catch { break; }
      if (r.ok) { set(queue.filter((x) => x.id !== q.id)); saved++; onSaved?.(q.head); continue; }
      if (r.status === 401) break; // signed out: try again after signing in
      const d = await r.json().catch(() => ({}));
      set(queue.map((x) => (x.id === q.id ? { ...x, attempts: x.attempts + 1, status: r.status >= 500 ? 'pending' : 'failed', error: d.error ?? `خطأ ${r.status}` } : x)));
      if (r.status >= 500) break;
    }
  } finally { syncing = false; emit(); }
  return saved;
}
