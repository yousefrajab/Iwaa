import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useSyncExternalStore } from 'react';

export type DeliveryEvent = {
  type: 'delivery'; id: number; campId: number; campName: string; householdId: number; householdCode: string; headName: string;
  projectName: string; latitude: number; longitude: number; at: string;
};

/** A tiny store of the deliveries that arrived live since this tab opened (newest first). */
let events: DeliveryEvent[] = [];
let connected = false;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());
const subscribe = (l: () => void) => { listeners.add(l); return () => listeners.delete(l); };

export const useLiveDeliveries = () => useSyncExternalStore(subscribe, () => events);
export const useLiveConnected = () => useSyncExternalStore(subscribe, () => connected);

/**
 * Keeps one Server-Sent Events connection open while signed in. Each delivery is added to the store
 * (maps and feeds animate it) and the numbers on screen are refreshed shortly after.
 */
export function useLiveEvents(enabled: boolean) {
  const qc = useQueryClient();
  useEffect(() => {
    if (!enabled) return;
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
    return () => { es.close(); connected = false; window.clearTimeout(refresh); emit(); };
  }, [enabled, qc]);
}
