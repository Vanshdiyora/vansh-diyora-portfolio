import { clamp, rectOf } from '@/lib/thread/geometry';
import { snapped } from '@/lib/thread/shapes';
import type { FrameContext, Path, Rect, Station, StationFactory } from '@/lib/thread/types';

/**
 * SNAPPED (404) — the thread hangs across `[data-thread="snap-zone"]` in two halves with
 * a gap between their frayed free ends, swaying slowly like two pendulums.
 *
 * Per-frame cost: `snapped()` allocates its result, so it is NOT called per frame.
 * Before the shape is resampled it is exactly quadratic in each half's pendulum value
 * s = sin(phase): P(s) = P0 + s·L + s²·Q. build() samples snapped() at the sway times
 * where s = 0, +1, −1 (per half), fits P0/L/Q into cached Float32Arrays, and verifies
 * the fit against snapped() at unrelated times. shape() then only evaluates
 * P0 + s(L + sQ) — no allocation. If the fit ever disagrees with the shape module
 * (e.g. its sway constants change), the station falls back to calling snapped() each
 * frame, which is exact but allocates.
 *
 * Sway time only advances while the zone is on screen, so the engine (which stays awake
 * while targets move) goes back to sleep once the snapped thread is scrolled away.
 *
 * Break: the gap segment (breakIndex → breakIndex + 1) must not be drawn while the
 * snapped shape dominates. The station watches the rendered thread after every frame:
 * when that segment is stretched past half the gap (and far longer than its neighbours),
 * the snapped shape is the dominant contributor (scroll blend, route morph or override),
 * so the break is set; it is cleared when the segment closes again, and always on dispose.
 */

const TAU = Math.PI * 2;

/* Mirrors the sway model in lib/thread/shapes/snapped.ts. Verified in build(); a
   mismatch switches to the exact (allocating) per-frame path instead of drawing wrong. */
const PERIOD_LEFT = 2.7;
const PERIOD_RIGHT = 3.25;
const PHASE_RIGHT = 1.9;
/** Max allowed deviation (px) between the fitted model and snapped(). */
const FIT_TOLERANCE = 1.5;
/** Sway times used to verify the fit (arbitrary, non-special). */
const CHECK_TIMES = [0.37, 1.61, 2.93, 7.42] as const;
/** Largest sway step per frame (s) — long sleeps / hidden tabs never jump the phase. */
const MAX_SWAY_STEP = 0.1;

/* Break hysteresis: open above OPEN × gap, close below CLOSE × gap, after SWITCH frames. */
const BREAK_OPEN_RATIO = 0.5;
const BREAK_CLOSE_RATIO = 0.35;
const BREAK_SWITCH_FRAMES = 4;
/* …and only while the gap segment is this many times longer than its neighbours. */
const BREAK_OPEN_NEIGHBOUR = 4;
const BREAK_CLOSE_NEIGHBOUR = 2.5;

const PHYSICS = { stiffness: 0.1, damping: 0.87, tension: 0.5 } as const;

interface SnapParams {
  x0: number;
  x1: number;
  y: number;
  gapX: number;
  gap: number;
  droop: number;
  sway: number;
}

const posMod = (v: number, m: number): number => ((v % m) + m) % m;

/** Sway time at which the left half's pendulum value sin(TAU·t / PL) equals s ∈ {0, 1, −1}. */
function leftTime(s: 0 | 1 | -1): number {
  if (s === 0) return 0;
  return (s === 1 ? 0.25 : 0.75) * PERIOD_LEFT;
}

/** Sway time at which the right half's pendulum value sin(TAU·t / PR + φ) equals s. */
function rightTime(s: 0 | 1 | -1): number {
  const angle = s === 0 ? Math.PI : s === 1 ? Math.PI / 2 : (3 * Math.PI) / 2;
  return (posMod(angle - PHASE_RIGHT, TAU) * PERIOD_RIGHT) / TAU;
}

/** Zone-relative layout of the snapped thread. */
function layout(zone: Rect): Omit<SnapParams, 'sway'> {
  const w = Math.max(1, zone.w);
  const h = Math.max(1, zone.h);
  return {
    // Anchors sit just past both edges so the thread enters from off-screen.
    x0: zone.x - w * 0.03,
    x1: zone.x + w * 1.03,
    y: zone.y + h * 0.22,
    // Slightly right of centre — editorial asymmetry.
    gapX: zone.x + w * 0.56,
    gap: clamp(w * 0.07, 36, 110),
    // Free ends (plus frayed flick and swing) stay inside the band.
    droop: clamp(h * 0.42, 48, 200),
  };
}

