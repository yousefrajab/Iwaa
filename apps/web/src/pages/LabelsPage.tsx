import { useQuery } from '@tanstack/react-query';
import { Printer } from 'lucide-react';
import { useState } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { PrintBack } from '../components/back';
import { QrCode } from '../components/qr';
import { ErrorBox } from '../components/ui';
import { get, N } from '../lib/api';

type Label = { code: string; headName: string; size: number; shelterUnit: string | null; section: string | null; color: string | null };
type Labels = { camp: string; org: string; sections: { id: number; name: string; households: number }[]; labels: Label[] };
type Size = 'l' | 'm' | 's';
// Labels per A4 page and the QR's printed size (px at 96 dpi: 1 mm ≈ 3.78 px).
const LAYOUT: Record<Size, { per: number; qr: number; label: string }> = {
  l: { per: 4, qr: 300, label: 'كبير — 4 بالصفحة' },
  m: { per: 9, qr: 168, label: 'متوسط — 9 بالصفحة' },
  s: { per: 20, qr: 104, label: 'صغير — 20 بالصفحة' },
};

/**
 * Tent labels to print and hand out: exact A4 pages (9 per page by default), one card per family with
 * its QR, the head's name and the family's identification code, the camp and the section, with cut lines.
 */
export function LabelsPage() {
  const { id } = useParams();
  const [params, setParams] = useSearchParams();
  const section = params.get('section') ?? '';
  const ids = params.get('ids');
  const qs = new URLSearchParams({ ...(section ? { section } : {}), ...(ids ? { ids } : {}) });
  const q = useQuery({ queryKey: ['labels', id, qs.toString()], queryFn: () => get<Labels>(`/camps/${id}/labels?${qs}`) });
  const [size, setSize] = useState<Size>(ids && ids.split(',').length < 4 ? 'l' : 'm');
  if (q.isError) return <div style={{ padding: 24 }}><ErrorBox error={q.error} /></div>;
  if (!q.data) return <div className="empty" style={{ paddingTop: 80 }}>جارٍ تجهيز الملصقات…</div>;
  const d = q.data;
  const { per, qr } = LAYOUT[size];
  const pages: Label[][] = [];
  for (let i = 0; i < d.labels.length; i += per) pages.push(d.labels.slice(i, i + per));
  const sectionName = section === '0' ? 'بلا قاطع' : d.sections.find((s) => String(s.id) === section)?.name;

  return (
    <div className="labels-page">
      <div className="sheet-tools no-print">
        <div>
          <b>ملصقات QR للخيام — {d.camp}{sectionName ? ` · القاطع ${sectionName}` : ''}</b>
          <small className="muted" style={{ display: 'block' }}>{N(d.labels.length)} أسرة (عدا المرفوضة) · {N(pages.length)} {pages.length === 1 ? 'صفحة' : 'صفحات'} A4 · قصّ على الخط المنقّط وثبّت كل ملصق على خيمته</small>
        </div>
        <div className="row-tools">
          {!ids && (
            <select className="inp" value={section} onChange={(e) => setParams(e.target.value ? { section: e.target.value } : {})} aria-label="القاطع">
              <option value="">كل المخيم{section ? '' : ` (${N(d.labels.length)})`}</option>
              {d.sections.map((s) => <option key={s.id} value={s.id}>القاطع {s.name}{String(s.id) === section ? ` (${N(d.labels.length)})` : ''}</option>)}
              {d.sections.length > 0 && <option value="0">بلا قاطع</option>}
            </select>
          )}
          <div className="seg">{(['m', 'l', 's'] as const).map((s) => <button key={s} className={size === s ? 'on' : ''} onClick={() => setSize(s)}>{LAYOUT[s].label}</button>)}</div>
          <PrintBack />
          <button className="btn pri" onClick={() => window.print()}><Printer size={16} /> طباعة / PDF</button>
        </div>
      </div>

      {!d.labels.length && <div className="empty">لا أسر في هذا الاختيار.</div>}
      <div className="lp-stack">
        {pages.map((page, pi) => (
          <section key={pi} className={`lp ${size}`}>
            {page.map((l) => (
              <div key={l.code} className="tl">
                <div className="tl-h">
                  <img src="/icon-192.png" alt="" />
                  <span>{d.camp}</span>
                  {l.section && <em style={{ background: l.color ?? '#08463a' }}>{l.section}</em>}
                </div>
                <QrCode text={l.code} size={qr} />
                <b className="tl-name">{l.headName}</b>
                <span className="tl-code"><small>رقم التعريف</small>{l.code}</span>
                <span className="tl-sub">{[l.shelterUnit, `${l.size} أفراد`].filter(Boolean).join(' · ')}</span>
              </div>
            ))}
            <footer className="lp-f">{d.camp}{sectionName ? ` · القاطع ${sectionName}` : ''} · صفحة {pi + 1} من {pages.length}</footer>
          </section>
        ))}
      </div>
    </div>
  );
}
