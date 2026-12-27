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

const EVENTS: readonly EngineEvent[] = ['frame', 'settle', 'wake', 'quality'];

/**
 * Point count chosen from the viewport width: < 768 px → 200, < 1280 px → 320, else 400.
 * Pass a width to compute it without touching `window` (e.g. on the server).
 */
export function defaultPointCount(viewportWidth?: number): number {
  const w = viewportWidth ?? (typeof window !== 'undefined' ? window.innerWidth : 1280);
  return w < 768 ? 200 : w < 1280 ? 320 : 400;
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
 * Create the Living Thread engine on `options.canvas` (expected to be CSS
 * `position: fixed; inset: 0; pointer-events: none`). Browser only — it reads `window`
 * when constructed. Nothing runs until `start()`.
 *
 * Behaviour summary:
 *  - Document-space verlet physics (fixed 1/120 s substeps) pulls `n` points toward the
 *    active ShapeFn's targets; neighbour constraints use the target's own segment lengths.
 *  - Rendering: one Canvas 2D, translated by −scroll each frame, glow + core passes,
 *    DPR ≤ 2 scaled down by the adaptive quality level.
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

  const physics = new ThreadPhysics(n);
  const targets = new TargetDriver(n, reducedMotion);
  const renderer = new ThreadRenderer(canvas, n, options.colors);
  const vibration = new Vibration(n);
  const perf = new PerfMonitor();
  /** What is drawn: interpolated physics state + vibration overlay (document space). */
  const rendered = new Float32Array(n * 2);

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
    frameCtx.vh = renderer.cssH || window.innerHeight;
    frameCtx.scrollX = window.scrollX;
    frameCtx.scrollY = window.scrollY;
    frameCtx.time = clockTime(now);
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
    if (raf !== 0) {
      cancelAnimationFrame(raf);
      raf = 0;
    }
    emit('settle');
  }

  function updateRepelRadius(): void {
    const w = renderer.cssW || window.innerWidth;
    const scale = w / 1440;
    repelRadius = BASE_REPEL_RADIUS * (scale < 0.7 ? 0.7 : scale > 1.2 ? 1.2 : scale);
  }

  function tick(): void {
    raf = 0;
    if (destroyed || !started || hidden) return;

    const now = performance.now();
    let dtMs = now - lastNow;
    lastNow = now;
    if (clockReset) {
      clockReset = false;
      dtMs = 1000 / 60;
      acc = 0;
    }
    if (!(dtMs >= 0)) dtMs = 0;
    const dt = Math.min(dtMs / 1000, MAX_FRAME_DT);

    if (sizeDirty) {
      sizeDirty = false;
      renderer.measure();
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
      renderer.render(
        rendered,
        frameCtx.scrollX,
        frameCtx.scrollY,
        drawStart,
        drawEnd,
        drawHead,
        physics.breakIndex,
      );
    } else {
      renderer.clear();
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
      targets.setScene(fn, opts, clockTime(performance.now()), initialized ? physics.pos : null);
      wake();
    },

    setOverride(fn: ShapeFn | null, opts?: MorphOptions): void {
      if (destroyed) return;
      targets.setOverride(
        typeof fn === 'function' ? fn : null,
        opts,
        clockTime(performance.now()),
        initialized ? physics.pos : null,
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
