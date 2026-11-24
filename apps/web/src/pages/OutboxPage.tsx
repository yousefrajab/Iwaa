import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { ChevronLeft, ChevronRight, MessageSquareText, Search, Send, Settings2 } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { ago, get, N } from '../lib/api';

type St = { provider: 'log' | 'twilio' | 'http'; live: boolean; sms: boolean; whatsapp: boolean; telegram: boolean; last30: Record<string, number> };
type Row = { id: number; at: string; channel: string; kind: string; status: string; error: string | null; body: string; phone: string | null; family: { id: number; code: string; headName: string } | null; by: string };
type L = { total: number; pages: number; page: number; rows: Row[] };
const STATUS: Record<string, { t: string; tone: 'pri' | 'rose' | 'amber' | 'sky' }> = { SENT: { t: 'أُرسلت', tone: 'pri' }, FAILED: { t: 'فشلت', tone: 'rose' }, DRY: { t: 'تجريبية (لم تُرسل)', tone: 'amber' }, SKIPPED: { t: 'تُجوهلت', tone: 'sky' } };
const CH: Record<string, string> = { SMS: 'رسالة نصية', WHATSAPP: 'واتساب', TELEGRAM: 'تيليجرام' };
const KIND: Record<string, string> = { NOTICE: 'إبلاغ موعد', CUSTOM: 'رسالة', POST: 'إعلان المخيم' };

/** Everything the platform sent to families (Telegram, WhatsApp, SMS) with each result, and how messaging is set up. */
export function OutboxPage() {
  const [f, setF] = useState({ status: '', channel: '', q: '', page: 1 });
  const st = useQuery({ queryKey: ['msg', 'status'], queryFn: () => get<St>('/messages/status') });
  const qs = new URLSearchParams(Object.entries(f).filter(([, v]) => v !== '' && v !== 1) as [string, string][]).toString();
  const q = useQuery({ queryKey: ['msg', 'log', qs], queryFn: () => get<L>(`/messages?${qs}${f.page > 1 ? `&page=${f.page}` : ''}`), placeholderData: keepPreviousData });
  if (q.isError) return <ErrorBox error={q.error} />;
  const s = st.data;
  const set = (p: Partial<typeof f>) => setF((x) => ({ ...x, page: 1, ...p }));
  return (
    <>
      <Hero title="سجل الرسائل" sub="كل ما أُرسل للأسر عبر تيليجرام أو واتساب أو الرسائل النصية، ونتيجة كل رسالة.">
        {s && (
          <Glass>
            <GlassKpi label="أُرسلت (30 يومًا)" Icon={Send} value={N(s.last30.SENT ?? 0)} tone="up" />
            <GlassKpi label="فشلت" Icon={MessageSquareText} value={N(s.last30.FAILED ?? 0)} />
            <GlassKpi label="تجريبية" Icon={Settings2} value={N(s.last30.DRY ?? 0)} note="لم تُرسل فعليًا" />
          </Glass>
        )}
      </Hero>
      {s && !s.live && <div className="fam-note"><Settings2 size={16} /> المزوّد الآن «تجريبي»: الرسائل تُسجَّل ولا تُرسل فعليًا. لتفعيل الإرسال الحقيقي اضبط في ملف <b dir="ltr">.env</b>: <b dir="ltr">MSG_PROVIDER=twilio</b> مع بيانات حسابك (أو <b dir="ltr">MSG_PROVIDER=http</b> مع رابط بوابة رسائلك).</div>}
      {s?.live && <div className="signup-ok">المزوّد: <b>{s.provider === 'twilio' ? 'Twilio' : 'بوابة HTTP'}</b> · الرسائل النصية: {s.sms ? 'مفعّلة' : 'غير مضبوطة'} · واتساب: {s.whatsapp ? 'مفعّل' : 'غير مضبوط'} · تيليجرام: {s.telegram ? 'مفعّل' : 'متوقف'}</div>}

      <div className="proj-tools"><div className="row-tools" style={{ flexWrap: 'wrap' }}>
        <label className="search sm"><Search size={15} /><input value={f.q} onChange={(e) => set({ q: e.target.value })} placeholder="اسم أسرة، جوال، أو نص" /></label>
        <select className="inp" value={f.status} onChange={(e) => set({ status: e.target.value })} aria-label="الحالة"><option value="">كل الحالات</option>{Object.entries(STATUS).map(([k, v]) => <option key={k} value={k}>{v.t}</option>)}</select>
        <select className="inp" value={f.channel} onChange={(e) => set({ channel: e.target.value })} aria-label="الوسيلة"><option value="">كل الوسائل</option>{Object.entries(CH).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</select>
      </div></div>

      <Card title="الرسائل" hint={q.data ? `${N(q.data.total)} رسالة` : undefined} Icon={MessageSquareText} tone="sky" flush
        right={q.data && <div className="chips"><button className="ib" disabled={q.data.page <= 1} onClick={() => setF({ ...f, page: f.page - 1 })} aria-label="السابقة"><ChevronRight size={18} /></button><span className="muted" style={{ fontSize: 13 }}>{q.data.page} / {q.data.pages}</span><button className="ib" disabled={q.data.page >= q.data.pages} onClick={() => setF({ ...f, page: f.page + 1 })} aria-label="التالية"><ChevronLeft size={18} /></button></div>}>
        {!q.data ? <Skeleton h={300} /> : (
          <div className="scroll"><table>
            <thead><tr><th>الوقت</th><th>الأسرة</th><th>الوسيلة</th><th>النوع</th><th>الرسالة</th><th>النتيجة</th><th>بواسطة</th></tr></thead>
            <tbody>
              {q.data.rows.map((r) => (
                <tr key={r.id}>
                  <td className="muted">{ago(r.at)}</td>
                  <td>{r.family ? <Link to={`/households/${r.family.id}`}><b>{r.family.headName}</b></Link> : '—'}<small className="sub mono" dir="ltr">{r.phone}</small></td>
                  <td>{CH[r.channel] ?? r.channel}</td><td>{KIND[r.kind] ?? r.kind}</td>
                  <td style={{ maxWidth: 320 }}><span className="clamp2">{r.body}</span></td>
                  <td><Pill tone={STATUS[r.status]?.tone ?? 'sky'} dot>{STATUS[r.status]?.t ?? r.status}</Pill>{r.error && <small className="sub" style={{ color: 'var(--rose)' }}>{r.error}</small>}</td>
                  <td className="muted">{r.by}</td>
                </tr>
              ))}
              {!q.data.rows.length && <tr><td colSpan={7}><div className="empty">لا رسائل بعد.</div></td></tr>}
            </tbody>
          </table></div>
        )}
      </Card>
    </>
  );
}
