'use client';

import { useEffect, useRef } from 'react';
import type { CSSProperties } from 'react';
import { emit } from '@/lib/events';
import { INTRO_SESSION_KEY } from '@/lib/boot-script';
import { easeInOutCubic } from '@/lib/thread/geometry';
import type { ShapeFn, ThreadEngineAPI } from '@/lib/thread/types';
import { prefersReducedMotion, useThreadRuntime } from './context';
import type { ThreadStatus } from './context';
import type { ThreadDirector } from './director';
import { reportThreadError } from './report';

/**
 * IntroController — the first home visit of a session.
 *
 * The thread draws itself across the blank screen as REAL assets load (fonts for the
 * hero name and body, images in the viewport, window load), pulls tight, is plucked like
 * a guitar string, and then flows into the outline of the hero name while the content
 * fades in. Every other page load gets a short continuity draw-in instead.
 */

/**
 * Timing budget. Content (and so LCP) is revealed when the loader starts flowing into
 * the name: ≈ loading (≥ 0.5 s, real assets, capped) + tighten + pluck hold — about
 * 1.2 s with warm assets and never later than ≈ CAP_MS + 0.45 s.
 */
/** Loading phase is capped at this many ms since navigation start. */
const CAP_MS = 1400;
/** Hard fail-safe: content is revealed this long after the controller takes over. */
const FAILSAFE_MS = 5000;
/**
 * Hydrated late (slow device / network): skip the loader and show the page at once.
 * Keep in step with the CSS fail-safe delay in globals.css (html.intro … 1.5s), which
 * reveals the page if JS has not taken over by then.
 */
const LATE_START_MS = 1500;

/** The displayed progress never runs faster than 0→1 in 0.5 s… */
const MAX_RATE = 1 / 0.5;
/** …except to finish quickly once the cap has been hit. */
const CATCH_UP_RATE = 1 / 0.3;
/** Exponential approach towards the real value (per second) with a floor speed for the tail. */
const APPROACH_RATE = 8;
const MIN_RATE = 0.6;

/** Fraction of the loader sag still left at 100% (removed by the pull). */
const SAG_AT_FULL = 0.3;
const TIGHTEN_MS = 200;
const PLUCK_AMPLITUDE = 14;
const PLUCK_SECONDS = 0.7;
const PLUCK_HOLD_MS = 250;
const FLOW_SECONDS = 1;
/** Release the loader even without a hero station after this (ms since navigation start). */
const HERO_DEADLINE_MS = CAP_MS + 600;
/** Give up waiting for an engine after this (ms since navigation start). */
const ENGINE_DEADLINE_MS = CAP_MS + 400;
const RELEASE_SECONDS = 0.6;
const DRAW_IN_SECONDS = 0.6;

const LABEL_POSITION: CSSProperties = {
  left: 'max(1.25rem, env(safe-area-inset-left))',
  bottom: 'max(1.25rem, env(safe-area-inset-bottom))',
};

type Phase = 'loading' | 'tighten' | 'pluck' | 'flow' | 'done';

interface IntroUi {
  label: HTMLElement | null;
  value: HTMLElement | null;
  status: HTMLElement | null;
}

function markIntroSeen(): void {
  try {
    sessionStorage.setItem(INTRO_SESSION_KEY, '1');
  } catch {
    // Storage unavailable (private mode / blocked): the intro may simply play again.
  }
}

/* ------------------------------------------------------------------ */
/* Real asset progress                                                 */
/* ------------------------------------------------------------------ */

