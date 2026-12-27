import type { Path, Vec } from '../types';
import { clamp, lerp } from '../geometry';
import { PathBuilder, TAU, finite, normalize, roundedPolyline, scaleVec } from './util';

export interface KnotAnchor {
  /** Knot centre (document space). */
  x: number;
  y: number;
  /** Knot diameter in px. */
  size: number;
  /**
   * Optional: y of a clear horizontal band just below this knot's row (e.g. between the
   * label and the content under it). Same-row runs leaving this knot, the drop towards the
   * next row and the final exit travel along it instead of sagging through content.
   */
  runY?: number;
  /**
   * Optional: x of a clear vertical lane to the LEFT of this knot (a grid column gap, or
   * the page gutter in a single column). When this knot is the last of its row, the thread
   * leaves the row down this lane instead of falling through the content below the knot.
   */
  laneX?: number;
  /**
   * Optional: y of the clear band ABOVE this knot's row (between rows). When this knot is
   * the first of a new row, the thread runs left along it before hooking into the knot.
   */
  gapY?: number;
  /** Optional: the loop of this knot never reaches above this y (it lifts less / flattens). */
  minY?: number;
  /** Optional: the loop of this knot never reaches below this y (it lifts / flattens). */
  maxY?: number;
  /**
   * Optional: per-knot horizontal limits for its loop (e.g. the start of the label text
   * beside the knot), combined with the chain-wide `minX`/`maxX` options.
   */
  minX?: number;
  maxX?: number;
}

export interface KnotChainOptions {
  /** Start the path here (otherwise at the first knot's entry point). */
  entry?: Vec;
  /** End the path here (otherwise at the last knot's exit point). */
  exit?: Vec;
  /**
   * Horizontal bounds for every knot loop. A loosened loop that would cross them slides
   * inward (and, if it cannot fit at all, narrows). Routing hooks respect `minX` too.
   */
  minX?: number;
  maxX?: number;
}

export interface KnotChainLayout {
  path: Path;
  /** Inclusive point-index ranges [start0, end0, start1, end1, …] of every knot's trace in `path`. */
  knots: Uint32Array;
}

/*
 * Trefoil: x = k·sin t + 2·sin 2t, y = k·cos t − 2·cos 2t (k = 1 → classic trefoil,
 * radius ≤ 3, two windings around the centre, three lobes with one pointing up on screen).
 * The thread enters at the leftmost parameter T_L (heading up), traces the full knot and
 * keeps going along the inner top arc to the rightmost parameter T_R (heading down), so
 * it leaves on the right like a real overhand knot. That last arc runs beside the first
 * pass, nudged outward so it reads as a second strand.
 */
const T_R = Math.acos((-1 + Math.sqrt(129)) / 16); // ≈ 0.8662 — argmax of sin t + 2 sin 2t
const T_START = -T_R;
const T_END = T_R + TAU;
const T_RETRACE = T_START + TAU;
/** Lobe depth of the fully loosened loop (1 = tight trefoil, 0 = plain double circle). */
const LOOSE_K = 0.35;
/** Loose loop radius as a multiple of the knot size. */
const LOOSE_RADIUS = 1.15;
/** Looseness outside 0..1 (springy overshoot / a cinch past tight) is allowed within these. */
const LOOSE_MIN = -0.25;
const LOOSE_MAX = 1.35;
/** Sampling step along a knot (px). */
const KNOT_STEP = 2.5;
/** Sampling step along routing curves (px). */
const ROUTE_STEP = 4;
/** Cubic-Bézier quarter-circle constant ×3 (Hermite tangent length for a 90° arc of radius 1). */
const QUARTER = 1.657;
/** Samples used to measure a knot's extents. */
const EXTENT_SAMPLES = 96;

interface KnotShape {
  cx: number;
  cy: number;
  k: number;
  sx: number;
  sy: number;
  strand: number;
}

interface Bounds {
  minX: number;
  maxX: number;
}

const has = (v: number | undefined): v is number => v !== undefined && Number.isFinite(v);

/** Smoothstep inside 0..1, linear continuation outside (overshoot keeps moving the shape). */
function looseEase(looseness: number): number {
  const l = clamp(finite(looseness), LOOSE_MIN, LOOSE_MAX);
  if (l <= 0 || l >= 1) return l;
  return l * l * (3 - 2 * l);
}

