import { gsap, ScrollTrigger } from '@/lib/gsap';
import { on } from '@/lib/events';
import { clamp, easeOutCubic, rectOf } from '@/lib/thread/geometry';
import {
  knotChainLayout,
  knotChainLengths,
  resampleKnotChain,
  type KnotAnchor,
  type KnotChainOptions,
} from '@/lib/thread/shapes/knots';
import type { Path, Rect, StationFactory } from '@/lib/thread/types';

/**
 * SKILLS — the thread ties a knot at every skill group.
 *
 * Anchors are the centres of `[data-thread="knot"]` slots (size = slot width) in DOM order.
 * The thread enters from the section's left edge along the first row, ties each knot, and
 * leaves through the right edge after the last one. Routing stays in clear space:
 *  - same-row runs travel along the band under the labels (between the label text and the
 *    panel below it);
 *  - a row change runs under the row's last knot to a clear vertical lane — the column gap
 *    left of that tile (2–3 columns) or the page gutter (1 column) — goes down it, then
 *    along the band between the rows and hooks into the next row's first knot;
 *  - loosened loops are clamped inside the section's horizontal padding and never rise
 *    past the middle of the band above their tile.
 *
 * Live state: per-knot looseness tweened on `skills:knot` (open → 1, springy, 0.7 s;
 * closed → 0 with a small cinch, 0.5 s), and a one-off "tie-in" as the section enters
 * view (open loops cinch into knots, staggered). The chain is recomputed only on frames
 * where that state changed; otherwise `shape()` copies a cached buffer.
 */

const GROUP_SELECTOR = '[data-skill-group]';
const KNOT_SELECTOR = '[data-thread="knot"]';
const PANEL_SELECTOR = '[data-skill-panel]';

/** Open / close tweens. */
const OPEN_SECONDS = 0.7;
const OPEN_EASE = 'back.out(2)';
const CLOSE_SECONDS = 0.5;
const CLOSE_EASE = 'back.out(1.4)';

/** Tie-in: the section top crossing this viewport line cinches the knots. */
const TIE_START = 'top 65%';
const TIE_SECONDS = 1.5;
/** Delay between consecutive knots, as a fraction of the tie-in. */
const TIE_STAGGER = 0.07;

/** Loops may reach into the page gutter, but keep this fraction of it free (clamped px). */
const GUTTER_KEEP = 0.4;
const GUTTER_KEEP_MIN = 6;
const GUTTER_KEEP_MAX = 24;
/** First row: how far above the tile a loosened loop may reach (into the hint's margin). */
const FIRST_ROW_HEADROOM = 12;
/** Loosened loops keep this far left of the group name beside the knot (px). */
const TEXT_CLEARANCE = 8;

/**
 * Point budget: every knot gets the same number of points whatever its looseness (so a
 * knot animating never slides the rest of the chain). Aim for this many per knot, but
 * never spend more than this share of all points on knots (routing needs the rest).
 */
const POINTS_PER_KNOT = 30;
const KNOT_SHARE_MAX = 0.62;
/** Bends attract points: extra weighted px per radian of turning (lobes, corners). */
const CURVE_GAIN = 40;

interface KnotState {
  /** Looseness (0 tight … 1 open; tweens may overshoot slightly). */
  l: number;
  open: boolean;
  tween: gsap.core.Tween | null;
}

interface TileGeometry {
  anchor: KnotAnchor;
  group: number;
  tile: Rect;
  /** Bottom of the tile's content (panel area without its bottom padding). */
  bodyBottom: number;
}

function bottomOf(r: Rect): number {
  return r.y + r.h;
}

/** Content bottom of the panel wrapper (its rect minus padding-bottom), else the tile bottom. */
function measureBodyBottom(tile: HTMLElement, tileRect: Rect): number {
  const wrap = tile.querySelector<HTMLElement>(PANEL_SELECTOR)?.parentElement;
  if (!wrap || wrap === tile) return bottomOf(tileRect);
  const r = rectOf(wrap);
  const pad = parseFloat(getComputedStyle(wrap).paddingBottom) || 0;
  return bottomOf(r) - pad;
}

