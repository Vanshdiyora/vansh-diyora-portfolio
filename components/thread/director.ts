import { ScrollTrigger } from '@/lib/gsap';
import { on as onSiteEvent } from '@/lib/events';
import { easeInOutCubic, lerpPaths } from '@/lib/thread/geometry';
import type {
  FrameContext,
  Path,
  PhysicsParams,
  ShapeFn,
  Station,
  ThreadEngineAPI,
} from '@/lib/thread/types';

/**
 * ThreadDirector — owns the thread's scene.
 *
 * Stations register with the element they belong to. The director orders them by
 * document position, builds their geometry, and creates one scrubbed ScrollTrigger per
 * neighbouring pair. A single scene ShapeFn (set once on the engine) blends the shapes
 * of the two stations around the current scroll position, allocation-free.
 */

export const DEFAULT_PHYSICS: Readonly<PhysicsParams> = Object.freeze({
  stiffness: 0.12,
  damping: 0.86,
  tension: 0.5,
});

/** Debounce for layout-driven rebuilds (resize, fonts, layout:change, ScrollTrigger refresh). */
const REBUILD_DEBOUNCE_MS = 120;
/** Height-only resizes smaller than this (mobile browser bars) do not rebuild. */
const RESIZE_HEIGHT_THRESHOLD = 120;
/** Morph duration when the station set changes (client-side navigation). */
const ROUTE_MORPH_SECONDS = 0.9;
/** Minimum change in any physics param before engine.setPhysics is called again. */
const PHYSICS_EPSILON = 0.002;

/** Transition window, as fractions of the viewport height, relative to the next station's top. */
const TRANSITION_START_VH = 0.85;
const TRANSITION_END_VH = 0.35;
const TRANSITION_MIN_VH = 0.3;

/**
 * Rest-state settling. A blend between two stations is a morph — it reads well while
 * the page is moving, but frozen half-way it is a tangle drawn across body text. Once
 * scrolling has been idle for SETTLE_IDLE_MS, any blend left part-way finishes to the
 * nearer station (whose rest shape is laid out around the text); scrolling again
 * picks the scrubbed progress straight back up. Only the thread's target moves — the
 * page scroll itself is never touched.
 */
const SETTLE_IDLE_MS = 180;
/** Max change of displayed blend progress per second while the page is scrolling. */
const FOLLOW_RATE = 6;
/** …and while it settles to the nearer station (a full half-blend in ~0.3 s). */
const SETTLE_RATE = 1.7;
/** Upper bound on the time step used for the progress chase (s). */
const MAX_CHASE_DT = 1 / 20;
/**
 * The displayed progress follows its goal with a critically damped spring (no overshoot),
 * so blends start and stop with continuous velocity instead of jumping to a fixed rate.
 * Smoothing time (s) while scrolling, and while settling to the nearer station.
 */
const FOLLOW_SMOOTH = 0.045;
const SETTLE_SMOOTH = 0.12;
/** Speed caps for the spring (progress per second): the old linear rates, with headroom for the ease-out. */
const FOLLOW_MAX_SPEED = FOLLOW_RATE;
const SETTLE_MAX_SPEED = SETTLE_RATE * 2;
/** A displayed-position gap larger than this many stations is not chased but morphed. */
const JUMP_STATIONS = 1;
const JUMP_MORPH_SECONDS = 0.6;
/** The chase has arrived when it is this close to its goal and this slow. */
const ARRIVE_EPS = 1e-4;
const ARRIVE_SPEED = 1e-3;

/** Dev-only diagnostics; production stays silent (the thread is decorative). */
export function reportThreadError(message: string, error?: unknown): void {
  if (process.env.NODE_ENV !== 'production') {
    console.error(`[thread] ${message}`, error);
  }
}

interface Entry {
  readonly serial: number;
  readonly station: Station;
  readonly el: HTMLElement;
  readonly physics: PhysicsParams;
  /** Document-space top of `el` at the last build (ordering key). */
  top: number;
  /** build() or shape() threw — excluded until it registers again. */
  failed: boolean;
  /** Unregistered; the scene holds the thread still until the next rebuild. */
  gone: boolean;
}

type BuildMode = 'now' | 'debounced';

const clamp01 = (v: number): number => (v < 0 ? 0 : v > 1 ? 1 : v);

