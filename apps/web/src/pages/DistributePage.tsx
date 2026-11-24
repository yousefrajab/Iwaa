import { AID_LABEL, type AidType, type ProjectStage } from '@iwaa/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Baby, Banknote, Package, CircleCheck, Clock, CloudOff, CloudUpload, Droplets, PackageCheck, QrCode, Radio, RefreshCw, Repeat, Shirt, ShoppingBasket, Smartphone, Sparkles, Tent, TriangleAlert, X, type LucideIcon } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { BigRing, Ring } from '../components/charts';
import { QrScanner } from '../components/qr';
import { Avatar, Card, cx, Hero, Pill, Skeleton } from '../components/ui';
import { ApiError, dateAr, get, N, post, timeAr } from '../lib/api';
import { useLiveConnected, useLiveDeliveries } from '../lib/live';
import { dropQueued, enqueue, loadPack, refreshPack, syncQueue, useAutoSync, useOnline, useQueue, useSyncing, type Pack } from '../lib/offline';
import { useSession } from '../lib/session';

type P = { id: number; name: string; stage: ProjectStage; aidType: AidType; unit: string; org: { name: string; color: string }; quota: number; accepted: number; delivered: number; camps: string[]; endsAt: string };
type Check = { status: string; ok: boolean; message: string; family: { id: number; code: string; headName: string; size: number; camp: string; section: { name: string; color: string } | null; shelterUnit: string | null; faces?: { name: string; relation: string; photo: string | null }[] } | null; slotAt?: string | null; offline?: boolean };
type Done = { offline: boolean; head: string; size?: number; code: string; tx?: number; id?: number };

export const AID_ICON: Record<AidType, LucideIcon> = { FOOD: ShoppingBasket, SHELTER: Tent, WATER: Droplets, HYGIENE: Sparkles, BABY: Baby, CLOTHES: Shirt, CASH: Banknote , OTHER: Package};
const KEY_PARCEL = 'iwaa-parcel', KEY_AUTO = 'iwaa-auto-confirm';
const store = { get: (k: string) => { try { return localStorage.getItem(k); } catch { return null; } }, set: (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } } };

/**
 * Field hand-over in three steps: choose the parcel you are handing out, scan the family's card (or tent
 * label), see who it is and whether they are entitled, then confirm. Works offline too.
 */
export function DistributePage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const live = useLiveDeliveries();
  const connected = useLiveConnected();
  const q = useQuery({ queryKey: ['projects'], queryFn: () => get<{ projects: P[] }>('/projects') });
  const delivering = (q.data?.projects ?? []).filter((p) => p.stage === 'DELIVERY');
  const chosen = Number(params.get('project')) || Number(store.get(KEY_PARCEL)) || 0;
  const project = delivering.find((p) => p.id === chosen);
  // Choosing none must also clear the remembered parcel, or the page would pick it again straight away.
  const choose = (id: number | null) => { store.set(KEY_PARCEL, id ? String(id) : '0'); setParams(id ? { project: String(id) } : {}); };

  return (
    <>
      <Hero title="التسليم الميداني" sub="اختر الطرد الذي توزّعه، ثم امسح بطاقة الأسرة أو ملصق خيمتها: تظهر الأسرة وهل تستحق، وتؤكد التسليم بلمسة."
        actions={<span className="tag"><span className={`pulse${connected ? '' : ' off'}`} />{connected ? 'متصل · يُبث مباشرة' : 'جارٍ الاتصال'}</span>}>
        {user?.camp && <span className="tag">{user.camp.name}</span>}
      </Hero>
      {!q.data ? <Skeleton h={360} /> : !delivering.length ? (
        <div className="card"><div className="empty">لا يوجد طرد للتسليم الآن — لا مشروع في مرحلة التسليم ضمن نطاقك.</div></div>
      ) : !project ? (
        <ParcelPicker list={delivering} pick={choose} />
      ) : (
        <Handout key={project.id} project={project} change={() => choose(null)} live={live} />
      )}
    </>
  );
}