/**
 * The band under a tile's label row: `runY` is midway between the lowest label content
 * (knot slot, name, count) and the bottom of the toggle button; `bottom` is the button's
 * bottom (loops stay above it, clear of the panel below).
 */
function measureLabelBand(knot: HTMLElement, knotRect: Rect): { runY: number; bottom: number } {
  const button = knot.closest('button');
  if (!button) {
    const runY = bottomOf(knotRect) + 0.2 * knotRect.h;
    return { runY, bottom: runY + 0.2 * knotRect.h };
  }
  let contentBottom = bottomOf(knotRect);
  for (const child of Array.from(button.children)) {
    const r = child.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) contentBottom = Math.max(contentBottom, r.bottom + window.scrollY);
  }
  const buttonBottom = bottomOf(rectOf(button));
  if (buttonBottom > contentBottom) return { runY: (contentBottom + buttonBottom) / 2, bottom: buttonBottom };
  return { runY: contentBottom + 4, bottom: contentBottom + 8 };
}

/**
 * Left edge of the label text to the right of the knot (the first rendered sibling after
 * the knot slot), in document space; undefined when there is none.
 */
function measureTextLeft(knot: HTMLElement, knotRect: Rect): number | undefined {
  for (let sib = knot.nextElementSibling; sib; sib = sib.nextElementSibling) {
    const r = sib.getBoundingClientRect();
    if (r.width > 0 && r.height > 0) {
      const left = r.left + window.scrollX;
      return left > knotRect.x + knotRect.w / 2 ? left : undefined;
    }
  }
  return undefined;
}

function measureTiles(el: HTMLElement): TileGeometry[] {
  const out: TileGeometry[] = [];
  const tiles = el.querySelectorAll<HTMLElement>(GROUP_SELECTOR);
  tiles.forEach((tile, i) => {
    const knot = tile.querySelector<HTMLElement>(KNOT_SELECTOR);
    if (!knot) return;
    const k = rectOf(knot);
    if (k.w < 1 || k.h < 1) return;
    const tileRect = rectOf(tile);
    const parsed = Number.parseInt(tile.dataset.index ?? '', 10);
    const band = measureLabelBand(knot, k);
    const textLeft = measureTextLeft(knot, k);
    out.push({
      anchor: {
        x: k.x + k.w / 2,
        y: k.y + k.h / 2,
        size: k.w,
        runY: band.runY,
        maxY: band.bottom,
        // a loosened loop never reaches under the group name / count beside the knot
        maxX: textLeft === undefined ? undefined : textLeft - TEXT_CLEARANCE,
      },
      group: Number.isFinite(parsed) ? parsed : i,
      tile: tileRect,
      bodyBottom: measureBodyBottom(tile, tileRect),
    });
  });
  return out;
}

/**
 * Fill in the routing lanes: rows (same criterion as knotChain: a new row starts when the
 * next anchor is ≥ one knot size lower), the vertical lane left of each row's last tile,
 * the band between rows and the loop ceiling of every tile.
 */
function assignLanes(tiles: TileGeometry[], section: Rect): void {
  let rowStart = 0;
  let prevRowBodyBottom = -Infinity;
  for (let i = 0; i <= tiles.length; i++) {
    const endsRow =
      i === tiles.length ||
      (i > rowStart && tiles[i].anchor.y - tiles[i - 1].anchor.y >= Math.max(tiles[i].anchor.size, 1));
    if (!endsRow) continue;

    // row = tiles[rowStart .. i-1]
    let rowTop = Infinity;
    let rowBodyBottom = -Infinity;
    for (let j = rowStart; j < i; j++) {
      rowTop = Math.min(rowTop, tiles[j].tile.y);
      rowBodyBottom = Math.max(rowBodyBottom, tiles[j].bodyBottom);
    }
    const gapY = Number.isFinite(prevRowBodyBottom) ? (prevRowBodyBottom + rowTop) / 2 : undefined;
    for (let j = rowStart; j < i; j++) {
      tiles[j].anchor.minY = gapY ?? tiles[j].tile.y - FIRST_ROW_HEADROOM;
    }
    if (gapY !== undefined) tiles[rowStart].anchor.gapY = gapY;

    const last = tiles[i - 1];
    if (i - 1 > rowStart) {
      // column gap left of the row's last tile
      const left = tiles[i - 2].tile;
      last.anchor.laneX = (left.x + left.w + last.tile.x) / 2;
    } else {
      // single column: the page gutter
      last.anchor.laneX = (section.x + last.tile.x) / 2;
    }

    prevRowBodyBottom = rowBodyBottom;
    rowStart = i;
  }
}