/** Extents of the unit trefoil x = k sin t + 2 sin 2t, y = k cos t − 2 cos 2t over a full turn. */
function unitExtents(k: number): { fx: number; fyMin: number; fyMax: number } {
  let fx = 0;
  let fyMin = 0;
  let fyMax = 0;
  for (let i = 0; i < EXTENT_SAMPLES; i++) {
    const t = (TAU * i) / EXTENT_SAMPLES;
    const x = Math.abs(k * Math.sin(t) + 2 * Math.sin(2 * t));
    const y = k * Math.cos(t) - 2 * Math.cos(2 * t);
    if (x > fx) fx = x;
    if (y < fyMin) fyMin = y;
    if (y > fyMax) fyMax = y;
  }
  // the sampled maximum can undershoot the true one by a hair
  return { fx: fx * 1.01, fyMin: fyMin * 1.01, fyMax: fyMax * 1.01 };
}

function knotShape(a: KnotAnchor, looseness: number, bounds: Bounds | null): KnotShape {
  const size = Math.max(1, finite(a.size, 1));
  const e = looseEase(looseness);
  const tight = size / 6;
  const loose = (LOOSE_RADIUS * size) / (2 + LOOSE_K);
  const s: KnotShape = {
    cx: finite(a.x),
    cy: finite(a.y) - Math.max(0, lerp(0, 0.5 * size, e)),
    k: Math.max(0.05, lerp(1, LOOSE_K, e)),
    sx: Math.max(0.5, lerp(tight, loose * 1.1, e)),
    sy: Math.max(0.5, lerp(tight, loose * 0.9, e)),
    strand: Math.max(0, lerp(0.06, 0.1, e) * size),
  };
  const hasMin = has(a.minY);
  const hasMax = has(a.maxY);
  let box = bounds;
  if (has(a.minX) || has(a.maxX)) {
    box = {
      minX: Math.max(bounds ? bounds.minX : -1e9, has(a.minX) ? a.minX : -1e9),
      maxX: Math.min(bounds ? bounds.maxX : 1e9, has(a.maxX) ? a.maxX : 1e9),
    };
  }
  if (!box && !hasMin && !hasMax) return s;

  const ext = unitExtents(s.k);
  if (box) {
    const span = box.maxX - box.minX;
    const hw = ext.fx * s.sx + s.strand;
    if (span > 0 && 2 * hw > span) {
      // cannot fit: centre it and narrow the loop to the available width (keeping its
      // aspect, so a narrowed loop still reads as a loop rather than a tall oval)
      s.cx = (box.minX + box.maxX) / 2;
      const sx = Math.max(0.5, (span / 2 - s.strand) / ext.fx);
      s.sy = Math.max(0.5, s.sy * (sx / s.sx));
      s.sx = sx;
    } else if (span > 0) {
      s.cx = clamp(s.cx, box.minX + hw, box.maxX - hw);
    }
  }
  if (hasMin || hasMax) {
    const lo = hasMin ? (a.minY as number) : -Infinity;
    const hi = hasMax ? (a.maxY as number) : Infinity;
    const fyH = ext.fyMax - ext.fyMin;
    if (hi - lo < fyH * s.sy + 2 * s.strand) {
      // taller than the band: flatten to fit and centre in it
      s.sy = Math.max(0.5, (hi - lo - 2 * s.strand) / fyH);
      s.cy = (lo + hi) / 2 - ((ext.fyMax + ext.fyMin) / 2) * s.sy;
    } else {
      const top = s.cy + ext.fyMin * s.sy - s.strand;
      const bottom = s.cy + ext.fyMax * s.sy + s.strand;
      if (top < lo) s.cy += lo - top;
      else if (bottom > hi) s.cy -= bottom - hi;
    }
  }
  return s;
}