export const snappedStation: StationFactory = (el, api) => {
  const { engine } = api;

  // Fitted model (per float index): out = base + s·(lin + s·quad).
  let base: Path = new Float32Array(0);
  let lin: Path = new Float32Array(0);
  let quad: Path = new Float32Array(0);
  /** Float index where the right half starts (= 2 · left point count). */
  let split = 0;
  let breakIndex = -1;
  let exactFallback = false;

  const params: SnapParams = { x0: 0, x1: 0, y: 0, gapX: 0, gap: 0, droop: 0, sway: 0 };
  const zoneRect: Rect = { x: 0, y: 0, w: 0, h: 0 };

  let swayTime = 0;
  let lastFrameTime = -1;

  let broken = false;
  let pendingFrames = 0;
  let disposed = false;

  const wakeLater = (): void => {
    if (!disposed) engine.wake();
  };

  function evalModel(sl: number, sr: number, out: Path): void {
    const len = Math.min(out.length, base.length);
    for (let i = 0; i < len; i++) {
      const s = i < split ? sl : sr;
      out[i] = base[i] + s * (lin[i] + s * quad[i]);
    }
  }

  function build(n: number): void {
    const zone = el.querySelector<HTMLElement>('[data-thread="snap-zone"]') ?? el;
    const r = rectOf(zone);
    zoneRect.x = r.x;
    zoneRect.y = r.y;
    zoneRect.w = r.w;
    zoneRect.h = r.h;
    Object.assign(params, layout(r));

    const sample = (sway: number) => {
      params.sway = sway;
      return snapped(n, params);
    };
    const l0 = sample(leftTime(0));
    const lp = sample(leftTime(1));
    const lm = sample(leftTime(-1));
    const r0 = sample(rightTime(0));
    const rp = sample(rightTime(1));
    const rm = sample(rightTime(-1));

    const size = l0.path.length;
    if (base.length !== size) {
      base = new Float32Array(size);
      lin = new Float32Array(size);
      quad = new Float32Array(size);
    }
    breakIndex = size >= 4 ? l0.breakIndex : -1;
    split = Math.floor(n / 2) * 2;
    for (let i = 0; i < size; i++) {
      const left = i < split;
      const p0 = left ? l0.path[i] : r0.path[i];
      const pp = left ? lp.path[i] : rp.path[i];
      const pm = left ? lm.path[i] : rm.path[i];
      base[i] = p0;
      lin[i] = (pp - pm) / 2;
      quad[i] = (pp + pm) / 2 - p0;
    }

    // Verify the model against the real shape at unrelated sway times.
    const probe = new Float32Array(size);
    let maxErr = 0;
    for (const t of CHECK_TIMES) {
      const exact = sample(t).path;
      evalModel(Math.sin((TAU * t) / PERIOD_LEFT), Math.sin((TAU * t) / PERIOD_RIGHT + PHASE_RIGHT), probe);
      for (let i = 0; i < size; i++) {
        const err = Math.abs(probe[i] - exact[i]);
        if (err > maxErr) maxErr = err;
      }
    }
    exactFallback = !(maxErr <= FIT_TOLERANCE);
    params.sway = swayTime;
  }

  function advanceSway(ctx: FrameContext): void {
    const dt = lastFrameTime < 0 ? 0 : ctx.time - lastFrameTime;
    lastFrameTime = ctx.time;
    const visible =
      zoneRect.y < ctx.scrollY + ctx.vh &&
      zoneRect.y + zoneRect.h > ctx.scrollY &&
      zoneRect.h > 0;
    if (visible && dt > 0) swayTime += Math.min(dt, MAX_SWAY_STEP);
  }

  function shape(ctx: FrameContext, out: Path): void {
    const still = ctx.reducedMotion || engine.reducedMotion;
    if (!still) advanceSway(ctx);
    const t = still ? 0 : swayTime;

    if (exactFallback || out.length !== base.length) {
      params.sway = t;
      out.set(snapped(out.length >> 1, params).path);
      return;
    }
    if (still) {
      // Rest pose (both pendulums at s = 0) — no swing.
      out.set(base);
      return;
    }
    evalModel(Math.sin((TAU * t) / PERIOD_LEFT), Math.sin((TAU * t) / PERIOD_RIGHT + PHASE_RIGHT), out);
  }

  // Break tracking: after each rendered frame, look at the gap segment of the thread.
  const offFrame = engine.on('frame', () => {
    if (disposed || breakIndex < 0 || params.gap <= 0) return;
    const pos = engine.positions;
    const a = breakIndex * 2;
    if (pos.length < a + 4) return;
    const d = Math.hypot(pos[a + 2] - pos[a], pos[a + 3] - pos[a + 1]);
    // Neighbouring segment lengths: a real gap is much longer than its neighbours (guards
    // against shapes whose points are simply spread thin, e.g. mid route-morph).
    let neigh = 0;
    let count = 0;
    if (a >= 2) {
      neigh += Math.hypot(pos[a] - pos[a - 2], pos[a + 1] - pos[a - 1]);
      count++;
    }
    if (pos.length >= a + 6) {
      neigh += Math.hypot(pos[a + 4] - pos[a + 2], pos[a + 5] - pos[a + 3]);
      count++;
    }
    if (count > 0) neigh /= count;
    const want = broken
      ? d > params.gap * BREAK_CLOSE_RATIO && d > neigh * BREAK_CLOSE_NEIGHBOUR
      : d > params.gap * BREAK_OPEN_RATIO && d > neigh * BREAK_OPEN_NEIGHBOUR;
    if (want === broken) {
      pendingFrames = 0;
      return;
    }
    // Reduced motion renders one frame per wake, so switch immediately there.
    if (!engine.reducedMotion && ++pendingFrames < BREAK_SWITCH_FRAMES) return;
    pendingFrames = 0;
    broken = want;
    engine.setBreak(want ? breakIndex : null);
    // This frame was drawn before the change; make sure one more frame renders it
    // (in reduced motion the engine goes to sleep right after this listener returns).
    queueMicrotask(wakeLater);
  });

  const station: Station = {
    id: 'snapped',
    physics: PHYSICS,
    build,
    shape,
    dispose() {
      disposed = true;
      offFrame();
      if (broken) {
        broken = false;
        engine.setBreak(null);
      }
    },
  };
  return station;
};
