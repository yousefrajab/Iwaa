import { useQuery } from '@tanstack/react-query';
import { Download, HeartHandshake, Phone } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router';
import { Card, ErrorBox, Hero, Pill, Skeleton } from '../components/ui';
import { get, N } from '../lib/api';
import { download } from '../lib/download';

type Row = { id: number; code: string; headName: string; phone: string; camp: string; campId: number; size: number; vulnerability: number; priority: number; daysSinceAid: number | null; reasons: string[]; action: string; flags: string[] };

/** Families to reach first: need (vulnerability) plus how long they have waited, with every reason shown. Staff decide. */
export function PriorityPage() {
  const [campId, setCampId] = useState('');
  const [project, setProject] = useState('');
  const [limit, setLimit] = useState(50);
  const campList = useQuery({ queryKey: ['camps'], queryFn: () => get<{ camps: { id: number; name: string }[] }>('/camps') });
  const camps = campList.data?.camps ?? [];
  const projects = useQuery({ queryKey: ['priority', 'projects'], queryFn: () => get<{ projects: { id: number; name: string; aid: string }[] }>('/priority/projects') });
  const qs = `limit=${limit}${campId ? `&campId=${campId}` : ''}${project ? `&notReceived=${project}` : ''}`;
  const q = useQuery({ queryKey: ['priority', qs], queryFn: () => get<{ total: number; rows: Row[] }>(`/priority?${qs}`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  const d = q.data;
  return (
    <>
      <Hero title="أولوية الأسر" sub="ترتيب مقترح للأسر الأحوج للوصول إليها أولًا: يجمع شدة الحاجة (مؤشر الهشاشة) مع مدة الانتظار بلا مساعدة، ويشرح سبب كل ترتيب. الأسر المرفوضة لا تظهر، والقرار النهائي للموظف." actions={<button className="btn" onClick={() => void download(`/priority?format=xlsx&${qs}`, 'family-priority.xlsx')}><Download size={15} /> تصدير Excel</button>} />
      <Card title="الأسر الأولى بالمساعدة" hint={d ? `أعلى ${N(d.rows.length)} من ${N(d.total)} أسرة` : undefined} Icon={HeartHandshake} tone="rose" flush>
        <div className="toolbar" style={{ padding: 12, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {camps.length > 1 && <select className="inp" value={campId} onChange={(e) => setCampId(e.target.value)}><option value="">كل المخيمات</option>{camps.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select>}
          <select className="inp" value={project} onChange={(e) => setProject(e.target.value)}><option value="">كل الأسر</option>{projects.data?.projects.map((p) => <option key={p.id} value={p.id}>لم تستلم: {p.name}</option>)}</select>
          <select className="inp" value={limit} onChange={(e) => setLimit(Number(e.target.value))}>{[25, 50, 100, 200, 500].map((n) => <option key={n} value={n}>أول {n}</option>)}</select>
        </div>
        {!d ? <Skeleton h={320} /> : !d.rows.length ? <div className="empty">لا أسر مطابقة.</div> : (
          <div className="scroll"><table>
            <thead><tr><th>#</th><th>الأسرة</th><th>الأولوية</th><th>الأسباب</th><th>بلا مساعدة</th><th>الإجراء المقترح</th></tr></thead>
            <tbody>
              {d.rows.map((r, i) => (
                <tr key={r.id}>
                  <td className="num">{i + 1}</td>
                  <td><Link to={`/households/${r.id}`}><b>{r.headName}</b></Link><br /><small className="muted">{r.code} · {r.camp} · {r.size} أفراد{r.phone ? <> · <Phone size={11} /> <span className="mono">{r.phone}</span></> : null}</small>{r.flags.map((f) => <Pill key={f} tone="amber">{f}</Pill>)}</td>
                  <td><span className={`prio-bar ${r.priority >= 75 ? 'hi' : r.priority >= 60 ? 'mid' : ''}`}><i style={{ width: `${r.priority * 0.8}px` }} /><b className="num">{r.priority}</b></span><br /><small className="muted">هشاشة {r.vulnerability}</small></td>
                  <td><div className="prio-rs">{r.reasons.map((x) => <span key={x}>{x}</span>)}</div></td>
                  <td>{r.daysSinceAid === null ? <Pill tone="rose">لم تستلم</Pill> : `${r.daysSinceAid} يومًا`}</td>
                  <td>{r.action}</td>
                </tr>
              ))}
            </tbody>
          </table></div>
        )}
      </Card>
      <p className="ai-note">كيف يُحسب الترتيب؟ الأولوية = 65% من مؤشر الهشاشة + نقاط الانتظار (حتى 22 نقطة لمن لم تستلم أو مضى على استلامها شهران) + 6 للأسر الجديدة بلا استلام − 15 لمن لا تقيم في المخيم.</p>
    </>
  );
}