/** Step 1: which parcel are you handing out? */
function ParcelPicker({ list, pick }: { list: P[]; pick: (id: number) => void }) {
  return (
    <Card title="اختر الطرد الذي ستسلّمه" hint="يُحفظ اختيارك على هذا الجهاز حتى تغيّره" Icon={PackageCheck} tone="pri">
      <div className="parcels">
        {list.map((p) => {
          const Icon = AID_ICON[p.aidType], total = Math.max(p.accepted, p.quota), left = Math.max(0, total - p.delivered);
          return (
            <button key={p.id} className="parcel" onClick={() => pick(p.id)}>
              <span className={`parcel-ico ${p.aidType.toLowerCase()}`}><Icon size={30} /></span>
              <div className="parcel-b">
                <b>{p.unit} — {AID_LABEL[p.aidType]}</b>
                <span>{p.name}</span>
                <small>حتى {dateAr(p.endsAt)}</small>
              </div>
              <div className="parcel-n"><Ring value={total ? Math.min(1, p.delivered / total) : 0} label={`${total ? Math.min(100, Math.round((p.delivered / total) * 100)) : 0}%`} ok size={64} /><small>متبقٍ <b>{N(left)}</b></small></div>
            </button>
          );
        })}
      </div>
    </Card>
  );
}

