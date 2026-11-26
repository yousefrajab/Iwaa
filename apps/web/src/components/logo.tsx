/** The Iwaa mark (an arch sheltering a person) and its lockup with the name. `light` is for dark backgrounds. */
export function LogoMark({ size = 44, light = false }: { size?: number; light?: boolean }) {
  return <img src={light ? '/logo-mark-light.svg' : '/logo-mark.svg'} width={size} height={size} alt="" draggable={false} />;
}

export function Wordmark({ size = 52, light = false, tagline = true }: { size?: number; light?: boolean; tagline?: boolean }) {
  return (
    <div className={`wordmark${light ? ' light' : ''}`}>
      <LogoMark size={size} light={light} />
      <div><b style={{ fontSize: size * 0.62 }}>إيواء</b>{tagline && <small>منصة إدارة الإيواء والإغاثة</small>}</div>
    </div>
  );
}
