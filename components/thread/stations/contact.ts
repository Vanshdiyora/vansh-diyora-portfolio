import { gsap, ScrollTrigger } from '@/lib/gsap';
import { on } from '@/lib/events';
import { envelope } from '@/lib/thread/shapes';
import { clamp, easeInOutCubic, easeOutCubic, rectOf, resample } from '@/lib/thread/geometry';
import type { FrameContext, Path, Rect, StationFactory } from '@/lib/thread/types';
import {
  buildSignatureInto,
  buildSlackLineInto,
  copyPath,
  findSignatureAnchor,
  pointBuffer,
  visibleRect,
} from './signature-common';

/**
 * CONTACT — the thread folds into an envelope around the form.
 *
 *  · The envelope is drawn 14px outside `[data-thread="envelope"]`; its flap opens
 *    (0 → 1) as the box scrolls into view and closes again if the visitor scrolls back
 *    above it.
 *  · On `contact:sent` (emitted by ContactFormClient on a successful send only): the flap
 *    folds shut (0.5s), the envelope FLIES — scaled to .35, tilted −12°, pulled up-right
 *    beyond the viewport, accelerating (0.8s) — then the thread swoops down into the
 *    footer signature (1s). From then on this station's shape IS the footer signature,
 *    so the contact → footer blend is seamless. Fold + fly = 1.3s, matching the form's
 *    SUCCESS_REVEAL_MS before the thank-you appears.
 *  · "Send another message" focuses a form field again → the envelope comes back.
 *  · Reduced motion: flap is simply open; on send the shape switches to the signature.
 *
 * shape() never allocates: the envelope is pre-resampled at FLAP_KEYS flap values in
 * build() and the live flap is a lerp between two neighbouring keyframes (recomputed only
 * when the flap value changed); the flight is an affine transform of that cached buffer.
 */

/** Distance of the envelope outside the form box (px). */
const OUTSET = 14;
/** Keep the envelope's sides at least this far inside the page edges (px). */
const EDGE = 4;
/** Clear space kept between an open flap's tip and content above it (px). */
const FLAP_CLEARANCE = 14;
/** The envelope() tip rises 0.36·h above the top edge at flap 1 and sits 0.52·h below it at 0. */
const TIP_OPEN = 0.36;
const TIP_CLOSED = 0.52;
/**
 * Flap keyframes pre-resampled in build(); the flap moves ≤ 2.75% of h between neighbours.
 * Rest states (closed / open) are keyframes, so they are exact; mid-tween the lerp between
 * neighbours deviates < 8px near the moving tip (measured), well inside the physics lag.
 */
const FLAP_KEYS = 33;

const FLY_SCALE = 0.35;
const FLY_ROTATE = (-12 * Math.PI) / 180;
/** Extra distance beyond the viewport edge where the flight ends (px). */
const FLY_MARGIN = 40;
/** Sideways bow of the swoop back into the footer, as a fraction of the viewport width. */
const LAND_BOW = 0.12;

const OPEN_SECONDS = 1.1;
const CLOSE_SECONDS = 0.45;
const FOLD_SECONDS = 0.5;
const FLY_SECONDS = 0.8;
const LAND_SECONDS = 1.0;
/** When the visitor starts another message, let the thread arrive before the flap opens. */
const REOPEN_DELAY = 0.35;

/** Content that the open flap must not reach (outside the envelope box). */
const CONTENT_SELECTOR =
  'h1,h2,h3,h4,h5,h6,p,dl,dt,dd,ul,ol,li,a,button,label,input,textarea,select,img,svg,figure,blockquote,table';
/** Form fields whose focus means the form is back in its editable state. */
const FIELD_SELECTOR = 'input:not([type="hidden"]), textarea, select';

type Mode = 'envelope' | 'sending' | 'signed';

/**
 * Lowest document-space y the open flap may reach: the section's own top, or the bottom of
 * any visible content that lies above the envelope and overlaps it horizontally.
 */
function flapCeiling(section: HTMLElement, box: HTMLElement, outer: Rect): number {
  let ceiling = rectOf(section).y;
  const sx = window.scrollX;
  const sy = window.scrollY;
  const left = outer.x;
  const right = outer.x + outer.w;
  for (const node of section.querySelectorAll<HTMLElement>(CONTENT_SELECTOR)) {
    if (box.contains(node)) continue;
    const r = node.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    if (r.right + sx <= left || r.left + sx >= right) continue;
    const top = r.top + sy;
    if (top >= outer.y) continue;
    const bottom = r.bottom + sy;
    if (bottom > ceiling) ceiling = bottom;
  }
  return ceiling + FLAP_CLEARANCE;
}

