import { useMutation, useQuery } from '@tanstack/react-query';
import { CircleCheck, Clock, CloudOff, CloudUpload, QrCode, Radio, RefreshCw, Smartphone, TriangleAlert, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BigRing } from '../components/charts';
import { QrScanner } from '../components/qr';
import { Avatar, Card, Hero, Ico, Pill, Skeleton } from '../components/ui';
import { ApiError, get, N, post, timeAr } from '../lib/api';
import { useLiveConnected, useLiveDeliveries } from '../lib/live';
import { dropQueued, enqueue, loadPack, refreshPack, syncQueue, useAutoSync, useOnline, useQueue, useSyncing, type Pack } from '../lib/offline';
import { useSession } from '../lib/session';
import type { ProjectStage } from '@iwaa/shared';

type P = { id: number; name: string; stage: ProjectStage; unit: string; quota: number; accepted: number; delivered: number; camps: string[] };
type Result = { delivery: { id: number; at: string }; household: { id: number; code: string; headName: string; size: number }; project: string; offline?: false } | { offline: true; head?: string; size?: number; slotAt: string | null; code: string };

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
  const online = useOnline();
  const waiting = useQueue();
  const syncing = useSyncing();
  useAutoSync();
  const [pack, setPack] = useState<Pack | null>(null);
  useEffect(() => {
    if (!pid) return;
    setPack(loadPack(pid));
    if (online) void refreshPack(pid).then(setPack).catch(() => {});
  }, [pid, online]);
  // Online: the server checks and records. No network: the phone checks against the saved list and queues it.
  const m = useMutation({
    mutationFn: async (c: string): Promise<Result> => {
      if (navigator.onLine) {
        try { return await post<Result>('/projects/deliveries', { projectId: pid, code: c }); } catch (e) { if ((e as ApiError).status !== 0) throw e; }
      }
      return { offline: true, code: c, ...enqueue(pid!, c) };
    },
    onSuccess: () => setCode(''),
    // React Query pauses requests while offline; this one handles being offline itself.
    networkMode: 'always',
  });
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
                  {m.isSuccess && m.data.offline && (
                    <div style={{ background: 'var(--violet-soft)', borderRadius: 14, padding: 14, display: 'flex', gap: 12, alignItems: 'center' }}>
                      <Ico Icon={Smartphone} tone="violet" size={18} small />
                      <div><b style={{ color: 'var(--violet)', display: 'block' }}>سُجّل على الجهاز — يُرفع تلقائيًا عند عودة الاتصال</b><span className="muted" style={{ fontSize: 12.5 }}>{m.data.head ?? m.data.code}{m.data.size ? ` · ${m.data.size} أفراد` : ''}</span></div>
                    </div>
                  )}
                  {m.isSuccess && !m.data.offline && (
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
          <OfflineCard online={online} pack={pack} waiting={waiting.filter((w) => w.projectId === pid)} syncing={syncing} refresh={() => pid && void refreshPack(pid).then(setPack)} />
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

function OfflineCard({ online, pack, waiting, syncing, refresh }: { online: boolean; pack: Pack | null; waiting: ReturnType<typeof useQueue>; syncing: boolean; refresh: () => void }) {
  const failed = waiting.filter((w) => w.error);
  return (
    <Card title={online ? 'جاهز للعمل دون إنترنت' : 'تعمل الآن دون إنترنت'} hint={online ? 'الكشف المعتمد محفوظ على هذا الجهاز؛ إن انقطع الاتصال يستمر التسليم ويُرفع لاحقًا' : 'تُحفظ عمليات التسليم على الجهاز وتُرفع تلقائيًا حين يعود الاتصال'} Icon={online ? Smartphone : CloudOff} tone={online ? 'teal' : 'amber'}
      right={<div className="row-tools">
        {online && <button className="btn sm" onClick={refresh}><RefreshCw size={14} /> تحديث الكشف</button>}
        {!!waiting.length && online && <button className="btn pri sm" disabled={syncing} onClick={() => void syncQueue()}><CloudUpload size={14} /> {syncing ? 'جارٍ الرفع…' : `رفع الآن (${waiting.length - failed.length})`}</button>}
      </div>}>
      <div className="kv">
        <div><span>الكشف على الجهاز</span><b>{pack ? (pack.listed ? `${N(pack.households.length)} أسرة معتمدة` : 'كل الأسر المتحقق منها') : '—'}</b></div>
        <div><span>آخر تحديث</span><b>{pack ? timeAr(pack.at) : '—'}</b></div>
        <div><span>بانتظار الرفع</span><b style={{ color: waiting.length ? 'var(--violet)' : undefined }}>{N(waiting.length - failed.length)}</b></div>
        <div><span>الاتصال</span><b style={{ color: online ? 'var(--pri)' : 'var(--amber)' }}>{online ? 'متصل' : 'غير متصل'}</b></div>
      </div>
      {!!failed.length && (
        <div className="queue-failed">
          <b>رفضها الخادم ({failed.length}) — راجعها:</b>
          {failed.map((f) => <div key={f.clientId}><span className="mono">{f.code}</span> {f.head} — <span className="err-t">{f.error}</span><button className="ib sm" onClick={() => dropQueued(f.clientId)} aria-label="حذف"><X size={13} /></button></div>)}
        </div>
      )}
    </Card>
  );
}
