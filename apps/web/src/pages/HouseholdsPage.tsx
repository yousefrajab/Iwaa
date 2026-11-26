import { can, LEVEL_LABEL, LEVELS, type Level } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, ChevronLeft, ChevronRight, CircleAlert, FileSpreadsheet, Lock, Search, Upload, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { download } from '../lib/download';
import { useSession } from '../lib/session';
import { flash } from '../lib/live';
import { MarriageCard } from '../components/marriage';
import { Avatar, Card, ErrorBox, Glass, GlassKpi, Hero, LevelPill, Pill, Skeleton } from '../components/ui';
import { ago, daysSince, get, N, post } from '../lib/api';

type List = {
  marriageSeed?: number | null; total: number; page: number; pages: number; levels: Record<Level, number>;
  households: { id: number; campId: number; sectionId: number | null; code: string; headName: string; nationalId: string; camp: string; size: number; vulnerability: number; femaleHeaded: boolean; lastAidAt: string | null; verification: string; incomplete?: boolean; residesInCamp?: boolean; polygamous?: boolean; isWife?: boolean; matched?: { name: string; relation: string; nationalId: string } | null }[];
};
const TONE = { CRITICAL: 'rose', HIGH: 'amber', MEDIUM: 'sky', LOW: 'pri' } as const;

