import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { PrintBack } from '../components/back';
import { useParams, useSearchParams } from 'react-router';
import { QrCode } from '../components/qr';
import { ErrorBox } from '../components/ui';
import { get } from '../lib/api';

type Sheet = {
  project: { id: number; name: string; unit: string; aid: string; org: string; color: string }; camp: string;
  rows: { n: number; status: string; slotAt: string | null; code: string; headName: string; headNationalId: string; phone: string; size: number; shelterUnit: string | null }[];
};

const day = (d: string) => new Date(d).toLocaleDateString('ar-EG-u-nu-latn', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
const time = (d: string) => new Date(d).toLocaleTimeString('ar-EG-u-nu-latn', { hour: 'numeric', minute: '2-digit' });

/** The paper distribution sheet: one page per appointment day, a QR per family and a signature box. */
export function SheetPage() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const camp = params.get('camp');
  const q = useQuery({ queryKey: ['sheet', id, camp], queryFn: () => get<Sheet>(`/projects/${id}/sheet?camp=${camp}`) });
  if (q.isError) return <div style={{ padding: 24 }}><ErrorBox error={q.error} /></div>;
  if (!q.data) return <div className="empty" style={{ paddingTop: 80 }}>جارٍ تجهيز الكشف…</div>;
  const s = q.data;
  const groups = new Map<string, Sheet['rows']>();
  for (const r of s.rows) { const k = r.slotAt ? day(r.slotAt) : 'بلا موعد'; groups.set(k, [...(groups.get(k) ?? []), r]); }
  const printed = new Date().toLocaleString('ar-EG-u-nu-latn', { dateStyle: 'medium', timeStyle: 'short' });

  return (
    <div className="sheet">
      <div className="sheet-tools no-print">
        <b>{s.rows.length} أسرة · {groups.size} {groups.size > 1 ? 'أيام' : 'يوم'}</b>
        <PrintBack /><button className="btn pri" onClick={() => window.print()}><Printer size={16} /> طباعة / حفظ PDF</button>
      </div>
      {[...groups.entries()].map(([d, rows]) => (
        <section key={d} className="sheet-page">
          <header className="sheet-h">
            <img src="/icon-192.png" width={46} height={46} alt="" />
            <div>
              <h1>كشف توزيع — {s.project.name}</h1>
              <p>{s.project.org} · {s.camp} · {s.project.aid} ({s.project.unit})</p>
            </div>
            <div className="sheet-day"><b>{d}</b><small>{rows.length} أسرة</small></div>
          </header>
          <table>
            <thead><tr><th>#</th><th>QR</th><th>رب الأسرة</th><th>الهوية</th><th>الجوال</th><th>أفراد</th><th>الموعد</th><th>استلم ✓</th><th style={{ width: '18%' }}>التوقيع / البصمة</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.code} className={r.status === 'DELIVERED' ? 'got' : ''}>
                  <td>{r.n}</td>
                  <td><QrCode text={r.code} size={54} /></td>
                  <td><b>{r.headName}</b><small>{r.code}{r.shelterUnit ? ` · ${r.shelterUnit}` : ''}</small></td>
                  <td className="mono">{r.headNationalId}</td>
                  <td className="mono">{r.phone}</td>
                  <td>{r.size}</td>
                  <td>{r.slotAt ? time(r.slotAt) : '—'}</td>
                  <td><span className="box">{r.status === 'DELIVERED' ? '✓' : ''}</span></td>
                  <td />
                </tr>
              ))}
            </tbody>
          </table>
          <footer className="sheet-f">
            <span>اسم المسلّم: ............................ التوقيع: ............</span>
            <span>طُبع من إيواء · {printed}</span>
          </footer>
        </section>
      ))}
    </div>
  );
}
