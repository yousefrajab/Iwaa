import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CircleCheck, Copy, Fingerprint, MapPinned, Phone, ScanSearch, ShieldAlert, Siren, Truck, Undo2, UserX } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Pill, Skeleton } from '../components/ui';
import { get, N, post } from '../lib/api';

type Fam = { id: number; code: string; headName: string; camp: string };
type A = { key: string; type: string; label: string; severity: 'high' | 'medium' | 'low'; title: string; detail: string; score: number | null; state: 'open' | 'confirmed' | 'dismissed'; note: string | null; households: Fam[] };
type R = { types: Record<string, string>; counts: Record<string, number>; totals: { open: number; confirmed: number; dismissed: number }; alerts: A[] };
const ICON: Record<string, typeof Phone> = { SHARED_PHONE: Phone, SAME_TENT: MapPinned, DUPLICATE_PERSON: Fingerprint, SIMILAR_PERSON: ScanSearch, DOUBLE_AID: Truck, RAPID_AGENT: Siren, REJECTED_RECEIVED: UserX };
const SEV = { high: { t: 'خطورة عالية', tone: 'rose' }, medium: { t: 'متوسطة', tone: 'amber' }, low: { t: 'منخفضة', tone: 'sky' } } as const;

/** Duplicate and fraud signals found in the data: oversight confirms a problem or dismisses it with a reason. */
export function AlertsPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState<'open' | 'confirmed' | 'dismissed'>('open');
  const [type, setType] = useState('');
  const q = useQuery({ queryKey: ['alerts', status, type], queryFn: () => get<R>(`/alerts?status=${status}${type ? `&type=${type}` : ''}`) });
  const review = useMutation({
    mutationFn: (v: { key: string; status: 'CONFIRMED' | 'DISMISSED' | 'OPEN'; note?: string }) => post('/alerts/review', v),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['alerts'] }),
  });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <>
      <Hero title="التنبيهات والاشتباه" sub="أنماط مريبة يكتشفها النظام من البيانات: جوال مشترك، خيمتان في نفس المكان، شخص مكرر (حتى باختلاف الإملاء)، استلام مزدوج، تسليم سريع غير طبيعي. تتحقق منها وتؤكد المشكلة أو تستبعدها بسبب.">
        {d && (
          <Glass>
            <GlassKpi label="تنبيهات مفتوحة" Icon={ShieldAlert} value={N(d.totals.open)} note="بانتظار التحقق" />
            <GlassKpi label="تأكدت كمشكلة" Icon={BadgeCheck} value={N(d.totals.confirmed)} note="تحتاج إجراءً" />
            <GlassKpi label="استُبعدت" Icon={CircleCheck} value={N(d.totals.dismissed)} note="سليمة" tone="up" />
          </Glass>
        )}
      </Hero>

      <div className="tabs-bar">
        {([['open', 'مفتوحة'], ['confirmed', 'مؤكدة'], ['dismissed', 'مستبعدة']] as const).map(([k, l]) => <button key={k} className={`tab${status === k ? ' on' : ''}`} onClick={() => setStatus(k)}>{l}{d && <em className="badge-n static">{d.totals[k]}</em>}</button>)}
      </div>
      {d && (
        <div className="chips" style={{ marginBottom: 6 }}>
          <button className={`chipbtn${!type ? ' on' : ''}`} onClick={() => setType('')}>كل الأنواع</button>
          {Object.entries(d.types).map(([t, l]) => <button key={t} className={`chipbtn${type === t ? ' on' : ''}`} onClick={() => setType(type === t ? '' : t)}>{l} <b>{N(d.counts[t] ?? 0)}</b></button>)}
        </div>
      )}

      {!d ? <Skeleton h={300} /> : !d.alerts.length ? <Card title="لا شيء هنا" Icon={CircleCheck} tone="teal"><div className="empty">لا تنبيهات في هذه الفئة. 👌</div></Card> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {d.alerts.map((a) => {
            const I = ICON[a.type] ?? ShieldAlert;
            return (
              <div key={a.key} className={`alert-card sev-${a.severity}`}>
                <div className="alert-h"><span className="ico rose sm"><I size={16} /></span><b>{a.title}</b><Pill tone={SEV[a.severity].tone}>{SEV[a.severity].t}</Pill>{a.score != null && <Pill tone={a.score >= 90 ? 'rose' : 'amber'}>درجة الاشتباه <span className="score-pill">{a.score}%</span></Pill>}<small className="muted">{a.label}</small></div>
                <p>{a.detail}</p>
                <div className="chips">{a.households.map((h) => <Link key={h.id} className="chipbtn" to={`/households/${h.id}`}><Copy size={12} /> {h.headName} <small className="mono">{h.code}</small> · {h.camp}</Link>)}</div>
                {a.note && <small className="muted">الملاحظة: {a.note}</small>}
                <div className="alert-acts">
                  {a.state === 'open' ? (
                    <>
                      <button className="btn sm" disabled={review.isPending} onClick={() => { const n = prompt('ماذا وجدت؟ (اختياري)') ?? undefined; review.mutate({ key: a.key, status: 'CONFIRMED', note: n || undefined }); }}><BadgeCheck size={14} /> تأكدت: مشكلة حقيقية</button>
                      <button className="btn sm" disabled={review.isPending} onClick={() => { const n = prompt('لماذا هي سليمة؟ (إجباري)'); if (n?.trim()) review.mutate({ key: a.key, status: 'DISMISSED', note: n }); }}><CircleCheck size={14} /> استبعاد: سليمة</button>
                    </>
                  ) : <button className="btn sm" disabled={review.isPending} onClick={() => review.mutate({ key: a.key, status: 'OPEN' })}><Undo2 size={14} /> إعادة فتحه</button>}
                </div>
              </div>
            );
          })}
          {review.isError && <div className="err-line">{(review.error as Error).message}</div>}
        </div>
      )}
    </>
  );
}
