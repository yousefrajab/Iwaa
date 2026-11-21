import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, QrCode, Radio, TriangleAlert } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BigRing } from '../components/charts';
import { QrScanner } from '../components/qr';
import { Avatar, Card, Hero, Ico, Pill, Skeleton } from '../components/ui';
import { ApiError, get, N, post, timeAr } from '../lib/api';
import { useLiveConnected, useLiveDeliveries } from '../lib/live';
import { useSession } from '../lib/session';
import type { ProjectStage } from '@iwaa/shared';

type P = { id: number; name: string; stage: ProjectStage; unit: string; quota: number; accepted: number; delivered: number; camps: string[] };
type Result = { delivery: { id: number; at: string }; household: { id: number; code: string; headName: string; size: number }; project: string };

/** Field hand-over: pick the project, scan or type the household code, and the delivery is recorded and broadcast. */
export function DistributePage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const live = useLiveDeliveries();
  const connected = useLiveConnected();
  const [code, setCode] = useState(params.get('code') ?? '');
  const q = useQuery({ queryKey: ['projects'], queryFn: () => get<{ projects: P[] }>('/projects') });
  const delivering = (q.data?.projects ?? []).filter((p) => p.stage === 'DELIVERY');
  const pid = Number(params.get('project')) || delivering[0]?.id;
  const project = delivering.find((p) => p.id === pid);
  const m = useMutation({ mutationFn: (c: string) => post<Result>('/projects/deliveries', { projectId: pid, code: c }), onSuccess: () => setCode('') });
  const mine = live.filter((e) => e.projectName === project?.name);
  // The camera reports each code once; it is shown in the box and confirmed straight away.
  const mutate = useRef(m.mutate);
  mutate.current = m.mutate;
  const onScan = useCallback((c: string) => { setCode(c); mutate.current(c); }, []);

  return (
    <>
      <Hero title="التسليم الميداني" sub="امسح بطاقة الأسرة أو اكتب رمزها. يتحقق النظام من الحصة ومن عدم التكرار، ثم يسجّل الاستلام ويظهر فورًا على كل الخرائط واللوحات."
        actions={<span className="tag"><span className={`pulse${connected ? '' : ' off'}`} />{connected ? 'متصل · يُبث مباشرة' : 'جارٍ الاتصال'}</span>}>
        <div className="chips">
          {delivering.map((p) => <button key={p.id} className="hbtn" style={p.id === pid ? { background: '#fff', color: 'var(--h1)' } : undefined} onClick={() => { const n = new URLSearchParams(params); n.set('project', String(p.id)); setParams(n); m.reset(); }}>{p.name}</button>)}
          {user?.camp && <span className="tag">{user.camp.name}</span>}
        </div>
      </Hero>
      {!q.data ? <Skeleton h={360} /> : !project ? <div className="card"><div className="empty">لا يوجد مشروع في مرحلة التسليم ضمن نطاقك الآن.</div></div> : (
        <>
          <div className="grid g-11">
            <Card title="تأكيد الاستلام" hint={`المشروع: ${project.name}`} Icon={QrCode}>
              <div style={{ display: 'flex', gap: 24, alignItems: 'center', flexWrap: 'wrap' }}>
                <QrScanner onCode={onScan} paused={m.isPending} />
                <div style={{ flex: 1, minWidth: 240, display: 'flex', flexDirection: 'column', gap: 12 }}>
                  <b className="font-display">شغّل الكاميرا ووجّهها نحو بطاقة الأسرة</b>
                  <span className="muted" style={{ fontSize: 13 }}>يُسجَّل التسليم تلقائيًا لحظة قراءة الرمز، ويهتز الجوال. أو اكتب الرمز المطبوع، مثل <span className="mono">IW-10001</span></span>
                  <form onSubmit={(e) => { e.preventDefault(); if (code.trim()) m.mutate(code.trim()); }} style={{ display: 'flex', gap: 8 }}>
                    <input className="inp mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="IW-00000" style={{ flex: 1, height: 44, fontSize: 15 }} aria-label="رمز الأسرة" />
                    <button className="btn pri" type="submit" disabled={m.isPending} style={{ height: 44 }}><CircleCheck size={16} />{m.isPending ? 'جارٍ…' : 'تأكيد'}</button>
                  </form>
                  {m.isSuccess && (
                    <div style={{ background: 'var(--pri-soft)', borderRadius: 14, padding: 14, display: 'flex', gap: 12, alignItems: 'center' }}>
                      <Ico Icon={CircleCheck} tone="pri" size={18} small />
                      <div><b style={{ color: 'var(--pri)', display: 'block' }}>تم التسليم وسُجّل الإثبات</b><Link className="link" to={`/households/${m.data.household.id}`}>{m.data.household.headName}</Link><span className="muted" style={{ fontSize: 12.5 }}> · {m.data.household.size} أفراد · رقم العملية <span className="mono">TX-{m.data.delivery.id}</span></span></div>
                    </div>
                  )}
                  {m.isError && (
                    <div role="alert" style={{ background: (m.error as ApiError).status === 409 ? 'var(--amber-soft)' : 'var(--rose-soft)', borderRadius: 14, padding: 14, display: 'flex', gap: 12, alignItems: 'center' }}>
                      <Ico Icon={TriangleAlert} tone={(m.error as ApiError).status === 409 ? 'amber' : 'rose'} size={18} small /><span style={{ fontSize: 13.5 }}>{m.error.message}</span>
                    </div>
                  )}
                </div>
              </div>
            </Card>
            <Card title="تقدّم التسليم" Icon={Clock} tone="teal">
              <div style={{ display: 'flex', gap: 22, alignItems: 'center', flexWrap: 'wrap' }}>
                <BigRing done={project.delivered + mine.length} total={project.accepted || project.quota} />
                <div className="kv" style={{ flex: 1, minWidth: 200 }}>
                  <div><span>مقبولة للاستلام</span><b>{N(project.accepted || project.quota)}</b></div>
                  <div><span>سُلّمت</span><b>{N(project.delivered + mine.length)}</b></div>
                  <div><span>متبقية</span><b>{N(Math.max(0, (project.accepted || project.quota) - project.delivered - mine.length))}</b></div>
                  <div><span>المخيمات</span><b>{project.camps.join('، ')}</b></div>
                </div>
              </div>
            </Card>
          </div>
          <Card title="البث المباشر" hint="كل عمليات التسليم في نطاقك لحظة حدوثها" Icon={Radio} tone="sky" right={<Pill tone="pri">{live.length}</Pill>}>
            <div className="feed">
              {live.slice(0, 12).map((e) => <Link key={e.id} to={`/households/${e.householdId}`} className="new"><Avatar name={e.headName} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block' }}>{e.headName}</b><small className="muted">{e.campName} · {e.projectName}</small></div><span className="mono muted">{e.householdCode}</span><small className="muted num">{timeAr(e.at)}</small></Link>)}
              {!live.length && <div className="empty">بانتظار أول عملية تسليم…</div>}
            </div>
          </Card>
        </>
      )}
    </>
  );
}
