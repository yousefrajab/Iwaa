import { useMutation, useQuery } from '@tanstack/react-query';
import { Bot, Send, Sparkles } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { Card, Hero } from '../components/ui';
import { Mic, joinText } from '../components/voice';
import { get, N, post } from '../lib/api';

type Row = { id: number; code: string; headName: string; camp: string; size: number; vulnerability: number };
type Reply = { answer: string; rows: Row[]; listedTotal: number; tools: string[] };
type Turn = { q: string; a?: string; rows?: Row[]; total?: number; error?: string };

const IDEAS = ['كم أسرة تعيلها امرأة في مخيماتي؟', 'كم أسرة هشاشتها حرجة ولم تستلم أي مساعدة؟', 'أعطني أكثر 10 أسر هشاشة', 'كيف تقدّم تسليم المشاريع الجارية؟', 'كم أسرة فيها أيتام وأطفال دون 5 سنوات؟', 'قارن عدد الأسر بين المخيمات'];

/** Ask the data in Arabic. The assistant works through safe, scoped queries; it never sees names or ID numbers. */
export function AssistantPage() {
  const status = useQuery({ queryKey: ['ai-status'], queryFn: () => get<{ enabled: boolean; remaining: number }>('/ai/status') });
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const end = useRef<HTMLDivElement>(null);
  const ask = useMutation({
    mutationFn: (q: string) => post<Reply>('/ai/ask', { question: q, history: turns.filter((t) => t.a).slice(-3).map((t) => ({ q: t.q, a: t.a!.slice(0, 1500) })) }),
    onSuccess: (r, q) => { setTurns((t) => t.map((x, i) => (i === t.length - 1 && x.q === q ? { ...x, a: r.answer, rows: r.rows, total: r.listedTotal } : x))); void status.refetch(); },
    onError: (e, q) => setTurns((t) => t.map((x, i) => (i === t.length - 1 && x.q === q ? { ...x, error: (e as Error).message } : x))),
  });
  useEffect(() => { end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns]);
  const send = (q: string) => { q = q.trim(); if (q.length < 2 || ask.isPending) return; setTurns((t) => [...t, { q }]); setText(''); ask.mutate(q); };
  const off = status.data && !status.data.enabled;
  return (
    <>
      <Hero title="مساعد إيواء الذكي" sub="اسأل بالعربية عن الأسر والمساعدات في مخيماتك وسيجيبك من بيانات المنصة الفعلية. لا يرى المساعد أسماء الأسر ولا أرقام الهوية، ويعمل ضمن صلاحياتك ونطاقك فقط." />
      {off && (
        <Card title="المساعد غير مفعّل بعد" Icon={Bot} tone="amber">
          <p style={{ margin: 0 }}>يحتاج المساعد إلى مفتاح خدمة الذكاء الاصطناعي. يضيف مدير النظام في ملف إعدادات الخادم السطر <code className="mono">GEMINI_API_KEY=…</code> (نفس مفتاح مشروع بلّغ، من Google AI Studio) ثم يعيد تشغيل الخادم. (الميزات الأخرى: أولوية الأسر والتنبيهات تعمل دون مفتاح.)</p>
        </Card>
      )}
      <div className="ai-wrap">
        {!turns.length && (
          <Card title="جرّب أن تسأل" Icon={Sparkles} tone="violet">
            <div className="ai-chips">{IDEAS.map((i) => <button key={i} className="ai-chip" disabled={!!off} onClick={() => send(i)}>{i}</button>)}</div>
          </Card>
        )}
        {turns.map((t, i) => (
          <div key={i} className="ai-msg">
            <div className="ai-q">{t.q}</div>
            <div className="ai-a">
              {t.error ? <span className="err-line">{t.error}</span> : t.a === undefined ? <span className="muted">جارٍ التفكير وفحص البيانات…</span> : t.a}
              {!!t.rows?.length && (
                <div className="scroll"><table>
                  <thead><tr><th>الأسرة</th><th>المخيم</th><th>الأفراد</th><th>الهشاشة</th></tr></thead>
                  <tbody>{t.rows.map((r) => <tr key={r.id}><td><Link to={`/households/${r.id}`}><b>{r.headName}</b></Link> <small className="mono muted">{r.code}</small></td><td>{r.camp}</td><td className="num">{r.size}</td><td className="num">{r.vulnerability}</td></tr>)}</tbody>
                </table>{(t.total ?? 0) > t.rows.length && <small className="muted">يُعرض {N(t.rows.length)} من {N(t.total!)}.</small>}</div>
              )}
            </div>
          </div>
        ))}
        <div ref={end} />
        <form className="ai-ask" onSubmit={(e) => { e.preventDefault(); send(text); }}>
          <textarea rows={1} value={text} onChange={(e) => setText(e.target.value)} placeholder="اكتب سؤالك أو اضغط الميكروفون وتكلّم…" maxLength={500} disabled={!!off} onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); send(text); } }} />
          <Mic onText={(t) => setText((v) => joinText(v, t))} label="تحدّث" />
          <button className="btn pri" disabled={!!off || ask.isPending || text.trim().length < 2}><Send size={15} /> إرسال</button>
        </form>
        <small className="ai-note">الإجابات مبنية على بيانات المنصة لحظة السؤال، وتبقى مساعدة للمراجعة لا بديلًا عن قرار الموظف. {status.data?.enabled ? `المتبقي لك اليوم: ${status.data.remaining} سؤال.` : ''}</small>
      </div>
    </>
  );
}