export function HouseholdsPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [term, setTerm] = useState(params.get('q') ?? '');
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  const canWrite = can(user?.role, 'households.write');
  const opts = useQuery({ queryKey: ['form-options'], queryFn: () => get<{ camps: { id: number; name: string; sections: { id: number; name: string; color: string }[] }[] }>('/households/form-options'), enabled: canWrite });
  const secName = new Map((opts.data?.camps ?? []).flatMap((c) => c.sections.map((s) => [s.id, s.name] as const)));
  const [sel, setSel] = useState<Map<number, number>>(new Map()); // family id → camp id
  const [everyone, setEveryone] = useState<{ ids: number[]; campIds: number[] } | null>(null);
  const [target, setTarget] = useState('');
  const qs = params.toString();
  const q = useQuery({ queryKey: ['households', qs], queryFn: () => get<List>(`/households?${qs}`), placeholderData: keepPreviousData });
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setParams(n); };
  const picked = everyone ? everyone.ids : [...sel.keys()];
  const pickedCamps = everyone ? everyone.campIds : [...new Set(sel.values())];
  const campSections = pickedCamps.length === 1 ? opts.data?.camps.find((c) => c.id === pickedCamps[0])?.sections ?? [] : [];
  const apply = useMutation({
    mutationFn: () => post<{ updated: number }>('/households/section', { ids: picked, sectionId: target === '' ? null : Number(target) }),
    onSuccess: (r) => { flash('ok', 'تم تعيين القاطع', `${r.updated} أسرة${target === '' ? ' بلا قاطع' : ''}.`); setSel(new Map()); setEveryone(null); setTarget(''); void qc.invalidateQueries({ queryKey: ['households'] }); void qc.invalidateQueries({ queryKey: ['camp'] }); },
    onError: (e) => flash('warn', 'تعذّر تعيين القاطع', e.message),
  });
  const selectAllResults = async () => { const r = await get<{ ids: number[]; campIds: number[] }>(`/households?${new URLSearchParams([...params].filter(([k]) => k !== 'page')).toString()}${params.toString() ? '&' : ''}idsOnly=1`); setEveryone(r); };
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  const pageIds = d?.households.map((h) => h.id) ?? [];
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => sel.has(id));
  const all = d ? LEVELS.reduce((a, l) => a + d.levels[l], 0) : 0;
  const level = params.get('level');

  return (
    <>
      <Hero title="الأسر والأفراد" sub="سجل موحّد مرتبط برقم الهوية، مرتّب حسب مؤشر الهشاشة. أرقام الهوية مخفية جزئيًا في القوائم لحماية الخصوصية."
        actions={<>
          {can(user?.role, 'data.export') && <button className="hbtn" disabled={busy} onClick={async () => { setBusy(true); try { await download(`/data/export/households?${new URLSearchParams([...params].filter(([k]) => ['camp', 'level', 'verification'].includes(k))).toString()}`); } finally { setBusy(false); } }}><FileSpreadsheet size={17} />{busy ? 'جارٍ التجهيز…' : 'تصدير Excel'}</button>}
          {can(user?.role, 'households.import') && <Link className="hbtn" to="/data"><Upload size={17} />استيراد</Link>}
          {can(user?.role, 'households.write') && <Link className="hbtn pri" to="/households/new"><UserPlus size={17} />تسجيل أسرة</Link>}
        </>}>
        {d && (
          <Glass>
            <GlassKpi label="الأسر في نطاقك" Icon={Users} value={N(all)} note="مسجلة في مواقع الإيواء" />
            <GlassKpi label="هشاشة حرجة" Icon={CircleAlert} value={N(d.levels.CRITICAL)} note="70 فأكثر" tone="dn" />
            <GlassKpi label="هشاشة عالية" Icon={CircleAlert} value={N(d.levels.HIGH)} note="50–69" />
            <GlassKpi label="نتائج البحث الحالي" Icon={Search} value={N(d.total)} note={params.toString() ? 'بعد التصفية' : 'كل الأسر'} />
          </Glass>
        )}
      </Hero>
      <div className="chips">
        <form onSubmit={(e) => { e.preventDefault(); set('q', term.trim() || null); }} style={{ display: 'flex', gap: 8, flex: 1, minWidth: 240, maxWidth: 420 }}>
          <input className="inp" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="ابحث برقم الهوية (لرب الأسرة أو أي فرد) أو بالاسم" style={{ flex: 1 }} />
          <button className="btn pri" type="submit"><Search size={15} />بحث</button>
        </form>
        <button className={`chipbtn${!level ? ' on' : ''}`} onClick={() => set('level', null)}>الكل <em>{N(all)}</em></button>
        {LEVELS.map((l) => <button key={l} className={`chipbtn${level === l ? ' on' : ''}`} onClick={() => set('level', l)}>{LEVEL_LABEL[l]} <em>{d ? N(d.levels[l]) : ''}</em></button>)}
        <button className={`chipbtn${params.get('stale') ? ' on' : ''}`} onClick={() => set('stale', params.get('stale') ? null : '1')}>بلا مساعدة 30+ يومًا</button>
        <button className={`chipbtn${params.get('verification') === 'PENDING' ? ' on' : ''}`} onClick={() => set('verification', params.get('verification') === 'PENDING' ? null : 'PENDING')}>بانتظار الاعتماد</button>
        <button className={`chipbtn${params.get('verification') === 'REJECTED' ? ' on' : ''}`} onClick={() => set('verification', params.get('verification') === 'REJECTED' ? null : 'REJECTED')}>مرفوضة</button>
        <button className={`chipbtn${params.get('outside') ? ' on' : ''}`} onClick={() => set('outside', params.get('outside') ? null : '1')}>تقيم خارج المخيم</button>
        <button className={`chipbtn${params.get('incomplete') ? ' on' : ''}`} onClick={() => set('incomplete', params.get('incomplete') ? null : '1')}>ناقصة البيانات</button>
      </div>
      {canWrite && picked.length > 0 && (
        <div className="bulk-bar" role="region" aria-label="تعيين القاطع">
          <b>{N(picked.length)} أسرة محددة</b>
          {campSections.length > 0 ? (
            <>
              <select className="inp" value={target} onChange={(e) => setTarget(e.target.value)} aria-label="القاطع"><option value="">بدون قاطع</option>{campSections.map((s) => <option key={s.id} value={s.id}>القاطع {s.name}</option>)}</select>
              <button className="btn pri" disabled={apply.isPending} onClick={() => apply.mutate()}>{apply.isPending ? 'جارٍ التعيين…' : 'تعيين القاطع'}</button>
            </>
          ) : <span className="muted">{pickedCamps.length > 1 ? 'اختر أسر مخيم واحد لتعيين القاطع.' : 'هذا المخيم بلا قواطع. أنشئ القواطع من خريطة المخيم أولًا.'}</span>}
          <button className="btn" onClick={() => { setSel(new Map()); setEveryone(null); }}>إلغاء التحديد</button>
        </div>
      )}
      {d?.marriageSeed && <MarriageCard seed={d.marriageSeed} canAdd={can(user?.role, 'households.write')} />}
      {!d ? <Skeleton h={500} /> : (
        <Card title={<>النتائج <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>({N(d.total)})</span></>} hint="اضغط أي أسرة لفتح ملفها" Icon={Lock} tone="teal" flush
          right={<div className="chips"><button className="ib" disabled={d.page <= 1} onClick={() => set('page', String(d.page - 1))} aria-label="الصفحة السابقة"><ChevronRight size={18} /></button><span className="muted num" style={{ fontSize: 13 }}>{d.page} / {d.pages}</span><button className="ib" disabled={d.page >= d.pages} onClick={() => set('page', String(d.page + 1))} aria-label="الصفحة التالية"><ChevronLeft size={18} /></button></div>}>
          {canWrite && allOnPage && !everyone && d.total > pageIds.length && <div className="bulk-more">حُدّدت أسر هذه الصفحة ({pageIds.length}). <button className="lnk" onClick={() => void selectAllResults()}>حدّد كل نتائج البحث ({N(d.total)})</button></div>}
          <div className="scroll" style={{ opacity: q.isFetching ? 0.6 : 1 }}><table><thead><tr>{canWrite && <th style={{ width: 34 }}><input type="checkbox" aria-label="تحديد كل أسر الصفحة" checked={allOnPage} onChange={(e) => { setEveryone(null); setSel(e.target.checked ? new Map(d.households.map((h) => [h.id, h.campId])) : new Map()); }} /></th>}<th>رب الأسرة</th><th>رقم الهوية</th><th>الموقع</th>{opts.data && <th>القاطع</th>}<th>الأفراد</th><th>مؤشر الهشاشة</th><th>آخر مساعدة</th><th>التحقق</th></tr></thead><tbody>
            {d.households.map((h) => (
              <tr key={h.id} className="click" onClick={() => nav(`/households/${h.id}`)}>
                {canWrite && <td onClick={(e) => e.stopPropagation()}><input type="checkbox" aria-label={`تحديد ${h.headName}`} checked={everyone ? everyone.ids.includes(h.id) : sel.has(h.id)} onChange={(e) => { setEveryone(null); const n = new Map(sel); if (e.target.checked) n.set(h.id, h.campId); else n.delete(h.id); setSel(n); }} /></td>}
                <td><div className="who"><Avatar name={h.headName} /><div><b>{h.headName}{h.polygamous && <span className="poly-badge" style={{ marginInlineStart: 6 }}>{h.isWife ? 'زوجة · متعدد زوجات' : 'متعدد زوجات'}</span>}</b><small>{h.matched ? <span className="match">رقم الهوية <b className="mono">{h.matched.nationalId}</b> ← {h.matched.name} ({h.matched.relation})</span> : <><span className="mono muted">{h.code}</span>{h.femaleHeaded ? ' · تعيلها امرأة' : ''}</>}</small></div></div></td>
                <td className="mono">{h.nationalId}</td><td>{h.camp}</td>{opts.data && <td>{h.sectionId ? <Pill tone="sky">{secName.get(h.sectionId) ?? '—'}</Pill> : <span className="muted">—</span>}</td>}<td><b>{h.size}</b></td><td><LevelPill score={h.vulnerability} /></td>
                <td>{daysSince(h.lastAidAt) > 30 ? <Pill tone="rose">{ago(h.lastAidAt)}</Pill> : <span className="muted">{ago(h.lastAidAt)}</span>}</td>
                <td>{h.verification === 'VERIFIED' ? <Pill tone="pri"><BadgeCheck size={13} />متحقق</Pill> : <Pill tone="amber" dot>قيد المراجعة</Pill>}</td>
              </tr>
            ))}
            {!d.households.length && <tr><td colSpan={9}><div className="empty">لا توجد أسر تطابق البحث.</div></td></tr>}
          </tbody></table></div>
        </Card>
      )}
      {level && <span className="muted" style={{ fontSize: 12 }}>المستوى المحدد: <Pill tone={TONE[level as Level]}>{LEVEL_LABEL[level as Level]}</Pill></span>}
    </>
  );
}