function knotPoint(s: KnotShape, t: number): Vec {
  const st = Math.sin(t);
  const ct = Math.cos(t);
  const s2 = Math.sin(2 * t);
  const c2 = Math.cos(2 * t);
  let x = s.cx + (s.k * st + 2 * s2) * s.sx;
  let y = s.cy + (s.k * ct - 2 * c2) * s.sy;
  if (t > T_RETRACE) {
    const u = (t - T_RETRACE) / (T_END - T_RETRACE);
    const bump = Math.sin(Math.PI * u);
    const off = bump * bump * s.strand;
    const dx = (s.k * ct + 4 * c2) * s.sx;
    const dy = (-s.k * st + 4 * s2) * s.sy;
    const n = normalize(dy, -dx);
    // push the second strand away from the knot centre
    const sign = n.x * (x - s.cx) + n.y * (y - s.cy) >= 0 ? 1 : -1;
    x += n.x * off * sign;
    y += n.y * off * sign;
  }
  return { x, y };
}

function startTangent(s: KnotShape): Vec {
  const a = knotPoint(s, T_START);
  const b = knotPoint(s, T_START + 1e-3);
  return normalize(b.x - a.x, b.y - a.y, { x: 0, y: -1 });
}

function endTangent(s: KnotShape): Vec {
  const a = knotPoint(s, T_END - 1e-3);
  const b = knotPoint(s, T_END);
  return normalize(b.x - a.x, b.y - a.y, { x: 0, y: 1 });
}

function traceKnot(b: PathBuilder, s: KnotShape): void {
  const bound = (T_END - T_START) * (s.k + 4) * Math.max(s.sx, s.sy);
  const n = Math.max(48, Math.ceil(bound / KNOT_STEP));
  for (let i = 0; i <= n; i++) {
    const p = knotPoint(s, T_START + ((T_END - T_START) * i) / n);
    b.point(p.x, p.y);
  }
}

/** Continue the builder through `corners` with filleted corners of radius ≤ `radius`. */
function polyTo(b: PathBuilder, corners: readonly Vec[], radius: number): void {
  if (b.count === 0 || corners.length === 0) return;
  b.append(roundedPolyline([{ x: b.x, y: b.y }, ...corners], radius, ROUTE_STEP));
}

/**
 * Quarter turn from the current point (heading horizontally towards `s`) up into the
 * knot entry `s`, whose tangent `ts` heads up.
 */
function turnUpInto(b: PathBuilder, s: Vec, ts: Vec): void {
  const rx = Math.max(1, Math.abs(s.x - b.x));
  const ry = Math.max(1, Math.abs(b.y - s.y));
  const dir = s.x >= b.x ? 1 : -1;
  b.hermiteTo({ x: dir * QUARTER * rx, y: 0 }, s, scaleVec(ts, QUARTER * ry), ROUTE_STEP);
}

/** Gentle swag from the right side of one knot to the left side of the next on the same row. */
function routeRun(b: PathBuilder, e: Vec, te: Vec, s: Vec, ts: Vec, size: number, runY?: number): void {
  const dx = s.x - e.x;
  if (has(runY) && dx > 0) {
    // Flat run along the clear band: drop from the exit, travel, rise into the entry.
    const y = Math.max(runY, Math.max(e.y, s.y) + 4);
    const v1 = y - e.y;
    const v2 = y - s.y;
    if (dx > v1 + v2 + 2) {
      b.hermiteTo(scaleVec(te, QUARTER * v1), { x: e.x + v1, y }, { x: QUARTER * v1, y: 0 }, ROUTE_STEP);
      b.lineTo(s.x - v2, y, ROUTE_STEP);
      turnUpInto(b, s, ts);
      return;
    }
  }
  const dir = dx >= 0 ? 1 : -1;
  const sag = Math.min(0.1 * Math.abs(dx) + 0.25 * size, 1.2 * size);
  const m: Vec = { x: (e.x + s.x) / 2, y: Math.max(e.y, s.y) + sag };
  const d1 = Math.hypot(m.x - e.x, m.y - e.y);
  const d2 = Math.hypot(s.x - m.x, s.y - m.y);
  const v1 = Math.max(4, m.y - e.y);
  const v2 = Math.max(4, m.y - s.y);
  b.hermiteTo(scaleVec(te, Math.min(d1, 2.4 * v1)), m, { x: dir * d1, y: 0 }, ROUTE_STEP);
  b.hermiteTo({ x: dir * d2, y: 0 }, s, scaleVec(ts, Math.min(d2, 2.4 * v2)), ROUTE_STEP);
}

