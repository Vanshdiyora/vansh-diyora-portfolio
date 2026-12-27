import type { Path } from '../types';
import { clamp, resample } from '../geometry';
import { TAU, finite } from './util';

/** Dense samples per half before resampling to the caller's point count. */
const DENSE = 192;
/** Pendulum periods (s) — slightly different per side so the halves never sync. */
const PERIOD_LEFT = 2.7;
const PERIOD_RIGHT = 3.25;
/** Pendulum amplitude (radians). */
const SWING = 0.075;

// Reused scratch buffers: snapped() is typically evaluated every frame on the 404 page.
const denseBuf = new Float32Array((DENSE + 1) * 2);
const reversedBuf = new Float32Array((DENSE + 1) * 2);

/**
 * One half of the snapped thread: hangs from (ax, ay) and droops toward its free end at
 * x = fx (which hangs `droop` px lower), swaying like a pendulum and ending in a small
 * frayed flick. Written anchor → free end into `out` (DENSE + 1 points).
 */
function halfRope(
  out: Float32Array,
  ax: number,
  ay: number,
  fx: number,
  droop: number,
  swayTime: number,
  period: number,
  phase: number,
): void {
  const dx = fx - ax;
  const dir = dx >= 0 ? 1 : -1;
  const span = Math.abs(dx);
  const d = Math.max(0, droop);
  // free-end tangent (for the flick's normal)
  const kappa = 0.5;
  const tx = dir * span * (1 - kappa);
  const ty = 2.2 * d;
  const tl = Math.hypot(tx, ty) || 1;
  // normal at the free end, pointing up and toward the gap
  const nx = (dir * ty) / tl;
  const ny = -Math.abs(tx) / tl;
  const flick = clamp(span * 0.022, 3, 9);
  const theta = SWING * Math.sin((TAU * swayTime) / period + phase);
  const pendulum = Math.max(40, d);

  for (let i = 0; i <= DENSE; i++) {
    const u = i / DENSE;
    const g = u + kappa * u * u * (1 - u);
    let x = ax + dx * g;
    let y = ay + d * Math.pow(u, 2.2);
    const reach = u * u;
    x += pendulum * theta * reach;
    y -= 0.5 * pendulum * theta * theta * reach;
    if (u > 0.9) {
      const s = (u - 0.9) / 0.1;
      const off = flick * (s * s * Math.sqrt(s) + 0.3 * Math.sin(s * Math.PI * 3) * s);
      x += nx * off;
      y += ny * off;
    }
    out[i * 2] = x;
    out[i * 2 + 1] = y;
  }
}

/**
 * Snapped thread: two halves hanging from (x0, y) and (x1, y) with a gap of `gap` px
 * centred at `gapX`. Each half droops toward its frayed free end (which hangs `droop` px
 * lower) and sways like a pendulum; `sway` is a time in seconds (pass the frame time).
 *
 * Returns EXACTLY n points ordered left anchor → left free end → right free end → right
 * anchor; the left half has ⌊n/2⌋ points, and `breakIndex` = (left count − 1) marks the
 * segment breakIndex→breakIndex+1 that must not be drawn (engine.setBreak).
 */
export function snapped(
  n: number,
  opts: { x0: number; x1: number; y: number; gapX: number; gap: number; droop: number; sway: number },
): { path: Path; breakIndex: number } {
  const count = Math.max(0, Math.floor(finite(n)));
  const nl = Math.floor(count / 2);
  const nr = count - nl;
  const path = new Float32Array(count * 2);

  const x0 = finite(opts.x0);
  const x1 = finite(opts.x1, x0);
  const y = finite(opts.y);
  const gapX = finite(opts.gapX, (x0 + x1) / 2);
  const halfGap = Math.max(0, finite(opts.gap)) / 2;
  const droop = finite(opts.droop);
  const sway = finite(opts.sway);
  const lo = Math.min(x0, x1);
  const hi = Math.max(x0, x1);
  const leftFree = clamp(gapX - halfGap, lo, hi);
  const rightFree = clamp(gapX + halfGap, leftFree, hi);

  if (nl > 0) {
    halfRope(denseBuf, x0, y, leftFree, droop, sway, PERIOD_LEFT, 0);
    resample(denseBuf, nl, path.subarray(0, nl * 2));
  }
  if (nr > 0) {
    halfRope(denseBuf, x1, y, rightFree, droop * 0.94, sway, PERIOD_RIGHT, 1.9);
    // reverse so the right half runs free end → anchor (keeps index order left → right)
    for (let i = 0; i <= DENSE; i++) {
      reversedBuf[i * 2] = denseBuf[(DENSE - i) * 2];
      reversedBuf[i * 2 + 1] = denseBuf[(DENSE - i) * 2 + 1];
    }
    resample(reversedBuf, nr, path.subarray(nl * 2));
  }

  return { path, breakIndex: Math.max(0, nl - 1) };
}
