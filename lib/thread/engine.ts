import { DEFAULT_NO_GRAB_SELECTOR, ThreadInput, type InputHost } from './engine/input';
import { PerfMonitor, type QualityLevel } from './engine/perf';
import { DEFAULT_PHYSICS, MAX_FRAME_DT, MAX_SUBSTEPS, SUBSTEP, ThreadPhysics } from './engine/physics';
import { ThreadRenderer } from './engine/render';
import { reportOnce } from './engine/report';
import { TargetDriver } from './engine/targets';
import { Vibration } from './engine/vibration';
import type {
  DrawRangeOptions,
  EngineEvent,
  FrameContext,
  MorphOptions,
  PhysicsParams,
  ShapeFn,
  ThreadColors,
  ThreadEngineAPI,
  ThreadEngineOptions,
} from './types';

export { DEFAULT_NO_GRAB_SELECTOR, DEFAULT_PHYSICS };
export type { QualityLevel };

/** Consecutive calm frames before the engine sleeps. */
const SETTLE_FRAMES = 30;
/** Calm = every point moves less than this per substep (px)… */
const SETTLE_SPEED = 0.02;
/** …and sits within this distance of its target (px). */
const SETTLE_DEVIATION = 0.25;
/** Targets moving more than this per frame (px) — a time-dependent shape — keep the engine awake. */
const TARGET_MOTION_EPS = 0.01;
/** Repel radius at a 1440 px wide viewport; scales with the viewport (×0.7…×1.2). */
const BASE_REPEL_RADIUS = 90;
/** Ignore frame timings for this long after start() — hydration and font loading are noisy. */
const STARTUP_GRACE_MS = 1500;
const MIN_POINTS = 8;
const MAX_POINTS = 2000;
/** Float tolerance for the substep accumulator (keeps a steady 2 substeps per 60 Hz frame). */
const ACC_EPSILON = 1e-6;
/** Initial display-interval estimate (ms); refined from real frames, used for the first frame after a wake. */
const DEFAULT_FRAME_MS = 1000 / 60;
/** Frame intervals inside this range (ms) update the display-interval estimate. */
const FRAME_MS_MIN = 4;
const FRAME_MS_MAX = 50;
/**
 * Scrolling layer: the overscan band leads into the scroll direction by this much scroll
 * (ms of the current scroll speed, up to the whole band). Between main-thread frames the
 * compositor keeps scrolling the canvas; on a fast fling a centred band could run out, and
 * the canvas edge would show for a frame.
 */
const BAND_LEAD_MS = 50;
/** Per-frame decay of the lead once the scroll slows (fast attack, gentle release). */
const BAND_LEAD_RELEASE = 0.15;
/**
 * Layer mode: an unchanged thread is not redrawn while the canvas sits within this
 * fraction of the band from its ideal place (the pixels would be identical; the canvas
 * scrolls with the page on its own).
 */
const PLACE_SLACK = 0.125;
/** Points that moved less than this (CSS px) since the last drawn frame count as unchanged. */
const REDRAW_EPS = 0.01;

const EVENTS: readonly EngineEvent[] = ['frame', 'settle', 'wake', 'quality'];

/**
 * Point count chosen from the viewport width: < 1280 px → 320, else 480.
 * Pass a width to compute it without touching `window` (e.g. on the server).
 *
 * The drawn curve is a quadratic spline guided by these points, so the count sets how round
 * the tight shapes read: with 200 points a phone's skills knot chain (~5000 px) got about
 * 17 points per knot and drew visibly lumpy lobes. 320 / 480 keep the knots, the hero name
 * and mid-morph blends smooth for well under 0.2 ms of extra physics per frame.
 */
export function defaultPointCount(viewportWidth?: number): number {
  const w = viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  return w < 1280 ? 320 : 480;
}

const qualityReaders = new WeakMap<ThreadEngineAPI, () => QualityLevel>();

/**
 * Current adaptive quality level of an engine created by createThreadEngine
 * (0 = full, 1 = reduced, 2 = minimal), or null for any other object.
 * Handy inside an `engine.on('quality', …)` listener.
 */
export function getThreadQuality(engine: ThreadEngineAPI): QualityLevel | null {
  const read = qualityReaders.get(engine);
  return read ? read() : null;
}

