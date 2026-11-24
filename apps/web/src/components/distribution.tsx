import { can, NEEDS, NOMINATION_LABEL, PROJECT_STAGES, STAGE_LABEL, type Criteria, type Need, type NominationStatus, type ProjectStage } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ArrowLeft, CalendarClock, CheckCheck, Filter, ListChecks, MessageCircle, Plus, Printer, RotateCcw, Save, Search, Send, Sparkles, Undo2, UserX, X } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError, ago, get, N, post } from '../lib/api';
import { download } from '../lib/download';
import { useSession } from '../lib/session';
import { Card, cx, LevelPill, Pill, type Tone } from './ui';

type Funnel = { total: number; notVerified: number; lowScore: number; small: number; noNeed: number; sameAid: number; anyAid: number; already: number; eligible: number };
type Row = { id: number; rank: number; status: NominationStatus; manual: boolean; note: string | null; slotAt: string | null; notifiedAt: string | null;
  reasons: { needs?: string[]; daysSinceAid?: number | null; exception?: boolean } | null;
  household: { id: number; code: string; headName: string; headNationalId: string; phone: string; size: number; vulnerability: number; lastAidAt: string | null } };
type List = { stage: ProjectStage; quota: number; counts: Record<NominationStatus, number>; notified: number; scheduled: number; total: number; pages: number; page: number; rows: Row[] };
type Notice = { id: number; code: string; head: string; phone: string; slotAt: string | null; notifiedAt: string | null; text: string; whatsapp: string | null; sms: string };
export type Quota = { campId: number; camp: string; quota: number; nominated: number; accepted: number; delivered: number };

