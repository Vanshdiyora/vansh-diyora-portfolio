import { gsap, ScrollTrigger } from '@/lib/gsap';
import { line, timeline } from '@/lib/thread/shapes';
import type { TimelineMarker } from '@/lib/thread/shapes';
import { clamp, concatPaths, rectOf } from '@/lib/thread/geometry';
import type { Path, Rect, StationFactory } from '@/lib/thread/types';

/*
 * Shared station for the two timeline rails (experience + education).
 *
 * The thread runs down the marker column of the rail and coils around every marker
 * dot. Each coil starts loose and cinches tight (tightness 0 → 1) when its marker
 * scrolls into view; the HTML dot is pinched (transform: scale) as the coil closes.
 *
 * Keeping clear of text:
 *  - The rail column (x = marker centre) sits inside the rail's reserved left gutter
 *    (`--rail-x` < `--rail-gutter` in globals.css), so the vertical run between markers
 *    never crosses the role / degree copy. The loose-coil radius is derived from the
 *    measured distance between the marker column and the text column, so even the
 *    loosest coil stays clear of the text at every width.
 *  - The section heading starts at the container's left edge, i.e. LEFT of the marker
 *    column, so a straight line from the section top would cut through it. Above the
 *    rail the thread therefore runs down the page gutter (left of the heading) and only
 *    steps into the marker column below the heading, before the first marker.
 *
 * Performance: geometry is measured in build(); shape() only copies a cached buffer.
 * The path is recomputed (allocating) only on frames where a coil's tightness changed,
 * i.e. while a cinch tween runs.
 */

export const MARKER_SELECTOR = '[data-thread="marker"]';

/** Thread ends this far inside the section's top / bottom edge (STATIONS.md). */
const EDGE_INSET = 24;
/** ScrollTrigger start for each marker (STATIONS.md). */
const TRIGGER_START = 'top 72%';

/** Thread cinch: seconds / ease. */
const CINCH_DURATION = 0.85;
const CINCH_EASE = 'power2.inOut';
/** The dot is pinched to this scale when its coil is tight… */
export const DOT_SCALE_TIGHT = 0.8;
/** …starting this far into the cinch, with a small overshoot. */
const DOT_DELAY = CINCH_DURATION * 0.4;
const DOT_DURATION = 0.5;
const DOT_EASE = 'back.out(2.4)';

/** Upper bound of the loose-coil radius (the timeline shape's own default). */
const LOOSE_RADIUS_MAX = 18;
/** Visible gap between a tight coil and the (pinched) dot's edge. */
const TIGHT_GAP = 2.5;
/** Minimum space kept between the coil's outermost reach and the text column (glow ≈ 4.5px). */
const TEXT_CLEARANCE = 8;
/**
 * How far right of the column a loose coil reaches, in radii: gravity offset 0.32r plus
 * the widest wrap 0.96r × 1.06 (spiral) — see lib/thread/shapes/timeline.ts.
 */
const COIL_REACH = 1.36;
/** Vertical extent of a coil (each side), as computed by timeline(): r·2.2 + 8. */
const coilHalf = (r: number): number => r * 2.2 + 8;

/** Page-gutter run beside the heading: offset left of the content edge (px). */
const GUTTER_OFFSET_MIN = 6;
const GUTTER_OFFSET_MAX = 16;
/** Space below the heading before the thread steps across to the marker column. */
const HEAD_CLEARANCE = 6;
/** Minimum height of that S-step. */
const MIN_STEP = 18;

/**
 * Coils get this many times their share of the engine's points, so a small cinched
 * coil is still drawn as a smooth ring rather than a polygon (the straight runs need
 * very few points). Neighbouring points' rest lengths follow the target, so uneven
 * spacing is fine for the physics.
 */
const COIL_WEIGHT = 4;

/* ------------------------------------------------------------------ */
/* Pure geometry (no DOM) — exported for verification                  */
/* ------------------------------------------------------------------ */

export interface TimelineInput {
  /** Section rect (document space). */
  section: Rect;
  /** Marker column x (marker centre). */
  x: number;
  /** Marker centres (document y), top to bottom. */
  markerYs: readonly number[];
  /** Left edge of the text column next to the markers (document x). */
  textLeft: number;
  /** Untransformed radius of a marker dot (px). */
  dotRadius: number;
  /** Bottom of the content above the rail (heading), or null if there is none. */
  headBottom: number | null;
  /** Left edge of the content column (where the heading text starts). */
  contentLeft: number;
}

