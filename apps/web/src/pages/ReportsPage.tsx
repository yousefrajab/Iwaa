import { type AidType, type Level } from '@iwaa/shared';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Accessibility, Baby, BarChart3, CalendarRange, ChartPie, CircleAlert, Download, FileSpreadsheet, HandHeart, HeartPulse, Printer, Tent, TrendingUp, UserPlus, Users } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { AreaChart, Bars, Donut, HBars, monthName, Pyramid } from '../components/charts';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Ico, occTone, Pill, Progress, Skeleton, type Tone } from '../components/ui';
import { get, N, pct } from '../lib/api';
import { download } from '../lib/download';

type Report = {
  range: { from: string; to: string }; scope: { camps: { id: number; name: string }[]; selected: number | null };
  kpis: { camps: number; households: number; persons: number; capacity: number; critical: number; deliveries: number; reached: number; withoutAid30: number };
  demographics: { band: string; sex: string; count: number }[];
  needs: { disability: number; chronic: number; pregnant: number; nursing: number; orphan: number; infants: number; femaleHeaded: number; noIncome: number };
  levels: { level: Level; label: string; count: number }[];
  histogram: { bucket: string; count: number }[];
  monthly: { month: string; deliveries: number; households: number }[];
  byType: { aidType: AidType; label: string; count: number }[];
  byDonor: { name: string; count: number }[];
  registrations: { month: string; count: number }[];
  verification: Record<string, number>;
  camps: { id: number; name: string; org: string; region: string; capacity: number; households: number; persons: number; critical: number; deliveries: number; perHousehold: number; sqm: number; perTap: number; perLatrine: number }[];
};
const TYPE_COLOR: Record<AidType, string> = { FOOD: 'var(--pri)', SHELTER: 'var(--sky)', WATER: 'var(--teal)', HYGIENE: 'var(--violet)', BABY: 'var(--rose)', CLOTHES: 'var(--amber)', CASH: '#B5469B' , OTHER: '#64748b'};
const LEVEL_COLOR: Record<Level, string> = { CRITICAL: 'var(--rose)', HIGH: 'var(--amber)', MEDIUM: 'var(--sky)', LOW: 'var(--pri)' };
const iso = (d: Date) => d.toISOString().slice(0, 10);
const PRESETS = [['30 يومًا', 30], ['3 أشهر', 90], ['6 أشهر', 180], ['سنة', 365]] as const;