function resolvePhysics(partial: Partial<PhysicsParams> | undefined): PhysicsParams {
  const out: PhysicsParams = { ...DEFAULT_PHYSICS };
  if (!partial) return out;
  if (typeof partial.stiffness === 'number' && Number.isFinite(partial.stiffness)) {
    out.stiffness = clamp01(partial.stiffness);
  }
  if (typeof partial.damping === 'number' && Number.isFinite(partial.damping)) {
    out.damping = clamp01(partial.damping);
  }
  if (typeof partial.tension === 'number' && Number.isFinite(partial.tension)) {
    out.tension = clamp01(partial.tension);
  }
  return out;
}

function docTop(el: HTMLElement): number {
  return el.getBoundingClientRect().top + window.scrollY;
}

/** The station kind of an entry: its element's `data-station`, else the station id. */
function kindOf(entry: Entry): string {
  return entry.el.getAttribute('data-station') ?? entry.station.id;
}

/**
 * Fallback scene when no station is registered: a gentle slack line across the
 * viewport at 62% of its height (viewport-anchored, so it adds the scroll offset).
 */
function writeFallbackLine(ctx: FrameContext, out: Path): void {
  const n = out.length >> 1;
  const x0 = ctx.scrollX - ctx.vw * 0.02;
  const x1 = ctx.scrollX + ctx.vw * 1.02;
  const y = ctx.scrollY + ctx.vh * 0.62;
  const sag = Math.min(Math.max(ctx.vh * 0.05, 14), 48);
  const last = n > 1 ? n - 1 : 1;
  for (let i = 0; i < n; i++) {
    const t = i / last;
    out[i * 2] = x0 + (x1 - x0) * t;
    out[i * 2 + 1] = y + sag * 4 * t * (1 - t);
  }
}

export class ThreadDirector {
  readonly engine: ThreadEngineAPI;

  private registry: Entry[] = [];
  /** Built entries in document order — what the scene reads. */
  private active: Entry[] = [];
  /** progress[i] = scrubbed (scroll-driven) transition progress from active[i] to active[i + 1]. */
  private progress: Float64Array = new Float64Array(0);
  /** shown[i] = the progress the scene actually draws (chases `progress`, settles when idle). */
  private shown: Float64Array = new Float64Array(0);
  /** Displayed page position: Σ shown (station index + blend progress) — what the chase moves. */
  private shownPos = 0;
  /** Its velocity (stations per second); the chase is a critically damped spring. */
  private shownVel = 0;
  /** performance.now() of the last scroll-driven progress change. */
  private lastInputAt = -Infinity;
  /** Engine time (s) of the previous progress chase step (−1 = none yet). */
  private lastChaseTime = -1;
  private idleTimerId: ReturnType<typeof setTimeout> | null = null;
  private triggers: ScrollTrigger[] = [];

  private bufA: Path;
  private bufB: Path;

  private readonly appliedPhysics: PhysicsParams = { ...DEFAULT_PHYSICS };
  private serial = 0;
  private frameId = 0;
  private timerId: ReturnType<typeof setTimeout> | null = null;
  private started = false;
  private destroyed = false;
  private layoutSignature = '';
  private viewportW = 0;
  private viewportH = 0;
  private readonly listeners = new Set<() => void>();
  private readonly cleanups: Array<() => void> = [];

  constructor(engine: ThreadEngineAPI) {
    this.engine = engine;
    const size = Math.max(2, engine.n) * 2;
    this.bufA = new Float32Array(size);
    this.bufB = new Float32Array(size);
    this.viewportW = window.innerWidth;
    this.viewportH = window.innerHeight;

    engine.setScene(this.scene);
    // The engine clock keeps running while it sleeps: restart the chase clock on wake, so the
    // first frame after a sleep never advances the blend by the whole idle gap.
    this.cleanups.push(
      engine.on('wake', () => {
        this.lastChaseTime = -1;
      }),
    );
    this.listen();

    // First build waits two frames so stations mounting in the same React commit
    // are registered first; the engine starts after that build (see build()).
    this.frameId = requestAnimationFrame(() => {
      this.frameId = requestAnimationFrame(() => {
        this.frameId = 0;
        this.build();
      });
    });
  }

  /* ---------------------------------------------------------------- */
  /* Public API                                                         */
  /* ---------------------------------------------------------------- */

  /** True once the first build has run and the engine has been started. */
  get isStarted(): boolean {
    return this.started;
  }

