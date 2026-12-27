import type { Path, Rect, Vec } from './types';

/* Shared geometry helpers for the thread. Pure functions, no DOM except rectOf/viewportRectOf. */

export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

export function smoothstep(edge0: number, edge1: number, x: number): number {
  const t = clamp((x - edge0) / (edge1 - edge0), 0, 1);
  return t * t * (3 - 2 * t);
}

export const easeInOutCubic = (t: number): number =>
  t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
export const easeOutCubic = (t: number): number => 1 - Math.pow(1 - t, 3);
export const easeInCubic = (t: number): number => t * t * t;
export const easeOutBack = (t: number): number => {
  const c1 = 1.4;
  const c3 = c1 + 1;
  return 1 + c3 * Math.pow(t - 1, 3) + c1 * Math.pow(t - 1, 2);
};

/** Build a Path from an array of points. */
export function pathFromPoints(points: readonly Vec[]): Path {
  const out = new Float32Array(points.length * 2);
  for (let i = 0; i < points.length; i++) {
    out[i * 2] = points[i].x;
    out[i * 2 + 1] = points[i].y;
  }
  return out;
}

export function pointCount(p: Path): number {
  return p.length >> 1;
}

export function pathLength(p: Path): number {
  let len = 0;
  for (let i = 2; i < p.length; i += 2) {
    len += Math.hypot(p[i] - p[i - 2], p[i + 1] - p[i - 1]);
  }
  return len;
}

/** Concatenate polylines end-to-start (a straight bridge is implied between them). */
export function concatPaths(...paths: readonly Path[]): Path {
  let total = 0;
  for (const p of paths) total += p.length;
  const out = new Float32Array(total);
  let o = 0;
  for (const p of paths) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

export function reversePath(p: Path): Path {
  const m = p.length >> 1;
  const out = new Float32Array(p.length);
  for (let i = 0; i < m; i++) {
    out[i * 2] = p[(m - 1 - i) * 2];
    out[i * 2 + 1] = p[(m - 1 - i) * 2 + 1];
  }
  return out;
}

/** Close a loop by appending the first point (if not already closed). */
export function closePath(p: Path): Path {
  if (p.length < 4) return p;
  const last = p.length - 2;
  if (p[0] === p[last] && p[1] === p[last + 1]) return p;
  const out = new Float32Array(p.length + 2);
  out.set(p, 0);
  out[p.length] = p[0];
  out[p.length + 1] = p[1];
  return out;
}

/**
 * Arc-length-uniform resampling to exactly `n` points (n ≥ 2). First and last
 * points are preserved. This is what makes every shape morphable: all shapes
 * are resampled to the engine's point count and interpolated index-by-index.
 */
export function resample(src: Path, n: number, out: Path = new Float32Array(n * 2)): Path {
  const m = src.length >> 1;
  if (m === 0) {
    out.fill(0);
    return out;
  }
  if (m === 1 || n === 1) {
    for (let i = 0; i < n; i++) {
      out[i * 2] = src[0];
      out[i * 2 + 1] = src[1];
    }
    return out;
  }
  // cumulative lengths
  const cum = new Float32Array(m);
  for (let i = 1; i < m; i++) {
    cum[i] = cum[i - 1] + Math.hypot(src[i * 2] - src[i * 2 - 2], src[i * 2 + 1] - src[i * 2 - 1]);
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
  for (let k = 0; k < n; k++) {
    const target = (total * k) / (n - 1);
    while (j < m - 2 && cum[j + 1] < target) j++;
    const segLen = cum[j + 1] - cum[j];
    const t = segLen > 1e-6 ? clamp((target - cum[j]) / segLen, 0, 1) : 0;
    out[k * 2] = src[j * 2] + (src[j * 2 + 2] - src[j * 2]) * t;
    out[k * 2 + 1] = src[j * 2 + 1] + (src[j * 2 + 3] - src[j * 2 + 1]) * t;
  }
  return out;
}

/** out[i] = a[i] + (b[i] - a[i]) * t. All three must have equal length. */
export function lerpPaths(a: Path, b: Path, t: number, out: Path): Path {
  for (let i = 0; i < out.length; i++) out[i] = a[i] + (b[i] - a[i]) * t;
  return out;
}

/** Copy `src` into `out` with an offset (no allocation). */
export function translateInto(src: Path, dx: number, dy: number, out: Path): Path {
  for (let i = 0; i < out.length; i += 2) {
    out[i] = src[i] + dx;
    out[i + 1] = src[i + 1] + dy;
  }
  return out;
}

/** Ramer–Douglas–Peucker simplification. */
export function simplify(p: Path, epsilon: number): Path {
  const m = p.length >> 1;
  if (m < 3) return p;
  const keep = new Uint8Array(m);
  keep[0] = 1;
  keep[m - 1] = 1;
  const stack: number[] = [0, m - 1];
  while (stack.length) {
    const b = stack.pop()!;
    const a = stack.pop()!;
    const ax = p[a * 2];
    const ay = p[a * 2 + 1];
    const bx = p[b * 2];
    const by = p[b * 2 + 1];
    const dx = bx - ax;
    const dy = by - ay;
    const len = Math.hypot(dx, dy) || 1e-6;
    let maxD = -1;
    let idx = -1;
    for (let i = a + 1; i < b; i++) {
      const d = Math.abs(dy * p[i * 2] - dx * p[i * 2 + 1] + bx * ay - by * ax) / len;
      if (d > maxD) {
        maxD = d;
        idx = i;
      }
    }
    if (maxD > epsilon && idx > 0) {
      keep[idx] = 1;
      stack.push(a, idx, idx, b);
    }
  }
  let count = 0;
  for (let i = 0; i < m; i++) count += keep[i];
  const out = new Float32Array(count * 2);
  let o = 0;
  for (let i = 0; i < m; i++) {
    if (keep[i]) {
      out[o++] = p[i * 2];
      out[o++] = p[i * 2 + 1];
    }
  }
  return out;
}

/** Element rect in DOCUMENT space (includes current scroll). */
export function rectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left + window.scrollX, y: r.top + window.scrollY, w: r.width, h: r.height };
}

/** Element rect in VIEWPORT space. */
export function viewportRectOf(el: Element): Rect {
  const r = el.getBoundingClientRect();
  return { x: r.left, y: r.top, w: r.width, h: r.height };
}

export function insetRect(r: Rect, by: number): Rect {
  return { x: r.x + by, y: r.y + by, w: Math.max(0, r.w - by * 2), h: Math.max(0, r.h - by * 2) };
}

export function rectCenter(r: Rect): Vec {
  return { x: r.x + r.w / 2, y: r.y + r.h / 2 };
}
