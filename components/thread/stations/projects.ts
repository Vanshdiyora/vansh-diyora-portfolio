import { gsap, ScrollTrigger } from '@/lib/gsap';
import { on } from '@/lib/events';
import { hangingRail } from '@/lib/thread/shapes';
import { clamp, rectOf, resample } from '@/lib/thread/geometry';
import type { Path, StationFactory, Vec } from '@/lib/thread/types';

/**
 * PROJECTS — the thread becomes the rail the project cards hang from.
 *
 * Geometry: `hangingRail` through the centre of every rendered `[data-thread="pivot"]`
 * (filtered-out cards are not in the DOM; `display: none` pivots are skipped), from the
 * left edge of `[data-thread="rail"]` to its right edge (±24px). When every card sits in
 * one column (mobile stack) the rail runs vertically down the side gutter instead.
 * The director rebuilds every station on `layout:change` (emitted by the gallery after a
 * filter change), on resize and on font load; `build()` re-reads the pivots and cards.
 *
 * Swing: each `article[data-project-card]` is a damped pendulum (deg) on `rotation`, driven
 * by the section ScrollTrigger's scroll velocity, ticked on `gsap.ticker` and written with
 * `gsap.quickSetter`. When scrolling stops the drive returns to 0 and the cards settle with a
 * decaying oscillation; once every card is at rest the ticker callback is removed again.
 * The transform origin of each card is set to its pivot's centre, so rotation never moves
 * the pivot — the thread (whose shape is static here) stays attached without waking the
 * engine every frame. Hover transforms live on `[data-card-body]`, never on the article.
 *
 * FLIP safety: the card → modal FLIP measures the article's rect on click. The card under
 * the pointer is held at 0° from pointerdown to pointerup, any card is zeroed in the
 * capture phase of a click (keyboard Enter included, before the card's own onClick runs),
 * and every card is frozen at 0° while a project modal is open (`project:open` →
 * `project:close`), so the collapse-back measurement is unrotated as well.
 *
 * Reduced motion: no ScrollTrigger, ticker or listeners — the cards never rotate.
 */

const RAIL_SELECTOR = '[data-thread="rail"]';
const CARD_SELECTOR = 'article[data-project-card]';
const PIVOT_SELECTOR = '[data-thread="pivot"]';

/** Rail endpoints sit this far outside the rail container (px). */
const EDGE = 24;
/** Pivots whose x differ by less than this share one column (px). */
const COLUMN_TOLERANCE = 24;
/** A lone card at least this fraction of the rail's width means a single-column stack. */
const SINGLE_COLUMN_FRACTION = 0.7;
/** Parabolic sag of the rail between pivots (px per ~280px of span). */
const SAG = 18;

/** Heavier, calmer rope than the default. */
const PHYSICS = { stiffness: 0.1, damping: 0.88 } as const;

/** Scroll velocity (px/s) per degree of swing drive. */
const VELOCITY_PER_DEG = 180;
/** Maximum drive in a grid (deg). */
const MAX_DEG = 7;
/** Maximum drive when stacked full-width on mobile (corners would clip at the viewport). */
const MAX_DEG_STACKED = 3.5;
/** No ScrollTrigger update for this long → scrolling has stopped (ms). */
const SCROLL_IDLE_MS = 110;
/** Low-pass rate of the drive toward the raw velocity target (1/s). */
const DRIVE_RATE = 14;
/** Largest simulated step after a long frame (s) and the integration sub-step (s). */
const MAX_FRAME_DT = 1 / 20;
const SUB_STEP = 1 / 120;
/** Natural frequency (Hz) and damping ratio of the pendulum spring while scrolling… */
const BASE_FREQUENCY = 1.05;
const DAMPING_RATIO = 0.2;
/**
 * …and once scrolling has stopped: still a visible decaying swing (one or two
 * overshoots), but at rest within ~1–1.5 s instead of 3–6 s, so a resting
 * Projects section never shows crooked cards.
 */
