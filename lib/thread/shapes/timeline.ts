import type { Path } from '../types';
import { clamp, lerp, smoothstep } from '../geometry';
import { PathBuilder, TAU, finite } from './util';

export interface TimelineMarker {
  y: number;
  /** 0 = loose coil, 1 = cinched tight. */
  tightness: number;
}

/** Full-radius wraps around the marker. */
const WRAP_TURNS = 1.25;
/** Turns spent spiralling out of / back into the line on each side. */
const RAMP_TURNS = 0.3;
const TOTAL_TURNS = WRAP_TURNS + RAMP_TURNS * 2;
const RAMP_U = RAMP_TURNS / TOTAL_TURNS;
const STEP = 4;
const COIL_STEP = 1.5;

/**
 * Coil around (x, my): the thread spirals out of the vertical line, wraps the marker
 * ≈ 1.25 turns (clockwise on screen) and spirals back into the line, so the entry and exit
 * tangents are vertical and continuous with the rail.
 */
function coil(b: PathBuilder, x: number, my: number, half: number, r: number, relax: number): void {
  const ox = 0.32 * r * relax;
  const oy = 0.22 * r * relax;
  const rx = r * (1 - 0.04 * relax);
  const ry = r * (1 + 0.14 * relax);
  const arc = TAU * r * TOTAL_TURNS + half * 2;
  const n = Math.max(48, Math.ceil(arc / COIL_STEP));
  for (let i = 0; i <= n; i++) {
    const u = i / n;
    const w = smoothstep(0, RAMP_U, u) * smoothstep(0, RAMP_U, 1 - u);
    const phi = TAU * TOTAL_TURNS * u;
    // vertical travel: fast in the ramps, almost still while wrapping the marker
    const s = 2 * u - 1;
    const h = s * s * s;
    // slight spiral so the overlapping quarter turn reads as a second strand
    const spiral = 1 + 0.12 * (u - 0.5);
    const cx = x + ox * w;
    const cy = my + oy * w + half * h;
    b.point(cx + Math.cos(phi) * rx * spiral * w, cy + Math.sin(phi) * ry * spiral * w);
  }
}

/**
 * Vertical thread at `x` from y0 to y1 with a coil around each marker (markers outside
 * [y0, y1] are ignored). Coil radius = lerp(looseRadius, tightRadius, tightness):
 * tight coils hug the marker, loose ones are relaxed — slightly larger vertically and
 * offset right/down by gravity. Entry and exit tangents are vertical, so the line flows
 * smoothly through every coil. Starts at (x, y0), ends at (x, y1).
 */
export function timeline(
  x: number,
  y0: number,
  y1: number,
  markers: readonly TimelineMarker[],
  opts: { looseRadius?: number; tightRadius?: number } = {},
): Path {
  const loose = Math.max(0, finite(opts.looseRadius ?? 18, 18));
  const tight = Math.max(0, finite(opts.tightRadius ?? 5, 5));
  const top = Math.min(y0, y1);
  const bottom = Math.max(y0, y1);
  const xs = finite(x);
  const ms = markers
    .filter((m) => Number.isFinite(m.y) && m.y > top && m.y < bottom)
    .slice()
    .sort((a, b) => a.y - b.y);

  const b = new PathBuilder();
  b.point(xs, finite(top));
  ms.forEach((m, i) => {
    const t = clamp(finite(m.tightness), 0, 1);
    const r = lerp(loose, tight, t);
    const relax = 1 - t;
    const above = i > 0 ? (m.y - ms[i - 1].y) / 2 : m.y - top;
    const below = i < ms.length - 1 ? (ms[i + 1].y - m.y) / 2 : bottom - m.y;
    const half = Math.max(0, Math.min(r * 2.2 + 8, above - 1, below - 1));
    if (r < 0.5 || half < 2) {
      b.lineTo(xs, m.y, STEP);
      return;
    }
    b.lineTo(xs, m.y - half, STEP);
    coil(b, xs, m.y, half, r, relax);
  });
  b.lineTo(xs, finite(bottom), STEP);
  return b.toPath();
}
