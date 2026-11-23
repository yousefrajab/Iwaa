import { ArrowRight } from 'lucide-react';
import { useLocation, useNavigate } from 'react-router';

/** Where «back» goes when there is no previous page in this tab: one level up, or the user's home. */
function parentOf(path: string, home: string) {
  const parts = path.split('/').filter(Boolean);
  // /households/12/edit → /households/12 ; /households/12 → /households ; /camps/3/map → /camps/3
  if (parts.length > 1) return `/${parts.slice(0, -1).join('/')}`;
  return home;
}

/**
 * The fixed back button in the top bar: returns to the previous page of this tab, or — when the page was
 * opened directly (a link, a notification, a new tab) — goes one level up. Hidden on the home page.
 */
export function BackButton({ home }: { home: string }) {
  const nav = useNavigate();
  const loc = useLocation();
  if (loc.pathname === home) return null;
  const go = () => {
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (idx > 0) nav(-1);
    else nav(parentOf(loc.pathname, home));
  };
  return (
    <button className="back-btn" onClick={go} aria-label="رجوع" title="رجوع">
      <ArrowRight size={18} /><span>رجوع</span>
    </button>
  );
}

/** For the print pages (opened in their own tab): back if possible, otherwise close the tab. */
export function PrintBack() {
  const go = () => { if (window.history.length > 1) window.history.back(); else window.close(); };
  return <button className="btn no-print" onClick={go}><ArrowRight size={16} /> رجوع</button>;
}