  /** Number of built, active stations. */
  get stationCount(): number {
    return this.active.length;
  }

  /** Whether a built station of this kind (`data-station` value or station id) is active. */
  isStationReady(kind: string): boolean {
    for (const entry of this.active) {
      if (!entry.gone && !entry.failed && kindOf(entry) === kind) return true;
    }
    return false;
  }

  /** Register a station for `el`. Returns the unregister function. */
  register(station: Station, el: HTMLElement): () => void {
    if (this.destroyed) return () => {};
    const entry: Entry = {
      serial: ++this.serial,
      station,
      el,
      physics: resolvePhysics(station.physics),
      top: 0,
      failed: false,
      gone: false,
    };
    this.registry.push(entry);
    this.scheduleBuild('now');

    let released = false;
    return () => {
      if (released) return;
      released = true;
      // From now on the scene must not call into this station (it is about to be disposed).
      entry.gone = true;
      const index = this.registry.indexOf(entry);
      if (index >= 0) this.registry.splice(index, 1);
      if (!this.destroyed) this.scheduleBuild('now');
    };
  }

  /** Rebuild every station's geometry (debounced). */
  invalidate(): void {
    this.scheduleBuild('debounced');
  }

  /** Notified after every build and when the engine starts. */
  subscribe(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    if (this.timerId !== null) clearTimeout(this.timerId);
    this.timerId = null;
    if (this.idleTimerId !== null) clearTimeout(this.idleTimerId);
    this.idleTimerId = null;
    this.killTriggers();
    for (const cleanup of this.cleanups.splice(0)) {
      try {
        cleanup();
      } catch (err) {
        reportThreadError('director cleanup failed', err);
      }
    }
    this.listeners.clear();
    this.registry = [];
    this.active = [];
    this.progress = new Float64Array(0);
    this.shown = new Float64Array(0);
    this.shownVel = 0;
  }

  /* ---------------------------------------------------------------- */
  /* Scene                                                              */
  /* ---------------------------------------------------------------- */

  /** The one scene ShapeFn. Runs every engine frame — no allocations in here. */
  private readonly scene: ShapeFn = (ctx, out) => {
    const list = this.active;
    const count = list.length;
    if (count === 0) {
      writeFallbackLine(ctx, out);
      return;
    }

    this.chase(ctx.time);
    const progress = this.shown;
    let k = -1;
    for (let i = count - 2; i >= 0; i--) {
      if (progress[i] > 0) {
        k = i;
        break;
      }
    }
    if (k < 0) {
      this.writeShape(list[0], ctx, out);
      return;
    }

    const p = progress[k];
    const from = list[k];
    const to = list[k + 1];
    if (p >= 1) {
      this.writeShape(to, ctx, out);
      return;
    }
    if (ctx.reducedMotion || this.engine.reducedMotion) {
      this.writeShape(p < 0.5 ? from : to, ctx, out);
      return;
    }

    if (this.bufA.length !== out.length) {
      // Only if the engine's point count differs from what it reported at construction.
      this.bufA = new Float32Array(out.length);
      this.bufB = new Float32Array(out.length);
    }
    const a = this.bufA;
    const b = this.bufB;
    const e = easeInOutCubic(p);

    if (to.station.via && !to.gone && !to.failed) {
      if (e < 0.5) {
        this.writeShape(from, ctx, a);
        this.writeVia(to, ctx, b);
        lerpPaths(a, b, e * 2, out);
      } else {
        this.writeVia(to, ctx, a);
        this.writeShape(to, ctx, b);
        lerpPaths(a, b, e * 2 - 1, out);
      }
      return;
    }

    this.writeShape(from, ctx, a);
    this.writeShape(to, ctx, b);
    lerpPaths(a, b, e, out);
  };