/**
 * Hook from the current point (on the gap line, heading left) down round a soft C to a
 * low point just left of the entry, then up into it (the knot's entry heads upward). The
 * C's leftmost excursion is ≈ 0.5 × size left of the entry, scaled down near `minX`.
 */
function hookInto(b: PathBuilder, s: Vec, ts: Vec, size: number, minX: number): void {
  const yGap = b.y;
  const room = clamp((s.x - minX) / (0.5 * size), 0.25, 1);
  const low: Vec = { x: s.x - 0.3 * size * room, y: s.y + 0.3 * size };
  const curl = (1.5 * size + 0.5 * (low.y - yGap)) * room;
  b.hermiteTo({ x: -curl, y: 0 }, low, { x: 1.2 * size * room, y: 0 }, ROUTE_STEP);
  b.hermiteTo({ x: 0.6 * size * room, y: 0 }, s, scaleVec(ts, 0.6 * size), ROUTE_STEP);
}

/**
 * Row change along explicit clear lanes (prev.laneX, prev.runY, next.gapY):
 *  - drop from the exit into the band under the finished row's labels, run left under the
 *    knot to the lane (column gap / page gutter), and go down the lane;
 *  - lane left of the next knot (single column, page gutter): continue down beside the
 *    content and U-turn up into the next knot's entry;
 *  - otherwise (multi-column, lane = gap left of the row's last tile): turn left along the
 *    band between the rows and hook down into the next row's first knot.
 * Returns false when the lanes don't describe a usable route (caller falls back).
 */
function routeRowChangeLanes(
  b: PathBuilder,
  e: Vec,
  s: Vec,
  ts: Vec,
  prev: KnotAnchor,
  next: KnotAnchor,
  minX: number,
): boolean {
  if (!has(prev.laneX)) return false;
  const size = Math.max(prev.size, next.size, 1);
  const lane = Math.max(prev.laneX, minX);
  const yRun = Math.max(has(prev.runY) ? prev.runY : prev.y + 0.7 * size, e.y + 0.3 * size);
  const radius = Math.min(0.4 * size, 24);

  if (lane < next.x - 0.25 * size) {
    // Single column: the lane is the gutter left of the next knot.
    const yTurn = Math.max(yRun + radius, s.y);
    polyTo(b, [{ x: e.x, y: yRun }, { x: lane, y: yRun }, { x: lane, y: yTurn }], radius);
    const w = Math.abs(s.x - lane);
    const k = Math.max(3 * w, 0.6 * size);
    b.hermiteTo({ x: 0, y: k }, s, scaleVec(ts, k), ROUTE_STEP);
    return true;
  }

  const yGap = has(next.gapY) ? next.gapY : next.y - 1.1 * size;
  if (yGap < yRun + 2 * radius || s.y <= yGap) return false;
  const g2x = s.x + 0.2 * size;
  if (lane <= g2x + radius) return false;
  polyTo(
    b,
    [
      { x: e.x, y: yRun },
      { x: lane, y: yRun },
      { x: lane, y: yGap },
      { x: g2x, y: yGap },
    ],
    radius,
  );
  hookInto(b, s, ts, size, minX);
  return true;
}

/**
 * Fallback S-curve from the end of a finished row, through the gap between rows, into the
 * next row (used when no lanes are given): drop from the last knot's exit into the gap just
 * above the next row, run left along the gap, then hook into the next row's first knot.
 */
function routeRowChange(
  b: PathBuilder,
  e: Vec,
  te: Vec,
  s: Vec,
  ts: Vec,
  prev: KnotAnchor,
  next: KnotAnchor,
  minX: number,
): void {
  if (routeRowChangeLanes(b, e, s, ts, prev, next, minX)) return;
  const size = Math.max(prev.size, next.size, 1);
  const dyRow = next.y - prev.y;
  const yGap = has(next.gapY)
    ? next.gapY
    : next.y - Math.min(0.5 * dyRow, Math.max(1.1 * size, 0.2 * dyRow));
  const drop = yGap - e.y;
  const rise = s.y - yGap;
  if (drop < 0.4 * size || rise < 0) {
    const d = Math.hypot(s.x - e.x, s.y - e.y);
    b.hermiteTo(scaleVec(te, d), s, scaleVec(ts, d), ROUTE_STEP);
    return;
  }
  const g2x = s.x + 0.2 * size;
  const g1x = Math.max(g2x, e.x - Math.min(drop, 1.5 * size));
  const g1: Vec = { x: g1x, y: yGap };
  const d1 = Math.hypot(g1.x - e.x, g1.y - e.y);
  const turn = Math.max(e.x - g1.x, 0.5 * drop, 8);
  b.hermiteTo(scaleVec(te, Math.min(d1 * 1.2, 2.4 * drop)), g1, { x: -turn * 1.5, y: 0 }, ROUTE_STEP);
  if (g1x - g2x > 1) b.lineTo(g2x, yGap, ROUTE_STEP);
  hookInto(b, s, ts, size, minX);
}

