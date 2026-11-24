/** Arabic-aware name and ID similarity, used to catch the same person registered twice with a different spelling. */

/** Spelling variants folded together: diacritics, tatweel, hamza forms, ى/ي, ة/ه, "عبد الله" = "عبدالله". */
export function normAr(s: string): string {
  return s
    .toLowerCase()
    .replace(/[ً-ٰٟـ]/g, '')
    .replace(/[أإآٱ]/g, 'ا').replace(/ى/g, 'ي').replace(/ة/g, 'ه').replace(/ؤ/g, 'و').replace(/ئ/g, 'ي')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/(^|\s)(عبد|ابو|ابي|ام)\s+(?=\S)/g, '$1$2')
    .replace(/\s+/g, ' ')
    .trim();
}
export const tokens = (s: string) => normAr(s).split(' ').filter(Boolean);

/** Edit distance counting a swap of two neighbours as one edit (Damerau, restricted). */
export function editDistance(a: string, b: string): number {
  const m = a.length, n = b.length;
  if (!m) return n;
  if (!n) return m;
  let prev2: number[] = [], prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
    }
    prev2 = prev; prev = cur;
  }
  return prev[n];
}
const tokenSim = (a: string, b: string) => (a === b ? 1 : 1 - editDistance(a, b) / Math.max(a.length, b.length));

/** 0–1: how alike two names are, tolerating spelling slips and a different order of the parts. */
export function nameSim(a: string[], b: string[]): number {
  if (!a.length || !b.length) return 0;
  const [s, l] = a.length <= b.length ? [a, b] : [b, a];
  // Same position by position.
  const ordered = s.length === l.length ? s.reduce((acc, t, i) => acc + tokenSim(t, l[i]), 0) / s.length : 0;
  // Best pairing regardless of order.
  const used = new Set<number>();
  let total = 0;
  for (const t of s) {
    let best = 0, at = -1;
    l.forEach((u, j) => { if (used.has(j)) return; const v = tokenSim(t, u); if (v > best) { best = v; at = j; } });
    if (at >= 0) { used.add(at); total += best; }
  }
  const unordered = (total / l.length) * (s.length === l.length ? 0.97 : 1);
  return Math.max(ordered, unordered);
}

/** National IDs that differ by one slip (a wrong or swapped digit). */
export const idNear = (a: string, b: string) => a !== b && a.length === b.length && editDistance(a, b) <= 1;