const SETTLE_DAMPING_RATIO = 0.45;
/** Below these the cards count as at rest (deg, deg/s, deg). A 0.1° snap is < 1px at the card foot. */
const REST_ANGLE = 0.1;
const REST_SPEED = 0.5;
const REST_DRIVE = 0.01;
/** Skip DOM writes smaller than this (deg). */
const WRITE_EPSILON = 0.004;

interface Swing {
  el: HTMLElement;
  set: (value: number) => void;
  /** Angle (deg) and angular velocity (deg/s). */
  theta: number;
  omega: number;
  /** Spring stiffness k = ω0² and damping c = 2ζω0 (per-card variation), scrolling / settling. */
  k: number;
  c: number;
  cSettle: number;
  /** Per-card response to the shared drive. */
  gain: number;
  /** Pointer is down on this card: held at 0°. */
  held: boolean;
  /** Last angle written to the DOM (deg). */
  written: number;
  /** Last transform-origin written ('' = never). */
  origin: string;
}

function makeSwing(el: HTMLElement, index: number): Swing {
  // Deterministic, slight per-card variation so a row does not move as one rigid plank,
  // but small enough that neighbours stay roughly in phase (no collisions in the grid).
  const frequency = BASE_FREQUENCY * (1 + 0.08 * Math.sin(index * 2.399 + 0.7));
  const w0 = 2 * Math.PI * frequency;
  return {
    el,
    set: gsap.quickSetter(el, 'rotation', 'deg') as (value: number) => void,
    theta: 0,
    omega: 0,
    k: w0 * w0,
    c: 2 * DAMPING_RATIO * w0,
    cSettle: 2 * SETTLE_DAMPING_RATIO * w0,
    gain: 1 + 0.1 * Math.sin(index * 1.618 + 0.3),
    held: false,
    written: 0,
    origin: '',
  };
}

function isRendered(r: DOMRect): boolean {
  return r.width > 0 || r.height > 0;
}

