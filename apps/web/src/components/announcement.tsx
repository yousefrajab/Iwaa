import { AID_LABEL, QUOTA_LABEL, type AidType, type QuotaStage } from '@iwaa/shared';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BellRing, CalendarClock, Check, CircleCheck, Megaphone, Pencil, Send, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { dateAr, get, N, post } from '../lib/api';
import { Card, cx, Pill, type Tone } from './ui';

type A = {
  project: { id: number; name: string; donor: string; org: string; aidType: AidType; unit: string; quantity: number | null; note: string | null; deadline: string | null; publishedAt: string | null; stage: string; rules: { text: string; kind: 'BLOCK' | 'WARN' }[] };
  publisher: boolean; canManage: boolean;
  camps: { campId: number; camp: string; quota: number; stage: QuotaStage; label: string; submittedAt: string | null; reviewNote: string | null; nominated: number; approved: number; mine: boolean }[];
};
const TONE: Record<QuotaStage, Tone> = { PENDING: 'amber', PREPARING: 'sky', SUBMITTED: 'violet', APPROVED: 'pri', RETURNED: 'rose' };
const put = (path: string, body: unknown) => fetch(`/api/v1${path}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new Error(d.error ?? 'تعذّر الحفظ'); return d; });

/** The announcement: what arrived, its criteria and deadline, and where each camp stands (prepare → submit → approved). */
export function AnnouncementPanel({ projectId }: { projectId: number }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['announcement', projectId], queryFn: () => get<A>(`/projects/${projectId}/announcement`) });
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['announcement', projectId] }); void qc.invalidateQueries({ queryKey: ['aid', projectId] }); void qc.invalidateQueries({ queryKey: ['projects'] }); };
  const submit = useMutation({ mutationFn: (campId: number) => post(`/projects/${projectId}/camp/${campId}/submit`), onSuccess: refresh });
  const review = useMutation({ mutationFn: (b: { campId: number; decision: 'approve' | 'return'; note?: string }) => post(`/projects/${projectId}/camp/${b.campId}/review`, { decision: b.decision, note: b.note }), onSuccess: refresh });
  const quota = useMutation({ mutationFn: (b: { campId: number; quota: number }) => put(`/projects/${projectId}/camp/${b.campId}/quota`, { quota: b.quota }), onSuccess: refresh });
  const remind = useMutation({ mutationFn: () => post<{ reminded: number }>(`/projects/${projectId}/remind`) });
  const [err, setErr] = useState<string | null>(null);
  if (!q.data) return null;
  const { project: p, camps, publisher } = q.data;
  const left = p.deadline ? Math.ceil((new Date(p.deadline).getTime() - Date.now()) / 86400000) : null;
  const done = camps.filter((c) => c.stage === 'APPROVED').length;
  const todo = publisher ? [] : camps.filter((c) => c.mine && ['PENDING', 'PREPARING', 'RETURNED'].includes(c.stage));
  const fail = (e: unknown) => setErr((e as Error).message);

  return (
    <Card title="إعلان المساعدة" hint={`${p.org} · أُعلنت ${p.publishedAt ? dateAr(p.publishedAt) : 'مسودة'}`} Icon={Megaphone} tone="amber"
      right={publisher && <button className="btn sm" disabled={remind.isPending} onClick={() => remind.mutate()}><BellRing size={14} /> {remind.isSuccess ? `ذُكِّر ${remind.data.reminded} مخيم ✓` : 'تذكير المتأخرين'}</button>}>
      <div className="ann">
        <div className="ann-msg">
          <b>وصلت مساعدة من {p.donor}</b>
          <p>{AID_LABEL[p.aidType]}{p.quantity ? ` — ${N(p.quantity)} ${p.unit}` : ''}{p.note ? ` · ${p.note}` : ''}</p>
          <div className="ann-rules">{p.rules.map((r) => <Pill key={r.text} tone={r.kind === 'BLOCK' ? 'violet' : 'amber'}>{r.text}</Pill>)}</div>
        </div>
        {p.deadline && <div className={cx('ann-dl', left !== null && left < 0 && 'late')}><CalendarClock size={18} /><div><small>آخر موعد لرفع الأسماء</small><b>{dateAr(p.deadline)}</b><span>{left === null ? '' : left < 0 ? `تأخر ${-left} يوم` : left === 0 ? 'اليوم' : `بعد ${left} يوم`}</span></div></div>}
      </div>

      {todo.length > 0 && (
        <div className="ann-todo">
          {todo.map((c) => (
            <div key={c.campId}><b>مطلوب من {c.camp}:</b> {c.stage === 'RETURNED' ? <>عدّل الكشف حسب الملاحظة: <em>{c.reviewNote}</em></> : <>جهّز أسماء الأسر المستحقة ({N(c.quota)} {p.unit}) من «كشف المستفيدين» أدناه بالترشيح التلقائي ثم راجعها.</>}</div>
          ))}
        </div>
      )}

      <div className="scroll">
        <table>
          <thead><tr><th>المخيم</th><th>الحصة</th><th>جُهّز</th><th>الحالة</th><th /></tr></thead>
          <tbody>
            {camps.map((c) => (
              <tr key={c.campId} className={c.mine ? 'mine-row' : ''}>
                <td><b>{c.camp}</b>{c.reviewNote && c.stage === 'RETURNED' && <small className="sub q-note">{c.reviewNote}</small>}</td>
                <td className="num">{N(c.quota)}{publisher && <button className="ib sm" title="تعديل الحصة" onClick={() => { const v = prompt(`الحصة الجديدة لـ ${c.camp}:`, String(c.quota)); if (v && Number(v) >= 0) quota.mutate({ campId: c.campId, quota: Number(v) }, { onError: fail }); }}><Pencil size={12} /></button>}</td>
                <td className="num">{N(c.nominated + c.approved)} <small className="muted">/ {N(c.quota)}</small></td>
                <td><Pill tone={TONE[c.stage]} dot>{QUOTA_LABEL[c.stage]}</Pill></td>
                <td className="acts">
                  {c.mine && q.data.canManage && !publisher && ['PENDING', 'PREPARING', 'RETURNED'].includes(c.stage) && (
                    <button className="btn pri sm" disabled={submit.isPending || c.nominated + c.approved === 0} title={c.nominated + c.approved === 0 ? 'جهّز الأسماء أولًا' : undefined} onClick={() => { if (confirm(`رفع كشف ${N(c.nominated + c.approved)} أسرة لاعتماد الناشر؟ لن تتمكن من تعديله بعد الرفع.`)) submit.mutate(c.campId, { onError: fail }); }}><Send size={14} /> رفع الأسماء للاعتماد</button>
                  )}
                  {publisher && c.stage === 'SUBMITTED' && <>
                    <button className="btn pri sm" disabled={review.isPending} onClick={() => review.mutate({ campId: c.campId, decision: 'approve' }, { onError: fail })}><Check size={14} /> اعتماد</button>
                    <button className="btn sm" disabled={review.isPending} onClick={() => { const note = prompt('ما المطلوب تعديله؟'); if (note?.trim()) review.mutate({ campId: c.campId, decision: 'return', note }, { onError: fail }); }}><Undo2 size={14} /> إعادة للتعديل</button>
                  </>}
                  {c.stage === 'APPROVED' && <CircleCheck size={18} className="ok-t" />}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {publisher && <p className="muted" style={{ fontSize: 12.5, margin: '10px 0 0' }}>{done} من {camps.length} مخيمات معتمدة. يبدأ التسليم (من شريط المرحلة أعلاه) بعد اعتماد كل الكشوف.</p>}
      {(err || submit.isError || review.isError) && <div className="err-line">{err ?? (submit.error ?? review.error)?.message}</div>}
    </Card>
  );
}
