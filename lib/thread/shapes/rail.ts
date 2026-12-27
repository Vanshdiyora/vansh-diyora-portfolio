import type { Path, Vec } from '../types';
import { clamp } from '../geometry';
import { PathBuilder, finite } from './util';

/** Pivots whose y differs by more than this belong to different rows (px). */
const ROW_TOLERANCE = 40;
/** Span length at which the rail sags by exactly `sag` (px). */
const SAG_REFERENCE_SPAN = 280;
const STEP = 4;

function validPoint(p: Vec | undefined): p is Vec {
  return !!p && Number.isFinite(p.x) && Number.isFinite(p.y);
}

/** Group pivots into rows (top→bottom), each sorted left→right. */
function rowsOf(pivots: readonly Vec[]): Vec[][] {
  const sorted = pivots.filter(validPoint).slice().sort((a, b) => a.y - b.y || a.x - b.x);
  const rows: Vec[][] = [];
  let current: Vec[] = [];
  let rowY = 0;
  for (const p of sorted) {
    if (current.length && Math.abs(p.y - rowY) > ROW_TOLERANCE) {
      rows.push(current);
      current = [];
    }
    current.push(p);
    rowY = current.reduce((s, q) => s + q.y, 0) / current.length;
  }
  if (current.length) rows.push(current);
  for (const r of rows) r.sort((a, b) => a.x - b.x);
  return rows;
}

/** Parabolic slack segment from the builder's last point to `p` (sag ∝ span, capped). */
function slackTo(b: PathBuilder, p: Vec, sag: number): void {
  const x0 = b.x;
  const y0 = b.y;
  const span = Math.hypot(p.x - x0, p.y - y0);
  const s = sag * Math.min(2.5, span / SAG_REFERENCE_SPAN);
  const segs = Math.max(2, Math.ceil((span + Math.abs(s)) / STEP));
  for (let i = 1; i <= segs; i++) {
    const t = i / segs;
    b.point(x0 + (p.x - x0) * t, y0 + (p.y - y0) * t + 4 * s * t * (1 - t));
  }
}

/** Typical horizontal spacing between neighbouring pivots of a row (0 if unknown). */
function rowSpacing(row: readonly Vec[]): number {
  if (row.length < 2) return 0;
  return (row[row.length - 1].x - row[0].x) / (row.length - 1);
}

/**
 * S-curve from the last pivot of one row to the first pivot of the next: over the end of
 * the row, down the right-hand gutter, leftward along the gap just above the next row,
 * and round into the next row's first pivot from the left.
 */
function rowBridge(b: PathBuilder, a: Vec, next: Vec, half: number): void {
  const dy = next.y - a.y;
  // pivots sit on the next row's top edges, so the inter-row gap lies just above them
  const g = clamp(0.06 * dy, 18, 32);
  const yGap = next.y - g;
  const rx = a.x + half;
  const lx = next.x - half;
  const r: Vec = { x: rx, y: (a.y + yGap) / 2 };
  if (rx - lx < half * 0.5) {
    // rows are not side by side (e.g. one pivot per row): a single smooth S.
    const d = Math.hypot(next.x - a.x, dy);
    b.hermiteTo({ x: d * 0.5, y: 0 }, { x: (a.x + next.x) / 2 + half, y: (a.y + next.y) / 2 }, { x: 0, y: d * 0.5 }, STEP);
    b.hermiteTo({ x: 0, y: d * 0.5 }, next, { x: d * 0.5, y: 0 }, STEP);
    return;
  }
  const d1 = Math.hypot(r.x - a.x, r.y - a.y);
  b.hermiteTo({ x: Math.min(d1, half * 2), y: 0 }, r, { x: 0, y: d1 }, STEP);
  const turn = Math.min(half, (yGap - r.y) * 1.2, (rx - lx) / 2);
  const c1: Vec = { x: rx - Math.max(turn, 8), y: yGap };
  const d2 = Math.hypot(c1.x - r.x, c1.y - r.y);
  b.hermiteTo({ x: 0, y: d2 }, c1, { x: -d2, y: 0 }, STEP);
  // round U-turn in the left gutter (radius ≈ half the gap), then a gentle run onto the pivot
  const rr = (next.y - yGap) / 2;
  const ux = lx + rr;
  if (ux < c1.x) b.lineTo(ux, yGap, STEP);
  const k = 1.86 * rr;
  b.cubicTo(ux - k, yGap, ux - k, next.y, ux, next.y, STEP);
  const d4 = Math.max(1, next.x - ux);
  b.hermiteTo({ x: d4, y: 0 }, next, { x: d4, y: -0.15 * d4 }, STEP);
}

/**
 * Rail that cards hang from. Passes EXACTLY through every pivot (card hang point).
 *
 * - `'horizontal'` (default): from → pivots left→right → to, sagging parabolically between
 *   consecutive points (`sag` px per ~280 px of span, capped at 2.5 × sag). Pivots more than
 *   40 px apart vertically form separate rows (top→bottom); rows are linked by a smooth
 *   S-curve that drops down the right gutter and runs back left through the gap above the
 *   next row.
 * - `'vertical'` (mobile stack): from (side gutter) down to each pivot in turn (sorted by y)
 *   with vertical-tangent cubic Béziers that swing out to the gutter (`from.x`) between
 *   cards, then down to `to`.
 */
export function hangingRail(
  pivots: readonly Vec[],
  opts: { from: Vec; to: Vec; sag?: number; orientation?: 'horizontal' | 'vertical' },
): Path {
  const from = validPoint(opts.from) ? opts.from : { x: 0, y: 0 };
  const to = validPoint(opts.to) ? opts.to : from;
  const sag = finite(opts.sag ?? 18, 18);
  const b = new PathBuilder();
  b.point(from.x, from.y);

  if (opts.orientation === 'vertical') {
    const pts = pivots.filter(validPoint).slice().sort((p, q) => p.y - q.y);
    const gutter = from.x;
    let prev = from;
    pts.forEach((p, i) => {
      if (i > 0) {
        const g: Vec = { x: gutter, y: (prev.y + p.y) / 2 };
        const m1 = Math.max(8, (g.y - prev.y) * 1.1);
        b.hermiteTo({ x: 0, y: m1 }, g, { x: 0, y: m1 }, STEP);
        const m2 = Math.max(8, (p.y - g.y) * 1.1);
        b.hermiteTo({ x: 0, y: m2 }, p, { x: 0, y: m2 }, STEP);
      } else {
        const m = Math.max(8, Math.abs(p.y - prev.y) * 1.1);
        b.hermiteTo({ x: 0, y: m }, p, { x: 0, y: m }, STEP);
      }
      prev = p;
    });
    const m = Math.max(8, Math.abs(to.y - prev.y) * 1.1);
    b.hermiteTo({ x: 0, y: m }, to, { x: 0, y: m }, STEP);
    return b.toPath();
  }

  const rows = rowsOf(pivots);
  const spacings = rows.map(rowSpacing).filter((s) => s > 0);
  const typical = spacings.length ? spacings.reduce((s, v) => s + v, 0) / spacings.length : 0;
  const half = clamp(typical > 0 ? typical / 2 : 140, 40, 220);

  rows.forEach((row, r) => {
    row.forEach((p, i) => {
      if (i === 0 && r > 0) {
        rowBridge(b, rows[r - 1][rows[r - 1].length - 1], p, half);
      } else {
        slackTo(b, p, sag);
      }
      // land exactly on the pivot
      b.point(p.x, p.y);
    });
  });
  slackTo(b, to, sag);
  return b.toPath();
}