export interface TimelinePlan {
  x: number;
  /** Where the timeline() part starts / ends. */
  yStart: number;
  yEnd: number;
  looseRadius: number;
  tightRadius: number;
  /** Constant lead-in (page gutter + S-step), or null when the line starts in the column. */
  prefix: Path | null;
  /** [lo0, hi0, lo1, hi1, …] y ranges that hold coils (denser sampling). */
  coilRanges: Float64Array;
}

/** Cubic S-step from (x0, y0) to (x1, y1) with vertical tangents at both ends. */
function sStep(x0: number, y0: number, x1: number, y1: number): Path {
  const h = y1 - y0;
  const segs = Math.max(12, Math.ceil(Math.hypot(x1 - x0, h) / 3));
  const out = new Float32Array((segs + 1) * 2);
  const c1y = y0 + h * 0.5;
  const c2y = y1 - h * 0.5;
  for (let i = 0; i <= segs; i++) {
    const t = i / segs;
    const mt = 1 - t;
    const a = mt * mt * mt;
    const b = 3 * mt * mt * t;
    const c = 3 * mt * t * t;
    const d = t * t * t;
    out[i * 2] = a * x0 + b * x0 + c * x1 + d * x1;
    out[i * 2 + 1] = a * y0 + b * c1y + c * c2y + d * y1;
  }
  return out;
}

export function planTimeline(input: TimelineInput): TimelinePlan {
  const { section, x, markerYs, textLeft, dotRadius, headBottom, contentLeft } = input;
  const y0 = section.y + EDGE_INSET;
  const y1 = Math.max(y0 + 1, section.y + section.h - EDGE_INSET);

  const tightRadius = Math.max(2, dotRadius * DOT_SCALE_TIGHT + TIGHT_GAP);
  const room = (textLeft - x - TEXT_CLEARANCE) / COIL_REACH;
  const looseRadius = clamp(room, tightRadius + 1, LOOSE_RADIUS_MAX);
  const half = coilHalf(looseRadius);

  let yStart = y0;
  let prefix: Path | null = null;
  const firstY = markerYs.length > 0 ? markerYs[0] : y1;

  if (headBottom !== null && headBottom > y0) {
    const gutter = Math.max(0, contentLeft - section.x);
    const gx = Math.min(x - 1, contentLeft - clamp(gutter * 0.5, GUTTER_OFFSET_MIN, GUTTER_OFFSET_MAX));
    // Step across below the heading; finish the step before the first coil's ramp when
    // there is room, otherwise the timeline shortens that ramp itself.
    let stepTop = headBottom + HEAD_CLEARANCE;
    let stepBottom = Math.max(stepTop + MIN_STEP, firstY - half - 2);
    const limit = firstY - 6;
    if (stepBottom > limit) {
      stepBottom = limit;
      stepTop = Math.min(stepTop, stepBottom - 8);
    }
    if (stepTop > y0 + 1 && stepBottom > stepTop) {
      prefix = concatPaths(line(gx, y0, gx, stepTop), sStep(gx, stepTop, x, stepBottom));
      yStart = stepBottom;
    }
  }

  const ranges = new Float64Array(markerYs.length * 2);
  for (let i = 0; i < markerYs.length; i++) {
    ranges[i * 2] = markerYs[i] - half;
    ranges[i * 2 + 1] = markerYs[i] + half;
  }

  return { x, yStart, yEnd: y1, looseRadius, tightRadius, prefix, coilRanges: ranges };
}

/**
 * Arc-length resampling where segments inside `ranges` (by midpoint y) count `weight`
 * times their length. First and last points are preserved. `cum` is scratch space with
 * at least as many entries as `src` has points.
 */