const STATUS_TONE: Record<NominationStatus, Tone> = { NOMINATED: 'amber', APPROVED: 'pri', EXCLUDED: 'rose', DELIVERED: 'sky' };
const slotFmt = (d: string) => new Date(d).toLocaleString('ar-EG-u-nu-latn', { weekday: 'short', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const put = (path: string, body: unknown) => fetch(`/api/v1${path}`, { method: 'PUT', credentials: 'include', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).then(async (r) => { const d = await r.json(); if (!r.ok) throw new ApiError(r.status, d.error, d.fields); return d; });

/** The whole distribution flow of one project, camp by camp. */
export function Distribution({ projectId, stage, quotas, announced, canEdit }: { projectId: number; stage: ProjectStage; quotas: Quota[]; announced?: boolean; canEdit?: boolean }) {
  const { user } = useSession();
  const manage = can(user?.role, 'aid.manage');
  const editor = canEdit ?? user?.role === 'PLATFORM_ADMIN';
  const [camp, setCamp] = useState(quotas[0]?.campId ?? 0);
  const qc = useQueryClient();
  const refresh = () => { void qc.invalidateQueries({ queryKey: ['aid', projectId] }); void qc.invalidateQueries({ queryKey: ['projects'] }); };

  return (
    <>
      {editor && <StageBar projectId={projectId} stage={stage} done={refresh} />}
      <Rules projectId={projectId} editable={editor} />
      <Card title="كشف المستفيدين" hint="ترشيح تلقائي بالشروط ← مراجعة واعتماد ← مواعيد ← إبلاغ الأسر ← كشف التسليم" Icon={ListChecks} tone="violet"
        right={quotas.length > 1 && <select className="inp" value={camp} onChange={(e) => setCamp(Number(e.target.value))}>{quotas.map((q) => <option key={q.campId} value={q.campId}>{q.camp}</option>)}</select>}>
        {camp ? <CampList key={camp} projectId={projectId} campId={camp} stage={stage} manage={manage} announced={!!announced} changed={refresh} /> : <div className="empty">لا مخيمات ضمن نطاقك في هذا المشروع.</div>}
      </Card>
    </>
  );
}

function StageBar({ projectId, stage, done }: { projectId: number; stage: ProjectStage; done: () => void }) {
  const i = PROJECT_STAGES.indexOf(stage);
  const next = PROJECT_STAGES[i + 1], prev = PROJECT_STAGES[i - 1];
  const m = useMutation({ mutationFn: (s: ProjectStage) => post(`/projects/${projectId}/stage`, { stage: s }), onSuccess: done });
  const hint: Partial<Record<ProjectStage, string>> = { NOMINATION: 'رشّح الأسر في كل مخيم ثم انقل المشروع للمراجعة.', REVIEW: 'راجع الكشوف واعتمدها، ثم ابدأ التسليم — يُبلَّغ فريق كل مخيم فورًا.', DELIVERY: 'التسليم جارٍ: التسليم الميداني يقبل الأسر المعتمدة فقط.' };
  return (
    <div className="stage-bar">
      <div><b>المرحلة الحالية: {STAGE_LABEL[stage]}</b><small>{hint[stage] ?? 'انقل المشروع بين المراحل حسب سير العمل.'}</small></div>
      <div className="row-tools">
        {prev && <button className="btn sm" disabled={m.isPending} onClick={() => m.mutate(prev)}><Undo2 size={14} /> رجوع إلى {STAGE_LABEL[prev]}</button>}
        {next && <button className="btn pri sm" disabled={m.isPending} onClick={() => { if (next !== 'CLOSED' || confirm('إغلاق المشروع يوقف التسليم. متأكد؟')) m.mutate(next); }}>الانتقال إلى {STAGE_LABEL[next]} <ArrowLeft size={14} /></button>}
      </div>
      {m.isError && <div className="err-line">{m.error.message}</div>}
    </div>
  );
}

/** The project's eligibility rules, with a live preview of how many families each camp would have. */
function Rules({ projectId, editable }: { projectId: number; editable: boolean }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['aid', projectId, 'criteria'], queryFn: () => get<{ criteria: Criteria; editable: boolean }>(`/projects/${projectId}/criteria`) });
  const [c, setC] = useState<Criteria | null>(null);
  const cur = c ?? q.data?.criteria;
  const preview = useMutation({ mutationFn: (x: Criteria) => post<{ camps: (Funnel & { campId: number; camp: string; quota: number })[] }>(`/projects/${projectId}/preview`, x) });
  const save = useMutation({ mutationFn: (x: Criteria) => put(`/projects/${projectId}/criteria`, x), onSuccess: () => { setC(null); void qc.invalidateQueries({ queryKey: ['aid', projectId] }); } });
  if (!cur) return null;
  const set = <K extends keyof Criteria>(k: K, v: Criteria[K]) => setC({ ...cur, [k]: v });
  const toggle = (n: Need) => set('needs', cur.needs.includes(n) ? cur.needs.filter((x) => x !== n) : [...cur.needs, n]);
  const dis = !editable;
  return (
    <Card title="شروط الاستحقاق والأولوية" hint="تُطبَّق على كل الأسر عند الترشيح التلقائي، ومنع التكرار يشمل كل الجهات" Icon={Filter} tone="amber"
      right={<div className="row-tools">
        <button className="btn sm" onClick={() => preview.mutate(cur)} disabled={preview.isPending}><Sparkles size={14} /> {preview.isPending ? 'جارٍ الحساب…' : 'معاينة الأعداد'}</button>
        {editable && c && <button className="btn pri sm" onClick={() => save.mutate(cur)} disabled={save.isPending}><Save size={14} /> حفظ الشروط</button>}
      </div>}>
      <div className="rules">
        <div className="rule-needs">
          <span className="lbl">تحتاج الأسرة واحدًا على الأقل من:</span>
          <div className="chips">
            {(Object.keys(NEEDS) as Need[]).map((n) => <button key={n} type="button" disabled={dis} className={cx('chipbtn', cur.needs.includes(n) && 'on')} onClick={() => toggle(n)}>{NEEDS[n]}</button>)}
          </div>
          {!cur.needs.length && <small className="muted">لم تُختر احتياجات: كل الأسر مؤهلة من هذه الناحية.</small>}
        </div>
        <div className="rule-nums">
          <Num label="أدنى مؤشر هشاشة" v={cur.minScore} set={(v) => set('minScore', v)} max={100} dis={dis} />
          <Num label="أقل عدد أفراد" v={cur.minSize} set={(v) => set('minSize', v)} min={1} max={30} dis={dis} />
          <Num label="لم تستلم نفس النوع منذ (يوم)" v={cur.sameAidDays} set={(v) => set('sameAidDays', v)} max={365} dis={dis} hint="من أي جهة" />
          <Num label="لم تستلم أي مساعدة منذ (يوم)" v={cur.anyAidDays} set={(v) => set('anyAidDays', v)} max={365} dis={dis} hint="0 = بلا شرط" />
          <Num label="أسر في كل موعد" v={cur.perSlot} set={(v) => set('perSlot', v)} min={5} max={500} dis={dis} />
          <Num label="مدة الموعد (دقيقة)" v={cur.slotMinutes} set={(v) => set('slotMinutes', v)} min={10} max={240} dis={dis} />
          <label className="check"><input type="checkbox" checked={cur.verifiedOnly} disabled={dis} onChange={(e) => set('verifiedOnly', e.target.checked)} /> الأسر المتحقق منها فقط</label>
        </div>
      </div>
      <p className="muted" style={{ fontSize: 12, margin: '10px 0 0' }}>الترتيب: الأعلى هشاشة أولًا، ثم الأطول انتظارًا بلا مساعدة، ثم الأكبر عددًا.</p>
      {save.isError && <div className="err-line">{save.error.message}</div>}
      {preview.data && (
        <div className="scroll" style={{ marginTop: 12 }}>
          <table className="funnel-t">
            <thead><tr><th>المخيم</th><th>الأسر</th><th>غير متحقق</th><th>هشاشة أقل</th><th>أفراد أقل</th><th>بلا الاحتياج</th><th>استلمت نفس النوع</th><th>استلمت مؤخرًا</th><th>استلمت المشروع</th><th>مؤهلة</th><th>الحصة</th></tr></thead>
            <tbody>{preview.data.camps.map((f) => (
              <tr key={f.campId}><td><b>{f.camp}</b></td><td>{N(f.total)}</td><td>{N(f.notVerified)}</td><td>{N(f.lowScore)}</td><td>{N(f.small)}</td><td>{N(f.noNeed)}</td><td>{N(f.sameAid)}</td><td>{N(f.anyAid)}</td><td>{N(f.already)}</td>
                <td><b className={f.eligible < f.quota ? 'warn-t' : 'ok-t'}>{N(f.eligible)}</b></td><td>{N(f.quota)}</td></tr>
            ))}</tbody>
          </table>
          {preview.data.camps.some((f) => f.eligible < f.quota) && <small className="warn-t">في بعض المخيمات عدد المؤهلين أقل من الحصة — خفّف الشروط أو أعد توزيع الحصص.</small>}
        </div>
      )}
    </Card>
  );
}

function Num({ label, v, set, min = 0, max, dis, hint }: { label: string; v: number; set: (v: number) => void; min?: number; max: number; dis?: boolean; hint?: string }) {
  return <label className="fld"><span>{label}{hint && <small className="muted"> · {hint}</small>}</span><input className="inp num" type="number" min={min} max={max} value={v} disabled={dis} onChange={(e) => set(Math.max(min, Math.min(max, Number(e.target.value) || 0)))} /></label>;
}

function CampList({ projectId, campId, stage, manage, announced, changed }: { projectId: number; campId: number; stage: ProjectStage; manage: boolean; announced: boolean; changed: () => void }) {
  const { user } = useSession();
  // On an announced aid the camp prepares names and submits; the publisher approves.
  const selfApprove = !(announced && user?.role === 'CAMP_MANAGER');
  const qc = useQueryClient();
  const [status, setStatus] = useState<NominationStatus | ''>('');
  const [q, setQ] = useState('');
  const [page, setPage] = useState(1);
  const [panel, setPanel] = useState<'schedule' | 'notices' | 'add' | null>(null);
  const [lastRun, setLastRun] = useState<{ funnel: Funnel; nominated: number; seats: number; waiting: number } | null>(null);
  const key = ['aid', projectId, 'list', campId, status, q, page];
  const list = useQuery({ queryKey: key, queryFn: () => get<List>(`/projects/${projectId}/nominations?${new URLSearchParams({ camp: String(campId), page: String(page), ...(status ? { status } : {}), ...(q ? { q } : {}) })}`), placeholderData: keepPreviousData });
  const done = () => { void qc.invalidateQueries({ queryKey: ['aid', projectId, 'list', campId] }); changed(); };
  const run = useMutation({ mutationFn: () => post<typeof lastRun & object>(`/projects/${projectId}/nominate`, { campId }), onSuccess: (r) => { setLastRun(r); done(); } });
  const approve = useMutation({ mutationFn: (ids?: number[]) => post<{ approved: number }>(`/projects/${projectId}/nominations/approve`, { campId, ids }), onSuccess: done });
  const act = useMutation({ mutationFn: ({ id, action, note }: { id: number; action: 'exclude' | 'restore'; note?: string }) => post(`/projects/${projectId}/nominations/${id}/${action}`, { note }), onSuccess: done });
  const d = list.data;
  const canNominate = manage && (stage === 'NOMINATION' || stage === 'REVIEW');
  const listed = d ? d.counts.NOMINATED + d.counts.APPROVED + d.counts.DELIVERED : 0;
  const approvedish = d ? d.counts.APPROVED + d.counts.DELIVERED : 0;

  return (
    <div className="camp-list">
      {d && (
        <div className="aid-steps">
          <Step n={1} label="مرشحة" value={listed} of={d.quota} tone="amber" />
          <Step n={2} label="معتمدة" value={approvedish} of={listed || d.quota} tone="pri" />
          <Step n={3} label="بموعد" value={d.scheduled} of={d.counts.APPROVED + d.counts.DELIVERED} tone="violet" />
          <Step n={4} label="أُبلغت" value={d.notified} of={d.counts.APPROVED + d.counts.DELIVERED} tone="teal" />
          <Step n={5} label="استلمت" value={d.counts.DELIVERED} of={approvedish} tone="sky" />
        </div>
      )}

      <div className="aid-actions">
        {canNominate && <button className="btn pri" disabled={run.isPending} onClick={() => run.mutate()}><Sparkles size={16} /> {run.isPending ? 'جارٍ الترشيح…' : listed ? 'إعادة الترشيح بالشروط' : 'ترشيح تلقائي بالشروط'}</button>}
        {manage && selfApprove && !!d?.counts.NOMINATED && <button className="btn" disabled={approve.isPending} onClick={() => approve.mutate(undefined)}><CheckCheck size={16} /> اعتماد كل المرشحة ({N(d.counts.NOMINATED)})</button>}
        {manage && <button className={cx('btn', panel === 'add' && 'on')} onClick={() => setPanel(panel === 'add' ? null : 'add')}><Plus size={16} /> إضافة أسرة</button>}
        {manage && !!d?.counts.APPROVED && <button className={cx('btn', panel === 'schedule' && 'on')} onClick={() => setPanel(panel === 'schedule' ? null : 'schedule')}><CalendarClock size={16} /> المواعيد</button>}
        {!!d?.counts.APPROVED && <button className={cx('btn', panel === 'notices' && 'on')} onClick={() => setPanel(panel === 'notices' ? null : 'notices')}><MessageCircle size={16} /> إبلاغ الأسر</button>}
        {!!approvedish && <Link className="btn" to={`/print/projects/${projectId}/sheet?camp=${campId}`} target="_blank"><Printer size={16} /> كشف للطباعة</Link>}
        {!!approvedish && <button className="btn" onClick={() => void download(`/projects/${projectId}/sheet.xlsx?camp=${campId}`)}>Excel</button>}
      </div>
      {run.isError && <div className="err-line">{run.error.message}</div>}
      {lastRun && <FunnelBox f={lastRun.funnel} nominated={lastRun.nominated} waiting={lastRun.waiting} close={() => setLastRun(null)} />}
      {panel === 'schedule' && <Schedule projectId={projectId} campId={campId} done={() => { setPanel('notices'); done(); }} />}
      {panel === 'notices' && <Notices projectId={projectId} campId={campId} done={done} />}
      {panel === 'add' && <AddHousehold projectId={projectId} done={() => { setPanel(null); done(); }} />}

      <div className="list-tools">
        <div className="seg">
          {(['', 'NOMINATED', 'APPROVED', 'EXCLUDED', 'DELIVERED'] as const).map((s) => <button key={s} className={status === s ? 'on' : ''} onClick={() => { setStatus(s); setPage(1); }}>{s ? NOMINATION_LABEL[s] : 'الكل'}{d && s && <em> {N(d.counts[s])}</em>}</button>)}
        </div>
        <label className="search sm"><Search size={16} /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(1); }} placeholder="اسم، رمز، أو هوية" /></label>
      </div>

      {d && !d.rows.length ? (
        <div className="empty">{listed ? 'لا نتائج.' : canNominate ? 'لم يُرشَّح أحد بعد في هذا المخيم. اضغط «ترشيح تلقائي بالشروط».' : stage === 'DELIVERY' ? 'لا كشف لهذا المخيم: التسليم مفتوح لكل الأسر المتحقق منها.' : 'لا كشف بعد.'}</div>
      ) : (
        <div className="scroll">
          <table className="aid-table">
            <thead><tr><th>#</th><th>الأسرة</th><th>الهشاشة</th><th>لماذا</th><th>آخر مساعدة</th><th>الموعد</th><th>الحالة</th>{manage && <th />}</tr></thead>
            <tbody>
              {d?.rows.map((r) => (
                <tr key={r.id} className={r.status === 'EXCLUDED' ? 'dim' : ''}>
                  <td className="num muted">{r.rank}</td>
                  <td><Link to={`/households/${r.household.id}`}><b>{r.household.headName}</b></Link><small className="sub mono">{r.household.code} · {r.household.size} أفراد</small></td>
                  <td><LevelPill score={r.household.vulnerability} /></td>
                  <td className="why">{r.reasons?.exception ? <Pill tone="rose">استثناء</Pill> : r.reasons?.needs?.map((n) => <Pill key={n} tone="violet">{n}</Pill>)}{r.manual && !r.reasons?.exception && <Pill tone="sky">يدوي</Pill>}{r.note && <small className="sub" title={r.note}>{r.note}</small>}</td>
                  <td className="muted">{ago(r.household.lastAidAt)}</td>
                  <td>{r.slotAt ? <span className="slot">{slotFmt(r.slotAt)}</span> : <span className="muted">—</span>}{r.notifiedAt && <small className="sub ok-t">أُبلغت ✓</small>}</td>
                  <td><Pill tone={STATUS_TONE[r.status]} dot>{NOMINATION_LABEL[r.status]}</Pill></td>
                  {manage && (
                    <td className="acts">
                      {selfApprove && r.status === 'NOMINATED' && <button className="ib sm" title="اعتماد" onClick={() => approve.mutate([r.id])}><CheckCheck size={15} /></button>}
                      {(r.status === 'NOMINATED' || r.status === 'APPROVED') && <button className="ib sm" title="استبعاد" onClick={() => { const note = prompt('سبب الاستبعاد:'); if (note?.trim()) act.mutate({ id: r.id, action: 'exclude', note }); }}><UserX size={15} /></button>}
                      {r.status === 'EXCLUDED' && <button className="ib sm" title="إرجاع للترشيح" onClick={() => act.mutate({ id: r.id, action: 'restore' })}><RotateCcw size={15} /></button>}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {act.isError && <div className="err-line">{act.error.message}</div>}
      {d && d.pages > 1 && (
        <div className="reg-pager">
          <button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button>
          <span>صفحة {page} من {d.pages} · {N(d.total)} أسرة</span>
          <button className="btn sm" disabled={page >= d.pages} onClick={() => setPage(page + 1)}>التالي</button>
        </div>
      )}
    </div>
  );
}

function Step({ n, label, value, of, tone }: { n: number; label: string; value: number; of: number; tone: Tone }) {
  const p = of ? Math.min(100, Math.round((value / of) * 100)) : 0;
  return (
    <div className={`aid-step ${tone}`}>
      <span className="n">{n}</span>
      <div><small>{label}</small><b>{N(value)}<em> / {N(of)}</em></b></div>
      <i style={{ width: `${p}%` }} />
    </div>
  );
}

function FunnelBox({ f, nominated, waiting, close }: { f: Funnel; nominated: number; waiting: number; close: () => void }) {
  const out: [string, number][] = [['غير متحقق منها', f.notVerified], ['هشاشة أقل من المطلوب', f.lowScore], ['عدد أفراد أقل', f.small], ['لا تملك الاحتياج المطلوب', f.noNeed], ['استلمت نفس النوع مؤخرًا (من أي جهة)', f.sameAid], ['استلمت مساعدة مؤخرًا', f.anyAid], ['استلمت هذا المشروع', f.already]];
  return (
    <div className="funnel-box">
      <button className="ib sm close" onClick={close} aria-label="إغلاق"><X size={14} /></button>
      <b>رُشّحت {N(nominated)} أسرة من {N(f.eligible)} مؤهلة (من أصل {N(f.total)} في المخيم){waiting ? ` · ${N(waiting)} مؤهلة على قائمة الانتظار` : ''}</b>
      <div className="funnel-bars">
        {out.filter(([, v]) => v).map(([l, v]) => <div key={l}><span>{l}</span><i style={{ width: `${(v / f.total) * 100}%` }} /><em>{N(v)}</em></div>)}
      </div>
    </div>
  );
}

function Schedule({ projectId, campId, done }: { projectId: number; campId: number; done: () => void }) {
  const tomorrow = new Date(Date.now() + 86400000).toISOString().slice(0, 10);
  const [f, setF] = useState({ date: tomorrow, from: '09:00', to: '15:00', all: false });
  const m = useMutation({ mutationFn: () => post<{ scheduled: number; days: number; slots: number; first: string; last: string }>(`/projects/${projectId}/schedule`, { campId, ...f }) });
  return (
    <div className="aid-panel">
      <b><CalendarClock size={16} /> توزيع المواعيد على الأسر المعتمدة</b>
      <p className="muted">تُوزَّع الأسر بالترتيب على فترات متتالية (حسب «أسر في كل موعد» و«مدة الموعد» في الشروط)، وتمتد لأيام تالية إن لم يكفِ اليوم.</p>
      <div className="row-tools">
        <label className="fld"><span>من يوم</span><input className="inp" type="date" value={f.date} onChange={(e) => setF({ ...f, date: e.target.value })} /></label>
        <label className="fld"><span>من الساعة</span><input className="inp" type="time" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
        <label className="fld"><span>حتى</span><input className="inp" type="time" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        <label className="check"><input type="checkbox" checked={f.all} onChange={(e) => setF({ ...f, all: e.target.checked })} /> إعادة جدولة من لديهم موعد</label>
        <button className="btn pri" disabled={m.isPending} onClick={() => m.mutate()}><CalendarClock size={15} /> وزّع المواعيد</button>
      </div>
      {m.isSuccess && <div className="ok-line">✓ أُعطيت {N(m.data.scheduled)} أسرة مواعيد على {m.data.days} {m.data.days > 1 ? 'أيام' : 'يوم'}: من {slotFmt(m.data.first)} حتى {slotFmt(m.data.last)}. <button className="lnk" onClick={done}>انتقل لإبلاغ الأسر ←</button></div>}
      {m.isError && <div className="err-line">{m.error.message}</div>}
    </div>
  );
}

function Notices({ projectId, campId, done }: { projectId: number; campId: number; done: () => void }) {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['aid', projectId, 'notices', campId], queryFn: () => get<{ notices: Notice[] }>(`/projects/${projectId}/notices?camp=${campId}`) });
  const [onlyNew, setOnlyNew] = useState(true);
  const auto = useMutation({ mutationFn: () => post<{ total: number; sent: number; dry: number; failed: number; skipped: number; provider: { live: boolean } }>('/messages/notices', { projectId, campId, onlyNew }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['aid', projectId, 'notices', campId] }); done(); } });
  const mark = useMutation({ mutationFn: (ids: number[]) => post(`/projects/${projectId}/notices/sent`, { ids }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['aid', projectId, 'notices', campId] }); done(); } });
  const list = (q.data?.notices ?? []).filter((n) => !onlyNew || !n.notifiedAt);
  const open = (n: Notice, via: 'wa' | 'sms') => { window.open(via === 'wa' ? n.whatsapp! : n.sms, '_blank'); mark.mutate([n.id]); };
  return (
    <div className="aid-panel">
      <b><MessageCircle size={16} /> إبلاغ الأسر بالموعد</b>
      <p className="muted">اضغط واتساب أو SMS لكل أسرة فتُفتح الرسالة جاهزة على جهازك وتُعلَّم «أُبلغت». للإرسال الجماعي عبر بوابة رسائل، نزّل ملف الرسائل.</p>
      <div className="row-tools">
        <label className="check"><input type="checkbox" checked={onlyNew} onChange={(e) => setOnlyNew(e.target.checked)} /> غير المبلَّغة فقط</label>
        <button className="btn pri sm" disabled={auto.isPending || !list.length} onClick={() => { if (confirm(`إرسال ${list.length} رسالة تلقائيًا؟ تصل كل أسرة بأفضل وسيلة متاحة لها (تيليجرام ثم رسالة نصية).`)) auto.mutate(); }}><Send size={14} /> {auto.isPending ? 'جارٍ الإرسال…' : `إرسال تلقائي للكل (${list.length})`}</button>
        <button className="btn sm" onClick={() => void download(`/projects/${projectId}/notices.xlsx?camp=${campId}`)}>ملف رسائل SMS (Excel)</button>
        {!!list.length && <button className="btn sm" onClick={() => { if (confirm(`تعليم ${list.length} أسرة كمُبلَّغة؟`)) mark.mutate(list.map((n) => n.id)); }}><Send size={14} /> تعليم الكل كمُبلَّغ</button>}
      </div>
      {auto.isSuccess && <div className="signup-ok" role="status">{auto.data.provider.live ? `أُرسلت ${N(auto.data.sent)} رسالة` : `وضع تجريبي: سُجّلت ${N(auto.data.dry)} رسالة ولم تُرسل فعليًا (المزوّد غير مضبوط)`}{auto.data.failed ? ` · فشل ${N(auto.data.failed)}` : ''}{auto.data.skipped ? ` · تُجوهل ${N(auto.data.skipped)} (طلبوا عدم الإرسال)` : ''} — التفاصيل في «سجل الرسائل».</div>}
      {auto.isError && <div className="err-line">{(auto.error as Error).message}</div>}
      {q.data && list[0] && <div className="notice-sample"><small>نص الرسالة:</small><p>{list[0].text}</p></div>}
      <div className="notice-list">
        {list.slice(0, 60).map((n) => (
          <div key={n.id} className="notice">
            <div style={{ minWidth: 0, flex: 1 }}><b>{n.head}</b><small className="sub mono">{n.phone} · {n.slotAt ? slotFmt(n.slotAt) : 'بلا موعد'}</small></div>
            {n.whatsapp && <button className="btn sm wa" onClick={() => open(n, 'wa')}>واتساب</button>}
            <button className="btn sm" onClick={() => open(n, 'sms')}>SMS</button>
          </div>
        ))}
        {q.data && !list.length && <div className="empty">كل الأسر المعتمدة أُبلغت ✓</div>}
        {list.length > 60 && <small className="muted">و{N(list.length - 60)} أخرى — استخدم ملف الرسائل للإرسال الجماعي.</small>}
      </div>
    </div>
  );
}

