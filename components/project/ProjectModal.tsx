'use client';

import {
  useEffect,
  useEffectEvent,
  useLayoutEffect,
  useRef,
  useSyncExternalStore,
  type ReactNode,
  type RefObject,
} from 'react';
import { createPortal } from 'react-dom';
import { useRouter } from 'next/navigation';
import { useThread, type ThreadHandle } from '@/components/thread/hooks';
import { emit } from '@/lib/events';
import { gsap } from '@/lib/gsap';
import type { ShapeFn, ThreadEngineAPI } from '@/lib/thread/types';
import { findCardElement, getCardRect } from '@/lib/ui-state';

/**
 * Case-study modal for the intercepted /projects/[slug] route.
 *
 * Open:  the panel expands from the clicked card (FLIP, transform + opacity only)
 *        while the thread leaves its scene and traces the panel border live.
 * Close: the panel collapses back into the card's current rect (the tracing thread
 *        follows), the thread is released back to its scene, then router.back().
 * Esc, the close button and a backdrop click close it; focus is trapped inside and
 * returned to the originating card link; page scroll is locked while open.
 */

const OPEN_DURATION = 0.7;
const CLOSE_DURATION = 0.6;
/** Thread morph durations (s) into / out of the border trace. */
const THREAD_IN = 0.55;
const THREAD_OUT = 0.6;
/** Distance of the traced border outside the panel edge (px). */
const BORDER_OFFSET = 10;

const FOCUSABLE = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'audio[controls]',
  'video[controls]',
  'summary',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

const PANEL_CLASS = [
  'fixed z-50 mx-auto max-w-5xl overflow-y-auto overscroll-contain',
  'border border-line bg-raised text-fg',
  'top-[calc(12px_+_env(safe-area-inset-top))] bottom-[calc(12px_+_env(safe-area-inset-bottom))]',
  'left-[calc(12px_+_env(safe-area-inset-left))] right-[calc(12px_+_env(safe-area-inset-right))]',
  'md:top-[calc(2.5rem_+_env(safe-area-inset-top))] md:bottom-[calc(2.5rem_+_env(safe-area-inset-bottom))]',
  'md:left-[calc(2rem_+_env(safe-area-inset-left))] md:right-[calc(2rem_+_env(safe-area-inset-right))]',
].join(' ');

type Timeline = ReturnType<typeof gsap.timeline>;

/** Mutable per-mount bookkeeping (kept in a ref; never drives rendering). */
interface Lifecycle {
  closing: boolean;
  /** Engine currently holding our override (null when released). */
  overrideEngine: ThreadEngineAPI | null;
  raised: boolean;
  closeEmitted: boolean;
  /** The close flow already started the post-navigation return guard. */
  returnGuarded: boolean;
  /** Page scroll position while open (locked, so also the position to return to). */
  scrollX: number;
  scrollY: number;
  returnFocus: HTMLElement | null;
  unlockScroll: (() => void) | null;
  timeline: Timeline | null;
  timer: number | null;
}

/* ------------------------------------------------------------------ */
/* Helpers                                                              */
/* ------------------------------------------------------------------ */

