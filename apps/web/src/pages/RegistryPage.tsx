import { can, REGISTRY, type RegistryKey } from '@iwaa/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Baby, Bandage, ChevronLeft, ChevronRight, FileSpreadsheet, FileUp, HandHeart, HeartCrack, HeartPulse, House, PersonStanding, Search, UserMinus, UserPlus, UserRound, Users, type LucideIcon } from 'lucide-react';
import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { BaseMap, CampAreas, FitTo, HouseholdDots, ringOf } from '../components/maps';
import { ErrorBox, Skeleton, type Tone } from '../components/ui';
import { get, N } from '../lib/api';
import { download } from '../lib/download';
import { useSession } from '../lib/session';

type Summary = { camp: { id: number; name: string; org: string; region: string } | null; camps: { id: number; name: string }[]; counts: Record<RegistryKey, number> };
type List = { total: number; page: number; pages: number; columns: { label: string; center: boolean }[]; rows: { id: number; householdId: number; cells: (string | number)[] }[] };

const LOOK: Record<RegistryKey, [LucideIcon, Tone]> = {
  households: [House, 'pri'], people: [Users, 'sky'], children: [PersonStanding, 'teal'], infants: [Baby, 'teal'], elderly: [UserRound, 'violet'],
  injured: [Bandage, 'rose'], chronic: [HeartPulse, 'rose'], widows: [HeartCrack, 'amber'], orphans: [HandHeart, 'sky'], divorced: [UserMinus, 'amber'],
  pregnant: [Baby, 'violet'], nursing: [Baby, 'amber'], femaleHeaded: [UserRound, 'pri'], missing: [Search, 'amber'], incomplete: [FileUp, 'rose'],
};

type CampDetail = { camp: { name: string; latitude: number; longitude: number; boundary: GeoJSON.Polygon; capacity: number; persons: number; households: number; critical: number }; points: [number, number, number, number, string, string, number][] };

/** The camp on aerial imagery, shown as soon as its data-entry desk opens: boundary and every family's tent. */
function CampMap({ id }: { id: number }) {
  const nav = useNavigate();
  const q = useQuery({ queryKey: ['camp', String(id)], queryFn: () => get<CampDetail>(`/camps/${id}`), staleTime: 60_000 });
  if (!q.data) return <Skeleton h={320} />;
  const c = q.data.camp;
  return (
    <section className="card" style={{ overflow: 'hidden' }}>
      <div style={{ position: 'relative' }}>
        <BaseMap height={320} center={[c.latitude, c.longitude]} zoom={17}>
          <CampAreas camps={[{ ...c, id }]} labels={false} />
          <HouseholdDots points={q.data.points} onOpen={(hid) => nav(`/households/${hid}`)} />
          <FitTo bounds={ringOf(c.boundary)} padding={16} />
        </BaseMap>
        <div className="map-overlay" style={{ top: 10, right: 10, display: 'flex', gap: 14, flexWrap: 'wrap', fontSize: 12.5 }} dir="rtl">
          <span><b className="num">{N(c.households)}</b> أسرة</span><span><b className="num">{N(c.persons)}</b> فرد</span><span>إشغال <b className="num">{Math.round((c.persons / c.capacity) * 100)}%</b></span><span style={{ color: 'var(--rose)' }}><b className="num">{N(c.critical)}</b> حرجة</span>
        </div>
      </div>
    </section>
  );
}

/**
 * The data-entry desk of one camp: register families, then browse them split into the lists aid work
 * needs (children, elderly, injured, widows, orphans, divorced women…), each with its own Excel sheet.
 */
