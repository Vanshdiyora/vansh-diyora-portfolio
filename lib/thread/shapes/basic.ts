import type { Path, Rect } from '../types';
import { clamp } from '../geometry';
import { PathBuilder, STEP, TAU, finite, segmentsFor } from './util';

/**
 * Straight line from (x0, y0) to (x1, y1).
 * @param segments Number of segments (points = segments + 1). Default: one point every ≤ 4 px.
 * @returns Document-space polyline that starts exactly at (x0, y0) and ends at (x1, y1).
 */
export function line(x0: number, y0: number, x1: number, y1: number, segments?: number): Path {
  const len = Math.hypot(x1 - x0, y1 - y0);
  const n = segments !== undefined && segments >= 1 ? Math.floor(segments) : segmentsFor(len, STEP);
  const out = new Float32Array((n + 1) * 2);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out[i * 2] = finite(x0 + (x1 - x0) * t);
    out[i * 2 + 1] = finite(y0 + (y1 - y0) * t);
  }
  return out;
}

/**
 * Slack string between two points: the chord plus a downward parabolic sag
 * `4·sag·t·(1 − t)` (gravity is +y in document space). `sag` 0 = taut; negative
 * values bow upward. Endpoints are exact.
 * @param segments Number of segments. Default: one point every ≤ 4 px of arc.
 */
export function slackLine(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  sag: number,
  segments?: number,
): Path {
  const len = Math.hypot(x1 - x0, y1 - y0) + Math.abs(sag) * 1.5;
  const n = segments !== undefined && segments >= 1 ? Math.floor(segments) : segmentsFor(len, STEP, 2);
  const out = new Float32Array((n + 1) * 2);
  const s = finite(sag);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    out[i * 2] = finite(x0 + (x1 - x0) * t);
    out[i * 2 + 1] = finite(y0 + (y1 - y0) * t + 4 * s * t * (1 - t));
  }
  return out;
}

/**
 * Sine wave travelling along the segment a→b, displaced along the segment's normal
 * (left-hand normal on screen, i.e. "up" for a left→right wave):
 * `offset(t) = amplitude · sin(2π · cycles · t + phase)`.
 * With phase 0 (default) and a whole or half number of cycles both endpoints sit on the chord.
 * @param segments Default: ≥ 32 points per cycle and ≤ 4 px apart.
 */
export function wave(
  x0: number,
  y0: number,
  x1: number,
  y1: number,
  amplitude: number,
  cycles: number,
  phase = 0,
  segments?: number,
): Path {
  const dx = x1 - x0;
  const dy = y1 - y0;
  const len = Math.hypot(dx, dy);
  const nx = len > 1e-9 ? dy / len : 0;
  const ny = len > 1e-9 ? -dx / len : -1;
  const cyc = finite(cycles);
  const amp = finite(amplitude);
  const n =
    segments !== undefined && segments >= 1
      ? Math.floor(segments)
      : Math.max(segmentsFor(len + Math.abs(amp * cyc) * 4, STEP, 2), Math.ceil(Math.abs(cyc) * 32));
  const out = new Float32Array((n + 1) * 2);
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const o = amp * Math.sin(TAU * cyc * t + finite(phase));
    out[i * 2] = finite(x0 + dx * t + nx * o);
    out[i * 2 + 1] = finite(y0 + dy * t + ny * o);
  }
  return out;
}

/**
 * Rounded-rectangle border, clockwise on screen, starting AND ending at the top-centre.
 * `offset` grows the rectangle outward on every side (negative shrinks it); the corner
 * radius grows with it so the border stays concentric. Edges are evenly subdivided
 * (≤ 4 px) and each corner arc has at least 8 segments.
 */
export function rectBorder(rect: Rect, radius = 0, offset = 0): Path {
  const off = finite(offset);
  const x = finite(rect.x) - off;
  const y = finite(rect.y) - off;
  const w = Math.max(0, finite(rect.w) + off * 2);
  const h = Math.max(0, finite(rect.h) + off * 2);
  const cx = x + w / 2;
  if (w <= 0 || h <= 0) return line(x, y + h / 2, x + w, y + h / 2);
  const r = radius > 0 ? clamp(radius + Math.max(off, -radius), 0, Math.min(w, h) / 2) : 0;
  const b = new PathBuilder();
  b.point(cx, y);
  b.lineTo(x + w - r, y);
  if (r > 0) b.arc(x + w - r, y + r, r, -Math.PI / 2, 0);
  b.lineTo(x + w, y + h - r);
  if (r > 0) b.arc(x + w - r, y + h - r, r, 0, Math.PI / 2);
  b.lineTo(x + r, y + h);
  if (r > 0) b.arc(x + r, y + h - r, r, Math.PI / 2, Math.PI);
  b.lineTo(x, y + r);
  if (r > 0) b.arc(x + r, y + r, r, Math.PI, Math.PI * 1.5);
  b.lineTo(cx, y);
  return b.toPath();
}
