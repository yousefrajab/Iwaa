import { useSyncExternalStore } from 'react';
import { get, post } from './api';

/**
 * The installable app: registers the service worker, remembers the browser's install offer so a button
 * can show it later, and subscribes this device to push notifications.
 */
type InstallEvent = Event & { prompt: () => Promise<void>; userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }> };
let offer: InstallEvent | null = null;
let installed = typeof window !== 'undefined' && (matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true);
const ls = new Set<() => void>();
const emit = () => ls.forEach((l) => l());
const sub = (l: () => void) => { ls.add(l); return () => ls.delete(l); };

export const isIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) && !/crios|fxios/i.test(navigator.userAgent);
export const useInstall = () => ({
  canInstall: useSyncExternalStore(sub, () => !!offer),
  installed: useSyncExternalStore(sub, () => installed),
});
export async function install() {
  if (!offer) return false;
  await offer.prompt();
  const { outcome } = await offer.userChoice;
  offer = null; emit();
  return outcome === 'accepted';
}

export function registerPwa(navigate: (link: string) => void) {
  window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); offer = e as InstallEvent; emit(); });
  window.addEventListener('appinstalled', () => { installed = true; offer = null; emit(); });
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('/sw.js').catch(() => { /* http on a LAN address: no service worker */ });
  // A click on a system notification focuses this tab and asks it to open the notification's page.
  navigator.serviceWorker.addEventListener('message', (e) => { if (e.data?.type === 'navigate') navigate(e.data.link); });
}

// ── Push ──

export type PushState = 'unsupported' | 'denied' | 'off' | 'on';
const b64 = (s: string) => { const p = '='.repeat((4 - (s.length % 4)) % 4); const raw = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')); return Uint8Array.from(raw, (c) => c.charCodeAt(0)); };

export async function pushState(): Promise<PushState> {
  if (!('serviceWorker' in navigator) || !('PushManager' in window) || !('Notification' in window) || !window.isSecureContext) return 'unsupported';
  if (Notification.permission === 'denied') return 'denied';
  const reg = await navigator.serviceWorker.getRegistration();
  const s = await reg?.pushManager.getSubscription();
  return s && Notification.permission === 'granted' ? 'on' : 'off';
}

/** Asks permission and subscribes this device. Returns the resulting state. */
export async function enablePush(): Promise<PushState> {
  if ((await pushState()) === 'unsupported') return 'unsupported';
  const perm = await Notification.requestPermission();
  if (perm !== 'granted') return perm === 'denied' ? 'denied' : 'off';
  const { enabled, key } = await get<{ enabled: boolean; key: string }>('/notifications/push/key');
  const reg = await navigator.serviceWorker.ready;
  if (!enabled || !key) return 'on'; // Server has no push keys: in-site popups still work.
  const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64(key) }));
  await post('/notifications/push/subscribe', s.toJSON());
  return 'on';
}

export async function disablePush() {
  const reg = await navigator.serviceWorker.getRegistration();
  const s = await reg?.pushManager.getSubscription();
  if (s) { await post('/notifications/push/unsubscribe', { endpoint: s.endpoint }).catch(() => {}); await s.unsubscribe(); }
}

/** Shows a system notification from the page itself (used when the tab is in the background). */
export async function systemNotify(title: string, body: string, link: string, tag?: string) {
  if (!('Notification' in window) || Notification.permission !== 'granted' || !document.hidden) return;
  const reg = await navigator.serviceWorker?.getRegistration();
  // With a push subscription the server's push already shows it.
  if (await reg?.pushManager.getSubscription()) return;
  if (reg) await reg.showNotification(title, { body, icon: '/icon-192.png', badge: '/badge-96.png', dir: 'rtl', lang: 'ar', tag, data: { link } });
  else new Notification(title, { body, icon: '/icon-192.png', tag });
}
