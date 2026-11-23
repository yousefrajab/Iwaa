import type { Role } from '@iwaa/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { createContext, useContext, useState, type ReactNode } from 'react';
import { get, post } from './api';

export type User = { id: number; name: string; email: string; role: Role; org: { id: number; name: string; color: string } | null; photo?: string | null; camp: { id: number; name: string } | null; camps?: { id: number; name: string }[] };

type Session = { user: User | null; loading: boolean; signedOut: boolean; signIn: (email: string, password: string) => Promise<User>; signOut: () => Promise<void> };
const Ctx = createContext<Session | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ['me'], queryFn: () => get<{ user: User | null }>('/auth/me'), staleTime: Infinity });
  // True after pressing "sign out" in this tab: the login page then opens without "come back to…".
  const [signedOut, setSignedOut] = useState(false);
  const value: Session = {
    user: me.data?.user ?? null,
    loading: me.isLoading,
    signedOut,
    // Only the other account's data is dropped: clearing the whole cache would also drop the session
    // query that the layout is watching, which then sees "nobody signed in" and bounces back to /login.
    async signIn(email, password) {
      const r = await post<{ user: User }>('/auth/login', { email, password });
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
