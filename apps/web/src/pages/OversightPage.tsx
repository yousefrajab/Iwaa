import { can, LEVEL_LABEL, levelOf } from '@iwaa/shared';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, CircleX, Eye, UserCog, FileSearch, FileText, MessageSquareWarning, MessageCircleQuestion, Package, ShieldCheck, Tent, Users, Wallet } from 'lucide-react';
import { useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { FinanceLedger, IntakeLedger } from '../components/ledger';
import { StaffOverview } from './TrashStaffPages';
import { Card, cx, Glass, GlassKpi, Hero, Pill, Skeleton, levelTone } from '../components/ui';
import { dateAr, get, N, post } from '../lib/api';
import { useSession } from '../lib/session';

type Summary = {
  camps: { id: number; name: string; org: { name: string; color: string }; pending: number; rejected: number; money: { currency: string; in: number; out: number; balance: number }[]; money30: { currency: string; in: number; out: number; balance: number }[]; toReview: number; queried: number; complaints: number; intake30: number; delivered30: number }[];
  totals: { complaints: number; reportsToReview: number; pending: number; toReview: number; queried: number; intake30: number; delivered30: number };
};
type Pending = { total: number; pages: number; households: { id: number; code: string; headName: string; nationalId: string; camp: string; size: number; vulnerability: number; femaleHeaded: boolean; verification: string; incomplete: boolean; residesInCamp: boolean }[] };
const TABS = [['camps', 'المخيمات', Tent], ['families', 'اعتماد الأسر', Users], ['staff', 'الطواقم', UserCog], ['aid', 'المساعدات الواردة', Package], ['finance', 'الصادر والوارد', Wallet]] as const;
type Tab = (typeof TABS)[number][0];
const cur = (c: string) => ({ ILS: '₪', USD: '$', EUR: '€', JOD: 'د.أ' })[c] ?? c;

/**
 * The oversight body's workspace: accept new families, and watch — for every camp in its scope — the aid
 * coming in and going out and the money in and out, with queries that go straight back to the camp.
 */
export function OversightPage() {
  const { user } = useSession();
  const [params, setParams] = useSearchParams();
  const tab = (params.get('tab') as Tab) || 'camps';
  const camp = params.get('camp') ? Number(params.get('camp')) : undefined;
  const s = useQuery({ queryKey: ['oversight'], queryFn: () => get<Summary>('/oversight/summary'), refetchInterval: 60_000 });
  const go = (t: Tab, c?: number) => setParams({ tab: t, ...(c ? { camp: String(c) } : {}) });
  const t = s.data?.totals;
  const camps = s.data?.camps.map((c) => ({ id: c.id, name: c.name }));

  return (
    <>
      <Hero title={user?.role === 'CAMP_MONITOR' ? `رقابة ${user.camp?.name ?? 'المخيم'}` : 'الرقابة العليا'} sub={`${user?.role === 'CAMP_MONITOR' ? 'عضو رقابة المخيم' : user?.org ? `مخيمات ${user.org.name}` : 'كل المخيمات على المنصة'} · اعتماد الأسر الجديدة، ومتابعة المساعدات الداخلة والخارجة، والصادر والوارد المالي، والشكاوى والتقارير.`}
        actions={<><Link className="hbtn" to="/complaints"><MessageSquareWarning size={16} /> الشكاوى{t?.complaints ? ` (${t.complaints})` : ''}</Link><Link className="hbtn" to="/oversight/reports"><FileText size={16} /> التقارير{t?.reportsToReview && user?.role !== 'CAMP_MONITOR' ? ` (${t.reportsToReview} للمراجعة)` : ''}</Link></>}>
        <Glass>
          <GlassKpi label="أسر بانتظار الاعتماد" Icon={Users} value={t ? N(t.pending) : '…'} note="سجّلها مدخلو البيانات" tone={t?.pending ? 'dn' : 'up'} />
          <GlassKpi label="قيود بانتظار التدقيق" Icon={FileSearch} value={t ? N(t.toReview) : '…'} note={t ? `${N(t.queried)} عليها استفسار` : ''} />
          <GlassKpi label="مساعدات واردة (30 يومًا)" Icon={Package} value={t ? N(t.intake30) : '…'} note="شحنات عينية" />
          <GlassKpi label="شكاوى مفتوحة" Icon={MessageSquareWarning} value={t ? N(t.complaints) : '…'} note={t ? `تسليمات 30 يومًا: ${N(t.delivered30)}` : ''} tone={t?.complaints ? 'dn' : 'up'} />
        </Glass>
      </Hero>
      <div className="tabs-bar">
        {TABS.map(([k, l, Icon]) => <button key={k} className={cx('tab', tab === k && 'on')} onClick={() => go(k)}><Icon size={16} /> {l}{k === 'families' && !!t?.pending && <em className="badge-n static">{t.pending}</em>}</button>)}
      </div>
      {!s.data ? <Skeleton h={300} /> : tab === 'camps' ? <CampsTable data={s.data} go={go} /> : tab === 'families' ? <Families camps={camps!} camp={camp} /> : tab === 'staff' ? <StaffOverview /> : tab === 'aid' ? <IntakeLedger key={camp} camps={camps} initialCamp={camp} /> : <FinanceLedger key={camp} camps={camps} initialCamp={camp} />}
    </>
  );
}

function CampsTable({ data, go }: { data: Summary; go: (t: Tab, c?: number) => void }) {
  return (
    <Card title="لوحة المخيمات" hint="كل مخيم: ما ينتظر قرارك، والمال والمساعدات" Icon={ShieldCheck} tone="pri" flush>
      <div className="scroll">
        <table className="ov-table">
          <thead><tr><th>المخيم</th><th>أسر بانتظار الاعتماد</th><th>الرصيد</th><th>آخر 30 يومًا: وارد / صادر</th><th>قيود للتدقيق</th><th>شكاوى</th><th>مساعدات واردة</th><th>تسليمات</th><th /></tr></thead>
          <tbody>
            {data.camps.map((c) => (
              <tr key={c.id}>
                <td><b>{c.name}</b><small className="sub" style={{ color: c.org.color }}>{c.org.name}</small></td>
                <td>{c.pending ? <button className="lnk" onClick={() => go('families', c.id)}><Pill tone="amber" dot>{N(c.pending)}</Pill></button> : <span className="ok-t">لا شيء</span>}</td>
                <td className="nowrap">{c.money.map((m) => <div key={m.currency} className={cx('amt', m.balance < 0 ? 'out' : 'in')}>{N(Math.round(m.balance))} {cur(m.currency)}</div>)}{!c.money.length && '—'}</td>
                <td className="nowrap muted">{c.money30.map((m) => <div key={m.currency}>+{N(Math.round(m.in))} / −{N(Math.round(m.out))} {cur(m.currency)}</div>)}{!c.money30.length && '—'}</td>
                <td>{c.toReview ? <button className="lnk" onClick={() => go('finance', c.id)}>{N(c.toReview)}</button> : '—'}{c.queried > 0 && <Pill tone="rose">{c.queried} استفسار</Pill>}</td>
                <td>{c.complaints ? <Link className="lnk" to="/complaints"><Pill tone="rose" dot>{N(c.complaints)}</Pill></Link> : '—'}</td>
                <td><button className="lnk" onClick={() => go('aid', c.id)}>{N(c.intake30)}</button></td>
                <td>{N(c.delivered30)}</td>
                <td className="acts"><Link className="ib sm" to={`/camps/${c.id}`} title="صفحة المخيم"><Eye size={15} /></Link></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

/** New families waiting for the oversight decision: accept in bulk, or reject with a reason. */
function Families({ camps, camp }: { camps: { id: number; name: string }[]; camp?: number }) {
  const qc = useQueryClient();
  const { user } = useSession();
  const canVerify = can(user?.role, 'households.verify');
  const [c, setC] = useState(camp ? String(camp) : '');
  const [page, setPage] = useState(1);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const qs = new URLSearchParams({ verification: 'PENDING', page: String(page), ...(c ? { camp: c } : {}) });
  const q = useQuery({ queryKey: ['households', 'pending', qs.toString()], queryFn: () => get<Pending>(`/households?${qs}`), placeholderData: keepPreviousData });
  const m = useMutation({
    mutationFn: (b: { ids: number[]; verification: 'VERIFIED' | 'REJECTED'; note?: string }) => post<{ updated: number }>('/households/verify', b),
    onSuccess: () => { setSel(new Set()); void qc.invalidateQueries({ queryKey: ['households'] }); void qc.invalidateQueries({ queryKey: ['oversight'] }); },
  });
  const rows = q.data?.households ?? [];
  const all = rows.length > 0 && rows.every((r) => sel.has(r.id));
  const toggle = (id: number) => { const n = new Set(sel); if (n.has(id)) n.delete(id); else n.add(id); setSel(n); };
  const reject = (ids: number[]) => { const note = prompt('سبب الرفض (يصل لمن سجّل الأسرة):'); if (note?.trim()) m.mutate({ ids, verification: 'REJECTED', note }); };
  return (
    <Card title="أسر بانتظار الاعتماد" hint={canVerify ? 'راجع الأسرة، ثم اعتمدها لتصبح مؤهلة للمساعدات، أو ارفضها بسبب مكتوب. الناقصة لا تُعتمد.' : 'يعتمد الأسر عضو رقابة كل مخيم؛ هنا تتابع ما ينتظر قراره.'} Icon={Users} tone="amber" flush
      right={<select className="inp" value={c} onChange={(e) => { setC(e.target.value); setPage(1); setSel(new Set()); }}><option value="">كل المخيمات</option>{camps.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</select>}>
      {sel.size > 0 && (
        <div className="bulk-bar">
          <b>{sel.size} محددة</b>
          <button className="btn pri sm" disabled={m.isPending} onClick={() => m.mutate({ ids: [...sel], verification: 'VERIFIED' })}><BadgeCheck size={14} /> اعتماد المحدد</button>
          <button className="btn sm" disabled={m.isPending} onClick={() => reject([...sel])}><CircleX size={14} /> رفض المحدد</button>
        </div>
      )}
      {m.isSuccess && <div className="ok-line" style={{ padding: '8px 16px 0' }}>✓ تم تحديث {N(m.data.updated)} أسرة.</div>}
      {m.isError && <div className="err-line" style={{ padding: '8px 16px 0' }}>{m.error.message}</div>}
      <div className="scroll">
        <table>
          <thead><tr>{canVerify && <th><input type="checkbox" checked={all} onChange={() => setSel(all ? new Set() : new Set(rows.map((r) => r.id)))} aria-label="تحديد الكل" /></th>}<th>الأسرة</th><th>المخيم</th><th>الأفراد</th><th>الهشاشة</th><th /></tr></thead>
          <tbody>{rows.map((r) => (
            <tr key={r.id} className={sel.has(r.id) ? 'sel' : ''}>
              {canVerify && <td><input type="checkbox" checked={sel.has(r.id)} disabled={r.incomplete} onChange={() => toggle(r.id)} aria-label={r.headName} /></td>}
              <td><Link to={`/households/${r.id}`}><b>{r.headName}</b></Link>{r.incomplete && <Pill tone="amber">بيانات ناقصة</Pill>}{!r.residesInCamp && <Pill tone="violet">خارج المخيم</Pill>}<small className="sub mono">{r.code} · {r.nationalId}</small></td>
              <td>{r.camp}</td>
              <td>{r.size}</td>
              <td><Pill tone={levelTone(r.vulnerability)} dot>{LEVEL_LABEL[levelOf(r.vulnerability)]} · {r.vulnerability}</Pill></td>
              <td className="acts">{canVerify && <>
                <button className="ib sm ok" title={r.incomplete ? 'بياناتها ناقصة — لا يمكن اعتمادها' : 'اعتماد'} disabled={m.isPending || r.incomplete} onClick={() => m.mutate({ ids: [r.id], verification: 'VERIFIED' })}><BadgeCheck size={15} /></button>
                <button className="ib sm q" title="رفض" disabled={m.isPending} onClick={() => reject([r.id])}><CircleX size={15} /></button>
              </>}</td>
            </tr>
          ))}</tbody>
        </table>
        {q.data && !rows.length && <div className="empty"><BadgeCheck size={20} /> لا أسر بانتظار الاعتماد.</div>}
      </div>
      {q.data && q.data.pages > 1 && <div className="reg-pager"><button className="btn sm" disabled={page <= 1} onClick={() => setPage(page - 1)}>السابق</button><span>صفحة {page} من {q.data.pages} · {N(q.data.total)} أسرة</span><button className="btn sm" disabled={page >= q.data.pages} onClick={() => setPage(page + 1)}>التالي</button></div>}
      <p className="muted" style={{ fontSize: 12, padding: '0 16px 14px', margin: 0 }}><MessageCircleQuestion size={12} /> الأسر غير المعتمدة لا تُرشَّح للمساعدات. كل قرار يُحفظ باسمك وتاريخه. {dateAr(new Date())}</p>
    </Card>
  );
}