export const contactStation: StationFactory = (el, api) => {
  const { engine } = api;
  const reduced = engine.reducedMotion;
  const box = el.querySelector<HTMLElement>('[data-thread="envelope"]');

  // Live state (tweened by GSAP; read in shape()).
  const state = { flap: reduced ? 1 : 0, fly: 0, land: 0 };
  let mode: Mode = 'envelope';
  let lastFlap = -1;

  // Cached geometry (rebuilt in build()).
  let n = 0;
  let hasEnvelope = false;
  let keys: Path | null = null; // FLAP_KEYS × 2n floats
  let env: Path | null = null; // envelope at the current flap
  let sig: Path | null = null; // footer signature
  let hasSignature = false;
  let fallback: Path | null = null; // no envelope box: a slack line across the section
  let cx = 0;
  let cy = 0;
  let radius = 0;

  let flapTween: gsap.core.Tween | null = null;
  let sequence: gsap.core.Timeline | null = null;
  let disposed = false;

  const wake = () => {
    if (!disposed) engine.wake();
  };

  /* ----------------------------- geometry ----------------------------- */

  function refreshEnvelope(): void {
    if (!keys || !env) return;
    const f = clamp(state.flap, 0, 1);
    if (f === lastFlap) return;
    lastFlap = f;
    const size = env.length;
    const at = f * (FLAP_KEYS - 1);
    const k0 = Math.min(FLAP_KEYS - 2, Math.floor(at));
    const t = at - k0;
    const a = k0 * size;
    const b = a + size;
    for (let i = 0; i < size; i++) env[i] = keys[a + i] + (keys[b + i] - keys[a + i]) * t;
  }

  /** The envelope `t` (0..1) of the way through its flight, written into `out`. */
  function writeFlown(ctx: FrameContext, t: number, out: Path): void {
    const src = env!;
    const grow = easeOutCubic(t); // shrink + tilt early, as the envelope lifts off
    const move = t * t; // ease-in: accelerates away
    const s = 1 + (FLY_SCALE - 1) * grow;
    const angle = FLY_ROTATE * grow;
    const cos = Math.cos(angle) * s;
    const sin = Math.sin(angle) * s;
    const reach = radius * FLY_SCALE + FLY_MARGIN;
    const tx = ctx.scrollX + ctx.vw + reach;
    const ty = ctx.scrollY - reach;
    const px = cx + (tx - cx) * move;
    const py = cy + (ty - cy) * move;
    const m = Math.min(src.length, out.length);
    for (let i = 0; i + 1 < m; i += 2) {
      const dx = src[i] - cx;
      const dy = src[i + 1] - cy;
      out[i] = px + dx * cos - dy * sin;
      out[i + 1] = py + dx * sin + dy * cos;
    }
    for (let i = m; i + 1 < out.length; i += 2) {
      out[i] = out[m - 2];
      out[i + 1] = out[m - 1];
    }
  }

  /* ---------------------------- choreography --------------------------- */

  function tweenFlap(to: number, duration: number, ease: string, delay = 0): void {
    flapTween?.kill();
    flapTween = null;
    if (reduced) return; // flap stays open
    if (state.flap === to && delay === 0) return;
    flapTween = gsap.to(state, {
      flap: to,
      duration,
      delay,
      ease,
      overwrite: false,
      onUpdate: wake,
      onComplete: () => {
        flapTween = null;
      },
    });
  }

  function openFlap(): void {
    if (mode !== 'envelope') return;
    tweenFlap(1, OPEN_SECONDS, 'power3.out');
  }

  function closeFlap(): void {
    if (mode !== 'envelope') return;
    tweenFlap(0, CLOSE_SECONDS, 'power2.inOut');
  }

  function onSent(): void {
    if (mode !== 'envelope') return;
    flapTween?.kill();
    flapTween = null;
    sequence?.kill();
    sequence = null;

    if (reduced || !hasEnvelope) {
      mode = 'signed';
      state.fly = 0;
      state.land = 0;
      wake();
      return;
    }

    mode = 'sending';
    state.fly = 0;
    state.land = 0;
    sequence = gsap
      .timeline({ onUpdate: wake })
      .to(state, { flap: 0, duration: FOLD_SECONDS, ease: 'power2.inOut' })
      .to(state, { fly: 1, duration: FLY_SECONDS, ease: 'none' })
      .to(state, { land: 1, duration: LAND_SECONDS, ease: 'none' })
      .call(() => {
        sequence = null;
        mode = 'signed';
        wake();
      });
    wake();
  }

  /** The visitor starts another message ("Send another message" focuses a field). */
  function onFocusIn(event: FocusEvent): void {
    if (mode === 'envelope') return;
    const target = event.target;
    if (!(target instanceof Element) || !target.matches(FIELD_SELECTOR)) return;
    if (target.closest('[inert]')) return;
    sequence?.kill();
    sequence = null;
    mode = 'envelope';
    state.fly = 0;
    state.land = 0;
    if (reduced) {
      state.flap = 1;
    } else {
      state.flap = 0;
      tweenFlap(1, OPEN_SECONDS, 'power3.out', REOPEN_DELAY);
    }
    wake();
  }

  /* ------------------------------ wiring ------------------------------- */

  const offSent = on('contact:sent', onSent);
  box?.addEventListener('focusin', onFocusIn);

  let trigger: ScrollTrigger | null = null;
  if (box && !reduced) {
    trigger = ScrollTrigger.create({
      trigger: box,
      start: 'top 92%',
      onEnter: openFlap,
      onLeaveBack: closeFlap,
    });
    // Arriving already scrolled past (reload, deep link): open without animating.
    if (trigger.progress > 0 || trigger.scroll() >= trigger.start) {
      state.flap = 1;
    }
  }

  return {
    id: 'contact',
    physics: { stiffness: 0.14, damping: 0.84 },

    build(count) {
      n = count;
      const size = Math.max(2, n) * 2;

      sig = pointBuffer(sig, n);
      hasSignature = buildSignatureInto(findSignatureAnchor(), n, sig);

      const inner = visibleRect(box);
      if (!inner) {
        hasEnvelope = false;
        keys = null;
        env = null;
        fallback = pointBuffer(fallback, n);
        const r = rectOf(el);
        buildSlackLineInto(r, r.y + r.h * 0.5, n, fallback);
        return;
      }

      // Outset rect, kept inside the page horizontally.
      const pageW = document.documentElement.clientWidth;
      const x0 = Math.max(EDGE, inner.x - OUTSET);
      const x1 = Math.max(x0 + 1, Math.min(pageW - EDGE, inner.x + inner.w + OUTSET));
      const outer: Rect = { x: x0, y: inner.y - OUTSET, w: x1 - x0, h: inner.h + OUTSET * 2 };

      // Cap the open flap so its tip never reaches content above the envelope.
      const room = Math.max(0, outer.y - flapCeiling(el, box!, outer));
      const rise = Math.min(TIP_OPEN * outer.h, room);
      const flapMax = clamp((TIP_CLOSED * outer.h + rise) / ((TIP_OPEN + TIP_CLOSED) * outer.h), 0, 1);

      if (!keys || keys.length !== FLAP_KEYS * size) keys = new Float32Array(FLAP_KEYS * size);
      for (let k = 0; k < FLAP_KEYS; k++) {
        const path = envelope(outer, (flapMax * k) / (FLAP_KEYS - 1));
        resample(path, n, keys.subarray(k * size, (k + 1) * size));
      }
      env = pointBuffer(env, n);
      lastFlap = -1;

      cx = outer.x + outer.w / 2;
      cy = outer.y + outer.h / 2;
      radius = Math.hypot(outer.w, outer.h) / 2;
      hasEnvelope = true;
    },

    shape(ctx, out) {
      if (!hasEnvelope || !env) {
        if (mode !== 'envelope' && hasSignature && sig) copyPath(sig, out);
        else if (fallback) copyPath(fallback, out);
        return;
      }

      refreshEnvelope();

      if (mode === 'signed') {
        copyPath(hasSignature && sig ? sig : env, out);
        return;
      }

      if (mode === 'sending' && state.land > 0) {
        // Swoop from beyond the top-right corner down into the footer signature.
        writeFlown(ctx, 1, out);
        const dest = hasSignature && sig ? sig : env;
        const e = easeInOutCubic(clamp(state.land, 0, 1));
        const bow = Math.sin(Math.PI * e) * LAND_BOW * ctx.vw;
        const m = Math.min(dest.length, out.length);
        for (let i = 0; i + 1 < m; i += 2) {
          out[i] = out[i] + (dest[i] - out[i]) * e - bow;
          out[i + 1] = out[i + 1] + (dest[i + 1] - out[i + 1]) * e;
        }
        return;
      }

      if (mode === 'sending' && state.fly > 0) {
        writeFlown(ctx, clamp(state.fly, 0, 1), out);
        return;
      }

      copyPath(env, out);
    },

    dispose() {
      disposed = true;
      offSent();
      box?.removeEventListener('focusin', onFocusIn);
      trigger?.kill();
      trigger = null;
      flapTween?.kill();
      flapTween = null;
      sequence?.kill();
      sequence = null;
    },
  };
};