  /**
   * Moves `shown` toward its goal: the scrubbed progress while the page is scrolling,
   * the nearer end (0 or 1) of any part-way blend once scrolling has been idle.
   * Allocation-free; keeps the engine awake until every value has arrived.
   */
  private chase(time: number): void {
    const raw = this.progress;
    const shown = this.shown;
    const len = shown.length;
    const now = performance.now();
    // Engine frame time: evenly spaced and frozen while the tab is hidden.
    let dt = this.lastChaseTime >= 0 ? time - this.lastChaseTime : 0;
    this.lastChaseTime = time;
    if (!(dt > 0)) dt = 0;
    else if (dt > MAX_CHASE_DT) dt = MAX_CHASE_DT;

    // One scalar for the whole page: station index + blend progress (Σ progress). Following
    // it keeps the blends ordered, so the scene never switches to a transition that is
    // still part-way (which made the target jump by whole stations).
    let rawPos = 0;
    for (let i = 0; i < len; i++) rawPos += raw[i] < 0 ? 0 : raw[i] > 1 ? 1 : raw[i];
    const scrolling = now - this.lastInputAt < SETTLE_IDLE_MS;
    let goal = rawPos;
    if (!scrolling) {
      const base = Math.floor(rawPos);
      const frac = rawPos - base;
      if (frac > 0) goal = base + (frac < 0.5 ? 0 : 1);
    }

    const cur = this.shownPos;
    let next: number;
    if (this.engine.reducedMotion) {
      next = goal;
      this.shownVel = 0;
    } else if (Math.abs(goal - cur) > JUMP_STATIONS) {
      // A jump across stations (scrollbar drag, programmatic scroll): morph straight there.
      next = goal;
      this.shownVel = 0;
      this.engine.setScene(this.scene, { duration: JUMP_MORPH_SECONDS });
    } else if (dt === 0) {
      next = cur;
    } else {
      next = this.smoothDamp(cur, goal, scrolling ? FOLLOW_SMOOTH : SETTLE_SMOOTH, scrolling ? FOLLOW_MAX_SPEED : SETTLE_MAX_SPEED, dt);
      if (Math.abs(goal - next) < ARRIVE_EPS && Math.abs(this.shownVel) < ARRIVE_SPEED) {
        next = goal;
        this.shownVel = 0;
      }
    }
    this.shownPos = next;

    let moved = false;
    for (let i = 0; i < len; i++) {
      const p = next - i;
      const v = p <= 0 ? 0 : p >= 1 ? 1 : p;
      if (shown[i] !== v) {
        shown[i] = v;
        moved = true;
      }
    }
    if (moved) this.updatePhysics();
    if (next !== goal || this.shownVel !== 0) this.engine.wake();
  }

  /**
   * One step of a critically damped spring from `cur` toward `goal` (Game Programming
   * Gems 4, "Critically Damped Ease-In/Ease-Out Smoothing"): continuous velocity, no
   * overshoot, speed capped at `maxSpeed` per second. Updates shownVel.
   */
  private smoothDamp(cur: number, goal: number, smooth: number, maxSpeed: number, dt: number): number {
    const omega = 2 / smooth;
    const x = omega * dt;
    const decay = 1 / (1 + x + 0.48 * x * x + 0.235 * x * x * x);
    const maxChange = maxSpeed * smooth;
    let change = cur - goal;
    if (change > maxChange) change = maxChange;
    else if (change < -maxChange) change = -maxChange;
    const target = cur - change;
    const temp = (this.shownVel + omega * change) * dt;
    this.shownVel = (this.shownVel - omega * temp) * decay;
    let next = target + (change + temp) * decay;
    if (goal - cur > 0 === next > goal) {
      next = goal;
      this.shownVel = 0;
    }
    return next;
  }

  private writeShape(entry: Entry, ctx: FrameContext, out: Path): void {
    if (entry.gone) {
      this.holdCurrent(ctx, out);
      return;
    }
    if (entry.failed) {
      writeFallbackLine(ctx, out);
      return;
    }
    try {
      entry.station.shape(ctx, out);
    } catch (err) {
      this.failEntry(entry, 'shape', err);
      writeFallbackLine(ctx, out);
    }
  }

  private writeVia(entry: Entry, ctx: FrameContext, out: Path): void {
    const via = entry.station.via;
    if (!via) {
      this.writeShape(entry, ctx, out);
      return;
    }
    try {
      via(ctx, out);
    } catch (err) {
      this.failEntry(entry, 'via', err);
      writeFallbackLine(ctx, out);
    }
  }

  /** Target = current rendered positions, so the thread holds still. */
  private holdCurrent(ctx: FrameContext, out: Path): void {
    const positions = this.engine.positions;
    if (positions.length === out.length) out.set(positions);
    else writeFallbackLine(ctx, out);
  }

  private failEntry(entry: Entry, stage: string, err: unknown): void {
    if (entry.failed) return;
    entry.failed = true;
    reportThreadError(`station "${entry.station.id}" ${stage}() failed`, err);
    this.scheduleBuild('debounced');
  }