function resolvePointCount(requested: number | undefined): number {
  if (requested !== undefined && Number.isFinite(requested)) {
    return Math.min(MAX_POINTS, Math.max(MIN_POINTS, Math.round(requested)));
  }
  return defaultPointCount();
}

const clampUnit = (v: number, fallback: number): number =>
  v === v ? (v < 0 ? 0 : v > 1 ? 1 : v) : fallback;

/**
 * Create the Living Thread engine on `options.canvas` (CSS `pointer-events: none`; either
 * `position: fixed; inset: 0`, or inside `options.layer` — see ThreadEngineOptions).
 * Browser only — it reads `window` when constructed. Nothing runs until `start()`.
 *
 * Behaviour summary:
 *  - Document-space verlet physics (fixed 1/120 s substeps) pulls `n` points toward the
 *    active ShapeFn's targets; neighbour constraints use the target's own segment lengths.
 *  - Rendering: one Canvas 2D, glow + core passes, DPR ≤ 2 scaled down by the adaptive
 *    quality level. A fixed canvas is translated by −scroll each frame; with
 *    `options.layer` the canvas scrolls with the page and is moved (transform) to cover
 *    the viewport whenever it is drawn, so it never trails compositor scrolling; its
 *    overscan band leads into the scroll direction, and an unchanged thread is only
 *    redrawn when the canvas has to move.
 *  - Interaction (window listeners): the mouse repels the thread; pressing on it grabs
 *    and plucks it; a finger flicks it while the page scrolls. Never blocks scrolling.
 *  - Sleeps once settled (emits 'settle'); scroll, resize, pointer/touch movement and
 *    every setter wake it (emits 'wake'). While awake the active ShapeFn is evaluated
 *    every frame, so a time-dependent shape keeps it awake. A ShapeFn that depends on
 *    external state which changes while the engine sleeps needs an explicit `wake()`.
 *  - Pauses while the tab is hidden; FrameContext.time stops with it.
 *  - Reduced motion: no physics (positions = targets), no morphs, no vibration, no
 *    interaction; frames are rendered on demand only.
 */
