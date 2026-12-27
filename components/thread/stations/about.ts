import { lissajous, line } from '@/lib/thread/shapes';
import { rectOf, resample } from '@/lib/thread/geometry';
import type { Path, Rect, ShapeFn, StationFactory } from '@/lib/thread/types';
import { copyPath, pathBuffer, writeViewportLine } from './hero-about-common';

/**
 * ABOUT — a one-line Lissajous symbol drawn inside `[data-thread="about-symbol"]`.
 *
 * `via` is THE UNRAVEL: while scrolling from the hero, the director blends
 * hero name → via (first half of the transition) → symbol (second half). The via is a
 * loose horizontal wave across the middle of the viewport, so the name visibly unravels
 * into a single line before it re-knots itself into the symbol.
 */

const SYMBOL_SELECTOR = '[data-thread="about-symbol"]';

/** Unravel wave: x from 6 % to 94 % of the viewport, ~14 px amplitude, 2.5 cycles. */
const WAVE_X0 = 0.06;
const WAVE_X1 = 0.94;
const WAVE_AMPLITUDE = 14;
const WAVE_CYCLES = 2.5;
const TWO_PI = Math.PI * 2;

/**
 * The unravel line. Viewport-anchored (adds the scroll offset), time-independent so the
 * engine can settle, and allocation-free: it writes straight into `out`.
 */
const unravel: ShapeFn = (ctx, out) => {
  const n = out.length >> 1;
  const last = n > 1 ? n - 1 : 1;
  const x0 = ctx.scrollX + ctx.vw * WAVE_X0;
  const span = ctx.vw * (WAVE_X1 - WAVE_X0);
  const y = ctx.scrollY + ctx.vh * 0.5;
  const k = TWO_PI * WAVE_CYCLES;
  for (let i = 0; i < n; i++) {
    const t = i / last;
    out[i * 2] = x0 + span * t;
    // Starts upward ("up" = −y); sin(2π·2.5) = 0, so both ends sit on the centre line.
    out[i * 2 + 1] = y - WAVE_AMPLITUDE * Math.sin(k * t);
  }
};

/** Symbol rect; if the slot is missing or collapsed, a thin line along the section's top padding. */
function symbolPath(el: HTMLElement): Path {
  const slot = el.querySelector<HTMLElement>(SYMBOL_SELECTOR);
  const r: Rect | null = slot ? rectOf(slot) : null;
  if (r && r.w > 1 && r.h > 1) return lissajous(r);
  const s = rectOf(el);
  const y = s.y + Math.min(48, s.h * 0.05);
  return line(s.x + s.w * WAVE_X0, y, s.x + s.w * WAVE_X1, y);
}

export const aboutStation: StationFactory = (el, api) => {
  let target: Path | null = null;

  return {
    id: 'about',

    build(n) {
      target = resample(symbolPath(el), n, pathBuffer(target, n));
      api.engine.wake();
    },

    shape(ctx, out) {
      if (!copyPath(target, out)) writeViewportLine(ctx.vw, ctx.vh, ctx.scrollX, ctx.scrollY, out);
    },

    via: unravel,

    dispose() {
      target = null;
    },
  };
};
