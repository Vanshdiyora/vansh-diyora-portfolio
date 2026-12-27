import type { Path, Rect } from '../types';
import { finite } from './util';

const MARGIN = 0.06;
/** Maximum spacing between consecutive samples (CSS px). */
const MAX_SPACING = 4;

function gcd(a: number, b: number): number {
  let x = Math.abs(a);
  let y = Math.abs(b);
  while (y > 1e-9) {
    const t = x % y;
    x = y;
    y = t;
  }
  return x;
}

/**
 * Abstract one-line symbol: the closed Lissajous weave
 * `x = cx + rx·sin(a·t + phase)`, `y = cy + ry·sin(b·t)`, inscribed in `rect` with a
 * ~6 % margin. With the defaults (a = 3, b = 2, phase = π/2) it is a calm, symmetric
 * pretzel-like knot with soft crossings — the About section's mark.
 *
 * The loop is closed (last point = first point) and starts at the point nearest the
 * rect's top-left corner, so a thread morphing in from the upper left unrolls naturally.
 * Integer `a`/`b` give a closed figure; non-integer ratios are sampled over 2π.
 * @param opts.segments Minimum number of samples (default 420; more are used if needed
 *   to keep points ≤ 4 px apart).
 */
export function lissajous(
  rect: Rect,
  opts: { a?: number; b?: number; phase?: number; segments?: number } = {},
): Path {
  const a = finite(opts.a ?? 3, 3);
  const b = finite(opts.b ?? 2, 2);
  const phase = finite(opts.phase ?? Math.PI / 2, Math.PI / 2);
  const cx = finite(rect.x) + finite(rect.w) / 2;
  const cy = finite(rect.y) + finite(rect.h) / 2;
  const rx = (Math.max(0, finite(rect.w)) / 2) * (1 - MARGIN);
  const ry = (Math.max(0, finite(rect.h)) / 2) * (1 - MARGIN);

  const integral = Number.isInteger(a) && Number.isInteger(b) && a !== 0 && b !== 0;
  const period = integral ? (Math.PI * 2) / gcd(a, b) : Math.PI * 2;

  // Upper bound of the curve length → sample count that keeps spacing small.
  const speed = Math.hypot(rx * Math.abs(a), ry * Math.abs(b));
  const lengthBound = speed * period;
  const n = Math.max(16, Math.floor(opts.segments ?? 420), Math.ceil(lengthBound / MAX_SPACING));

  const xs = new Float64Array(n);
  const ys = new Float64Array(n);
  const tx = finite(rect.x);
  const ty = finite(rect.y);
  let best = 0;
  let bestD = Infinity;
  for (let i = 0; i < n; i++) {
    const t = (period * i) / n;
    const x = cx + rx * Math.sin(a * t + phase);
    const y = cy + ry * Math.sin(b * t);
    xs[i] = x;
    ys[i] = y;
    const d = (x - tx) * (x - tx) + (y - ty) * (y - ty);
    if (d < bestD - 1e-9) {
      bestD = d;
      best = i;
    }
  }

  const out = new Float32Array((n + 1) * 2);
  for (let k = 0; k < n; k++) {
    const i = (best + k) % n;
    out[k * 2] = xs[i];
    out[k * 2 + 1] = ys[i];
  }
  out[n * 2] = out[0];
  out[n * 2 + 1] = out[1];
  return out;
}
