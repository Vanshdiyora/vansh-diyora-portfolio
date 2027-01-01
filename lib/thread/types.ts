/**
 * The Living Thread — shared contract.
 *
 * COORDINATE SPACE: every Path / ShapeFn output is in DOCUMENT space (CSS px,
 * relative to the top-left of the page, i.e. viewport + scroll). The engine runs
 * its physics in document space and renders with a -scrollX/-scrollY offset, so the
 * thread scrolls in lock-step with content. Viewport-anchored shapes (loader line,
 * modal border, a flying envelope) must add ctx.scrollX / ctx.scrollY themselves.
 */

/** Interleaved polyline [x0, y0, x1, y1, …]. */
export type Path = Float32Array;

export interface Vec {
  x: number;
  y: number;
}

/** Axis-aligned rectangle (document space unless stated otherwise). */
export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface FrameContext {
  /** Layout viewport size in CSS px. */
  vw: number;
  vh: number;
  scrollX: number;
  scrollY: number;
  /** Seconds since engine start; pauses while the tab is hidden. */
  time: number;
  /** Number of thread points. Every ShapeFn writes exactly 2*n floats. */
  n: number;
  reducedMotion: boolean;
}

/**
 * Writes exactly `ctx.n` DOCUMENT-space points into `out` (length 2n).
 * Called once per animation frame while the engine is awake — must not allocate.
 */
export type ShapeFn = (ctx: FrameContext, out: Path) => void;

export interface PhysicsParams {
  /** Spring pull toward target, 0..1 (fraction of the gap closed per 1/60 s). Default 0.12. */
  stiffness: number;
  /** Velocity retention per 1/60 s, 0..1. Default 0.86. Lower = calmer. */
  damping: number;
  /** Neighbour distance-constraint strength, 0..1. Default 0.5. */
  tension: number;
}

export interface ThreadColors {
  /** Core stroke colour (any CSS colour). */
  core: string;
  /** Glow colour (usually the same hue). */
  glow: string;
  /** Multiplier for glow opacity, 0..1 (lower in light theme). */
  glowStrength: number;
  /** Use additive blending for the glow (dark theme). */
  additive: boolean;
}

export interface MorphOptions {
  /** Seconds. 0 or undefined = switch targets immediately (physics still eases). */
  duration?: number;
  /** Easing for the morph progress. Default easeInOutCubic. */
  ease?: (t: number) => number;
}

export interface DrawRangeOptions {
  /** Draw a bright "needle" dot at the drawing end (loader). */
  head?: boolean;
}

export type EngineEvent = 'frame' | 'settle' | 'wake' | 'quality';

export interface ThreadEngineOptions {
  canvas: HTMLCanvasElement;
  /**
   * Optional overflow-clipped, document-height layer (position: absolute; top: 0) that
   * holds `canvas` (position: absolute; a viewport tall plus an overscan band above and
   * below). With a layer the canvas scrolls natively with the page: the engine sizes the
   * layer to the document and moves the canvas (transform only) to cover the viewport on
   * every drawn frame (the band shifted toward the scroll direction), so between
   * main-thread frames the compositor keeps the thread glued to the content. A thread that
   * has not changed is redrawn only when the canvas must move. Without a layer the canvas
   * is expected to be position: fixed.
   */
  layer?: HTMLElement | null;
  /** Number of points. Default chosen from viewport: <1280px → 320, else 480. */
  pointCount?: number;
  reducedMotion: boolean;
  colors: ThreadColors;
  /** Pointer-downs whose target matches this selector never grab the thread. */
  noGrabSelector?: string;
}

export interface ThreadEngineAPI {
  readonly n: number;
  readonly reducedMotion: boolean;
  /** Current rendered positions (document space, length 2n). Read-only view. */
  readonly positions: Path;

  /** Base target, evaluated every frame (owned by the director). With duration → morph from current positions. */
  setScene(fn: ShapeFn, opts?: MorphOptions): void;
  /** Overlay with precedence over the scene (loader, modal border, flying envelope). null releases (morphs back if duration given). */
  setOverride(fn: ShapeFn | null, opts?: MorphOptions): void;
  /** Visible portion of the thread by arc-length fraction. Default [0, 1]. */
  setDrawRange(start: number, end: number, opts?: DrawRangeOptions): void;
  /** Do not draw or constrain the segment between `index` and `index + 1` (snapped thread). null = whole. */
  setBreak(index: number | null): void;
  /** Decaying standing-wave vibration perpendicular to the thread, like a plucked guitar string. */
  vibrate(amplitude: number, durationSeconds: number): void;
  setPhysics(params: Partial<PhysicsParams>): void;
  setColors(colors: ThreadColors): void;
  /** Enable / disable pointer + touch interaction (repel, grab, pluck). */
  setInteractive(enabled: boolean): void;
  /** Request frames; the engine sleeps when the thread has settled. */
  wake(): void;

  on(event: EngineEvent, cb: (ctx: FrameContext) => void): () => void;
  start(): void;
  stop(): void;
  destroy(): void;
}

/* ------------------------------------------------------------------ */
/* Director / stations                                                 */
/* ------------------------------------------------------------------ */

export type StationKind =
  | 'hero'
  | 'about'
  | 'skills'
  | 'projects'
  | 'experience'
  | 'education'
  | 'contact'
  | 'footer'
  | 'snapped'
  | 'case-study';

/**
 * A station is the thread's shape for one section. The director orders stations
 * by document position and blends between neighbours as the page scrolls.
 */
export interface Station {
  id: string;
  /** Recompute cached document-space geometry. Called on mount, resize, font load, layout change. */
  build(n: number): void;
  /** Fill document-space targets (exactly n points). */
  shape: ShapeFn;
  /** Optional intermediate shape used while transitioning INTO this station from the previous one. */
  via?: ShapeFn;
  physics?: Partial<PhysicsParams>;
  /** Optional cleanup when the station unregisters. */
  dispose?(): void;
}

export interface StationApi {
  engine: ThreadEngineAPI;
  /** Ask the director to rebuild every station (layout changed). */
  invalidate(): void;
}

export type StationFactory = (el: HTMLElement, api: StationApi) => Station;
