import { useMutation } from '@tanstack/react-query';
import { Mic, joinText } from './voice';
import { MessageCircle, Send } from 'lucide-react';
import { useState } from 'react';
import { Card } from './ui';
import { ApiError, post } from '../lib/api';

/** Staff sends one family a message: by the best channel it has (Telegram, then SMS), or opens WhatsApp with the text ready. */
export function MessageCard({ id, phone, name }: { id: number; phone: string; name: string }) {
  const [text, setText] = useState('');
  const send = useMutation({ mutationFn: () => post<{ channel: string | null; status: string; error?: string }>('/messages/send', { householdId: id, text }), onSuccess: () => setText('') });
  const intl = /^0\d{9}$/.test(phone) ? `970${phone.slice(1)}` : null;
  const CH: Record<string, string> = { SMS: 'رسالة نصية', WHATSAPP: 'واتساب', TELEGRAM: 'تيليجرام' };
  const r = send.data;
  return (
    <Card title="مراسلة الأسرة" hint="تصل بأفضل وسيلة متاحة: تيليجرام ثم رسالة نصية. وتُسجَّل في «سجل الرسائل»" Icon={MessageCircle} tone="teal">
      <form style={{ display: 'flex', flexDirection: 'column', gap: 10 }} onSubmit={(e) => { e.preventDefault(); if (text.trim().length >= 3) send.mutate(); }}>
        <div><Mic onText={(t) => setText((v) => joinText(v, t))} /></div>
        <textarea className="inp" rows={3} value={text} onChange={(e) => setText(e.target.value)} maxLength={600} placeholder={`رسالة إلى أسرة ${name}…`} style={{ height: 'auto', padding: 10 }} />
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <button className="btn pri sm" disabled={send.isPending || text.trim().length < 3}><Send size={14} /> {send.isPending ? 'جارٍ الإرسال…' : 'إرسال'}</button>
          {intl && <a className="btn sm wa" target="_blank" rel="noreferrer" href={`https://wa.me/${intl}?text=${encodeURIComponent(text)}`}>فتح واتساب</a>}
          <small className="muted">{text.length}/600</small>
        </div>
        {r && <div className={r.status === 'FAILED' ? 'err-line' : 'signup-ok'} role="status">{r.status === 'SENT' ? `أُرسلت عبر ${CH[r.channel ?? ''] ?? r.channel} ✓` : r.status === 'DRY' ? 'وضع تجريبي: سُجّلت الرسالة ولم تُرسل فعليًا (المزوّد غير مضبوط).' : r.status === 'SKIPPED' ? r.error : `تعذّر الإرسال: ${r.error}`}</div>}
        {send.isError && <div className="err-line">{(send.error as ApiError).message}</div>}
      </form>
    </Card>
  );
}
