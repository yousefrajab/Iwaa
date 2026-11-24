import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { KeyRound, Lock, LockOpen, Send, Unlink } from 'lucide-react';
import { useState } from 'react';
import { Card, Pill } from './ui';
import { QrCode } from './qr';
import { dateAr, get, post } from '../lib/api';

type P = { optOut?: boolean; active: boolean; mustChange: boolean; activatedAt: string | null; linked: boolean; linkedAt: string | null; locked: boolean; botReady: boolean; bot: string | null };
type L = { code: string; url: string | null; expiresAt: string; botReady: boolean };
const call = (method: string, path: string, body?: unknown) => fetch(`/api/v1${path}`, { method, credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }).then(async (r) => { const d = await r.json().catch(() => ({})); if (!r.ok) throw new Error(d.error ?? 'تعذّر التنفيذ'); return d; });

/** Staff side of a family's portal: activate it (a one-time PIN shown once), stop it, and optionally link Telegram. */
export function PortalCard({ id }: { id: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['portal', id], queryFn: () => get<P>(`/board/portal/${id}`) });
  const [link, setLink] = useState<L | null>(null);
  const [pin, setPin] = useState<string | null>(null);
  const refresh = () => void qc.invalidateQueries({ queryKey: ['portal', id] });
  const activate = useMutation({ mutationFn: () => post<{ pin: string }>(`/board/portal/${id}/activate`), onSuccess: (r) => { setPin(r.pin); refresh(); } });
  const mk = useMutation({ mutationFn: () => post<L>(`/board/portal/${id}/link`), onSuccess: setLink });
  const lock = useMutation({ mutationFn: (locked: boolean) => call('PATCH', `/board/portal/${id}`, { locked }), onSuccess: refresh });
  const optOut = useMutation({ mutationFn: (v: boolean) => call('PATCH', `/board/portal/${id}/optout`, { optOut: v }), onSuccess: refresh });
  const unlink = useMutation({ mutationFn: () => call('DELETE', `/board/portal/${id}/telegram`), onSuccess: () => { setLink(null); refresh(); } });
  const p = q.data;
  if (!p) return null;
  return (
    <Card title="بوابة الأسرة" hint="تدخل بها الأسرة برقم هوية رب الأسرة وكلمة مرور" Icon={Send} tone="sky"
      right={p.locked ? <Pill tone="rose" dot>الدخول موقوف</Pill> : p.active ? <Pill tone="pri" dot>{p.mustChange ? 'مفعّلة (لم تدخل بعد)' : 'مفعّلة'}</Pill> : <Pill tone="amber">غير مفعّلة</Pill>}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
        <small className="muted">{p.active ? `فُعّلت في ${p.activatedAt ? dateAr(p.activatedAt) : '—'}. إن نسيت الأسرة كلمتها اضغط «إعادة تعيين».` : 'لتفعيلها اضغط «تفعيل»: يظهر رقم سري مؤقت (مرة واحدة) تعطيه للأسرة، وتختار هي كلمة مرورها عند أول دخول.'}</small>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn pri sm" disabled={activate.isPending} onClick={() => { if (!p.active || confirm('إعادة التعيين تُبطل كلمة مرور الأسرة الحالية وتنهي جلساتها. متابعة؟')) activate.mutate(); }}><KeyRound size={14} /> {p.active ? 'إعادة تعيين الرقم السري' : 'تفعيل بوابة الأسرة'}</button>
          <button className="btn sm" disabled={lock.isPending} onClick={() => lock.mutate(!p.locked)}>{p.locked ? <><LockOpen size={14} /> إعادة تفعيل الدخول</> : <><Lock size={14} /> إيقاف الدخول</>}</button>
        </div>
        {pin && <div className="signup-ok" role="status">الرقم السري المؤقت: <b dir="ltr" style={{ fontSize: 22, letterSpacing: 3 }}>{pin}</b><br />يظهر هذه المرة فقط. سلّمه للأسرة (شفهيًا أو مكتوبًا)؛ عند أول دخول تختار كلمة مرورها.</div>}
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <small className="muted">{p.linked ? `تيليجرام مربوط منذ ${p.linkedAt ? dateAr(p.linkedAt) : '—'} (إشعارات + تنبيه عند كل دخول).` : 'اختياري: ربط تيليجرام الأسرة لتصلها الإعلانات والمواعيد وتنبيه عند كل دخول.'}</small>
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button className="btn sm" disabled={mk.isPending} onClick={() => mk.mutate()}>{p.linked ? 'ربط حساب آخر' : 'رمز ربط تيليجرام'}</button>
          {p.linked && <button className="btn sm" onClick={() => { if (confirm('فك ربط تيليجرام هذه الأسرة؟')) unlink.mutate(); }}><Unlink size={14} /> فك الربط</button>}
        </div>
        {link && (
          <div style={{ display: 'flex', gap: 14, alignItems: 'center', flexWrap: 'wrap' }}>
            {link.url ? <QrCode text={link.url} size={150} /> : null}
            <div style={{ fontSize: 13 }}>{link.url ? 'تمسحه الأسرة بجوالها فيفتح البوت ثم Start. صالح 24 ساعة ولمرة واحدة.' : <>بوت تيليجرام غير مضبوط في الخادم. رمز الربط: <b dir="ltr">{link.code}</b></>}</div>
          </div>
        )}
        <hr style={{ border: 0, borderTop: '1px solid var(--line)', width: '100%' }} />
        <label className="poly-check"><input type="checkbox" checked={!!p.optOut} disabled={optOut.isPending} onChange={(e) => optOut.mutate(e.target.checked)} /> الأسرة طلبت عدم إرسال رسائل لها (تيليجرام/نصية/واتساب)</label>
        {(activate.isError || mk.isError || lock.isError || unlink.isError) && <div className="err-line">{((activate.error ?? mk.error ?? lock.error ?? unlink.error) as Error).message}</div>}
      </div>
    </Card>
  );
}