/** From the last knot's exit to `exit`: along the band under its row when one is given. */
function routeExit(b: PathBuilder, e: Vec, te: Vec, exit: Vec, last: KnotAnchor): void {
  const size = Math.max(1, last.size);
  if (has(last.runY)) {
    const y = Math.max(last.runY, e.y + 4);
    const v = y - e.y;
    if (exit.x > e.x + 2 * v + 2) {
      b.hermiteTo(scaleVec(te, QUARTER * v), { x: e.x + v, y }, { x: QUARTER * v, y: 0 }, ROUTE_STEP);
      if (Math.abs(exit.y - y) <= 1) {
        b.lineTo(exit.x, exit.y, ROUTE_STEP);
      } else {
        const r = Math.min(Math.abs(exit.y - y), 0.5 * (exit.x - b.x));
        b.lineTo(exit.x - r, y, ROUTE_STEP);
        b.hermiteTo({ x: r * 1.5, y: 0 }, exit, { x: r * 1.5, y: 0 }, ROUTE_STEP);
      }
      return;
    }
  }
  const d = Math.hypot(exit.x - e.x, exit.y - e.y);
  if (d > 1) {
    const dir = normalize(exit.x - e.x, exit.y - e.y);
    b.hermiteTo(scaleVec(te, Math.min(d, 3 * size)), exit, scaleVec(dir, 0.8 * d), ROUTE_STEP);
  } else {
    b.point(exit.x, exit.y);
  }
}

/** From `entry` into the first knot: along the band under its row when one is given. */
function routeEntry(b: PathBuilder, entry: Vec, s: Vec, ts: Vec, first: KnotAnchor): void {
  b.point(entry.x, entry.y);
  const d = Math.hypot(s.x - entry.x, s.y - entry.y);
  if (d <= 1) return;
  const v = entry.y - s.y;
  if (v > 2 && s.x > entry.x + 1) {
    // along the band, then a quarter turn up into the entry (a tighter one in a narrow gutter)
    if (s.x - v > entry.x + 1) b.lineTo(s.x - v, entry.y, ROUTE_STEP);
    turnUpInto(b, s, ts);
    return;
  }
  // swag into the first knot: dip below its entry point and rise into it (entry heads up)
  const lead = normalize(s.x - entry.x, Math.max(0, s.y - entry.y));
  routeRun(b, entry, lead, s, ts, Math.max(1, first.size));
}

/**
 * Thread passing through every anchor in order, tying a trefoil-style knot at each, plus
 * the point ranges of each knot's trace (for detail-weighted resampling).
 *
 * - Each knot (diameter = anchor.size) is entered at its leftmost point heading up, traced
 *   fully, and exits at its rightmost point heading down.
 * - `looseness[i]` (0..1, missing = 0; small overshoot outside 0..1 is honoured for springy
 *   tweens) loosens knot i into a wide, open double loop (≈ 1.15 × size radius, lifted half
 *   a size so it frames the space above the anchor). Tight and loose states share the same
 *   parameter, so animating looseness is smooth. `minX`/`maxX` and `anchor.minY` keep the
 *   loop on the page.
 * - Consecutive anchors on one row (|dy| < size) are joined by a run (flat along
 *   `anchor.runY` when given, else a sagging swag); a new row is reached through the lanes
 *   described on the anchors (`laneX`, `runY`, `gapY`), else by an S-curve through the gap
 *   above the next row. Order anchors row by row, left→right.
 * - With `entry` the path starts there; with `exit` it ends there. Otherwise it starts at
 *   the first knot's entry point and ends at the last knot's exit point.
 */
