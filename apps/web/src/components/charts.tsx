import { LEVEL_LABEL, levelOf } from '@iwaa/shared';
import { N, pct } from '../lib/api';
import { levelTone } from './ui';

const MONTHS = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
export const monthName = (ym: string) => MONTHS[Number(ym.slice(5, 7)) - 1]!.slice(0, 3);

/** Monthly deliveries as a smooth filled line, newest month labelled. Drawn right-to-left like the page. */
export function AreaChart({ points }: { points: { label: string; value: number }[] }) {
  const W = 640, H = 230, L = 8, R = 44, T = 18, B = 28;
  const max = Math.max(1, ...points.map((p) => p.value)) * 1.15;
  const step = niceStep(max / 4);
  const x = (i: number) => W - R - (i / Math.max(1, points.length - 1)) * (W - R - L);
  const y = (v: number) => T + (1 - v / max) * (H - T - B);
  const line = points.map((p, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)} ${y(p.value).toFixed(1)}`).join(' ');
  const li = points.length - 1;
  const last = points[li];
  const ticks: number[] = []; for (let t = 0; t <= max; t += step) ticks.push(t);
  return (
    <div className="scroll">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: 460, height: 'auto' }} role="img" aria-label="المساعدات المسلّمة شهريًا">
        <defs><linearGradient id="area" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--pri)" stopOpacity=".35" /><stop offset="1" stopColor="var(--pri)" stopOpacity="0" /></linearGradient></defs>
        {ticks.map((t, ti) => <g key={`${t}-${ti}`}><line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="var(--line)" strokeDasharray="3 4" /><text x={W - 4} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--muted)">{t >= 1000 ? `${t / 1000}k` : t}</text></g>)}
        {last && <path d={`${line} L${x(li)} ${H - B} L${x(0)} ${H - B}Z`} fill="url(#area)" />}
        <path d={line} fill="none" stroke="var(--pri)" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.value)} r={i === li ? 5 : 3} fill={i === li ? 'var(--surface)' : 'var(--pri)'} stroke="var(--pri)" strokeWidth={i === li ? 3 : 0}><title>{p.label}: {N(p.value)}</title></circle>)}
        {last && <g transform={`translate(${Math.max(2, Math.min(W - R - 70, x(li) - 34))},${Math.max(2, y(last.value) - 36)})`}><rect width="68" height="24" rx="7" fill="var(--ink)" /><text x="34" y="16" textAnchor="middle" fontSize="12" fontWeight="700" fill="var(--surface)">{N(last.value)}</text></g>}
        {points.map((p, i) => <text key={i} x={x(i)} y={H - 8} textAnchor="middle" fontSize="11" fill="var(--muted)">{p.label}</text>)}
      </svg>
    </div>
  );
}
function niceStep(raw: number) { const p = 10 ** Math.floor(Math.log10(Math.max(1, raw))); return Math.ceil(raw / p) * p; }

export function Donut({ segments, center, sub }: { segments: { label: string; value: number; color: string }[]; center: string; sub: string }) {
  const total = segments.reduce((a, s) => a + s.value, 0) || 1;
  const r = 62, C = 2 * Math.PI * r;
  let off = 0;
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 20, flexWrap: 'wrap' }}>
      <svg viewBox="0 0 170 170" style={{ width: 170, height: 170, flex: 'none' }} role="img" aria-label="توزيع">
        <circle cx="85" cy="85" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="20" />
        {segments.map((s, si) => { const len = (s.value / total) * C; const el = <circle key={`${s.label}-${si}`} cx="85" cy="85" r={r} fill="none" stroke={s.color} strokeWidth="20" strokeDasharray={`${Math.max(0, len - 3)} ${C}`} strokeDashoffset={-off} transform="rotate(-90 85 85)"><title>{s.label}: {N(s.value)}</title></circle>; off += len; return el; })}
        <text x="85" y="84" textAnchor="middle" fontSize="24" fontWeight="700" fill="var(--ink)" className="font-display">{center}</text>
        <text x="85" y="104" textAnchor="middle" fontSize="11" fill="var(--muted)">{sub}</text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, flex: 1, minWidth: 160 }}>
        {segments.map((s, si) => <div key={`${s.label}-${si}`} style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13 }}><i style={{ width: 10, height: 10, borderRadius: 3, background: s.color, flex: 'none' }} /><span>{s.label}</span><b className="num" style={{ marginInlineStart: 'auto' }}>{pct(s.value, total)}%</b></div>)}
      </div>
    </div>
  );
}

export function Gauge({ score }: { score: number }) {
  const r = 60, C = Math.PI * r, tone = levelTone(score);
  return (
    <svg viewBox="0 0 150 110" style={{ width: 160, height: 118, flex: 'none' }} role="img" aria-label={`مؤشر الهشاشة ${score}`}>
      <path d="M15 90 A60 60 0 0 1 135 90" fill="none" stroke="var(--surface-2)" strokeWidth="14" strokeLinecap="round" />
      <path d="M15 90 A60 60 0 0 1 135 90" fill="none" stroke={`var(--${tone})`} strokeWidth="14" strokeLinecap="round" strokeDasharray={`${(C * score) / 100} ${C}`} />
      <text x="75" y="80" textAnchor="middle" fontSize="32" fontWeight="700" fill="var(--ink)" className="font-display">{score}</text>
      <text x="75" y="104" textAnchor="middle" fontSize="12" fontWeight="700" fill={`var(--${tone})`}>هشاشة {LEVEL_LABEL[levelOf(score)]}</text>
    </svg>
  );
}

export function Ring({ value, label, ok, size = 96 }: { value: number; label: string; ok: boolean; size?: number }) {
  const r = 38, C = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 96 96" style={{ width: size, height: size }} role="img" aria-label={label}>
      <circle cx="48" cy="48" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="9" />
      <circle cx="48" cy="48" r={r} fill="none" stroke={ok ? 'var(--pri)' : 'var(--rose)'} strokeWidth="9" strokeLinecap="round" strokeDasharray={`${C * Math.min(1, value)} ${C}`} transform="rotate(-90 48 48)" />
      <text x="48" y="54" textAnchor="middle" fontSize="17" fontWeight="700" fill="var(--ink)" className="font-display">{label}</text>
    </svg>
  );
}

export function BigRing({ done, total }: { done: number; total: number }) {
  const p = total ? Math.min(1, done / total) : 0, r = 70, C = 2 * Math.PI * r;
  return (
    <svg viewBox="0 0 170 170" style={{ width: 170, height: 170, flex: 'none' }} role="img" aria-label="نسبة التسليم">
      <defs><linearGradient id="rg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="var(--teal)" /><stop offset="1" stopColor="var(--pri)" /></linearGradient></defs>
      <circle cx="85" cy="85" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="15" />
      <circle cx="85" cy="85" r={r} fill="none" stroke="url(#rg)" strokeWidth="15" strokeLinecap="round" strokeDasharray={`${C * Math.min(1, p)} ${C}`} transform="rotate(-90 85 85)" />
      <text x="85" y="86" textAnchor="middle" fontSize="34" fontWeight="700" fill="var(--ink)" className="font-display">{Math.round(p * 100)}%</text>
      <text x="85" y="110" textAnchor="middle" fontSize="12" fill="var(--muted)">{N(done)} من {N(total)}</text>
    </svg>
  );
}

/** Vertical bars with values on top; `colors` per bar or one colour for all. */
export function Bars({ data, color = 'var(--pri)', height = 220, format = N }: { data: { label: string; value: number; color?: string }[]; color?: string; height?: number; format?: (n: number) => string }) {
  const W = Math.max(360, data.length * 56), H = height, B = 30, T = 22;
  const max = Math.max(1, ...data.map((d) => d.value));
  const bw = (W - 16) / Math.max(1, data.length);
  return (
    <div className="scroll">
      <svg viewBox={`0 0 ${W} ${H}`} style={{ width: '100%', minWidth: Math.min(W, 520), height: 'auto' }} role="img" aria-label="رسم أعمدة">
        <defs><linearGradient id="barg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="var(--teal)" /><stop offset="1" stopColor="var(--pri)" /></linearGradient></defs>
        <line x1="8" x2={W - 8} y1={H - B} y2={H - B} stroke="var(--line)" />
        {data.map((d, i) => {
          const h = ((H - B - T) * d.value) / max, x = W - 8 - (i + 1) * bw + bw * 0.18, y = H - B - h;
          return (
            <g key={`${d.label}-${i}`}>
              <rect x={x} y={y} width={bw * 0.64} height={Math.max(0, h)} rx="5" fill={d.color ?? (color === 'gradient' ? 'url(#barg)' : color)}><title>{d.label}: {format(d.value)}</title></rect>
              <text x={x + bw * 0.32} y={y - 6} textAnchor="middle" fontSize="11" fontWeight="700" fill="var(--ink)">{format(d.value)}</text>
              <text x={x + bw * 0.32} y={H - 10} textAnchor="middle" fontSize="11" fill="var(--muted)">{d.label}</text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/** Horizontal bars (labels at the start), for ranked lists such as camps or donors. */
export function HBars({ data, format = N, color = 'var(--pri)' }: { data: { label: string; value: number; sub?: string; color?: string }[]; format?: (n: number) => string; color?: string }) {
  const max = Math.max(1, ...data.map((d) => d.value));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
      {data.map((d, di) => (
        <div key={`${d.label}-${di}`} style={{ display: 'grid', gridTemplateColumns: 'minmax(110px, 30%) 1fr auto', gap: 10, alignItems: 'center', fontSize: 13 }}>
          <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }} title={d.label}>{d.label}{d.sub && <small className="muted" style={{ display: 'block', fontSize: 11 }}>{d.sub}</small>}</span>
          <div style={{ height: 12, background: 'var(--surface-2)', borderRadius: 8, overflow: 'hidden' }}><i style={{ display: 'block', height: '100%', width: `${(d.value / max) * 100}%`, borderRadius: 8, background: d.color ?? color }} /></div>
          <b className="num" style={{ minWidth: 54, textAlign: 'end' }}>{format(d.value)}</b>
        </div>
      ))}
    </div>
  );
}

const BANDS = ['60+', '18–59', '12–17', '5–11', '0–4'];
export function Pyramid({ rows }: { rows: { band: string; sex: string; count: number }[] }) {
  const get = (b: string, s: string) => rows.find((r) => r.band === b && r.sex === s)?.count ?? 0;
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 9 }}>
      {BANDS.map((b) => {
        const m = get(b, 'M'), f = get(b, 'F');
        return (
          <div key={b} style={{ display: 'grid', gridTemplateColumns: '1fr 54px 1fr', gap: 8, alignItems: 'center', fontSize: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: 6 }}><span className="muted num">{N(m)}</span><span style={{ height: 18, borderRadius: '5px 0 0 5px', background: 'linear-gradient(270deg,var(--sky),#6CC0FF)', width: `${(m / max) * 85}%` }} /></div>
            <div style={{ textAlign: 'center', fontWeight: 700 }}>{b}</div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}><span style={{ height: 18, borderRadius: '0 5px 5px 0', background: 'linear-gradient(90deg,var(--rose),#FF8A9B)', width: `${(f / max) * 85}%` }} /><span className="muted num">{N(f)}</span></div>
          </div>
        );
      })}
      <div className="legend" style={{ justifyContent: 'center', marginTop: 4 }}><span><i style={{ background: 'var(--sky)' }} />ذكور</span><span><i style={{ background: 'var(--rose)' }} />إناث</span></div>
    </div>
  );
}
