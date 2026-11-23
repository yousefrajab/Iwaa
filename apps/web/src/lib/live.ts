import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';
import { systemNotify } from './pwa';

export type DeliveryEvent = {
  type: 'delivery'; id: number; campId: number; campName: string; householdId: number; householdCode: string; headName: string;
  projectName: string; latitude: number; longitude: number; at: string;
};
export type NotificationEvent = { type: 'notification'; id: number; kind: string; title: string; body: string; link: string | null; at: string };
export type ChatEvent = { type: 'message'; conversationId: number; id: number; senderId: number; senderName: string; senderRole: string; body: string; at: string; conversationTitle: string };
export type ReadEvent = { type: 'read'; conversationId: number; userId: number; at: string };
export type EditEvent = { type: 'message-edit'; conversationId: number; id: number; body: string; editedAt: string };
export type DeleteEvent = { type: 'message-delete'; conversationId: number; id: number };
export type ChatLive = ChatEvent | ReadEvent | EditEvent | DeleteEvent;

/** A tiny store of the deliveries that arrived live since this tab opened (newest first). */
let events: DeliveryEvent[] = [];
let connected = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export const useLiveDeliveries = () => useSyncExternalStore(subscribe, () => events);
export const useLiveConnected = () => useSyncExternalStore(subscribe, () => connected);

// ── Toasts (popups) ──

export type Toast = { id: number; kind: string; title: string; body: string; link: string | null; sender?: string };
let toasts: Toast[] = [];
let toastSeq = 0;
const toastLs = new Set<() => void>();
const toastEmit = () => toastLs.forEach((l) => l());
export const useToasts = () => useSyncExternalStore((l) => { toastLs.add(l); return () => toastLs.delete(l); }, () => toasts);
export function toast(t: Omit<Toast, 'id'>, ms = 6500) {
  const id = ++toastSeq;
  toasts = [{ ...t, id }, ...toasts].slice(0, 4);
  toastEmit();
  window.setTimeout(() => dismissToast(id), ms);
}
/** An instant popup confirming what the user just did (kind: ok | warn | trash | household …). */
export const flash = (kind: 'ok' | 'warn' | 'trash' | 'household', title: string, body: string, link: string | null = null) => toast({ kind, title, body, link }, 7000);
export function dismissToast(id: number) { toasts = toasts.filter((t) => t.id !== id); toastEmit(); }

// ── Chat listeners (the open conversation appends messages as they arrive) ──

const chatLs = new Set<(e: ChatLive) => void>();
export function onChat(fn: (e: ChatLive) => void) { chatLs.add(fn); return () => { chatLs.delete(fn); }; }
/** The conversation on screen right now, so its messages don't also pop up. */
export const openChat = { id: 0 };

function chime() {
  try {
    const ctx = new AudioContext();
    const o = ctx.createOscillator(), g = ctx.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(880, ctx.currentTime); o.frequency.setValueAtTime(1320, ctx.currentTime + 0.09);
    g.gain.setValueAtTime(0.0001, ctx.currentTime); g.gain.exponentialRampToValueAtTime(0.08, ctx.currentTime + 0.02); g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.35);
    o.connect(g).connect(ctx.destination); o.start(); o.stop(ctx.currentTime + 0.36);
    o.onended = () => void ctx.close();
  } catch { /* no audio */ }
}

/**
 * Keeps one Server-Sent Events connection open while signed in: deliveries animate the maps, and
 * notifications and chat messages pop up and update the bell and the chat — no page refresh needed.
 */
export function useLiveEvents(userId: number | null) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!userId) return;
    const es = new EventSource('/api/v1/events', { withCredentials: true });
    let refresh: number | undefined;
    es.onopen = () => { connected = true; emit(); };
    es.onerror = () => { connected = false; emit(); };
    es.addEventListener('delivery', (m) => {
      const e = JSON.parse((m as MessageEvent).data) as DeliveryEvent;
      events = [e, ...events].slice(0, 60);
      emit();
      window.clearTimeout(refresh);
      refresh = window.setTimeout(() => {
        void qc.invalidateQueries({ queryKey: ['dashboard'] });
        void qc.invalidateQueries({ queryKey: ['projects'] });
        void qc.invalidateQueries({ queryKey: ['camp'] });
      }, 1500);
    });
    es.addEventListener('notification', (m) => {
      const e = JSON.parse((m as MessageEvent).data) as NotificationEvent;
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      if (e.kind === 'household' || e.kind === 'import') { void qc.invalidateQueries({ queryKey: ['households'] }); void qc.invalidateQueries({ queryKey: ['registry'] }); }
      toast({ kind: e.kind, title: e.title, body: e.body, link: e.link });
      chime();
      void systemNotify(e.title, e.body, e.link ?? '/', `n-${e.id}`);
    });
    es.addEventListener('message', (m) => {
      const e = JSON.parse((m as MessageEvent).data) as ChatEvent;
      chatLs.forEach((fn) => fn(e));
      void qc.invalidateQueries({ queryKey: ['chat', 'list'] });
      if (e.senderId === userId) return;
      const onScreen = openChat.id === e.conversationId && !document.hidden;
      if (!onScreen) {
        toast({ kind: 'message', title: e.conversationTitle, sender: e.senderName, body: e.body, link: `/messages?c=${e.conversationId}` });
        chime();
        void systemNotify(e.conversationTitle === e.senderName ? `رسالة من ${e.senderName}` : `${e.senderName} · ${e.conversationTitle}`, e.body, `/messages?c=${e.conversationId}`, `c-${e.conversationId}`);
      }
    });
    es.addEventListener('message-edit', (m) => { chatLs.forEach((fn) => fn(JSON.parse((m as MessageEvent).data) as EditEvent)); void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); });
    es.addEventListener('message-delete', (m) => { chatLs.forEach((fn) => fn(JSON.parse((m as MessageEvent).data) as DeleteEvent)); void qc.invalidateQueries({ queryKey: ['chat', 'list'] }); });
    // Someone came online / went offline: the green dots and «last seen» refresh by themselves.
    es.addEventListener('presence', () => { void qc.invalidateQueries({ queryKey: ['chat'] }); void qc.invalidateQueries({ queryKey: ['profile'] }); });
    es.addEventListener('read', (m) => { chatLs.forEach((fn) => fn(JSON.parse((m as MessageEvent).data) as ReadEvent)); });
    return () => { es.close(); connected = false; window.clearTimeout(refresh); emit(); };
  }, [userId, qc]);
}
