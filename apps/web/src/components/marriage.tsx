import { useQuery } from '@tanstack/react-query';
import { CircleAlert, HeartHandshake, UserPlus } from 'lucide-react';
import { Link } from 'react-router';
import { Card, Pill } from './ui';
import { get } from '../lib/api';

export type Marriage = {
  husband: { name: string; nationalId: string };
  households: { id: number; code: string; headName: string; headNationalId: string; size: number; camp: string; current: boolean; husbandHere: boolean; husbandNamed: boolean; children: { id: number; name: string; sex: string; age: number }[]; others: number }[];
  hidden: number; husbandInSmaller: boolean;
};

/**
 * A polygamous marriage as one picture: the husband, then each wife's household with her children. He is a member of only
 * one of them (the one with fewer members); in the others he is just named. Shown when searching a husband's or a wife's ID.
 */
export function MarriageCard({ seed, canAdd = false, currentId }: { seed: number; canAdd?: boolean; currentId?: number }) {
  const q = useQuery({ queryKey: ['marriage', seed], queryFn: () => get<{ marriage: Marriage | null }>(`/households/${seed}/marriage`) });
  const m = q.data?.marriage;
  if (!m) return null;
  return (
    <Card title={`تعدد الزوجات — الزوج: ${m.husband.name || '—'}`} hint="كل زوجة أسرة مستقلة بأبنائها. الزوج فرد في أسرة واحدة فقط، ويُذكر في الأخرى باسمه وهويته." Icon={HeartHandshake} tone="violet">
      <p style={{ margin: '0 0 12px' }}>هوية الزوج: <b className="mono">{m.husband.nationalId}</b></p>
      <div className="mar-grid">
        {m.households.map((h) => (
          <div key={h.id} className={`mar-fam${h.id === currentId ? ' cur' : ''}`}>
            <div className="mar-head">
              <Link to={`/households/${h.id}`}><b>{h.headName}</b></Link>
              <small className="muted">{h.code} · {h.camp} · {h.size} أفراد</small>
              {h.husbandHere ? <Pill tone="pri">الزوج مسجّل فردًا فيها</Pill> : <Pill tone="amber">الزوج مذكور فقط</Pill>}
            </div>
            {h.children.length ? <ul className="mar-kids">{h.children.map((c) => <li key={c.id}>{c.name}<small>{c.sex === 'F' ? 'ابنة' : 'ابن'} · {c.age < 1 ? 'أقل من سنة' : `${c.age} سنة`}</small></li>)}</ul> : <small className="muted">لا أبناء مسجّلون.</small>}
            {h.others > 0 && <small className="muted">و{h.others} أفراد آخرون.</small>}
          </div>
        ))}
      </div>
      {!!m.hidden && <small className="muted">و{m.hidden} أسرة أخرى في مخيمات خارج نطاقك.</small>}
      {!m.husbandInSmaller && <div className="mar-warn"><CircleAlert size={15} />الزوج مسجّل في أسرة أكبر من أسرة إحدى زوجاته الأخريات، وهي في مخيم آخر (لا يُنقل تلقائيًا بين المخيمات). راجع تسجيله.</div>}
      {canAdd && <div style={{ marginTop: 12 }}><Link className="btn sm" to={`/households/new?husbandId=${m.husband.nationalId}&husbandName=${encodeURIComponent(m.husband.name)}`}><UserPlus size={14} /> تسجيل زوجة أخرى لهذا الزوج</Link></div>}
    </Card>
  );
}
