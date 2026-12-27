import type { Path, Vec } from '../types';

/* Internal helpers shared by the shape builders. Pure, allocation-light, no DOM. */

export const TAU = Math.PI * 2;

/** Default maximum distance between consecutive points of a generated shape (CSS px). */
export const STEP = 4;

/** Number of segments needed so that no segment is longer than `step` (at least `min`). */
export function segmentsFor(length: number, step: number = STEP, min = 1): number {
  if (!Number.isFinite(length) || length <= 0) return min;
  return Math.max(min, Math.ceil(length / Math.max(step, 1e-3)));
}

/** Finite-number guard: NaN / ±Infinity become `fallback`. */
export function finite(v: number, fallback = 0): number {
  return Number.isFinite(v) ? v : fallback;
}

/**
 * Growable polyline builder. Every drawing method continues from the last point and
 * subdivides so that consecutive points are at most `step` px apart.
 */
export class PathBuilder {
  private pts: number[] = [];

  get count(): number {
    return this.pts.length >> 1;
  }

  get x(): number {
    return this.pts[this.pts.length - 2] ?? 0;
  }

  get y(): number {
    return this.pts[this.pts.length - 1] ?? 0;
  }

  /** Append one point (exact duplicates of the previous point are skipped). */
  point(x: number, y: number): this {
    const n = this.pts.length;
    if (n >= 2 && Math.abs(this.pts[n - 2] - x) < 1e-4 && Math.abs(this.pts[n - 1] - y) < 1e-4) {
      return this;
    }
    this.pts.push(finite(x), finite(y));
    return this;
  }

  /** Straight segment from the last point, evenly subdivided. */
  lineTo(x: number, y: number, step: number = STEP): this {
    if (this.count === 0) return this.point(x, y);
    const x0 = this.x;
    const y0 = this.y;
    const segs = segmentsFor(Math.hypot(x - x0, y - y0), step);
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      this.point(x0 + (x - x0) * t, y0 + (y - y0) * t);
    }
    return this;
  }

  /** Cubic Bézier from the last point. */
  cubicTo(c1x: number, c1y: number, c2x: number, c2y: number, x: number, y: number, step: number = STEP): this {
    if (this.count === 0) return this.point(x, y);
    const x0 = this.x;
    const y0 = this.y;
    // control-polygon length is an upper bound of the arc length
    const poly =
      Math.hypot(c1x - x0, c1y - y0) + Math.hypot(c2x - c1x, c2y - c1y) + Math.hypot(x - c2x, y - c2y);
    const segs = segmentsFor(poly, step, 2);
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const mt = 1 - t;
      const a = mt * mt * mt;
      const b = 3 * mt * mt * t;
      const c = 3 * mt * t * t;
      const d = t * t * t;
      this.point(a * x0 + b * c1x + c * c2x + d * x, a * y0 + b * c1y + c * c2y + d * y);
    }
    return this;
  }

  /** Quadratic Bézier from the last point. */
  quadTo(cx: number, cy: number, x: number, y: number, step: number = STEP): this {
    if (this.count === 0) return this.point(x, y);
    const x0 = this.x;
    const y0 = this.y;
    const poly = Math.hypot(cx - x0, cy - y0) + Math.hypot(x - cx, y - cy);
    const segs = segmentsFor(poly, step, 2);
    for (let i = 1; i <= segs; i++) {
      const t = i / segs;
      const mt = 1 - t;
      this.point(mt * mt * x0 + 2 * mt * t * cx + t * t * x, mt * mt * y0 + 2 * mt * t * cy + t * t * y);
    }
    return this;
  }

  /**
   * Cubic Hermite segment from the last point to `p`, leaving along `t0` and arriving
   * along `t1` (tangent vectors; their length is the Hermite tangent magnitude).
   */
  hermiteTo(t0: Vec, p: Vec, t1: Vec, step: number = STEP): this {
    const x0 = this.x;
    const y0 = this.y;
    return this.cubicTo(x0 + t0.x / 3, y0 + t0.y / 3, p.x - t1.x / 3, p.y - t1.y / 3, p.x, p.y, step);
  }

  /** Circular arc around (cx, cy), from angle a0 to a1 (screen space: increasing = clockwise). */
  arc(cx: number, cy: number, r: number, a0: number, a1: number, step: number = STEP, minSegments = 8): this {
    const segs = segmentsFor(Math.abs(a1 - a0) * r, step, minSegments);
    for (let i = 0; i <= segs; i++) {
      const a = a0 + ((a1 - a0) * i) / segs;
      this.point(cx + Math.cos(a) * r, cy + Math.sin(a) * r);
    }
    return this;
  }

  /** Append every point of an existing polyline. */
  append(p: Path): this {
    for (let i = 0; i + 1 < p.length; i += 2) this.point(p[i], p[i + 1]);
    return this;
  }

  toPath(): Path {
    if (this.pts.length === 0) return new Float32Array(4);
    if (this.pts.length === 2) return Float32Array.of(this.pts[0], this.pts[1], this.pts[0], this.pts[1]);
    return Float32Array.from(this.pts);
  }
}

export function vec(x: number, y: number): Vec {
  return { x, y };
}

export function normalize(x: number, y: number, fallback: Vec = { x: 1, y: 0 }): Vec {
  const l = Math.hypot(x, y);
  return l > 1e-9 ? { x: x / l, y: y / l } : { x: fallback.x, y: fallback.y };
}

export function scaleVec(v: Vec, s: number): Vec {
  return { x: v.x * s, y: v.y * s };
}

/** Shoelace signed area of a closed polyline. Positive = clockwise on screen (y down). */
export function signedArea(p: Path): number {
  const m = p.length >> 1;
  if (m < 3) return 0;
  let a = 0;
  for (let i = 0, j = m - 1; i < m; j = i++) {
    a += p[j * 2] * p[i * 2 + 1] - p[i * 2] * p[j * 2 + 1];
  }
  return a / 2;
}

/**
 * Polyline through `pts` with every interior corner softened by a quadratic fillet
 * of at most `radius` px (never more than 45 % of the adjacent segments).
 */
export function roundedPolyline(pts: readonly Vec[], radius: number, step: number = STEP): Path {
  const b = new PathBuilder();
  if (pts.length === 0) return b.toPath();
  b.point(pts[0].x, pts[0].y);
  for (let i = 1; i < pts.length; i++) {
    const v = pts[i];
    if (i === pts.length - 1 || radius <= 0) {
      b.lineTo(v.x, v.y, step);
      continue;
    }
    const prev = pts[i - 1];
    const next = pts[i + 1];
    const lin = Math.hypot(v.x - prev.x, v.y - prev.y);
    const lout = Math.hypot(next.x - v.x, next.y - v.y);
    if (lin < 1e-6 || lout < 1e-6) {
      b.lineTo(v.x, v.y, step);
      continue;
    }
    const d = Math.min(radius, lin * 0.45, lout * 0.45);
    const ax = v.x - ((v.x - prev.x) / lin) * d;
    const ay = v.y - ((v.y - prev.y) / lin) * d;
    const cx = v.x + ((next.x - v.x) / lout) * d;
    const cy = v.y + ((next.y - v.y) / lout) * d;
    b.lineTo(ax, ay, step);
    b.quadTo(v.x, v.y, cx, cy, Math.min(step, 2));
  }
  return b.toPath();
}