/** Steps 2 and 3: scan, check, confirm — with the chosen parcel shown all the time. */
function Handout({ project, change, live }: { project: P; change: () => void; live: ReturnType<typeof useLiveDeliveries> }) {
  const Icon = AID_ICON[project.aidType];
  const online = useOnline();
  const waiting = useQueue();
  const syncing = useSyncing();
  useAutoSync();
  const [pack, setPack] = useState<Pack | null>(null);
  const [code, setCode] = useState('');
  const [check, setCheck] = useState<Check | null>(null);
  const [done, setDone] = useState<Done | null>(null);
  const [auto, setAuto] = useState(store.get(KEY_AUTO) === '1');
  useEffect(() => { setPack(loadPack(project.id)); if (online) void refreshPack(project.id).then(setPack).catch(() => {}); }, [project.id, online]);
  const mine = live.filter((e) => e.projectName === project.name);
  const total = Math.max(project.accepted, project.quota), delivered = project.delivered + mine.length;
  // Everyone entitled already has it: nothing left to scan.
  const complete = total > 0 && delivered >= total;

  /** Who is it and may they receive? Online from the server, offline from the list saved on the phone. */
  const lookup = useMutation({
    mutationFn: async (c: string): Promise<Check> => {
      if (navigator.onLine) {
        try { return await get<Check>(`/projects/${project.id}/check?code=${encodeURIComponent(c)}`); } catch (e) { if ((e as ApiError).status !== 0) throw e; }
      }
      const p = loadPack(project.id), h = p?.households.find((x) => x.code === c);
      const fam = h ? { id: 0, code: c, headName: h.head, size: h.size, camp: '', section: null, shelterUnit: null } : null;
      if (p?.listed && !h) return { status: 'not_listed', ok: false, message: 'ليست في الكشف المعتمد المحفوظ على الجهاز.', family: null, offline: true };
      if (h?.delivered) return { status: 'delivered', ok: false, message: 'استلمت هذا الطرد مسبقًا.', family: fam, offline: true };
      if (waiting.some((w) => w.projectId === project.id && w.code === c)) return { status: 'queued', ok: false, message: 'سُلّمت على هذا الجهاز وبانتظار الرفع.', family: fam, offline: true };
      return { status: 'ok', ok: true, message: 'مستحقة (تحقق من الكشف المحفوظ على الجهاز).', family: fam ?? { id: 0, code: c, headName: c, size: 0, camp: '', section: null, shelterUnit: null }, slotAt: h?.slotAt ?? null, offline: true };
    },
    networkMode: 'always',
  });
  const give = useMutation({
    mutationFn: async (c: string): Promise<Done> => {
      if (navigator.onLine) {
        try { const r = await post<{ delivery: { id: number }; household: { id: number; headName: string; size: number } }>('/projects/deliveries', { projectId: project.id, code: c }); return { offline: false, head: r.household.headName, size: r.household.size, code: c, tx: r.delivery.id, id: r.household.id }; }
        catch (e) { if ((e as ApiError).status !== 0) throw e; }
      }
      const r = enqueue(project.id, c);
      return { offline: true, head: r.head ?? c, size: r.size, code: c };
    },
    networkMode: 'always',
    onSuccess: (d) => { setDone(d); setCheck(null); setCode(''); navigator.vibrate?.([60, 40, 60]); },
  });

  const autoRef = useRef(auto); autoRef.current = auto;
  const scan = useCallback(async (raw: string) => {
    const c = (raw.toUpperCase().match(/IW-\d{4,6}|\b\d{9}\b/) ?? [raw.toUpperCase()])[0]!;
    setCode(c); setDone(null); give.reset();
    try {
      const r = await lookup.mutateAsync(c);
      setCheck(r);
      if (r.ok && autoRef.current) give.mutate(c);
    } catch { setCheck(null); }
  }, [lookup, give]);
  const scanRef = useRef(scan); scanRef.current = scan;
  const onCode = useCallback((c: string) => { void scanRef.current(c); }, []);

  return (
    <>
      <div className="now-giving">
        <span className={`parcel-ico ${project.aidType.toLowerCase()}`}><Icon size={26} /></span>
        <div><small>تسلّم الآن</small><b>{project.unit} — {AID_LABEL[project.aidType]}</b><span>{project.name}</span></div>
        <div className="ng-n"><b>{N(Math.max(0, total - delivered))}</b><small>متبقٍ من {N(total)}</small></div>
        <button className="btn" onClick={change}><Repeat size={15} /> تغيير الطرد</button>
      </div>

      {complete && (
        <div className="give-card ok" style={{ marginBottom: 14 }}>
          <div className="gc-status big"><CircleCheck size={22} /><b>اكتمل توزيع هذا الطرد ✓</b></div>
          <span>سُلّم {N(delivered)} من أصل {N(total)}، ولا أسر مستحقة متبقية.</span>
          <div className="gc-actions"><button className="btn pri" onClick={change}><Repeat size={15} /> اختيار طرد آخر</button></div>
        </div>
      )}
      <div className={complete ? undefined : 'grid g-11'}>
        {!complete && <Card title="امسح البطاقة أو ملصق الخيمة" Icon={QrCode} tone="violet"
          right={<label className="check" title="تسليم فوري بعد المسح للأسر المستحقة"><input type="checkbox" checked={auto} onChange={(e) => { setAuto(e.target.checked); store.set(KEY_AUTO, e.target.checked ? '1' : '0'); }} /> تسليم فوري</label>}>
          <div className="scan-stack">
            <QrScanner onCode={onCode} paused={lookup.isPending || give.isPending || (!!check && !auto)} />
            <form className="code-row" onSubmit={(e) => { e.preventDefault(); if (code.trim()) void scan(code.trim()); }}>
              <input className="inp mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="أو اكتب رقم الهوية (9 أرقام)" aria-label="رمز الأسرة" />
              <button className="btn" type="submit" disabled={lookup.isPending}>عرض</button>
            </form>
          </div>
        </Card>}

        <div className="give-col">
          {!complete && lookup.isError && <div className="give-card bad"><TriangleAlert size={22} /><div><b>تعذّر التعرف على الرمز</b><span>{lookup.error.message}</span></div></div>}
          {!complete && check && (
            <div className={cx('give-card', check.ok ? 'ok' : check.status === 'delivered' || check.status === 'queued' ? 'warn' : 'bad')}>
              <div className="gc-fam">
                <Avatar name={check.family?.headName ?? '?'} photo={check.family?.faces?.[0]?.photo} small={false} />
                <div>
                  <b>{check.family?.headName ?? code}</b>
                  <span className="mono">{check.family?.code ?? code}{check.family?.size ? ` · ${check.family.size} أفراد` : ''}</span>
                  {check.family?.section && <span className="sec-chip" style={{ background: check.family.section.color }}>القاطع {check.family.section.name}</span>}
                </div>
              </div>
              {!!check.family?.faces?.length && <div className="faces" aria-label="الصور المسجّلة للأسرة">{check.family.faces.map((x) => <figure key={x.name}><img src={x.photo ?? ''} alt={x.name} /><figcaption>{x.name.split(' ')[0]} · {x.relation}</figcaption></figure>)}</div>}
              <div className="gc-status">{check.ok ? <CircleCheck size={18} /> : <TriangleAlert size={18} />}<span>{check.message}{check.slotAt ? ` · موعدها ${timeAr(check.slotAt)}` : ''}{check.offline ? ' (دون إنترنت)' : ''}</span></div>
              {check.ok ? (
                <div className="gc-actions">
                  <button className="btn pri big" disabled={give.isPending} onClick={() => give.mutate(check.family?.code ?? code)}><PackageCheck size={20} /> {give.isPending ? 'جارٍ التسجيل…' : `سلّم ${project.unit}`}</button>
                  <button className="btn" onClick={() => { setCheck(null); setCode(''); }}><X size={15} /> إلغاء</button>
                </div>
              ) : <button className="btn" onClick={() => { setCheck(null); setCode(''); }}>مسح أسرة أخرى</button>}
              {give.isError && <div className="err-line">{give.error.message}</div>}
            </div>
          )}
          {!complete && done && (
            <div className={cx('give-card', done.offline ? 'queued' : 'ok')}>
              <div className="gc-status big">{done.offline ? <Smartphone size={22} /> : <CircleCheck size={22} />}<b>{done.offline ? 'سُجّل على الجهاز — يُرفع عند عودة الاتصال' : `تم تسليم ${project.unit} ✓`}</b></div>
              <span>{done.id ? <Link className="link" to={`/households/${done.id}`}>{done.head}</Link> : done.head}{done.size ? ` · ${done.size} أفراد` : ''}{done.tx ? <> · رقم العملية <span className="mono">TX-{done.tx}</span></> : ''}</span>
              <small className="muted">امسح الأسرة التالية.</small>
            </div>
          )}
          {!complete && !check && !done && !lookup.isError && <div className="give-card idle"><QrCode size={30} /><b>بانتظار المسح</b><span>وجّه الكاميرا إلى بطاقة الأسرة أو ملصق خيمتها.</span></div>}
          <Card title="تقدّم التسليم" Icon={Clock} tone="teal">
            <div style={{ display: 'flex', gap: 18, alignItems: 'center', flexWrap: 'wrap' }}>
              <BigRing done={delivered} total={total} />
              <div className="kv" style={{ flex: 1, minWidth: 180 }}>
                <div><span>المستحقون</span><b>{N(total)}</b></div>
                <div><span>سُلّم</span><b>{N(delivered)}</b></div>
                <div><span>المخيمات</span><b>{project.camps.join('، ')}</b></div>
              </div>
            </div>
          </Card>
        </div>
      </div>
      <OfflineCard online={online} pack={pack} waiting={waiting.filter((w) => w.projectId === project.id)} syncing={syncing} refresh={() => void refreshPack(project.id).then(setPack)} />
      <Card title="البث المباشر" hint="كل عمليات التسليم في نطاقك لحظة حدوثها" Icon={Radio} tone="sky" right={<Pill tone="pri">{live.length}</Pill>}>
        <div className="feed">
          {live.slice(0, 12).map((e) => <Link key={e.id} to={`/households/${e.householdId}`} className="new"><Avatar name={e.headName} /><div style={{ flex: 1, minWidth: 0 }}><b style={{ display: 'block' }}>{e.headName}</b><small className="muted">{e.campName} · {e.projectName}</small></div><span className="mono muted">{e.householdCode}</span><small className="muted num">{timeAr(e.at)}</small></Link>)}
          {!live.length && <div className="empty">بانتظار أول عملية تسليم…</div>}
        </div>
      </Card>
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
        <div><span>الكشف على الجهاز</span><b>{pack ? (pack.listed ? `${N(pack.households.length)} أسرة معتمدة` : 'كل الأسر المعتمدة') : '—'}</b></div>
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