export function knotChainLayout(
  anchors: readonly KnotAnchor[],
  looseness: ArrayLike<number>,
  opts: KnotChainOptions = {},
): KnotChainLayout {
  const b = new PathBuilder();
  const { entry, exit } = opts;
  const knots = new Uint32Array(anchors.length * 2);
  if (anchors.length === 0) {
    if (entry) b.point(entry.x, entry.y);
    if (exit) b.lineTo(exit.x, exit.y, ROUTE_STEP);
    return { path: b.toPath(), knots };
  }

  const minX = has(opts.minX) ? opts.minX : -Infinity;
  const maxX = has(opts.maxX) ? opts.maxX : Infinity;
  const bounds: Bounds | null =
    Number.isFinite(minX) || Number.isFinite(maxX)
      ? {
          minX: Number.isFinite(minX) ? minX : -1e9,
          maxX: Number.isFinite(maxX) ? maxX : 1e9,
        }
      : null;
  const hookMinX = Number.isFinite(minX) ? minX : 6;

  const shapes = anchors.map((a, i) => knotShape(a, i < looseness.length ? looseness[i] : 0, bounds));

  if (entry && Number.isFinite(entry.x) && Number.isFinite(entry.y)) {
    routeEntry(b, entry, knotPoint(shapes[0], T_START), startTangent(shapes[0]), anchors[0]);
  }

  for (let i = 0; i < shapes.length; i++) {
    knots[i * 2] = Math.max(0, b.count - 1);
    traceKnot(b, shapes[i]);
    knots[i * 2 + 1] = Math.max(0, b.count - 1);
    if (i === shapes.length - 1) break;
    const a0 = anchors[i];
    const a1 = anchors[i + 1];
    const e = knotPoint(shapes[i], T_END);
    const te = endTangent(shapes[i]);
    const s = knotPoint(shapes[i + 1], T_START);
    const ts = startTangent(shapes[i + 1]);
    const size = Math.max(a0.size, a1.size, 1);
    if (a1.y - a0.y >= size) routeRowChange(b, e, te, s, ts, a0, a1, hookMinX);
    else routeRun(b, e, te, s, ts, size, a0.runY);
  }

  if (exit && Number.isFinite(exit.x) && Number.isFinite(exit.y)) {
    const last = shapes[shapes.length - 1];
    routeExit(b, knotPoint(last, T_END), endTangent(last), exit, anchors[anchors.length - 1]);
  }
  return { path: b.toPath(), knots };
}

/** {@link knotChainLayout} without the knot ranges. */
export function knotChain(
  anchors: readonly KnotAnchor[],
  looseness: ArrayLike<number>,
  opts: KnotChainOptions = {},
): Path {
  return knotChainLayout(anchors, looseness, opts).path;
}

/**
 * Turning angle (radians, 0..π) of the polyline at vertex `j` (0 at the end points).
 */
function turnAt(p: Path, m: number, j: number): number {
  if (j <= 0 || j >= m - 1) return 0;
  const ax = p[j * 2] - p[j * 2 - 2];
  const ay = p[j * 2 + 1] - p[j * 2 - 1];
  const bx = p[j * 2 + 2] - p[j * 2];
  const by = p[j * 2 + 3] - p[j * 2 + 1];
  return Math.abs(Math.atan2(ax * by - ay * bx, ax * bx + ay * by));
}

/**
 * Weighted cumulative length into `cum`: each segment counts its arc length plus
 * `curveGain` px per radian of turning at its two ends (half each), so bends and knot
 * lobes attract points while straight runs stay sparse.
 */
function weightedCumulative(p: Path, m: number, curveGain: number, cum: Float64Array): void {
  const g = Math.max(0, finite(curveGain));
  cum[0] = 0;
  let turnPrev = 0;
  for (let j = 0; j + 1 < m; j++) {
    const len = Math.hypot(p[j * 2 + 2] - p[j * 2], p[j * 2 + 3] - p[j * 2 + 1]);
    const turnNext = g > 0 ? turnAt(p, m, j + 1) : 0;
    cum[j + 1] = cum[j] + len + 0.5 * g * (turnPrev + turnNext);
    turnPrev = turnNext;
  }
}