export const projectsStation: StationFactory = (el, api) => {
  const engine = api.engine;
  const reduced = engine.reducedMotion;

  /* ------------------------------ geometry ------------------------------ */

  let raw: Path | null = null;
  let buf: Path = new Float32Array(0);

  /* -------------------------------- swing ------------------------------- */

  const swings = new Map<HTMLElement, Swing>();
  let list: Swing[] = [];
  let maxDeg = MAX_DEG;
  let drive = 0;
  let velocity = 0;
  let lastScrollAt = -Infinity;
  let running = false;
  let frozen = false;
  let disposed = false;

  const writeAngle = (s: Swing, angle: number): void => {
    s.written = angle;
    s.set(angle);
  };

  /** Put a card at rest at exactly 0°. */
  const zero = (s: Swing): void => {
    s.theta = 0;
    s.omega = 0;
    if (s.written !== 0) writeAngle(s, 0);
  };

  const setWillChange = (enabled: boolean): void => {
    for (let i = 0; i < list.length; i++) list[i].el.style.willChange = enabled ? 'transform' : '';
  };

  const stop = (): void => {
    if (!running) return;
    running = false;
    gsap.ticker.remove(tick);
    setWillChange(false);
  };

  const start = (): void => {
    if (running || disposed || reduced || frozen || list.length === 0) return;
    running = true;
    setWillChange(true);
    gsap.ticker.add(tick);
  };

  /** Everything to 0° immediately (leaving the section, modal open, dispose). */
  const settleNow = (): void => {
    drive = 0;
    velocity = 0;
    for (let i = 0; i < list.length; i++) zero(list[i]);
    stop();
  };

  function tick(_time: number, deltaMs: number): void {
    if (disposed || frozen) {
      settleNow();
      return;
    }
    const dt = Math.min(Math.max(deltaMs, 0) / 1000, MAX_FRAME_DT);
    if (dt <= 0) return;

    const scrolling = performance.now() - lastScrollAt < SCROLL_IDLE_MS;
    const target = scrolling ? clamp(-velocity / VELOCITY_PER_DEG, -maxDeg, maxDeg) : 0;
    drive += (target - drive) * (1 - Math.exp(-dt * DRIVE_RATE));
    if (!scrolling && Math.abs(drive) < REST_DRIVE) drive = 0;

    let busy = drive !== 0;
    const steps = Math.max(1, Math.ceil(dt / SUB_STEP));
    const h = dt / steps;
    for (let i = 0; i < list.length; i++) {
      const s = list[i];
      if (s.held) {
        zero(s);
        continue;
      }
      const goal = drive * s.gain;
      const c = scrolling ? s.c : s.cSettle;
      let theta = s.theta;
      let omega = s.omega;
      for (let j = 0; j < steps; j++) {
        // semi-implicit Euler: stable for this stiff-ish, lightly damped spring
        omega += (s.k * (goal - theta) - c * omega) * h;
        theta += omega * h;
      }
      if (drive === 0 && Math.abs(theta) < REST_ANGLE && Math.abs(omega) < REST_SPEED) {
        theta = 0;
        omega = 0;
      } else {
        busy = true;
      }
      s.theta = theta;
      s.omega = omega;
      if (theta === 0 ? s.written !== 0 : Math.abs(theta - s.written) > WRITE_EPSILON) writeAngle(s, theta);
    }
    // All cards at rest and no drive: stop ticking until the next scroll update.
    if (!busy) stop();
  }

  /* ----------------------------- listeners ------------------------------ */

  const cleanups: Array<() => void> = [];
  let trigger: ScrollTrigger | null = null;

  if (!reduced) {
    trigger = ScrollTrigger.create({
      trigger: el,
      start: 'top bottom',
      end: 'bottom top',
      onUpdate: (self) => {
        if (frozen || disposed) return;
        velocity = self.getVelocity();
        lastScrollAt = performance.now();
        start();
      },
      onToggle: (self) => {
        // Off screen: nothing to see, stop simulating.
        if (!self.isActive) settleNow();
      },
    });

    const cardOf = (target: EventTarget | null): Swing | undefined => {
      if (!(target instanceof Element)) return undefined;
      const card = target.closest<HTMLElement>(CARD_SELECTOR);
      return card ? swings.get(card) : undefined;
    };

    // Capture phase on the section: runs before the card's React onClick (delegated at
    // the root, bubble phase), so rememberCardRect() measures an unrotated card.
    const onPointerDown = (event: PointerEvent): void => {
      const s = cardOf(event.target);
      if (!s) return;
      s.held = true;
      zero(s);
    };
    const onPointerUp = (): void => {
      for (let i = 0; i < list.length; i++) list[i].held = false;
    };
    const onClick = (event: MouseEvent): void => {
      const s = cardOf(event.target);
      if (s) zero(s);
    };
    el.addEventListener('pointerdown', onPointerDown, { capture: true, passive: true });
    el.addEventListener('click', onClick, { capture: true });
    window.addEventListener('pointerup', onPointerUp, { passive: true });
    window.addEventListener('pointercancel', onPointerUp, { passive: true });
    cleanups.push(() => {
      el.removeEventListener('pointerdown', onPointerDown, { capture: true });
      el.removeEventListener('click', onClick, { capture: true });
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    });

    // The modal FLIPs from / back into the card: keep every card at 0° while it is open.
    cleanups.push(
      on('project:open', () => {
        frozen = true;
        settleNow();
      }),
    );
    cleanups.push(
      on('project:close', () => {
        frozen = false;
      }),
    );
  }

  /* -------------------------------- build ------------------------------- */

  const build = (n: number): void => {
    const rail = el.querySelector<HTMLElement>(RAIL_SELECTOR);
    const cards = Array.from(el.querySelectorAll<HTMLElement>(CARD_SELECTOR));
    const nextList: Swing[] = [];
    const pivots: Vec[] = [];
    let widest = 0;

    cards.forEach((card, index) => {
      const pivot = card.querySelector<HTMLElement>(PIVOT_SELECTOR);
      let s = swings.get(card);
      if (!reduced && !s) {
        s = makeSwing(card, index);
        swings.set(card, s);
      }
      // Measure unrotated (pivot and card box), then restore the current swing angle.
      const angle = s ? s.written : 0;
      if (s && angle !== 0) s.set(0);
      const cardRect = card.getBoundingClientRect();
      const pivotRect = pivot?.getBoundingClientRect();
      if (s && angle !== 0) s.set(angle);
      if (!isRendered(cardRect)) return;

      widest = Math.max(widest, cardRect.width);
      if (pivotRect && isRendered(pivotRect)) {
        const cx = pivotRect.left + pivotRect.width / 2;
        const cy = pivotRect.top + pivotRect.height / 2;
        pivots.push({ x: cx + window.scrollX, y: cy + window.scrollY });
        if (s) {
          // Rotate about the pivot's centre so the hang point (and the thread) never moves.
          const ox = cx - cardRect.left;
          const oy = cy - cardRect.top;
          const origin =
            Math.abs(ox - cardRect.width / 2) < 0.5
              ? `50% ${oy.toFixed(2)}px`
              : `${ox.toFixed(2)}px ${oy.toFixed(2)}px`;
          if (origin !== s.origin) {
            s.origin = origin;
            gsap.set(card, { transformOrigin: origin });
          }
        }
      }
      if (s) nextList.push(s);
    });

    // Forget cards that left the DOM (filtering re-creates them).
    for (const [card, s] of swings) {
      if (!card.isConnected) {
        swings.delete(card);
        s.el.style.willChange = '';
      }
    }
    list = nextList;
    if (running) setWillChange(true);

    /* ---- rail geometry ---- */
    const railRect = rectOf(rail ?? el);
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of pivots) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const stacked =
      pivots.length > 0 &&
      maxX - minX < COLUMN_TOLERANCE &&
      (pivots.length > 1 || widest >= railRect.w * SINGLE_COLUMN_FRACTION);
    maxDeg = stacked ? MAX_DEG_STACKED : MAX_DEG;

    let path: Path;
    if (stacked) {
      // Side gutter between the rail container and the page edge (page padding).
      const gutter = railRect.x - Math.min(EDGE, Math.max(0, railRect.x - window.scrollX) * 0.5);
      path = hangingRail(pivots, {
        from: { x: gutter, y: railRect.y - EDGE },
        to: { x: gutter, y: railRect.y + railRect.h + EDGE },
        sag: SAG,
        orientation: 'vertical',
      });
    } else {
      const firstY = pivots.length ? minY : railRect.y + EDGE;
      const lastY = pivots.length ? maxY : firstY;
      path = hangingRail(pivots, {
        from: { x: railRect.x - EDGE, y: firstY },
        to: { x: railRect.x + railRect.w + EDGE, y: lastY },
        sag: SAG,
        orientation: 'horizontal',
      });
    }

    raw = path;
    if (buf.length !== n * 2) buf = new Float32Array(n * 2);
    resample(path, n, buf);
    // Arc-length resampling can land up to half a sample spacing beside a pivot: pin the
    // nearest sample of each pivot onto it so the thread really passes through every hole.
    for (const p of pivots) {
      let best = -1;
      let bestD = Infinity;
      for (let i = 0; i < buf.length; i += 2) {
        const d = (buf[i] - p.x) ** 2 + (buf[i + 1] - p.y) ** 2;
        if (d < bestD) {
          bestD = d;
          best = i;
        }
      }
      if (best > 0 && best < buf.length - 2) {
        buf[best] = p.x;
        buf[best + 1] = p.y;
      }
    }

    // Section height may have changed (filtering): re-measure the velocity trigger.
    trigger?.refresh();
  };

  return {
    id: 'projects',
    physics: PHYSICS,
    build,
    shape: (_ctx, out) => {
      if (buf.length === out.length) {
        out.set(buf);
      } else if (raw) {
        // Point count differs from the last build (should not happen): resample directly.
        resample(raw, out.length >> 1, out);
      }
    },
    dispose: () => {
      if (disposed) return;
      disposed = true;
      stop();
      trigger?.kill();
      trigger = null;
      for (const cleanup of cleanups.splice(0)) cleanup();
      for (const s of swings.values()) {
        s.held = false;
        if (s.el.isConnected) zero(s);
        s.el.style.willChange = '';
      }
      swings.clear();
      list = [];
    },
  };
};