function AddHousehold({ projectId, done }: { projectId: number; done: () => void }) {
  const [code, setCode] = useState('');
  const [note, setNote] = useState('');
  const [needsReason, setNeedsReason] = useState(false);
  const m = useMutation({
    mutationFn: () => post(`/projects/${projectId}/nominations/add`, { code, note: note || undefined, force: needsReason }),
    onSuccess: done,
    onError: (e) => { if ((e as ApiError).status === 409 && e.message.includes('استثناء')) setNeedsReason(true); },
  });
  return (
    <form className="aid-panel" onSubmit={(e) => { e.preventDefault(); m.mutate(); }}>
      <b><Plus size={16} /> إضافة أسرة إلى الكشف يدويًا</b>
      <p className="muted">تُضاف معتمدة مباشرة. إن لم تطابق شروط المشروع تُضاف استثناءً بسبب مكتوب يظهر للمراجعين.</p>
      <div className="row-tools">
        <input className="inp mono" value={code} onChange={(e) => setCode(e.target.value.toUpperCase())} placeholder="IW-00000" required />
        {needsReason && <input className="inp" style={{ flex: 1, minWidth: 220 }} value={note} onChange={(e) => setNote(e.target.value)} placeholder="سبب الاستثناء (مثال: حالة طارئة بتقرير ميداني)" required />}
        <button className="btn pri" disabled={m.isPending}>{needsReason ? 'إضافة استثناءً' : 'إضافة'}</button>
      </div>
      {m.isError && <div className={needsReason ? 'warn-line' : 'err-line'}>{m.error.message}</div>}
    </form>
  );
}