  /* ---------------------------------------------------------------- */
  /* Build                                                              */
  /* ---------------------------------------------------------------- */

  private scheduleBuild(mode: BuildMode): void {
    if (this.destroyed) return;
    if (mode === 'now') {
      this.requestFrameBuild();
      return;
    }
    if (this.timerId !== null) clearTimeout(this.timerId);
    this.timerId = setTimeout(() => {
      this.timerId = null;
      this.requestFrameBuild();
    }, REBUILD_DEBOUNCE_MS);
  }

  private requestFrameBuild(): void {
    if (this.destroyed || this.frameId) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = 0;
      this.build();
    });
  }

  private build(): void {
    if (this.destroyed) return;
    const engine = this.engine;
    const n = engine.n;

    const candidates = this.registry.filter((e) => !e.failed && !e.gone && e.el.isConnected);
    for (const entry of candidates) entry.top = docTop(entry.el);
    candidates.sort((a, b) => a.top - b.top || a.serial - b.serial);

    const next: Entry[] = [];
    for (const entry of candidates) {
      try {
        entry.station.build(n);
        next.push(entry);
      } catch (err) {
        entry.failed = true;
        reportThreadError(`station "${entry.station.id}" build() failed`, err);
      }
    }

    const elementsChanged = !this.sameElements(this.active, next);

    this.killTriggers();
    this.active = next;
    this.progress = new Float64Array(Math.max(0, next.length - 1));
    this.shown = new Float64Array(this.progress.length);
    this.createTriggers();
    // A fresh build lands on the scrubbed values (a page loaded or resized part-way
    // through a blend then settles like any other idle stop).
    this.shown.set(this.progress);
    this.shownPos = 0;
    for (let i = 0; i < this.shown.length; i++) this.shownPos += this.shown[i];
    this.shownVel = 0;
    this.noteInput();
    this.layoutSignature = this.measureLayoutSignature();
    this.viewportW = window.innerWidth;
    this.viewportH = window.innerHeight;
    this.updatePhysics();

    if (!this.started) {
      this.started = true;
      engine.start();
    } else if (elementsChanged) {
      // Route change (or a station appearing/disappearing): morph continuously from
      // wherever the thread is now — it never disappears or restarts.
      engine.setScene(this.scene, { duration: engine.reducedMotion ? 0 : ROUTE_MORPH_SECONDS });
    }
    engine.wake();
    this.notify();
  }

  private sameElements(a: readonly Entry[], b: readonly Entry[]): boolean {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (a[i].el !== b[i].el) return false;
    }
    return true;
  }

  /* ---------------------------------------------------------------- */
  /* Transitions                                                        */
  /* ---------------------------------------------------------------- */

  private transitionRange(el: HTMLElement): { start: number; end: number } {
    const vh = window.innerHeight;
    const top = docTop(el);
    const end = Math.min(top - TRANSITION_END_VH * vh, ScrollTrigger.maxScroll(window));
    let start = top - TRANSITION_START_VH * vh;
    if (start >= end) start = end - TRANSITION_MIN_VH * vh;
    return { start, end };
  }

  private createTriggers(): void {
    const list = this.active;
    const progress = this.progress;
    for (let i = 0; i < list.length - 1; i++) {
      const target = list[i + 1].el;
      const index = i;
      try {
        const trigger = ScrollTrigger.create({
          start: () => this.transitionRange(target).start,
          end: () => this.transitionRange(target).end,
          onUpdate: (self) => this.setProgress(progress, index, self.progress),
          onRefresh: (self) => this.setProgress(progress, index, self.progress),
        });
        this.triggers.push(trigger);
        progress[index] = clamp01(trigger.progress);
      } catch (err) {
        reportThreadError('transition ScrollTrigger failed', err);
      }
    }
  }

  private setProgress(target: Float64Array, index: number, value: number): void {
    if (this.destroyed || target !== this.progress) return;
    const v = clamp01(value);
    if (target[index] === v) return;
    target[index] = v;
    this.noteInput();
    this.engine.wake();
  }

  /** Scroll moved a blend: follow it now, and settle once scrolling has been idle. */
  private noteInput(): void {
    this.lastInputAt = performance.now();
    if (this.idleTimerId !== null) clearTimeout(this.idleTimerId);
    this.idleTimerId = setTimeout(() => {
      this.idleTimerId = null;
      // The engine may be asleep (no scroll → no frames); the scene settles on wake.
      if (!this.destroyed) this.engine.wake();
    }, SETTLE_IDLE_MS + 16);
  }

  private killTriggers(): void {
    for (const trigger of this.triggers.splice(0)) trigger.kill();
  }

  /* ---------------------------------------------------------------- */
  /* Physics                                                            */
  /* ---------------------------------------------------------------- */

  /** Blend station physics like the shapes; push to the engine only on meaningful change. */
  private updatePhysics(): void {
    const list = this.active;
    let a: PhysicsParams = DEFAULT_PHYSICS;
    let b: PhysicsParams = DEFAULT_PHYSICS;
    let t = 0;

    if (list.length > 0) {
      const shown = this.shown;
      let k = -1;
      for (let i = list.length - 2; i >= 0; i--) {
        if (shown[i] > 0) {
          k = i;
          break;
        }
      }
      if (k < 0) {
        a = b = list[0].physics;
      } else {
        const p = shown[k];
        if (p >= 1) {
          a = b = list[k + 1].physics;
        } else {
          a = list[k].physics;
          b = list[k + 1].physics;
          t = this.engine.reducedMotion ? (p < 0.5 ? 0 : 1) : easeInOutCubic(p);
        }
      }
    }

    const stiffness = a.stiffness + (b.stiffness - a.stiffness) * t;
    const damping = a.damping + (b.damping - a.damping) * t;
    const tension = a.tension + (b.tension - a.tension) * t;
    const applied = this.appliedPhysics;
    if (
      Math.abs(stiffness - applied.stiffness) < PHYSICS_EPSILON &&
      Math.abs(damping - applied.damping) < PHYSICS_EPSILON &&
      Math.abs(tension - applied.tension) < PHYSICS_EPSILON
    ) {
      return;
    }
    // Reused object (this can run from the per-frame chase); the engine copies the values.
    applied.stiffness = stiffness;
    applied.damping = damping;
    applied.tension = tension;
    this.engine.setPhysics(applied);
  }

  /* ---------------------------------------------------------------- */
  /* Listeners                                                          */
  /* ---------------------------------------------------------------- */

  private measureLayoutSignature(): string {
    let sig = `${window.innerWidth}x${window.innerHeight}:${document.documentElement.scrollHeight}`;
    for (const entry of this.active) {
      const rect = entry.el.getBoundingClientRect();
      sig += `:${Math.round(rect.top + window.scrollY)}+${Math.round(rect.height)}`;
    }
    return sig;
  }

  private listen(): void {
    const debounced = () => this.scheduleBuild('debounced');

    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w === this.viewportW && Math.abs(h - this.viewportH) <= RESIZE_HEIGHT_THRESHOLD) return;
      this.viewportW = w;
      this.viewportH = h;
      debounced();
    };
    window.addEventListener('resize', onResize, { passive: true });
    this.cleanups.push(() => window.removeEventListener('resize', onResize));

    // Station geometry depends on fonts (the hero name outline in particular).
    const fonts = typeof document !== 'undefined' && 'fonts' in document ? document.fonts : null;
    if (fonts) {
      fonts.addEventListener('loadingdone', debounced);
      this.cleanups.push(() => fonts.removeEventListener('loadingdone', debounced));
      // Already loaded → the first build measures the final glyphs; nothing to wait for.
      if (fonts.status !== 'loaded') {
        fonts.ready.then(
          () => {
            if (!this.destroyed) debounced();
          },
          () => {},
        );
      }
    }

    this.cleanups.push(onSiteEvent('layout:change', debounced));

    // ScrollTrigger refreshes on load / resize / explicit refresh(). Its own triggers
    // re-run our start/end functions; geometry only needs rebuilding if layout moved.
    const onRefresh = () => {
      if (this.destroyed || !this.started) return;
      if (this.measureLayoutSignature() !== this.layoutSignature) debounced();
    };
    ScrollTrigger.addEventListener('refresh', onRefresh);
    this.cleanups.push(() => ScrollTrigger.removeEventListener('refresh', onRefresh));
  }

  private notify(): void {
    for (const listener of [...this.listeners]) {
      try {
        listener();
      } catch (err) {
        reportThreadError('director listener failed', err);
      }
    }
  }
}