const subscribeNever = () => () => {};
/** false during server render / hydration, true on the client — without an effect. */
function useIsClient(): boolean {
  return useSyncExternalStore(
    subscribeNever,
    () => true,
    () => false,
  );
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function isOnScreen(r: DOMRect | null | undefined): r is DOMRect {
  return (
    !!r &&
    r.width > 1 &&
    r.height > 1 &&
    r.bottom > 0 &&
    r.right > 0 &&
    r.top < window.innerHeight &&
    r.left < window.innerWidth
  );
}

/** GSAP vars mapping the panel's identity rect onto `to` (transform-origin 0 0). */
function flipVars(from: DOMRect, to: DOMRect) {
  return {
    x: to.left - from.left,
    y: to.top - from.top,
    scaleX: to.width / from.width,
    scaleY: to.height / from.height,
  };
}

/** Viewport rect of `el` as laid out, ignoring its current transform. */
function untransformedRect(el: HTMLElement): DOMRect {
  const previous = el.style.transform;
  el.style.transform = 'none';
  const rect = el.getBoundingClientRect();
  el.style.transform = previous;
  return rect;
}

/** Locks page scroll on <html>, compensating for the scrollbar so nothing shifts. */
function lockScroll(): () => void {
  const html = document.documentElement;
  const previous = { overflow: html.style.overflow, paddingRight: html.style.paddingRight };
  const widthBefore = html.clientWidth;
  html.style.overflow = 'hidden';
  const gutter = html.clientWidth - widthBefore;
  if (gutter > 0) {
    const current = parseFloat(getComputedStyle(html).paddingRight) || 0;
    html.style.paddingRight = `${current + gutter}px`;
  }
  return () => {
    html.style.overflow = previous.overflow;
    html.style.paddingRight = previous.paddingRight;
  };
}

function focusableIn(root: HTMLElement): HTMLElement[] {
  return Array.from(root.querySelectorAll<HTMLElement>(FOCUSABLE)).filter(
    (el) => !el.closest('[inert]') && el.getClientRects().length > 0,
  );
}

/**
 * Writes `n` points evenly spaced by arc length along the border of the rect
 * (x, y, w, h) into `out`, starting and ending at the top-edge centre and running
 * clockwise — the same polyline as resample(rectBorder(rect, 0, 0), n), but without
 * allocating (it runs every frame of the FLIP).
 */
function writeRectBorder(x: number, y: number, w: number, h: number, n: number, out: Float32Array): void {
  const half = w / 2;
  const perimeter = 2 * (w + h);
  const last = n > 1 ? n - 1 : 1;
  for (let k = 0; k < n; k++) {
    let d = (perimeter * k) / last;
    let px: number;
    let py: number;
    if (d <= half) {
      px = x + half + d;
      py = y;
    } else if ((d -= half) <= h) {
      px = x + w;
      py = y + d;
    } else if ((d -= h) <= w) {
      px = x + w - d;
      py = y + h;
    } else if ((d -= w) <= h) {
      px = x;
      py = y + h - d;
    } else {
      d -= h;
      px = x + Math.min(d, half);
      py = y;
    }
    out[k * 2] = px;
    out[k * 2 + 1] = py;
  }
}

/**
 * Override shape: the panel's border, traced live every frame. Reads the panel's
 * viewport rect (including the animating FLIP transform), converts it to document
 * space and writes the offset border straight into a cached buffer (no allocation).
 * The buffer is reused while the rect is unchanged, so a resting modal costs one rect read.
 */
function createBorderTrace(panel: HTMLElement, engine: ThreadEngineAPI): ShapeFn {
  let cache: Float32Array | null = null;
  let lx = Number.NaN;
  let ly = Number.NaN;
  let lw = Number.NaN;
  let lh = Number.NaN;

  return (ctx, out) => {
    if (panel.isConnected) {
      const r = panel.getBoundingClientRect();
      if (r.width > 0 && r.height > 0) {
        const x = r.left + ctx.scrollX;
        const y = r.top + ctx.scrollY;
        const stale =
          cache === null ||
          cache.length !== out.length ||
          Math.abs(x - lx) > 0.1 ||
          Math.abs(y - ly) > 0.1 ||
          Math.abs(r.width - lw) > 0.1 ||
          Math.abs(r.height - lh) > 0.1;
        if (stale) {
          if (cache === null || cache.length !== out.length) cache = new Float32Array(out.length);
          writeRectBorder(
            x - BORDER_OFFSET,
            y - BORDER_OFFSET,
            r.width + BORDER_OFFSET * 2,
            r.height + BORDER_OFFSET * 2,
            out.length >> 1,
            cache,
          );
          lx = x;
          ly = y;
          lw = r.width;
          lh = r.height;
        }
      }
    }
    if (cache !== null && cache.length === out.length) {
      out.set(cache);
    } else if (engine.positions.length === out.length) {
      out.set(engine.positions);
    }
  };
}

/* ------------------------------------------------------------------ */
/* Lifecycle steps (idempotent; safe to call from the close flow and    */
/* from unmount cleanup in any order)                                   */
/* ------------------------------------------------------------------ */

function releaseOverride(s: Lifecycle, duration: number): void {
  if (s.overrideEngine) {
    s.overrideEngine.setOverride(null, { duration });
    s.overrideEngine = null;
  }
}

function lowerCanvas(s: Lifecycle, thread: RefObject<ThreadHandle>): void {
  if (s.raised) {
    thread.current.raise(false);
    s.raised = false;
  }
}

function emitClose(s: Lifecycle, slug: string): void {
  if (!s.closeEmitted) {
    s.closeEmitted = true;
    emit('project:close', { slug });
  }
}

function cardLink(slug: string): HTMLElement | null {
  const card = findCardElement(slug);
  return (
    card?.querySelector<HTMLElement>(`a[href$="/projects/${CSS.escape(slug)}"]`) ??
    card?.querySelector<HTMLElement>('a[href]') ??
    null
  );
}

function restoreFocus(s: Lifecycle, slug: string, panel: HTMLElement | null): HTMLElement | null {
  const active = document.activeElement;
  // Respect focus the user has deliberately moved elsewhere.
  if (active && active !== document.body && !(panel && panel.contains(active))) return null;
  let target = s.returnFocus;
  if (!target || !target.isConnected) target = cardLink(slug);
  s.returnFocus = null;
  target?.focus({ preventScroll: true });
  return target;
}

/** How long after closing the return guard watches focus and scroll (ms). */
const RETURN_GUARD_MS = 1500;
const USER_INPUT_EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
let cancelReturnGuard: (() => void) | null = null;

/**
 * The page under the modal never moves while it is open (scroll is locked), so after
 * closing the visitor must be exactly where they were, focused on the card. The back
 * navigation can undo both: returning to a URL with a fragment (/#projects) re-runs the
 * fragment handling, which scrolls the section to the top and blurs the focused element
 * when the section is not focusable — the page jumps and the next Tab restarts at the
 * top of the section.
 *
 * For a short window after closing, this puts the scroll position back and refocuses
 * the card whenever focus falls to <body>. It stops at the first sign of the visitor
 * acting (pointer, key, wheel, touch) or focus moving elsewhere on purpose.
 * Module-level: it outlives the modal, which unmounts during that navigation.
 */
function guardReturn(slug: string, target: HTMLElement | null, scrollX: number, scrollY: number): void {
  cancelReturnGuard?.();
  const started = performance.now();
  let raf = 0;
  const resolve = (): HTMLElement | null =>
    target && target.isConnected ? target : (target = cardLink(slug));
  const stop = () => {
    if (raf) cancelAnimationFrame(raf);
    raf = 0;
    for (const type of USER_INPUT_EVENTS) window.removeEventListener(type, stop, true);
    if (cancelReturnGuard === stop) cancelReturnGuard = null;
  };
  const check = () => {
    raf = 0;
    if (Math.abs(window.scrollY - scrollY) > 1 || Math.abs(window.scrollX - scrollX) > 1) {
      window.scrollTo({ left: scrollX, top: scrollY, behavior: 'instant' });
    }
    const active = document.activeElement;
    const card = resolve();
    if (!active || active === document.body) {
      card?.focus({ preventScroll: true });
    } else if (active !== card && !active.closest('[role="dialog"]')) {
      // Focus went somewhere on purpose (another control, a reopened modal…).
      stop();
      return;
    }
    if (performance.now() - started < RETURN_GUARD_MS) raf = requestAnimationFrame(check);
    else stop();
  };
  for (const type of USER_INPUT_EVENTS) {
    window.addEventListener(type, stop, { capture: true, passive: true });
  }
  cancelReturnGuard = stop;
  raf = requestAnimationFrame(check);
}

function CloseIcon() {
  return (
    <svg
      aria-hidden="true"
      viewBox="0 0 16 16"
      width="16"
      height="16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      className="shrink-0 transition-transform duration-300 ease-out group-hover:rotate-90 motion-reduce:transition-none"
    >
      <path d="M3 3l10 10M13 3 3 13" />
    </svg>
  );
}

/* ------------------------------------------------------------------ */
/* Component                                                            */
/* ------------------------------------------------------------------ */

export interface ProjectModalProps {
  slug: string;
  /** id of the case-study title inside `children` (labels the dialog). */
  titleId: string;
  children: ReactNode;
}

export default function ProjectModal({ slug, titleId, children }: ProjectModalProps) {
  const isClient = useIsClient();
  const router = useRouter();
  const thread = useThread();
  const { engine } = thread;

  const backdropRef = useRef<HTMLDivElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const contentRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const threadRef = useRef<ThreadHandle>(thread);
  const life = useRef<Lifecycle>({
    closing: false,
    overrideEngine: null,
    raised: false,
    closeEmitted: false,
    returnGuarded: false,
    scrollX: 0,
    scrollY: 0,
    returnFocus: null,
    unlockScroll: null,
    timeline: null,
    timer: null,
  });

  // Latest thread handle for effects / timers (raise() identity may change per render).
  useLayoutEffect(() => {
    threadRef.current = thread;
  });

  /* ---------------- close flow ---------------- */

  const requestClose = () => {
    const s = life.current;
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    const content = contentRef.current;
    if (s.closing || !panel || !backdrop || !content) return;
    s.closing = true;
    s.timeline?.kill();

    const reduced = prefersReducedMotion();
    const panelRect = untransformedRect(panel);
    const cardRect = findCardElement(slug)?.getBoundingClientRect();
    panel.style.pointerEvents = 'none';

    const finish = () => {
      s.unlockScroll?.();
      s.unlockScroll = null;
      const focusTarget = restoreFocus(s, slug, panel);
      panel.style.visibility = 'hidden';
      const engineReduced = s.overrideEngine?.reducedMotion ?? reduced;
      releaseOverride(s, engineReduced ? 0 : THREAD_OUT);
      // The backdrop (now transparent) keeps swallowing clicks until the route
      // has actually gone back, so a stray click can't start a second navigation.
      s.timer = window.setTimeout(
        () => {
          s.timer = null;
          lowerCanvas(s, threadRef);
          router.back();
          s.returnGuarded = true;
          guardReturn(slug, focusTarget, s.scrollX, s.scrollY);
          emitClose(s, slug);
        },
        engineReduced ? 0 : THREAD_OUT * 1000,
      );
    };

    const tl = gsap.timeline({ onComplete: finish });
    s.timeline = tl;

    if (reduced) {
      tl.to([panel, backdrop], { opacity: 0, duration: 0.25, ease: 'none' }, 0);
    } else if (isOnScreen(cardRect) && panelRect.width > 0 && panelRect.height > 0) {
      tl.to(content, { opacity: 0, duration: 0.2, ease: 'power1.out' }, 0)
        .to(
          panel,
          {
            ...flipVars(panelRect, cardRect),
            transformOrigin: '0 0',
            duration: CLOSE_DURATION,
            ease: 'power3.inOut',
          },
          0.05,
        )
        .to(backdrop, { opacity: 0, duration: 0.5, ease: 'power2.inOut' }, 0.12)
        // Dissolve onto the real card underneath.
        .to(panel, { opacity: 0, duration: 0.2, ease: 'power1.out' }, '>-0.06');
    } else {
      tl.to(content, { opacity: 0, duration: 0.2, ease: 'power1.out' }, 0)
        .to(
          panel,
          { opacity: 0, scale: 0.96, transformOrigin: '50% 50%', duration: 0.4, ease: 'power2.in' },
          0.05,
        )
        .to(backdrop, { opacity: 0, duration: 0.45, ease: 'power2.inOut' }, 0.05);
    }
  };

  const onEscape = useEffectEvent(() => requestClose());

  /* ---------------- open: FLIP, scroll lock, focus, events ---------------- */

  useLayoutEffect(() => {
    const panel = panelRef.current;
    const backdrop = backdropRef.current;
    const content = contentRef.current;
    if (!panel || !backdrop || !content) return;
    const s = life.current;
    s.closing = false;
    s.closeEmitted = false;
    s.returnGuarded = false;

    const active = document.activeElement;
    s.returnFocus =
      active instanceof HTMLElement && active !== document.body && !panel.contains(active)
        ? active
        : null;
    s.scrollX = window.scrollX;
    s.scrollY = window.scrollY;
    s.unlockScroll = lockScroll();

    const reduced = prefersReducedMotion();
    const panelRect = panel.getBoundingClientRect();
    const cardRect = getCardRect(slug);
    const tl = gsap.timeline();
    s.timeline = tl;

    if (reduced) {
      tl.fromTo([backdrop, panel], { opacity: 0 }, { opacity: 1, duration: 0.25, ease: 'none' }, 0);
    } else if (isOnScreen(cardRect) && panelRect.width > 0 && panelRect.height > 0) {
      tl.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.5, ease: 'power2.out' }, 0)
        .fromTo(
          panel,
          { ...flipVars(panelRect, cardRect), transformOrigin: '0 0' },
          {
            x: 0,
            y: 0,
            scaleX: 1,
            scaleY: 1,
            duration: OPEN_DURATION,
            ease: 'expo.out',
            clearProps: 'transform',
          },
          0,
        )
        .fromTo(
          content,
          { opacity: 0, y: 16 },
          { opacity: 1, y: 0, duration: 0.45, ease: 'power2.out', clearProps: 'transform' },
          0.32,
        );
    } else {
      // Direct soft navigation (no card to grow from): settle in from slightly smaller.
      tl.fromTo(backdrop, { opacity: 0 }, { opacity: 1, duration: 0.45, ease: 'power2.out' }, 0)
        .fromTo(
          panel,
          { opacity: 0, scale: 0.96, transformOrigin: '50% 50%' },
          { opacity: 1, scale: 1, duration: 0.5, ease: 'power3.out', clearProps: 'transform' },
          0,
        )
        .fromTo(content, { opacity: 0 }, { opacity: 1, duration: 0.4, ease: 'power2.out' }, 0.15);
    }

    emit('project:open', { slug });

    return () => {
      s.timeline?.kill();
      s.timeline = null;
      if (s.timer !== null) {
        window.clearTimeout(s.timer);
        s.timer = null;
      }
      // Unmounted without finishing the close flow (browser Back, or Strict Mode's
      // dev remount): hand the thread back and undo everything we changed.
      releaseOverride(s, THREAD_OUT);
      lowerCanvas(s, threadRef);
      emitClose(s, slug);
      s.unlockScroll?.();
      s.unlockScroll = null;
      const focusTarget = restoreFocus(s, slug, panel);
      // Browser Back: the same fragment handling may scroll and blur right after this.
      // (After our own close flow the guard is already running with the right position.)
      if (!s.returnGuarded) guardReturn(slug, focusTarget, s.scrollX, s.scrollY);
      s.closing = false;
      gsap.set([panel, backdrop, content], { clearProps: 'opacity,transform,visibility' });
      panel.style.pointerEvents = '';
    };
    // `isClient` only matters if this ever hydrates (refs are null on that first pass).
  }, [slug, isClient]);

  /* ---------------- thread: raise + live border override ---------------- */

  useEffect(() => {
    const panel = panelRef.current;
    const s = life.current;
    if (!engine || !panel || s.closing) return;
    if (!s.raised) {
      threadRef.current.raise(true);
      s.raised = true;
    }
    engine.setOverride(createBorderTrace(panel, engine), {
      duration: engine.reducedMotion ? 0 : THREAD_IN,
    });
    s.overrideEngine = engine;
  }, [engine, isClient]);

  /* ---------------- keyboard: Esc + focus trap ---------------- */

  useEffect(() => {
    const panel = panelRef.current;
    if (!panel) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (life.current.closing) return;
      if (event.key === 'Escape') {
        event.preventDefault();
        onEscape();
        return;
      }
      if (event.key !== 'Tab') return;
      const items = focusableIn(panel);
      if (items.length === 0) {
        event.preventDefault();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      const current = document.activeElement;
      const inside = current instanceof Node && panel.contains(current);
      if (event.shiftKey && (current === first || !inside)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && (current === last || !inside)) {
        event.preventDefault();
        first.focus();
      }
    };

    const onFocusIn = (event: FocusEvent) => {
      if (life.current.closing) return;
      if (event.target instanceof Node && !panel.contains(event.target)) {
        closeRef.current?.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown);
    document.addEventListener('focusin', onFocusIn);
    closeRef.current?.focus({ preventScroll: true });
    return () => {
      document.removeEventListener('keydown', onKeyDown);
      document.removeEventListener('focusin', onFocusIn);
    };
  }, [isClient]);

  if (!isClient) return null;

  // Portalled to <body> so the backdrop (z-40), the raised thread canvas (z-45) and
  // the panel (z-50) share one stacking context regardless of where the slot renders.
  return createPortal(
    <>
      <div
        ref={backdropRef}
        aria-hidden="true"
        data-modal-backdrop=""
        onClick={requestClose}
        className="fixed inset-0 z-40 bg-bg/88"
      />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        data-thread="modal-panel"
        className={PANEL_CLASS}
      >
        <div ref={contentRef}>
          <div className="pointer-events-none sticky top-0 z-10 flex justify-end p-3 sm:p-4">
            <button
              ref={closeRef}
              type="button"
              onClick={requestClose}
              aria-label="Close case study"
              className="group pointer-events-auto inline-flex min-h-11 min-w-11 items-center justify-center gap-3 border border-line bg-raised px-3 text-sm text-fg hover:border-fg focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent"
            >
              <span aria-hidden="true" className="hidden sm:inline">
                Close
              </span>
              <kbd
                aria-hidden="true"
                className="hidden border border-line px-1.5 py-0.5 font-sans text-[0.75rem] leading-none text-muted md:inline"
              >
                Esc
              </kbd>
              <CloseIcon />
            </button>
          </div>
          <div className="px-5 pb-16 sm:px-8 md:px-12 md:pb-20">{children}</div>
        </div>
      </div>
    </>,
    document.body,
  );
}