export function createThreadEngine(options: ThreadEngineOptions): ThreadEngineAPI {
  if (typeof window === 'undefined' || typeof document === 'undefined') {
    throw new Error('createThreadEngine() can only run in the browser.');
  }

  const n = resolvePointCount(options.pointCount);
  const reducedMotion = options.reducedMotion === true;
  const canvas = options.canvas;
  /** Scrolling layer (see ThreadEngineOptions.layer); null = fixed canvas. */
  const layer = options.layer instanceof HTMLElement ? options.layer : null;

  const physics = new ThreadPhysics(n);
  const targets = new TargetDriver(n, reducedMotion);
  const renderer = new ThreadRenderer(canvas, n, options.colors);
  const vibration = new Vibration(n);
  const perf = new PerfMonitor();
  /** What is drawn: interpolated physics state + vibration overlay (document space). */
  const rendered = new Float32Array(n * 2);
  /** Layer mode: the positions last drawn (see drawIsCurrent). */
  const drawnPos = new Float32Array(n * 2);

  const frameCtx: FrameContext = {
    vw: window.innerWidth,
    vh: window.innerHeight,
    scrollX: window.scrollX,
    scrollY: window.scrollY,
    time: 0,
    n,
    reducedMotion,
  };

  let listeners: Record<EngineEvent, Array<(ctx: FrameContext) => void>> = {
    frame: [],
    settle: [],
    wake: [],
    quality: [],
  };

  let started = false;
  let destroyed = false;
  let hidden = document.visibilityState === 'hidden';
  let asleep = true;
  let raf = 0;
  let lastNow = 0;
  let frameMs = DEFAULT_FRAME_MS;
  let clockReset = true;
  let acc = 0;
  let settleFrames = 0;
  let sizeDirty = true;
  let initialized = false;
  let interactive = true;
  let repelRadius = BASE_REPEL_RADIUS;
  let drawStart = 0;
  let drawEnd = 1;
  let drawHead = false;
  let resizeObserver: ResizeObserver | null = null;
  // Scrolling-layer state: viewport height, document height, canvas origin (document px).
  let viewportH = window.innerHeight;
  let docH = -1;
  let originY = Number.NaN;
  // Band lead (document px, + = below the viewport) and the scroll it is measured from.
  let bandLead = 0;
  let leadScrollY = Number.NaN;
  // What the last drawn layer-mode frame showed (see drawIsCurrent).
  let drawnValid = false;
  let drawnRevision = -1;
  let drawnStart = 0;
  let drawnEnd = 1;
  let drawnHead = false;
  let drawnBreak = -1;

  // Engine clock: seconds since start, frozen while stopped or hidden.
  const epoch = performance.now();
  let pausedAt = epoch;
  let pausedTotal = 0;
  const clockTime = (now: number): number => ((pausedAt >= 0 ? pausedAt : now) - epoch - pausedTotal) / 1000;
  const updateClock = (): void => {
    const running = started && !hidden && !destroyed;
    if (running && pausedAt >= 0) {
      pausedTotal += performance.now() - pausedAt;
      pausedAt = -1;
    } else if (!running && pausedAt < 0) {
      pausedAt = performance.now();
    }
  };

  const host: InputHost = {
    rendered,
    isReady: () => initialized && !destroyed,
    visibleStart: () => Math.max(0, Math.floor(renderer.visStart)),
    visibleEnd: () => Math.min(n - 1, Math.ceil(renderer.visEnd)),
    nearThread: (x, y, margin) =>
      renderer.hasBounds &&
      x >= renderer.minX - margin &&
      x <= renderer.maxX + margin &&
      y >= renderer.minY - margin &&
      y <= renderer.maxY + margin,
    repelRadius: () => repelRadius,
    wake,
  };
  const input = new ThreadInput(physics, host, options.noGrabSelector);

  function emit(event: EngineEvent): void {
    const list = listeners[event];
    for (let i = 0; i < list.length; i++) {
      const cb = list[i];
      try {
        cb(frameCtx);
      } catch (error) {
        reportOnce(cb, error);
      }
    }
  }

  function refreshContext(now: number): void {
    frameCtx.vw = renderer.cssW || window.innerWidth;
    frameCtx.vh = layer ? viewportH : renderer.cssH || window.innerHeight;
    frameCtx.scrollX = window.scrollX;
    frameCtx.scrollY = window.scrollY;
    // Never runs backwards (setters and 'wake' stamp performance.now(); frames use the vsync time).
    const time = clockTime(now);
    if (time > frameCtx.time) frameCtx.time = time;
  }

  function syncInteraction(): void {
    input.setEnabled(started && !destroyed && interactive && !reducedMotion);
  }

  function requestFrame(): void {
    if (raf === 0 && started && !hidden && !destroyed) raf = requestAnimationFrame(tick);
  }

  function wake(): void {
    if (destroyed) return;
    settleFrames = 0;
    if (!started || hidden) return;
    if (asleep) {
      asleep = false;
      clockReset = true;
      perf.skipFrames(2);
      refreshContext(performance.now());
      emit('wake');
    }
    requestFrame();
  }

  function sleep(): void {
    asleep = true;
    settleFrames = 0;
    bandLead = 0;
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    emit('settle');
  }

  /** Layer mode, on resize only: viewport + document height; the layer spans the document. */
  function measureLayer(): void {
    if (!layer) return;
    const root = document.documentElement;
    viewportH = root.clientHeight || window.innerHeight;
    // The root's own box: unlike scrollHeight it never includes the layer itself.
    const h = Math.max(Math.ceil(root.offsetHeight), viewportH);
    if (h !== docH) {
      docH = h;
      layer.style.height = `${h}px`;
    }
  }

  /**
   * Layer mode, once per frame: lead the overscan band into the scroll direction by
   * BAND_LEAD_MS of the current scroll speed (at most the whole band). The lead follows a
   * faster scroll or a reversal at once and eases back as the scroll slows, so one frame
   * without new scroll input mid-fling does not re-centre the band. Moving the band is
   * invisible: the canvas is redrawn for its new place in the same frame.
   */
  function updateBandLead(scrollY: number, dtMs: number, resumed: boolean): void {
    const half = (renderer.cssH - viewportH) * 0.5;
    let goal = 0;
    if (!resumed && half > 0 && dtMs > 0 && leadScrollY === leadScrollY) {
      goal = ((scrollY - leadScrollY) / dtMs) * BAND_LEAD_MS;
      if (goal > half) goal = half;
      else if (goal < -half) goal = -half;
    }
    leadScrollY = scrollY;
    if (goal * bandLead < 0 || Math.abs(goal) >= Math.abs(bandLead)) bandLead = goal;
    else bandLead += (goal - bandLead) * BAND_LEAD_RELEASE;
  }

  /**
   * Layer mode: where the canvas should sit (document top): over the viewport with the
   * overscan band split around it by the lead, kept inside the document.
   */
  function canvasSpot(scrollY: number): number {
    const band = renderer.cssH - viewportH;
    let y = band > 0 ? scrollY - band * 0.5 + bandLead : scrollY;
    const maxY = docH - renderer.cssH;
    if (y > maxY) y = maxY;
    if (y < 0) y = 0;
    return y;
  }

  /**
   * Layer mode: move the canvas to `spot` (snapped to device pixels) and return its
   * document top. Written in the same frame as the drawing, so position and pixels always
   * commit together.
   */
  function placeCanvas(spot: number): number {
    const s = renderer.pixelScale || 1;
    const y = Math.round(spot * s) / s;
    if (y !== originY) {
      originY = y;
      canvas.style.transform = `translate3d(0, ${y}px, 0)`;
    }
    return y;
  }

  /**
   * Layer mode: true when drawing this frame would repaint the same pixels at (about) the
   * same place — same points (within REDRAW_EPS), draw range, needle, cut and renderer
   * state, and the canvas still within PLACE_SLACK of the band from `spot`. The canvas
   * scrolls with the page on its own, so a resting thread is not re-rasterised on every
   * scrolled frame; it is redrawn once the viewport has drifted that far through the band.
   */
  function drawIsCurrent(spot: number): boolean {
    if (
      !drawnValid ||
      renderer.revision !== drawnRevision ||
      drawStart !== drawnStart ||
      drawEnd !== drawnEnd ||
      drawHead !== drawnHead ||
      physics.breakIndex !== drawnBreak
    ) {
      return false;
    }
    const slack = (renderer.cssH - viewportH) * PLACE_SLACK;
    if (!(Math.abs(spot - originY) <= slack)) return false;
    for (let i = 0; i < rendered.length; i++) {
      const d = rendered[i] - drawnPos[i];
      if (d > REDRAW_EPS || d < -REDRAW_EPS) return false;
    }
    return true;
  }

  /** Layer mode: remember what was just drawn (see drawIsCurrent). */
  function noteDrawn(): void {
    drawnPos.set(rendered);
    drawnValid = true;
    drawnRevision = renderer.revision;
    drawnStart = drawStart;
    drawnEnd = drawEnd;
    drawnHead = drawHead;
    drawnBreak = physics.breakIndex;
  }

  /**
   * A morph starts from the current TARGETS (which the thread is already following), not
   * from the positions: the spring force stays continuous, so a morph that starts — or
   * retargets mid-flight — never jolts the thread's motion.
   */
  function morphOrigin(): Float32Array {
    return physics.target;
  }

  function updateRepelRadius(): void {
    const w = renderer.cssW || window.innerWidth;
    const scale = w / 1440;
    repelRadius = BASE_REPEL_RADIUS * (scale < 0.7 ? 0.7 : scale > 1.2 ? 1.2 : scale);
  }

  function tick(rafTs?: number): void {
    raf = 0;
    if (destroyed || !started || hidden) return;

    // Advance by the frame's vsync timestamp, not performance.now() inside the callback:
    // frames are shown at evenly spaced vsyncs, and main-thread jitter in the callback time
    // would otherwise turn into uneven steps (a long frame followed by a 2 ms one).
    const wall = performance.now();
    let now = rafTs !== undefined && rafTs > 0 && rafTs <= wall + 1 ? rafTs : wall;
    if (now < lastNow) now = lastNow;
    let dtMs = now - lastNow;
    lastNow = now;
    const resumed = clockReset;
    if (clockReset) {
      clockReset = false;
      // First frame after a wake or resume: advance by one display interval.
      // `acc` (the sub-step remainder) is kept: zeroing it would move the interpolated
      // frame back by up to one sub-step, a visible hitch when a tab resumes mid-motion.
      dtMs = frameMs;
    } else if (dtMs > FRAME_MS_MIN && dtMs < FRAME_MS_MAX) {
      frameMs += (dtMs - frameMs) * 0.1;
    }
    if (!(dtMs >= 0)) dtMs = 0;
    const dt = Math.min(dtMs / 1000, MAX_FRAME_DT);

    if (sizeDirty) {
      sizeDirty = false;
      renderer.measure();
      measureLayer();
      updateRepelRadius();
    }
    refreshContext(now);

    if (targets.evaluate(frameCtx, physics.target)) {
      if (!initialized) {
        // Start exactly on the first shape — never fly in from (0, 0).
        physics.snapToTargets();
        initialized = true;
      }
      physics.updateRestLengths();
    } else {
      physics.targetMotion = 0;
    }

    renderer.advance(dt);
    if (initialized) {
      physics.beginFrame();
      if (reducedMotion) {
        physics.snapToTargets();
        rendered.set(physics.pos);
      } else {
        input.sync(frameCtx.scrollX, frameCtx.scrollY);
        physics.iterations = perf.level >= 2 ? 1 : 2;
        acc += dt;
        let steps = 0;
        while (acc >= SUBSTEP - ACC_EPSILON && steps < MAX_SUBSTEPS) {
          physics.step();
          acc -= SUBSTEP;
          steps++;
        }
        if (acc >= SUBSTEP) acc %= SUBSTEP;
        if (steps > 0) {
          physics.measure();
          input.afterStep();
        }
        // Interpolate between the last two substeps so 75/90/144 Hz displays stay smooth.
        let alpha = acc / SUBSTEP;
        alpha = alpha < 0 ? 0 : alpha > 1 ? 1 : alpha;
        const pos = physics.pos;
        const prev = physics.prev;
        for (let i = 0; i < rendered.length; i++) rendered[i] = prev[i] + (pos[i] - prev[i]) * alpha;
        vibration.apply(rendered, pos, frameCtx.time, physics.breakIndex);
      }
      if (!layer) {
        renderer.render(rendered, frameCtx.scrollX, frameCtx.scrollY, drawStart, drawEnd, drawHead, physics.breakIndex);
      } else {
        updateBandLead(frameCtx.scrollY, dtMs, resumed);
        const spot = canvasSpot(frameCtx.scrollY);
        if (!drawIsCurrent(spot)) {
          renderer.render(rendered, 0, placeCanvas(spot), drawStart, drawEnd, drawHead, physics.breakIndex);
          noteDrawn();
        }
      }
    } else {
      renderer.clear();
      drawnValid = false;
    }

    if (!reducedMotion && perf.sample(dtMs, now)) {
      renderer.setQuality(perf.level);
      sizeDirty = true;
      emit('quality');
    }

    emit('frame');
    // A listener may have stopped, destroyed or re-scheduled the engine.
    if (destroyed || !started || hidden) return;

    if (reducedMotion) {
      if (sizeDirty) requestFrame();
      else sleep();
      return;
    }

    const time = frameCtx.time;
    const busy =
      sizeDirty ||
      renderer.fading ||
      physics.targetMotion > TARGET_MOTION_EPS ||
      input.isDragging ||
      input.isTouching ||
      targets.isMorphing(time) ||
      vibration.isActive(time);
    const calm =
      !busy &&
      physics.maxSpeed < SETTLE_SPEED &&
      // Resting against the cursor is a settled state too: moving the pointer wakes us.
      (physics.maxDev < SETTLE_DEVIATION || physics.repelEngaged);

    if (calm) {
      settleFrames++;
      if (settleFrames >= SETTLE_FRAMES) {
        sleep();
        return;
      }
    } else {
      settleFrames = 0;
    }
    requestFrame();
  }

  const onScroll = (): void => wake();
  const onResize = (): void => {
    sizeDirty = true;
    wake();
  };
  const onVisibility = (): void => {
    const nowHidden = document.visibilityState === 'hidden';
    if (nowHidden === hidden) return;
    hidden = nowHidden;
    updateClock();
    if (hidden) {
      // Paused, not asleep: no 'settle' was emitted, so no second 'wake' follows on resume.
      if (raf !== 0) {
        cancelAnimationFrame(raf);
        raf = 0;
      }
      clockReset = true;
    } else {
      perf.skipFrames(3);
      sizeDirty = true;
      wake();
    }
  };

  function start(): void {
    if (destroyed || started) return;
    started = true;
    hidden = document.visibilityState === 'hidden';
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onResize, { passive: true });
    window.visualViewport?.addEventListener('resize', onResize, { passive: true });
    document.addEventListener('visibilitychange', onVisibility);
    if (typeof ResizeObserver !== 'undefined') {
      resizeObserver = new ResizeObserver(onResize);
      resizeObserver.observe(canvas);
      // The layer spans the document: follow its height (content loading, route changes).
      if (layer) resizeObserver.observe(document.documentElement);
    }
    updateClock();
    perf.ignoreUntilTime(performance.now() + STARTUP_GRACE_MS);
    sizeDirty = true;
    syncInteraction();
    wake();
  }

  function stop(): void {
    if (!started) return;
    started = false;
    window.removeEventListener('scroll', onScroll);
    window.removeEventListener('resize', onResize);
    window.visualViewport?.removeEventListener('resize', onResize);
    document.removeEventListener('visibilitychange', onVisibility);
    resizeObserver?.disconnect();
    resizeObserver = null;
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    asleep = true;
    updateClock();
    syncInteraction();
  }

  const api: ThreadEngineAPI = {
    n,
    reducedMotion,

    get positions() {
      return rendered;
    },

    setScene(fn: ShapeFn, opts?: MorphOptions): void {
      if (destroyed || typeof fn !== 'function') return;
      targets.setScene(fn, opts, clockTime(performance.now()), initialized ? morphOrigin() : null);
      wake();
    },

    setOverride(fn: ShapeFn | null, opts?: MorphOptions): void {
      if (destroyed) return;
      targets.setOverride(
        typeof fn === 'function' ? fn : null,
        opts,
        clockTime(performance.now()),
        initialized ? morphOrigin() : null,
      );
      wake();
    },

    setDrawRange(start: number, end: number, opts?: DrawRangeOptions): void {
      if (destroyed) return;
      const a = clampUnit(start, 0);
      const b = clampUnit(end, 1);
      drawStart = a <= b ? a : b;
      drawEnd = a <= b ? b : a;
      drawHead = opts?.head === true;
      wake();
    },

    setBreak(index: number | null): void {
      if (destroyed) return;
      const i = index === null || !Number.isFinite(index) ? -1 : Math.round(index);
      physics.breakIndex = i >= 0 && i <= n - 2 ? i : -1;
      wake();
    },

    vibrate(amplitude: number, durationSeconds: number): void {
      if (destroyed || reducedMotion) return;
      vibration.trigger(amplitude, durationSeconds, clockTime(performance.now()));
      wake();
    },

    setPhysics(params: Partial<PhysicsParams>): void {
      if (destroyed || !params) return;
      physics.setParams(params);
      wake();
    },

    setColors(colors: ThreadColors): void {
      if (destroyed || !colors) return;
      renderer.setColors(colors);
      wake();
    },

    setInteractive(enabled: boolean): void {
      if (destroyed) return;
      interactive = enabled !== false;
      syncInteraction();
      wake();
    },

    wake(): void {
      wake();
    },

    on(event: EngineEvent, cb: (ctx: FrameContext) => void): () => void {
      if (destroyed || typeof cb !== 'function' || !EVENTS.includes(event)) return () => {};
      // Copy-on-write: emitting never sees a list mutated by its own listeners.
      listeners[event] = [...listeners[event], cb];
      let subscribed = true;
      return () => {
        if (!subscribed) return;
        subscribed = false;
        const list = listeners[event];
        const i = list.indexOf(cb);
        if (i >= 0) listeners[event] = [...list.slice(0, i), ...list.slice(i + 1)];
      };
    },

    start,
    stop,

    destroy(): void {
      if (destroyed) return;
      stop();
      destroyed = true;
      input.dispose();
      vibration.stop();
      renderer.dispose();
      listeners = { frame: [], settle: [], wake: [], quality: [] };
    },
  };

  qualityReaders.set(api, () => perf.level);
  return api;
}