/** Is segment j (points j → j + 1) inside a knot trace? Advances the range cursor `k`. */
function segmentInKnot(r: Uint32Array, cursor: { k: number }, j: number): boolean {
  while (cursor.k + 1 < r.length && j >= r[cursor.k + 1]) cursor.k += 2;
  return cursor.k + 1 < r.length && j >= r[cursor.k] && j < r[cursor.k + 1];
}

/**
 * Total (curvature-weighted, see {@link resampleKnotChain}) length of the knot traces and
 * of the routing between them.
 */
export function knotChainLengths(layout: KnotChainLayout, curveGain = 0): { knots: number; routes: number } {
  const p = layout.path;
  const m = p.length >> 1;
  if (m < 2) return { knots: 0, routes: 0 };
  const cum = new Float64Array(m);
  weightedCumulative(p, m, curveGain, cum);
  const cursor = { k: 0 };
  let knots = 0;
  let routes = 0;
  for (let j = 0; j + 1 < m; j++) {
    const w = cum[j + 1] - cum[j];
    if (segmentInKnot(layout.knots, cursor, j)) knots += w;
    else routes += w;
  }
  return { knots, routes };
}

export interface KnotResampleOptions {
  /**
   * Weighted length every knot counts for, whatever its current looseness (routing counts
   * its own weighted length). A tight knot and the same knot loosened into a wide loop
   * keep the same number of points, so animating one knot never slides the points of the
   * rest of the chain, and small knots stay legible with a modest point count.
   * ≤ 0 → knots count their own weighted length.
   */
  knotBudget?: number;
  /** Extra weight per radian of turning (px/rad); 0 = plain arc length. */
  curveGain?: number;
}

/**
 * Resample a knot chain to exactly `n` points by weighted arc length (see
 * {@link KnotResampleOptions}). First and last points are preserved. `scratch`
 * (length ≥ path point count) avoids allocation.
 */
export function resampleKnotChain(
  layout: KnotChainLayout,
  n: number,
  out: Path,
  options: KnotResampleOptions = {},
  scratch?: Float64Array,
): Path {
  const src = layout.path;
  const r = layout.knots;
  const m = src.length >> 1;
  if (m < 2 || n < 2) {
    const x = m > 0 ? src[0] : 0;
    const y = m > 0 ? src[1] : 0;
    for (let i = 0; i < n; i++) {
      out[i * 2] = x;
      out[i * 2 + 1] = y;
    }
    return out;
  }
  const cum = scratch && scratch.length >= m ? scratch : new Float64Array(m);
  weightedCumulative(src, m, options.curveGain ?? 0, cum);

  // re-weight knot segments (in place) so each knot totals `knotBudget`
  const budget = finite(options.knotBudget ?? 0);
  if (budget > 0 && r.length >= 2) {
    const cursor = { k: 0 };
    let scale = 1;
    let prevRaw = cum[0];
    let acc = 0;
    for (let j = 0; j + 1 < m; j++) {
      const inKnot = segmentInKnot(r, cursor, j);
      if (inKnot && j === r[cursor.k]) {
        const end = Math.min(r[cursor.k + 1], m - 1);
        const len = cum[end] - prevRaw; // cum[end] is still unscaled (ahead of j + 1)
        scale = len > 1e-6 ? budget / len : 1;
      }
      const raw = cum[j + 1];
      acc += (raw - prevRaw) * (inKnot ? scale : 1);
      prevRaw = raw;
      cum[j + 1] = acc;
    }
  }
  const total = cum[m - 1];
  if (total <= 1e-6) {
    for (let i = 0; i < n; i++) {
      out[i * 2] = src[0];
      out[i * 2 + 1] = src[1];
    }
    return out;
  }
  let j = 0;
  for (let i = 0; i < n; i++) {
    const target = (total * i) / (n - 1);
    while (j < m - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j];
    const t = seg > 1e-9 ? clamp((target - cum[j]) / seg, 0, 1) : 0;
    out[i * 2] = src[j * 2] + (src[j * 2 + 2] - src[j * 2]) * t;
    out[i * 2 + 1] = src[j * 2 + 1] + (src[j * 2 + 3] - src[j * 2 + 1]) * t;
  }
  return out;
}