/** Charts and tables for the user's camps over a period, with Excel download and print-to-PDF. */
export function ReportsPage() {
  const [params, setParams] = useSearchParams();
  const from = params.get('from') ?? iso(new Date(Date.now() - 180 * 86400000));
  const to = params.get('to') ?? iso(new Date());
  const camp = params.get('camp') ?? '';
  const qs = new URLSearchParams({ from, to, ...(camp ? { camp } : {}) }).toString();
  const q = useQuery({ queryKey: ['reports', qs], queryFn: () => get<Report>(`/reports?${qs}`), placeholderData: keepPreviousData });
  const [busy, setBusy] = useState(false);
  const set = (patch: Record<string, string>) => { const n = new URLSearchParams(params); for (const [k, v] of Object.entries(patch)) { if (v) n.set(k, v); else n.delete(k); } setParams(n, { replace: true }); };
  if (q.isError) return <ErrorBox error={q.error} />;
  const r = q.data;
  const k = r?.kpis;
  const days = Math.round((new Date(to).getTime() - new Date(from).getTime()) / 86400000);

  return (
    <>
      <Hero title="التقارير والإحصاءات" sub={`${r?.scope.selected ? r.scope.camps.find((c) => c.id === r.scope.selected)?.name : 'كل المواقع في نطاقك'} · من ${from} إلى ${to}`}
        actions={<div className="no-print" style={{ display: 'flex', gap: 10 }}>
          <button className="hbtn" onClick={() => window.print()}><Printer size={17} />طباعة / PDF</button>
          <button className="hbtn pri" disabled={busy} onClick={async () => { setBusy(true); try { await download(`/reports/export?${qs}`); } finally { setBusy(false); } }}><FileSpreadsheet size={17} />{busy ? 'جارٍ التجهيز…' : 'تنزيل Excel'}</button>
        </div>}>
        {k && (
          <Glass>
            <GlassKpi label="الأفراد" Icon={Users} value={N(k.persons)} note={`${N(k.households)} أسرة في ${k.camps} موقع`} />
            <GlassKpi label="الإشغال" Icon={Tent} value={`${pct(k.persons, k.capacity)}%`} note={`من سعة ${N(k.capacity)}`} tone={k.persons > k.capacity ? 'dn' : 'up'} />
            <GlassKpi label="عمليات التسليم" Icon={HandHeart} value={N(k.deliveries)} note={`خلال ${days} يومًا`} tone="up" spark={r.monthly.map((m) => m.deliveries)} />
            <GlassKpi label="بلا مساعدة 30 يومًا" Icon={CircleAlert} value={N(k.withoutAid30)} note={`${pct(k.withoutAid30, k.households)}% من الأسر`} tone="dn" />
          </Glass>
        )}
      </Hero>

      <div className="card no-print" style={{ padding: 14, display: 'flex', flexDirection: 'row', gap: 12, alignItems: 'center', flexWrap: 'wrap' }}>
        <CalendarRange size={18} className="muted" />
        {PRESETS.map(([l, d]) => <button key={l} className={`chipbtn${days === d && to === iso(new Date()) ? ' on' : ''}`} onClick={() => set({ from: iso(new Date(Date.now() - d * 86400000)), to: iso(new Date()) })}>{l}</button>)}
        <label className="lbl" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>من<input className="inp" type="date" value={from} max={to} onChange={(e) => set({ from: e.target.value })} /></label>
        <label className="lbl" style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>إلى<input className="inp" type="date" value={to} min={from} onChange={(e) => set({ to: e.target.value })} /></label>
        <select className="inp" value={camp} onChange={(e) => set({ camp: e.target.value })} aria-label="الموقع"><option value="">كل المواقع</option>{r?.scope.camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
        {q.isFetching && <span className="muted" style={{ fontSize: 12.5 }}>جارٍ التحديث…</span>}
      </div>

      {!r ? <Skeleton h={600} /> : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 18, opacity: q.isFetching ? 0.6 : 1 }}>
          <div className="grid g-21">
            <Card title="المساعدات شهريًا" hint="عمليات التسليم في كل شهر من الفترة" Icon={TrendingUp}>
              {r.monthly.length ? <AreaChart points={r.monthly.map((m) => ({ label: monthName(m.month), value: m.deliveries }))} /> : <div className="empty">لا تسليمات في هذه الفترة.</div>}
            </Card>
            <Card title="حسب نوع المساعدة" Icon={ChartPie} tone="amber">
              {r.byType.length ? <Donut segments={r.byType.map((t) => ({ label: t.label, value: t.count, color: TYPE_COLOR[t.aidType] }))} center={N(k!.deliveries)} sub="عملية تسليم" /> : <div className="empty">لا بيانات.</div>}
            </Card>
          </div>

          <div className="tiles">
            {([[Accessibility, 'violet', 'أشخاص بإعاقة', r.needs.disability], [HeartPulse, 'rose', 'أمراض مزمنة', r.needs.chronic], [Baby, 'teal', 'رضّع دون سنتين', r.needs.infants], [Baby, 'amber', 'حوامل', r.needs.pregnant], [Baby, 'violet', 'مرضعات', r.needs.nursing], [Users, 'sky', 'أيتام', r.needs.orphan], [Users, 'violet', 'أسر تعيلها نساء', r.needs.femaleHeaded]] as const).map(([I, t, l, v]) => (
              <div className="tile" key={l}><Ico Icon={I} tone={t as Tone} size={20} /><div><span>{l}</span><b>{N(v)}</b></div></div>
            ))}
          </div>

          <div className="grid g-111">
            <Card title="مستويات الهشاشة" hint="عدد الأسر في كل مستوى" Icon={CircleAlert} tone="rose">
              <Bars data={r.levels.map((l) => ({ label: l.label, value: l.count, color: LEVEL_COLOR[l.level] }))} height={200} />
            </Card>
            <Card title="توزيع مؤشر الهشاشة" hint="كم أسرة في كل شريحة من 0 إلى 100" Icon={BarChart3} tone="violet">
              <Bars data={r.histogram.map((h, i) => ({ label: h.bucket.split('–')[0]!, value: h.count, color: i >= 7 ? 'var(--rose)' : i >= 5 ? 'var(--amber)' : i >= 3 ? 'var(--sky)' : 'var(--pri)' }))} height={200} />
            </Card>
            <Card title="الهرم السكاني" Icon={Users} tone="sky"><Pyramid rows={r.demographics} /></Card>
          </div>

          <div className="grid g-11">
            <Card title="التسليمات حسب الجهة الممولة" Icon={HandHeart} tone="teal">
              {r.byDonor.length ? <HBars data={r.byDonor.map((d) => ({ label: d.name, value: d.count }))} color="var(--teal)" /> : <div className="empty">لا بيانات.</div>}
            </Card>
            <Card title="تسجيل الأسر شهريًا" hint="آخر 12 شهرًا" Icon={UserPlus} tone="sky">
              <Bars data={r.registrations.slice(-12).map((m) => ({ label: monthName(m.month), value: m.count }))} color="gradient" height={210} />
              <div className="chips" style={{ marginTop: 8 }}>
                <Pill tone="pri">متحقق {N(r.verification.VERIFIED ?? 0)}</Pill><Pill tone="amber">بانتظار التحقق {N(r.verification.PENDING ?? 0)}</Pill>{r.verification.REJECTED ? <Pill tone="rose">مرفوض {N(r.verification.REJECTED)}</Pill> : null}
              </div>
            </Card>
          </div>

          <Card title="المواقع: الإشغال والتغطية والمعايير" Icon={Tent} tone="violet" flush right={<button className="btn no-print" onClick={() => download('/data/export/camps')}><Download size={15} />Excel</button>}>
            <div className="scroll"><table><thead><tr><th>الموقع</th><th>الأسر</th><th>الأفراد</th><th>الإشغال</th><th>حرجة</th><th>تسليمات</th><th>لكل أسرة</th><th>م²/فرد</th><th>فرد/حنفية</th><th>فرد/مرحاض</th></tr></thead><tbody>
              {r.camps.map((c) => { const o = pct(c.persons, c.capacity); return (
                <tr key={c.id}><td><b>{c.name}</b><small className="muted" style={{ display: 'block' }}>{c.region}</small></td><td>{N(c.households)}</td><td>{N(c.persons)}</td><td style={{ minWidth: 140 }}><Progress value={o} tone={occTone(o)} /></td><td><Pill tone="rose">{N(c.critical)}</Pill></td><td>{N(c.deliveries)}</td><td><b>{c.perHousehold}</b></td>
                  <td style={{ color: c.sqm < 3.5 ? 'var(--rose)' : undefined }}>{c.sqm}</td><td style={{ color: c.perTap > 250 ? 'var(--rose)' : undefined }}>{c.perTap}</td><td style={{ color: c.perLatrine > 20 ? 'var(--rose)' : undefined }}>{c.perLatrine}</td></tr>
              ); })}
            </tbody></table></div>
          </Card>
          <p className="muted" style={{ fontSize: 12, textAlign: 'center', margin: 0 }}>الأرقام الحمراء دون معايير اسفير: 3.5 م² للفرد، 250 فردًا لكل حنفية، 20 فردًا لكل مرحاض.</p>
        </div>
      )}
    </>
  );
}