export function resampleWeighted(
  src: Path,
  n: number,
  ranges: Float64Array,
  weight: number,
  out: Path,
  cum: Float64Array,
): void {
  const m = src.length >> 1;
  if (m < 2 || n < 2) {
    const x = m > 0 ? src[0] : 0;
    const y = m > 0 ? src[1] : 0;
    for (let i = 0; i < n; i++) {
      out[i * 2] = x;
      out[i * 2 + 1] = y;
    }
    return;
  }
  cum[0] = 0;
  for (let i = 1; i < m; i++) {
    const ax = src[i * 2 - 2];
    const ay = src[i * 2 - 1];
    const bx = src[i * 2];
    const by = src[i * 2 + 1];
    const my = (ay + by) * 0.5;
    let w = 1;
    for (let r = 0; r < ranges.length; r += 2) {
      if (my >= ranges[r] && my <= ranges[r + 1]) {
        w = weight;
        break;
      }
    }
    cum[i] = cum[i - 1] + Math.hypot(bx - ax, by - ay) * w;
  }
  const total = cum[m - 1];
  if (!(total > 1e-6)) {
    for (let i = 0; i < n; i++) {
      out[i * 2] = src[0];
      out[i * 2 + 1] = src[1];
    }
    return;
  }
  let j = 0;
  for (let k = 0; k < n; k++) {
    const target = (total * k) / (n - 1);
    while (j < m - 2 && cum[j + 1] < target) j++;
    const seg = cum[j + 1] - cum[j];
    const t = seg > 1e-9 ? clamp((target - cum[j]) / seg, 0, 1) : 0;
    out[k * 2] = src[j * 2] + (src[j * 2 + 2] - src[j * 2]) * t;
    out[k * 2 + 1] = src[j * 2 + 1] + (src[j * 2 + 3] - src[j * 2 + 1]) * t;
  }
  out[(n - 1) * 2] = src[(m - 1) * 2];
  out[(n - 1) * 2 + 1] = src[(m - 1) * 2 + 1];
}

/** Full source polyline for the current tightness values. */
export function timelinePath(plan: TimelinePlan, markers: readonly TimelineMarker[]): Path {
  const main = timeline(plan.x, plan.yStart, plan.yEnd, markers, {
    looseRadius: plan.looseRadius,
    tightRadius: plan.tightRadius,
  });
  return plan.prefix ? concatPaths(plan.prefix, main) : main;
}

/* ------------------------------------------------------------------ */
/* DOM measurement                                                     */
/* ------------------------------------------------------------------ */

function isRendered(el: Element): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 || r.height > 0;
}

/** The element's own translateY (e.g. a pending reveal rise), so we can measure its resting place. */
function ownTranslateY(el: Element): number {
  try {
    const t = getComputedStyle(el).transform;
    if (!t || t === 'none') return 0;
    return new DOMMatrixReadOnly(t).m42;
  } catch {
    return 0;
  }
}

/** Smallest element inside `root` that contains every marker. */
function railOf(markers: readonly HTMLElement[], root: HTMLElement): HTMLElement {
  let node: HTMLElement | null = markers[0].parentElement;
  while (node && node !== root) {
    const candidate: HTMLElement = node;
    if (markers.every((m) => candidate.contains(m))) return candidate;
    node = node.parentElement;
  }
  return root;
}

/**
 * Bottom (document y, at rest) of everything rendered before the rail inside the
 * section — i.e. the section heading. null when nothing precedes the rail.
 */
function contentAboveBottom(rail: HTMLElement, root: HTMLElement): number | null {
  let bottom: number | null = null;
  for (let node: HTMLElement | null = rail; node && node !== root; node = node.parentElement) {
    for (let s = node.previousElementSibling; s; s = s.previousElementSibling) {
      if (!isRendered(s)) continue;
      const r = rectOf(s);
      const b = r.y + r.h - ownTranslateY(s);
      if (bottom === null || b > bottom) bottom = b;
    }
  }
  return bottom;
}

/** Left edge of the text next to a marker: its rail item's content box. */
function textLeftOf(marker: HTMLElement): number | null {
  const item = marker.parentElement;
  if (!item) return null;
  const r = rectOf(item);
  const pad = parseFloat(getComputedStyle(item).paddingLeft) || 0;
  return r.x + pad;
}

/* ------------------------------------------------------------------ */
/* Station                                                             */
/* ------------------------------------------------------------------ */

interface MarkerState {
  el: HTMLElement;
  /** Tweened in place (tightness) and re-measured on build (y). */
  marker: TimelineMarker;
  tl: gsap.core.Timeline | null;
  st: ScrollTrigger | null;
}