function fontShorthand(el: Element): string | null {
  const style = getComputedStyle(el);
  if (!style.fontFamily) return null;
  return `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
}

function isInViewport(el: Element, vw: number, vh: number): boolean {
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0 && r.bottom > 0 && r.right > 0 && r.top < vh && r.left < vw;
}

/**
 * Tracks fonts (hero name + body), every image currently in the viewport and window
 * load. Reports completed / total each time one settles. Listeners die with `signal`.
 */
function trackAssets(signal: AbortSignal, onProgress: (fraction: number) => void): void {
  const tasks: Array<Promise<unknown>> = [];

  const fonts = 'fonts' in document ? document.fonts : null;
  if (fonts) {
    const name = document.querySelector<HTMLElement>('[data-thread="name"]');
    const sources: Array<[Element, string | undefined]> = [];
    if (name) sources.push([name, name.textContent?.trim() || undefined]);
    sources.push([document.body, undefined]);
    for (const [el, text] of sources) {
      const font = fontShorthand(el);
      if (font) tasks.push(fonts.load(font, text));
    }
  }

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  for (const img of Array.from(document.images)) {
    if (!isInViewport(img, vw, vh)) continue;
    if (img.complete) {
      tasks.push(Promise.resolve());
      continue;
    }
    tasks.push(
      new Promise<void>((resolve) => {
        img.addEventListener('load', () => resolve(), { once: true, signal });
        img.addEventListener('error', () => resolve(), { once: true, signal });
        if (img.complete) resolve();
      }),
    );
  }

  if (document.readyState === 'complete') {
    tasks.push(Promise.resolve());
  } else {
    tasks.push(
      new Promise<void>((resolve) => {
        window.addEventListener('load', () => resolve(), { once: true, signal });
      }),
    );
  }

  const total = tasks.length;
  let completed = 0;
  const settle = () => {
    if (signal.aborted) return;
    completed += 1;
    onProgress(completed / total);
  };
  for (const task of tasks) task.then(settle, settle);
}

/* ------------------------------------------------------------------ */
/* Intro sequence                                                      */
/* ------------------------------------------------------------------ */

class IntroSequence {
  private phase: Phase = 'loading';
  /** Real asset progress, 0..1. */
  private real = 0;
  /** Displayed progress: approaches `real`, never exceeds it. */
  private shown = 0;
  /** Loader sag as a fraction of its full depth. */
  private sagScale = 1;
  private tightenFrom = SAG_AT_FULL;
  private phaseStart = 0;
  private lastFrame = 0;
  private frameId = 0;
  private failsafeId: ReturnType<typeof setTimeout> | null = null;
  private engine: ThreadEngineAPI | null = null;
  private director: ThreadDirector | null = null;
  private status: ThreadStatus = 'pending';
  private overrideSet = false;
  private revealed = false;
  private finished = false;
  private lastPercent = -1;
  private labelTween: Animation | null = null;
  private readonly abort = new AbortController();
  private readonly root = document.documentElement;
  private readonly ui: IntroUi;

  constructor(ui: IntroUi) {
    this.ui = ui;
  }

  get isFinished(): boolean {
    return this.finished;
  }

  /** Viewport-anchored slack line across the screen centre (8% → 92% of the width). */
  private readonly loaderShape: ShapeFn = (ctx, out) => {
    const n = out.length >> 1;
    const x0 = ctx.scrollX + ctx.vw * 0.08;
    const x1 = ctx.scrollX + ctx.vw * 0.92;
    const y = ctx.scrollY + ctx.vh * 0.5;
    const sag = this.sagScale * Math.min(Math.max(ctx.vh * 0.1, 24), 96);
    const last = n > 1 ? n - 1 : 1;
    for (let i = 0; i < n; i++) {
      const t = i / last;
      out[i * 2] = x0 + (x1 - x0) * t;
      out[i * 2 + 1] = y + sag * 4 * t * (1 - t);
    }
  };

  start(): void {
    this.root.classList.add('intro-running');
    this.failsafeId = setTimeout(() => this.finish(), FAILSAFE_MS);
    this.showUi();
    try {
      trackAssets(this.abort.signal, (fraction) => {
        if (fraction > this.real) this.real = fraction;
      });
    } catch (err) {
      reportThreadError('intro asset tracking failed', err);
      this.real = 1;
    }
    this.frameId = requestAnimationFrame(this.frame);
  }

  attach(engine: ThreadEngineAPI | null, director: ThreadDirector | null, status: ThreadStatus): void {
    this.engine = engine;
    this.director = director;
    this.status = status;
    if (this.finished || !engine) return;
    if (engine.reducedMotion) {
      this.finish();
      return;
    }
    try {
      if (this.phase === 'loading' || this.phase === 'tighten' || this.phase === 'pluck') {
        engine.setOverride(this.loaderShape);
        this.overrideSet = true;
        const loading = this.phase === 'loading';
        engine.setDrawRange(0, loading ? this.shown : 1, { head: loading });
      } else {
        engine.setDrawRange(0, 1);
      }
      engine.wake();
    } catch (err) {
      reportThreadError('intro could not attach to the engine', err);
      this.finish();
    }
  }

  detach(engine: ThreadEngineAPI | null): void {
    if (this.engine !== engine) return;
    this.engine = null;
    this.director = null;
    this.status = 'pending';
    this.overrideSet = false;
  }

  /** Ends the intro (idempotent): content revealed, loader released, listeners gone. */
  finish(): void {
    if (this.finished) return;
    this.finished = true;
    this.phase = 'done';
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    if (this.failsafeId !== null) clearTimeout(this.failsafeId);
    this.failsafeId = null;
    this.abort.abort();
    try {
      this.reveal();
      const engine = this.engine;
      if (engine) {
        if (this.overrideSet) {
          engine.setOverride(null, { duration: engine.reducedMotion ? 0 : RELEASE_SECONDS });
        }
        engine.setDrawRange(0, 1);
        engine.wake();
      }
    } catch (err) {
      reportThreadError('intro finish failed', err);
    } finally {
      this.overrideSet = false;
      this.root.classList.remove('intro', 'intro-running');
    }
  }

  /** Unmount: finish immediately and drop the label without animating. */
  dispose(): void {
    this.finish();
    this.labelTween?.cancel();
    this.labelTween = null;
    if (this.ui.label) this.ui.label.hidden = true;
    if (this.ui.status) this.ui.status.textContent = '';
  }

  private readonly frame = (): void => {
    this.frameId = 0;
    if (this.finished) return;
    const now = performance.now();
    const dt = this.lastFrame ? Math.min(0.1, (now - this.lastFrame) / 1000) : 1 / 60;
    this.lastFrame = now;
    try {
      this.step(now, dt);
    } catch (err) {
      reportThreadError('intro step failed', err);
      this.finish();
      return;
    }
    if (!this.finished) this.frameId = requestAnimationFrame(this.frame);
  };

  private enter(phase: Phase, now: number): void {
    this.phase = phase;
    this.phaseStart = now;
  }

  private step(now: number, dt: number): void {
    const engine = this.engine;

    if (this.phase === 'loading') {
      const capped = now >= CAP_MS;
      if (capped) this.real = 1;
      const gap = this.real - this.shown;
      if (gap > 0) {
        this.shown += capped
          ? Math.min(gap, CATCH_UP_RATE * dt)
          : Math.min(gap, MAX_RATE * dt, Math.max(gap * APPROACH_RATE * dt, MIN_RATE * dt));
        if (this.real >= 1 && 1 - this.shown < 0.002) this.shown = 1;
      }
      this.sagScale = 1 - (1 - SAG_AT_FULL) * this.shown;
      this.renderLabel();
      if (engine && this.overrideSet) {
        engine.setDrawRange(0, this.shown, { head: true });
        engine.wake();
      }
      if (this.shown < 1) return;

      if (engine && this.overrideSet) {
        engine.setDrawRange(0, 1);
        this.tightenFrom = this.sagScale;
        this.enter('tighten', now);
        return;
      }
      // No thread to show (no canvas support, or the engine never arrived): just reveal.
      if (this.status === 'unsupported' || now >= ENGINE_DEADLINE_MS) this.finish();
      return;
    }

    if (this.phase === 'flow') {
      this.stepFlow(now);
      return;
    }

    if (!engine || !this.overrideSet) {
      // The engine went away mid-sequence; reveal rather than wait.
      if (this.status !== 'pending' || now >= ENGINE_DEADLINE_MS) this.finish();
      return;
    }

    if (this.phase === 'tighten') {
      const k = Math.min(1, (now - this.phaseStart) / TIGHTEN_MS);
      this.sagScale = this.tightenFrom * (1 - easeInOutCubic(k));
      engine.wake();
      if (k >= 1) {
        this.sagScale = 0;
        engine.vibrate(PLUCK_AMPLITUDE, PLUCK_SECONDS);
        this.enter('pluck', now);
      }
      return;
    }

    if (this.phase === 'pluck') {
      if (now - this.phaseStart < PLUCK_HOLD_MS) return;
      const heroReady = this.director?.isStationReady('hero') ?? false;
      if (!heroReady && now < HERO_DEADLINE_MS) return;
      // Release the loader: the thread flows from the line into the scene (hero name).
      engine.setOverride(null, { duration: FLOW_SECONDS });
      this.overrideSet = false;
      engine.wake();
      this.enter('flow', now);
      // The content fades in (CSS, 0.45 s) while the line flows into the name, so the
      // page is readable as early as possible.
      this.reveal();
    }
  }

  /** The loader has been released and the content revealed; finish after the morph. */
  private stepFlow(now: number): void {
    if ((now - this.phaseStart) / 1000 >= FLOW_SECONDS) this.finish();
  }

  private reveal(): void {
    if (this.revealed) return;
    this.revealed = true;
    this.root.classList.remove('intro', 'intro-running');
    markIntroSeen();
    this.hideUi();
    emit('intro:done');
  }

  private renderLabel(): void {
    const percent = Math.min(100, Math.floor(this.shown * 100 + 1e-6));
    if (percent === this.lastPercent) return;
    this.lastPercent = percent;
    if (this.ui.value) this.ui.value.textContent = String(percent).padStart(3, '0');
  }

  private showUi(): void {
    const { label, value, status } = this.ui;
    if (status) status.textContent = 'Loading';
    if (value) value.textContent = '000';
    if (!label) return;
    label.hidden = false;
    this.labelTween?.cancel();
    this.labelTween = animateOpacity(label, 0, 1, 400);
  }

  private hideUi(): void {
    const { label, status } = this.ui;
    if (status) status.textContent = '';
    if (!label || label.hidden) return;
    const from = Number(getComputedStyle(label).opacity) || 0;
    this.labelTween?.cancel();
    const tween = animateOpacity(label, from, 0, 450);
    this.labelTween = tween;
    const hide = () => {
      label.hidden = true;
    };
    if (tween) tween.onfinish = hide;
    else hide();
  }
}

/** Opacity fade with the Web Animations API (power1.out); null where unsupported. */
function animateOpacity(el: HTMLElement, from: number, to: number, ms: number): Animation | null {
  el.style.opacity = String(to);
  if (typeof el.animate !== 'function') return null;
  return el.animate([{ opacity: from }, { opacity: to }], {
    duration: ms,
    easing: 'cubic-bezier(0.25, 0.46, 0.45, 0.94)',
  });
}

/** Decide at mount whether the loader runs; returns the running sequence (or null). */
function beginIntro(ui: IntroUi): IntroSequence | null {
  const root = document.documentElement;
  if (!root.classList.contains('intro')) return null;

  if (prefersReducedMotion() || performance.now() > LATE_START_MS) {
    root.classList.remove('intro', 'intro-running');
    markIntroSeen();
    emit('intro:done');
    return null;
  }

  const sequence = new IntroSequence(ui);
  try {
    sequence.start();
  } catch (err) {
    reportThreadError('intro could not start', err);
    sequence.finish();
    return null;
  }
  return sequence;
}

/** Quick continuity draw-in (0 → 1 over 0.6 s) once the engine has started. */
function drawIn(engine: ThreadEngineAPI, director: ThreadDirector): () => void {
  let frameId = 0;
  let started = false;
  let unsubscribe: (() => void) | null = null;
  let cancelled = false;

  const run = () => {
    if (cancelled || started) return;
    started = true;
    unsubscribe?.();
    unsubscribe = null;
    const t0 = performance.now();
    const tick = (now: number) => {
      frameId = 0;
      if (cancelled) return;
      const k = Math.min(1, (now - t0) / (DRAW_IN_SECONDS * 1000));
      // power2.out
      engine.setDrawRange(0, k >= 1 ? 1 : 1 - (1 - k) * (1 - k));
      engine.wake();
      if (k < 1) frameId = requestAnimationFrame(tick);
    };
    frameId = requestAnimationFrame(tick);
  };

  try {
    engine.setDrawRange(0, 0);
    if (director.isStarted) run();
    else unsubscribe = director.subscribe(() => {
      if (director.isStarted) run();
    });
  } catch (err) {
    reportThreadError('draw-in failed', err);
    engine.setDrawRange(0, 1);
  }

  return () => {
    cancelled = true;
    unsubscribe?.();
    unsubscribe = null;
    if (frameId) cancelAnimationFrame(frameId);
    frameId = 0;
  };
}

interface IntroHolder {
  decided: boolean;
  session: IntroSequence | null;
  disposeTimer: ReturnType<typeof setTimeout> | null;
}

export default function IntroController() {
  const { engine, director, status } = useThreadRuntime();
  const labelRef = useRef<HTMLDivElement>(null);
  const valueRef = useRef<HTMLSpanElement>(null);
  const statusRef = useRef<HTMLDivElement>(null);
  const holderRef = useRef<IntroHolder>({ decided: false, session: null, disposeTimer: null });

  // Decide once per mount. Disposal is deferred a tick so StrictMode's simulated
  // unmount/remount does not cut the intro short.
  useEffect(() => {
    const holder = holderRef.current;
    if (holder.disposeTimer !== null) {
      clearTimeout(holder.disposeTimer);
      holder.disposeTimer = null;
    }
    if (!holder.decided) {
      holder.decided = true;
      holder.session = beginIntro({
        label: labelRef.current,
        value: valueRef.current,
        status: statusRef.current,
      });
    }
    return () => {
      holder.disposeTimer = setTimeout(() => {
        holder.disposeTimer = null;
        holder.session?.dispose();
        holder.session = null;
      }, 0);
    };
  }, []);

  // Hand the engine to the running intro, or draw a fresh engine in.
  useEffect(() => {
    const session = holderRef.current.session;
    if (session && !session.isFinished) {
      session.attach(engine, director, status);
      return () => session.detach(engine);
    }
    if (!engine || !director || engine.reducedMotion) return;
    return drawIn(engine, director);
  }, [engine, director, status]);

  return (
    <>
      <div
        ref={labelRef}
        hidden
        aria-hidden="true"
        className="pointer-events-none fixed z-10 select-none font-sans text-xs uppercase tracking-[0.14em] text-muted tabular-nums"
        style={LABEL_POSITION}
      >
        {'Loading — '}
        <span ref={valueRef}>000</span>
      </div>
      <div ref={statusRef} role="status" className="sr-only" />
    </>
  );
}
