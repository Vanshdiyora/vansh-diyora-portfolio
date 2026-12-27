'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { gsap, ScrollTrigger } from '@/lib/gsap';
import { on } from '@/lib/events';
import { prefersReducedMotion } from './context';
import { reportThreadError } from './director';

/**
 * RevealController — `[data-reveal]` elements fade (and, with motion, rise 24px) in as
 * they enter the viewport. Only elements that start BELOW the fold are ever hidden, and
 * only once GSAP has accepted them, so content is never left invisible: anything in view
 * or above at scan time is left untouched, and every failure path restores visibility.
 */

const SELECTOR = '[data-reveal]';
const HERO_SELECTOR = '[data-station="hero"], #hero';
const RISE_PX = 24;
/** Trigger line, as a ScrollTrigger start position. */
const START = 'top 92%';
/** Elements whose top is above this fraction of the viewport count as "in view". */
const FOLD = 0.98;

/** Elements that are visible for good (revealed, or never hidden). Survives route changes. */
const settled = new WeakSet<HTMLElement>();

/** Make elements visible right now. `rose` = they were given a y offset. */
function restore(elements: ReadonlyMap<HTMLElement, boolean>): void {
  for (const [el, rose] of elements) {
    try {
      gsap.killTweensOf(el);
      if (rose) gsap.set(el, { y: 0 });
      gsap.set(el, { clearProps: 'opacity' });
    } catch {
      el.style.opacity = '';
    }
  }
}

class RevealSession {
  /** Hidden, waiting to enter → whether it rises (true) or only fades (false). */
  private readonly pending = new Map<HTMLElement, boolean>();
  private triggers: ScrollTrigger[] = [];
  private frameId = 0;
  private destroyed = false;

  /** Scan after layout settles (route scroll restoration, hydration). */
  scanSoon(): void {
    if (this.destroyed || this.frameId) return;
    this.frameId = requestAnimationFrame(() => {
      this.frameId = requestAnimationFrame(() => {
        this.frameId = 0;
        this.scan();
      });
    });
  }

  /** Layout moved: pending triggers re-measure, new elements get picked up. */
  relayout(): void {
    if (this.destroyed) return;
    for (const trigger of this.triggers) trigger.refresh();
    this.scanSoon();
  }

  /** Show everything still waiting, immediately and for good (e.g. before printing). */
  revealAll(): void {
    for (const el of this.pending.keys()) settled.add(el);
    restore(this.pending);
    this.pending.clear();
  }

  destroy(): void {
    if (this.destroyed) return;
    this.destroyed = true;
    if (this.frameId) cancelAnimationFrame(this.frameId);
    this.frameId = 0;
    for (const trigger of this.triggers.splice(0)) trigger.kill();
    // Anything still waiting is made visible; a later scan may pick it up again.
    restore(this.pending);
    this.pending.clear();
  }

  private scan(): void {
    if (this.destroyed) return;
    const vh = window.innerHeight;
    const introActive = document.documentElement.classList.contains('intro');
    const reduced = prefersReducedMotion();
    const fresh = new Map<HTMLElement, boolean>();

    for (const el of Array.from(document.querySelectorAll<HTMLElement>(SELECTOR))) {
      if (settled.has(el) || this.pending.has(el)) continue;
      // Never animate the hero behind the intro (the intro itself reveals it).
      if (introActive && el.closest(HERO_SELECTOR)) {
        settled.add(el);
        continue;
      }
      const rect = el.getBoundingClientRect();
      // Not rendered (display: none): decide later, when it is.
      if (rect.width === 0 && rect.height === 0) continue;
      // In view or above the viewport: leave untouched.
      if (rect.top < vh * FOLD) {
        settled.add(el);
        continue;
      }
      // Cards are swung by the projects station (GSAP rotation on the article): fade only.
      fresh.set(el, !reduced && !el.matches('[data-project-card]'));
    }
    if (fresh.size === 0) return;

    try {
      for (const [el, rise] of fresh) {
        gsap.set(el, rise ? { opacity: 0, y: RISE_PX } : { opacity: 0 });
        this.pending.set(el, rise);
      }
      const reveal = (targets: Element[]) => this.reveal(targets, reduced);
      const created = ScrollTrigger.batch([...fresh.keys()], {
        start: START,
        once: true,
        onEnter: reveal,
        // A jump past the whole element (anchor link, End key) still reveals it.
        onLeave: reveal,
        onEnterBack: reveal,
      });
      this.triggers.push(...created);
    } catch (err) {
      reportThreadError('reveal setup failed', err);
      restore(fresh);
      for (const el of fresh.keys()) {
        this.pending.delete(el);
        settled.add(el);
      }
    }
  }

  private reveal(targets: readonly Element[], reduced: boolean): void {
    const risers: HTMLElement[] = [];
    const faders: HTMLElement[] = [];
    const batch = new Map<HTMLElement, boolean>();
    for (const target of targets) {
      if (!(target instanceof HTMLElement)) continue;
      const rise = this.pending.get(target);
      if (rise === undefined) continue;
      this.pending.delete(target);
      settled.add(target);
      batch.set(target, rise);
      (rise ? risers : faders).push(target);
    }
    if (batch.size === 0) return;

    const duration = reduced ? 0.5 : 0.9;
    const ease = reduced ? 'power1.out' : 'power3.out';
    const clearOpacity = (els: HTMLElement[]) => () => {
      gsap.set(els, { clearProps: 'opacity' });
    };
    try {
      if (risers.length) {
        gsap.to(risers, {
          opacity: 1,
          y: 0,
          duration,
          ease,
          stagger: 0.08,
          overwrite: 'auto',
          onComplete: clearOpacity(risers),
        });
      }
      if (faders.length) {
        gsap.to(faders, {
          opacity: 1,
          duration,
          ease,
          stagger: 0.08,
          overwrite: 'auto',
          onComplete: clearOpacity(faders),
        });
      }
    } catch (err) {
      reportThreadError('reveal animation failed', err);
      restore(batch);
    }
  }
}

export default function RevealController() {
  const pathname = usePathname();

  useEffect(() => {
    const session = new RevealSession();
    session.scanSoon();
    const offLayout = on('layout:change', () => session.relayout());
    const offIntro = on('intro:done', () => session.scanSoon());
    const onBeforePrint = () => session.revealAll();
    window.addEventListener('beforeprint', onBeforePrint);
    return () => {
      offLayout();
      offIntro();
      window.removeEventListener('beforeprint', onBeforePrint);
      session.destroy();
    };
  }, [pathname]);

  return null;
}
