import { can, LEVEL_LABEL, LEVELS, type Level } from '@iwaa/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { BadgeCheck, ChevronLeft, ChevronRight, CircleAlert, FileSpreadsheet, Lock, Search, Upload, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { download } from '../lib/download';
import { useSession } from '../lib/session';
import { Avatar, Card, ErrorBox, Glass, GlassKpi, Hero, LevelPill, Pill, Skeleton } from '../components/ui';
import { ago, daysSince, get, N } from '../lib/api';

type List = {
  total: number; page: number; pages: number; levels: Record<Level, number>;
  households: { id: number; code: string; headName: string; nationalId: string; camp: string; size: number; vulnerability: number; femaleHeaded: boolean; lastAidAt: string | null; verification: string; incomplete?: boolean; residesInCamp?: boolean; polygamous?: boolean; isWife?: boolean; matched?: { name: string; relation: string; nationalId: string } | null }[];
};
const TONE = { CRITICAL: 'rose', HIGH: 'amber', MEDIUM: 'sky', LOW: 'pri' } as const;

export function HouseholdsPage() {
  const [params, setParams] = useSearchParams();
  const nav = useNavigate();
  const [term, setTerm] = useState(params.get('q') ?? '');
  const { user } = useSession();
  const [busy, setBusy] = useState(false);
  const qs = params.toString();
  const q = useQuery({ queryKey: ['households', qs], queryFn: () => get<List>(`/households?${qs}`), placeholderData: keepPreviousData });
  const set = (k: string, v: string | null) => { const n = new URLSearchParams(params); if (v) n.set(k, v); else n.delete(k); if (k !== 'page') n.delete('page'); setParams(n); };
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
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
      {!d ? <Skeleton h={500} /> : (
        <Card title={<>النتائج <span className="muted" style={{ fontWeight: 400, fontSize: 13 }}>({N(d.total)})</span></>} hint="اضغط أي أسرة لفتح ملفها" Icon={Lock} tone="teal" flush
          right={<div className="chips"><button className="ib" disabled={d.page <= 1} onClick={() => set('page', String(d.page - 1))} aria-label="الصفحة السابقة"><ChevronRight size={18} /></button><span className="muted num" style={{ fontSize: 13 }}>{d.page} / {d.pages}</span><button className="ib" disabled={d.page >= d.pages} onClick={() => set('page', String(d.page + 1))} aria-label="الصفحة التالية"><ChevronLeft size={18} /></button></div>}>
          <div className="scroll" style={{ opacity: q.isFetching ? 0.6 : 1 }}><table><thead><tr><th>رب الأسرة</th><th>رقم الهوية</th><th>الموقع</th><th>الأفراد</th><th>مؤشر الهشاشة</th><th>آخر مساعدة</th><th>التحقق</th></tr></thead><tbody>
            {d.households.map((h) => (
              <tr key={h.id} className="click" onClick={() => nav(`/households/${h.id}`)}>
                <td><div className="who"><Avatar name={h.headName} /><div><b>{h.headName}{h.polygamous && <span className="poly-badge" style={{ marginInlineStart: 6 }}>{h.isWife ? 'زوجة · متعدد زوجات' : 'متعدد زوجات'}</span>}</b><small>{h.matched ? <span className="match">رقم الهوية <b className="mono">{h.matched.nationalId}</b> ← {h.matched.name} ({h.matched.relation})</span> : <><span className="mono muted">{h.code}</span>{h.femaleHeaded ? ' · تعيلها امرأة' : ''}</>}</small></div></div></td>
                <td className="mono">{h.nationalId}</td><td>{h.camp}</td><td><b>{h.size}</b></td><td><LevelPill score={h.vulnerability} /></td>
                <td>{daysSince(h.lastAidAt) > 30 ? <Pill tone="rose">{ago(h.lastAidAt)}</Pill> : <span className="muted">{ago(h.lastAidAt)}</span>}</td>
                <td>{h.verification === 'VERIFIED' ? <Pill tone="pri"><BadgeCheck size={13} />متحقق</Pill> : <Pill tone="amber" dot>قيد المراجعة</Pill>}</td>
              </tr>
            ))}
            {!d.households.length && <tr><td colSpan={7}><div className="empty">لا توجد أسر تطابق البحث.</div></td></tr>}
          </tbody></table></div>
        </Card>
      )}
      {level && <span className="muted" style={{ fontSize: 12 }}>المستوى المحدد: <Pill tone={TONE[level as Level]}>{LEVEL_LABEL[level as Level]}</Pill></span>}
    </>
  );
}