export const skillsStation: StationFactory = (el, api) => {
  const engine = api.engine;
  const reduced = engine.reducedMotion;

  /** Per skill-group state, keyed by `data-index` (survives rebuilds). */
  const states = new Map<number, KnotState>();
  const tie = { p: reduced ? 1 : 0 };
  let tieTween: gsap.core.Tween | null = null;
  let trigger: ScrollTrigger | null = null;

  let anchors: KnotAnchor[] = [];
  let groups: number[] = [];
  let opts: KnotChainOptions = {};
  let loose = new Float32Array(0);
  /** Weighted length each knot counts for when resampling (see resampleKnotChain). */
  let knotBudget = 0;
  let scratch = new Float64Array(0);
  let target: Path | null = null;
  /** Section rect, for the fallback before/without knots. */
  let sectionRect: Rect | null = null;
  let dirty = true;
  let disposed = false;

  const markDirty = () => {
    if (disposed) return;
    dirty = true;
    engine.wake();
  };

  const stateOf = (group: number, open = false): KnotState => {
    let s = states.get(group);
    if (!s) {
      s = { l: open ? 1 : 0, open, tween: null };
      states.set(group, s);
    }
    return s;
  };

  const setOpen = (group: number, open: boolean) => {
    const s = stateOf(group);
    const goal = open ? 1 : 0;
    if (s.open === open && (s.tween !== null || s.l === goal)) return;
    s.open = open;
    s.tween?.kill();
    s.tween = null;
    if (reduced) {
      s.l = goal;
      markDirty();
      return;
    }
    s.tween = gsap.to(s, {
      l: goal,
      duration: open ? OPEN_SECONDS : CLOSE_SECONDS,
      ease: open ? OPEN_EASE : CLOSE_EASE,
      overwrite: false,
      onUpdate: markDirty,
      onComplete: () => {
        s.tween = null;
        s.l = goal;
        markDirty();
      },
    });
  };

  const offKnot = on('skills:knot', ({ index, open }) => {
    if (Number.isFinite(index)) setOpen(index, open);
  });

  const tieIn = () => {
    if (disposed || tie.p >= 1 || tieTween) return;
    tieTween = gsap.to(tie, {
      p: 1,
      duration: TIE_SECONDS,
      ease: 'none',
      onUpdate: markDirty,
      onComplete: () => {
        tieTween = null;
        markDirty();
      },
    });
  };

  if (!reduced) {
    // Already scrolled past the tie line (reload mid-page, deep link): start tied.
    const tieLine = rectOf(el).y - 0.65 * window.innerHeight;
    if (window.scrollY >= tieLine) {
      tie.p = 1;
    } else {
      trigger = ScrollTrigger.create({
        trigger: el,
        start: TIE_START,
        once: true,
        onEnter: tieIn,
      });
    }
  }

  /** Effective looseness of every anchor (user state + tie-in) into `loose`. */
  const writeLooseness = () => {
    const count = anchors.length;
    const span = 1 + TIE_STAGGER * Math.max(0, count - 1);
    for (let j = 0; j < count; j++) {
      const s = states.get(groups[j]);
      const l = s ? s.l : 0;
      if (tie.p >= 1) {
        loose[j] = l;
        continue;
      }
      // knot j cinches during its own slice of the tie-in
      const local = clamp(tie.p * span - j * TIE_STAGGER, 0, 1);
      const tied = easeOutCubic(local);
      const open = Math.max(l, 1);
      loose[j] = l + (open - l) * (1 - tied);
    }
  };

  const recompute = (n: number) => {
    if (!target) return;
    writeLooseness();
    const layout = knotChainLayout(anchors, loose, opts);
    if (scratch.length < layout.path.length >> 1) scratch = new Float64Array(layout.path.length);
    resampleKnotChain(layout, n, target, { knotBudget, curveGain: CURVE_GAIN }, scratch);
    dirty = false;
  };

  /** Before the first build / without knots: a soft line across the top of the section. */
  const writeFallback = (out: Path, vw: number, sy: number, vh: number) => {
    const count = out.length >> 1;
    const last = Math.max(1, count - 1);
    const r = sectionRect;
    const x0 = r ? r.x : 0;
    const x1 = r ? r.x + r.w : vw;
    const y = r ? r.y + Math.min(64, r.h * 0.1) : sy + vh * 0.5;
    for (let i = 0; i < count; i++) {
      const t = i / last;
      out[i * 2] = x0 + (x1 - x0) * t;
      out[i * 2 + 1] = y + 10 * 4 * t * (1 - t);
    }
  };

  return {
    id: 'skills',

    build(n) {
      const section = rectOf(el);
      sectionRect = section;
      const tiles = measureTiles(el);
      if (tiles.length === 0) {
        anchors = [];
        groups = [];
        loose = new Float32Array(0);
        target = null;
        engine.wake();
        return;
      }

      const size = Math.max(2, n) * 2;
      if (!target || target.length !== size) target = new Float32Array(size);
      assignLanes(tiles, section);
      anchors = tiles.map((t) => t.anchor);
      groups = tiles.map((t) => t.group);
      if (loose.length !== anchors.length) loose = new Float32Array(anchors.length);

      // Initial state of groups not seen yet comes from the DOM (e.g. pinned before mount).
      const groupEls = el.querySelectorAll<HTMLElement>(GROUP_SELECTOR);
      groupEls.forEach((g, i) => {
        const parsed = Number.parseInt(g.dataset.index ?? '', 10);
        const group = Number.isFinite(parsed) ? parsed : i;
        if (!states.has(group)) stateOf(group, g.dataset.open === 'true');
      });

      const gutter = Math.max(0, tiles[0].tile.x - section.x);
      const keep = clamp(gutter * GUTTER_KEEP, GUTTER_KEEP_MIN, GUTTER_KEEP_MAX);
      const first = anchors[0];
      const last = anchors[anchors.length - 1];
      opts = {
        entry: { x: section.x, y: first.runY ?? first.y },
        exit: { x: section.x + section.w, y: last.runY ?? last.y },
        minX: section.x + keep,
        maxX: section.x + section.w - keep,
      };

      // Knot point budget, measured on the tight chain: `share` of the points go to the
      // knots (never fewer than plain arc-length sampling would give them).
      const count = anchors.length;
      const tight = knotChainLengths(knotChainLayout(anchors, new Float32Array(count), opts), CURVE_GAIN);
      const share = Math.min(KNOT_SHARE_MAX, (count * POINTS_PER_KNOT) / Math.max(2, n));
      const tightKnot = tight.knots / count;
      knotBudget =
        tight.routes > 0 ? Math.max(tightKnot, (share * tight.routes) / ((1 - share) * count)) : tightKnot;

      recompute(n);
      engine.wake();
    },

    shape(ctx, out) {
      if (!target || target.length !== out.length) {
        writeFallback(out, ctx.vw, ctx.scrollY, ctx.vh);
        return;
      }
      if (dirty) recompute(out.length >> 1);
      out.set(target);
    },

    physics: { stiffness: 0.15, damping: 0.85 },

    dispose() {
      disposed = true;
      offKnot();
      trigger?.kill();
      trigger = null;
      tieTween?.kill();
      tieTween = null;
      for (const s of states.values()) {
        s.tween?.kill();
        s.tween = null;
      }
      states.clear();
      target = null;
    },
  };
};
