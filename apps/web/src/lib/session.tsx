import type { Role } from '@iwaa/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { get, post } from './api';

export type User = { id: number; name: string; email: string; role: Role; org: { id: number; name: string; color: string } | null; photo?: string | null; camp: { id: number; name: string } | null; camps?: { id: number; name: string }[] };

type Session = { user: User | null; loading: boolean; signedOut: boolean; signIn: (email: string, password: string, remember?: boolean) => Promise<User>; signOut: () => Promise<void> };
const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  // Offline, the session cannot be asked: reopen with the user remembered from the last online visit.
  const me = useQuery({
    queryKey: ['me'], staleTime: Infinity,
    queryFn: async () => {
      try {
        const r = await get<{ user: User | null }>('/auth/me');
        try { if (r.user) localStorage.setItem('iwaa-me', JSON.stringify(r.user)); else localStorage.removeItem('iwaa-me'); } catch { /* private mode */ }
        return r;
      } catch (e) {
        if ((e as { status?: number }).status === 0) { try { const c = localStorage.getItem('iwaa-me'); if (c) return { user: JSON.parse(c) as User }; } catch { /* nothing remembered */ } }
        throw e;
      }
    },
  });
  // True after pressing "sign out" in this tab: the login page then opens without "come back to…".
  const [signedOut, setSignedOut] = useState(false);
  const value: Session = {
    user: me.data?.user ?? null,
    loading: me.isLoading,
    signedOut,
    // Only the other account's data is dropped: clearing the whole cache would also drop the session
    // query that the layout is watching, which then sees "nobody signed in" and bounces back to /login.
    async signIn(email, password, remember) {
      const r = await post<{ user: User }>('/auth/login', { email, password, remember: !!remember });
      setSignedOut(false);
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      qc.setQueryData(['me'], r);
      return r.user;
    },
    // Signed out on screen at once; the server forgets the session in the background.
    async signOut() {
      setSignedOut(true);
      qc.setQueryData(['me'], { user: null });
      qc.removeQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
      await post('/auth/logout').catch(() => undefined);
    },
  };
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSession() {
  const s = useContext(Ctx);
  if (!s) throw new Error('SessionProvider missing');
  return s;
}
