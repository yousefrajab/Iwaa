import { AID_LABEL, type AidType } from '@iwaa/shared';
import { useQuery } from '@tanstack/react-query';
import { HandHeart, Package, Truck } from 'lucide-react';
import { Link, useParams } from 'react-router';
import { FinanceLedger, IntakeLedger } from '../components/ledger';
import { Card, ErrorBox, Glass, GlassKpi, Hero, Skeleton } from '../components/ui';
import { dateAr, get, N } from '../lib/api';

type CampName = { camp: { id: number; name: string } };
type Aid = CampName & {
  totals: { intakes: number; handedOut: number; sources: number };
  byType: { aidType: AidType; received: number; delivered: number }[];
  projects: { id: number; name: string; org: string; donor: string; aidType: AidType; unit: string; delivered: number; from: string; to: string }[];
};

/** The camp's money in and out. */
export function CampFinancePage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['camp-name', id], queryFn: () => get<CampName>(`/camps/${id}/aid?days=1`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={300} />;
  const c = q.data.camp;
  return (
    <>
      <Hero title={`الصادر والوارد المالي — ${c.name}`} sub="كل مبلغ يدخل المخيم أو يخرج منه، بالعملة والبند والجهة ورقم الإيصال. تدقّق الرقابة كل قيد، ويُقفل القيد بعد تدقيقه."
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { to: `/camps/${c.id}`, label: c.name }, { label: 'الصادر والوارد' }]} />
      <FinanceLedger campId={c.id} />
    </>
  );
}

/** All aid entering the camp: received in kind, and handed to families through projects. */
export function CampAidPage() {
  const { id } = useParams();
  const q = useQuery({ queryKey: ['camp-aid', id], queryFn: () => get<Aid>(`/camps/${id}/aid?days=90`) });
  if (q.isError) return <ErrorBox error={q.error} />;
  if (!q.data) return <Skeleton h={300} />;
  const { camp: c, totals: t, projects, byType } = q.data;
  return (
    <>
      <Hero title={`المساعدات الداخلة إلى ${c.name}`} sub="ما استلمه المخيم من الجهات المانحة (عينيًا)، وما سُلّم للأسر عبر المشاريع — آخر 90 يومًا."
        crumbs={[{ to: '/camps', label: 'المخيمات' }, { to: `/camps/${c.id}`, label: c.name }, { label: 'المساعدات الداخلة' }]}>
        <Glass>
          <GlassKpi label="شحنات واردة" Icon={Package} value={N(t.intakes)} />
          <GlassKpi label="الجهات المانحة" Icon={HandHeart} value={N(t.sources)} />
          <GlassKpi label="سُلّمت للأسر" Icon={Truck} value={N(t.handedOut)} note={`عبر ${projects.length} مشروع`} tone="up" />
          <GlassKpi label="أنواع المساعدات" Icon={Package} value={N(byType.length)} />
        </Glass>
      </Hero>
      <IntakeLedger campId={c.id} />
      <Card title="ما سُلّم للأسر عبر المشاريع" Icon={Truck} tone="sky" flush>
        <div className="scroll">
          <table>
            <thead><tr><th>المشروع</th><th>النوع</th><th>المؤسسة / الممول</th><th>سُلّم</th><th>الفترة</th></tr></thead>
            <tbody>{projects.map((p) => (
              <tr key={p.id}><td><Link className="link" to={`/projects/${p.id}`}>{p.name}</Link></td><td>{AID_LABEL[p.aidType]}</td><td>{p.org}<small className="sub muted"> · {p.donor}</small></td><td><b>{N(p.delivered)}</b> {p.unit}</td><td className="muted nowrap">{dateAr(p.from)} – {dateAr(p.to)}</td></tr>
            ))}</tbody>
          </table>
          {!projects.length && <div className="empty">لم يُسلَّم شيء عبر المشاريع في هذه الفترة.</div>}
        </div>
      </Card>
    </>
  );
}