export function createTimelineStation(id: 'experience' | 'education'): StationFactory {
  return (el, api) => {
    const { engine } = api;
    const reduced = engine.reducedMotion;

    let states: MarkerState[] = [];
    let markers: TimelineMarker[] = [];
    let plan: TimelinePlan | null = null;
    let buf: Path = new Float32Array(Math.max(2, engine.n) * 2);
    let cum = new Float64Array(1024);
    let dirty = true;
    let disposed = false;

    const onTween = () => {
      if (disposed) return;
      dirty = true;
      engine.wake();
    };

    const releaseStates = () => {
      for (const s of states) {
        s.st?.kill();
        s.tl?.kill();
        gsap.set(s.el, { clearProps: 'transform' });
      }
      states = [];
      markers = [];
    };

    const setupStates = (els: HTMLElement[]) => {
      releaseStates();
      states = els.map((dot) => {
        const marker: TimelineMarker = { y: 0, tightness: reduced ? 1 : 0 };
        // Keep the CSS centring (translateX(-50%)) and own the scale from here on.
        gsap.set(dot, { xPercent: -50, x: 0, scale: reduced ? DOT_SCALE_TIGHT : 1 });
        if (reduced) return { el: dot, marker, tl: null, st: null };

        const tl = gsap.timeline({ paused: true, onUpdate: onTween });
        tl.to(marker, { tightness: 1, duration: CINCH_DURATION, ease: CINCH_EASE }, 0);
        tl.to(dot, { scale: DOT_SCALE_TIGHT, duration: DOT_DURATION, ease: DOT_EASE }, DOT_DELAY);
        const st = ScrollTrigger.create({
          trigger: dot,
          start: TRIGGER_START,
          animation: tl,
          toggleActions: 'play none none reverse',
        });
        return { el: dot, marker, tl, st };
      });
      markers = states.map((s) => s.marker);
    };

    const sameMarkers = (els: HTMLElement[]) =>
      els.length === states.length && els.every((dot, i) => states[i].el === dot);

    const recompute = () => {
      dirty = false;
      if (!plan) return;
      const src = timelinePath(plan, markers);
      const m = src.length >> 1;
      if (cum.length < m) cum = new Float64Array(Math.ceil(m * 1.5));
      resampleWeighted(src, buf.length >> 1, plan.coilRanges, COIL_WEIGHT, buf, cum);
    };

    return {
      id,

      build(n) {
        if (disposed) return;
        const size = Math.max(2, n) * 2;
        if (buf.length !== size) buf = new Float32Array(size);

        const els = Array.from(el.querySelectorAll<HTMLElement>(MARKER_SELECTOR)).filter(isRendered);
        if (!sameMarkers(els)) setupStates(els);

        const section = rectOf(el);
        if (states.length === 0) {
          // No markers rendered: a quiet vertical line in the page gutter.
          plan = null;
          const gx = section.x + 10;
          const top = section.y + EDGE_INSET;
          const bottom = section.y + Math.max(EDGE_INSET + 1, section.h - EDGE_INSET);
          const quiet = line(gx, top, gx, bottom);
          resampleWeighted(quiet, size >> 1, new Float64Array(0), 1, buf, new Float64Array(quiet.length >> 1));
          dirty = false;
          return;
        }

        // Marker centres. A scale about the centre does not move the centre.
        let x = 0;
        let textLeft = Infinity;
        const ys: number[] = [];
        states.forEach((s, i) => {
          const r = rectOf(s.el);
          if (i === 0) x = r.x + r.w / 2;
          s.marker.y = r.y + r.h / 2;
          ys.push(s.marker.y);
          const tl = textLeftOf(s.el);
          if (tl !== null && tl < textLeft) textLeft = tl;
        });
        if (!Number.isFinite(textLeft)) textLeft = x + LOOSE_RADIUS_MAX * COIL_REACH + TEXT_CLEARANCE;

        const rail = railOf(
          states.map((s) => s.el),
          el,
        );
        const dotRadius = (states[0].el.offsetWidth || 12) / 2;

        plan = planTimeline({
          section,
          x,
          markerYs: ys,
          textLeft,
          dotRadius,
          headBottom: contentAboveBottom(rail, el),
          contentLeft: rectOf(rail).x,
        });
        recompute();
      },

      shape(_ctx, out) {
        if (dirty) recompute();
        if (out.length === buf.length) {
          out.set(buf);
          return;
        }
        // Point count changed since the last build: repeat the last point until rebuilt.
        const m = Math.min(out.length, buf.length) & ~1;
        for (let i = 0; i < m; i++) out[i] = buf[i];
        for (let i = m; i < out.length; i += 2) {
          out[i] = buf[m - 2];
          out[i + 1] = buf[m - 1];
        }
      },

      dispose() {
        disposed = true;
        releaseStates();
        plan = null;
      },
    };
  };
}