export function RegistryPage() {
  const { user } = useSession();
  const nav = useNavigate();
  const [params, setParams] = useSearchParams();
  const key = (params.get('list') as RegistryKey) || 'households';
  const camp = params.get('camp') ?? '';
  const page = Number(params.get('page') ?? 1);
  const q = params.get('q') ?? '';
  const [term, setTerm] = useState(q);
  const [busy, setBusy] = useState<string | null>(null);
  const set = (patch: Record<string, string>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } if (!('page' in patch)) n.delete('page'); setParams(n, { replace: true }); };
  const campQs = camp ? `camp=${camp}` : '';
  const summary = useQuery({ queryKey: ['registry', camp], queryFn: () => get<Summary>(`/registry?${campQs}`) });
  const list = useQuery({ queryKey: ['registry', camp, key, page, q], queryFn: () => get<List>(`/registry/${key}?${new URLSearchParams({ page: String(page), ...(q ? { q } : {}), ...(camp ? { camp } : {}) })}`), placeholderData: keepPreviousData });
  const def = REGISTRY.find((r) => r.key === key)!;
  const exp = async (k: string) => { setBusy(k); try { await download(`/registry/${k}/export?${campQs}`); } finally { setBusy(null); } };
  if (summary.isError) return <ErrorBox error={summary.error} />;
  const s = summary.data;
  const campName = s?.camp?.name ?? 'كل المخيمات';
  const [Icon, tone] = LOOK[key];

  return (
    <>
      <section className="reg-head">
        <div style={{ minWidth: 0 }}>
          <span className="tag">سجل المخيم · مدخل البيانات</span>
          <h1 className="font-display">{campName}</h1>
          <p>{s?.camp ? s.camp.region : 'اختر مخيمًا لتعمل على سجله'}</p>
        </div>
        <div className="reg-actions">
          {s && s.camps.length > 1 && (
            <select className="inp" value={camp} onChange={(e) => set({ camp: e.target.value })} aria-label="المخيم" style={{ background: 'rgb(255 255 255 / .12)', color: '#fff', borderColor: 'rgb(255 255 255 / .25)' }}>
              <option value="" style={{ color: '#0B1A2A' }}>كل المخيمات</option>{s.camps.map((c) => <option key={c.id} value={c.id} style={{ color: '#0B1A2A' }}>{c.name}</option>)}
            </select>
          )}
          {can(user?.role, 'households.write') && <Link className="hbtn pri" to="/households/new"><UserPlus size={17} />تسجيل أسرة</Link>}
          {can(user?.role, 'households.import') && <Link className="hbtn" to="/data"><FileUp size={17} />استيراد Excel</Link>}
          <button className="hbtn" disabled={!!busy} onClick={() => exp('all')}><FileSpreadsheet size={17} />{busy === 'all' ? 'جارٍ تجهيز الملف…' : 'كل الكشوف في ملف واحد'}</button>
        </div>
      </section>

      {s?.camp && <CampMap id={s.camp.id} />}

      <div className="reg-cats" role="tablist" aria-label="الكشوف">
        {REGISTRY.map((r) => { const [I, t] = LOOK[r.key]; return (
          <button key={r.key} role="tab" aria-selected={key === r.key} className={`reg-cat${key === r.key ? ' on' : ''}`} onClick={() => { setTerm(''); set({ list: r.key === 'households' ? '' : r.key, q: '' }); }}>
            <span className={`ico sm ${t}`}><I size={17} /></span>
            <span className="reg-cat-text"><b className="num">{s ? N(s.counts[r.key]) : '…'}</b><span>{r.label}</span></span>
          </button>
        ); })}
      </div>

      <section className="card">
        <header className="reg-list-head">
          <span className={`ico sm ${tone}`}><Icon size={18} /></span>
          <h2>كشف {def.label}<span className="hint">{def.hint} · {list.data ? `${N(list.data.total)} ${def.level === 'person' ? 'فرد' : 'أسرة'}` : '…'}</span></h2>
          <form className="reg-search" onSubmit={(e) => { e.preventDefault(); set({ q: term.trim() }); }}>
            <Search size={16} /><input value={term} onChange={(e) => setTerm(e.target.value)} placeholder="الاسم، رقم الهوية، أو رمز الأسرة" />
          </form>
          <button className="btn pri" disabled={!!busy} onClick={() => exp(key)}><FileSpreadsheet size={15} />{busy === key ? 'جارٍ…' : `تصدير ${def.label} Excel`}</button>
        </header>
        <div style={{ paddingTop: 12, opacity: list.isFetching ? 0.6 : 1 }}>
          {!list.data ? <div className="cb"><Skeleton h={320} /></div> : !list.data.rows.length ? <div className="empty">لا يوجد أحد في هذا الكشف{q ? ' يطابق البحث' : ''}.</div> : (
            <>
              <div className="scroll reg-table"><table><thead><tr><th>م</th>{list.data.columns.map((c) => <th key={c.label} style={c.center ? { textAlign: 'center' } : undefined}>{c.label}</th>)}</tr></thead><tbody>
                {list.data.rows.map((r, i) => (
                  <tr key={r.id} className="click" onClick={() => nav(`/households/${r.householdId}`)}>
                    <td className="muted">{(list.data.page - 1) * 25 + i + 1}</td>
                    {r.cells.map((v, j) => <td key={j} style={list.data.columns[j]!.center ? { textAlign: 'center' } : undefined}>{j === 0 ? <b>{v}</b> : v === '' ? <span className="muted">—</span> : v}</td>)}
                  </tr>
                ))}
              </tbody></table></div>
              <div className="reg-cards">
                {list.data.rows.map((r, i) => (
                  <Link key={r.id} to={`/households/${r.householdId}`} className="reg-card">
                    <div className="reg-card-top"><b>{r.cells[0]}</b><span className="muted num">#{(list.data.page - 1) * 25 + i + 1}</span></div>
                    <div className="reg-card-grid">{list.data.columns.slice(1).map((c, j) => r.cells[j + 1] !== '' && <div key={c.label}><span>{c.label}</span><b>{r.cells[j + 1]}</b></div>)}</div>
                  </Link>
                ))}
              </div>
              <div className="reg-pager">
                <button className="btn" disabled={page <= 1} onClick={() => set({ page: String(page - 1) })}><ChevronRight size={16} />السابق</button>
                <span className="muted num">صفحة {page} من {list.data.pages}</span>
                <button className="btn" disabled={page >= list.data.pages} onClick={() => set({ page: String(page + 1) })}>التالي<ChevronLeft size={16} /></button>
              </div>
            </>
          )}
        </div>
      </section>
    </>
  );
}
