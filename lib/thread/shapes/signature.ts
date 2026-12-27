import type { Path, Rect } from '../types';
import { clamp } from '../geometry';
import { PathBuilder, TAU, finite, normalize } from './util';

/** Height of the loop tops above the baseline (unit space, before fitting). */
const LOOP_HEIGHT = 3.2;
/** Depth of the rounded bottoms below the baseline. */
const LOOP_DEPTH = 1.0;
/** Forward lean: x shift per unit of height. */
const SLANT = 0.34;
/** Maximum non-uniform stretch allowed when fitting into the rect. */
const MAX_STRETCH = 1.5;
const MARGIN = 0.04;
const UNIT_STEP = 0.12;

/** Deterministic, natural-looking amplitude for loop k of `loops`: tall initial, varied after. */
function loopAmplitude(k: number, loops: number): number {
  const fall = loops > 1 ? k / (loops - 1) : 0;
  return clamp(1 - 0.42 * fall + 0.14 * Math.sin(2.4 * k + 0.6), 0.45, 1.15);
}

/** Smooth (cosine) interpolation of per-loop values at fractional loop index. */
function interp(values: readonly number[], at: number): number {
  const last = values.length - 1;
  if (at <= 0) return values[0];
  if (at >= last) return values[last];
  const i = Math.floor(at);
  const f = (1 - Math.cos((at - i) * Math.PI)) / 2;
  return values[i] + (values[i + 1] - values[i]) * f;
}

/**
 * Hand-signature flourish inscribed in `rect`: a slanted cursive stroke of `loops`
 * (default 4) prolate-cycloid loops of varying height, finishing with a long underline
 * swoosh that hooks round on the right and sweeps back left beneath the loops.
 * Reads as a signature mark, not as text. Starts at the left (lead-in stroke), ends at
 * the tip of the underline (lower left).
 */
export function signature(rect: Rect, opts: { loops?: number } = {}): Path {
  const loops = clamp(Math.round(finite(opts.loops ?? 4, 4)), 1, 12);
  const amps: number[] = [];
  const depths: number[] = [];
  for (let k = 0; k < loops; k++) {
    amps.push(loopAmplitude(k, loops));
    depths.push(0.85 + 0.2 * Math.sin(1.7 * k + 1.1));
  }

  const b = new PathBuilder();
  const phiStart = -0.8 * Math.PI;
  const phiEnd = TAU * (loops - 1) + 0.9 * Math.PI;
  const totalAdvance = phiEnd - phiStart;

  const at = (phi: number): { x: number; y: number } => {
    const k = phi / TAU;
    const amp = interp(amps, k);
    const depth = interp(depths, k);
    const top = LOOP_HEIGHT * amp;
    const bottom = -LOOP_DEPTH * depth;
    const mid = (top + bottom) / 2;
    const half = (top - bottom) / 2;
    // signatures drift gently upward as they go
    const drift = 0.25 * ((phi - phiStart) / totalAdvance);
    const up = mid + half * Math.cos(phi) + drift;
    const width = 1.5 + 0.55 * amp;
    const x = phi - width * Math.sin(phi) + SLANT * up;
    return { x, y: -up };
  };

  const n = Math.max(64, Math.ceil(totalAdvance * 28));
  for (let i = 0; i <= n; i++) {
    const p = at(phiStart + (totalAdvance * i) / n);
    b.point(p.x, p.y);
  }

  // Underline swoosh: hook round on the right, then a long sweep back to the left.
  const end = at(phiEnd);
  const before = at(phiEnd - 1e-3);
  const te = normalize(end.x - before.x, end.y - before.y);
  const start = at(phiStart);
  const span = end.x - start.x;
  const lowest = LOOP_DEPTH * 1.3;
  const tail = { x: start.x + span * 0.12, y: lowest + 1.5 };
  b.hermiteTo({ x: te.x * span * 0.55, y: te.y * span * 0.55 }, tail, { x: -span * 1.05, y: -span * 0.06 }, UNIT_STEP);

  const raw = b.toPath();

  // Fit into the rect (bounded non-uniform scale, centred).
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (let i = 0; i < raw.length; i += 2) {
    minX = Math.min(minX, raw[i]);
    maxX = Math.max(maxX, raw[i]);
    minY = Math.min(minY, raw[i + 1]);
    maxY = Math.max(maxY, raw[i + 1]);
  }
  const rw = Math.max(0, finite(rect.w));
  const rh = Math.max(0, finite(rect.h));
  const bw = Math.max(1e-6, maxX - minX);
  const bh = Math.max(1e-6, maxY - minY);
  let sx = (rw * (1 - MARGIN * 2)) / bw;
  let sy = (rh * (1 - MARGIN * 2)) / bh;
  if (sy > sx * MAX_STRETCH) sy = sx * MAX_STRETCH;
  if (sx > sy * MAX_STRETCH) sx = sy * MAX_STRETCH;
  const ox = finite(rect.x) + (rw - bw * sx) / 2 - minX * sx;
  const oy = finite(rect.y) + (rh - bh * sy) / 2 - minY * sy;
  const out = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i += 2) {
    out[i] = raw[i] * sx + ox;
    out[i + 1] = raw[i + 1] * sy + oy;
  }
  return out;
}
