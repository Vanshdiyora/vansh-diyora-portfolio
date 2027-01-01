'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import type { ThreadEngineAPI } from '@/lib/thread/types';
import { watchThreadColors, readThreadColors } from './colors';
import {
  PENDING_RUNTIME,
  ThreadContext,
  UNSUPPORTED_RUNTIME,
  createThreadRuntimeStore,
  prefersReducedMotion,
  subscribeReducedMotion,
} from './context';
import type { ThreadDirector } from './director';
import IntroController from './IntroController';
import RevealController from './RevealController';
import { reportThreadError } from './report';
import { installStationFactories } from './station-registry';

/** Pointer-downs on interactive UI never grab the thread. */
const NO_GRAB_SELECTOR = [
  'a',
  'button',
  'input',
  'textarea',
  'select',
  'label',
  'summary',
  'iframe',
  '[role="button"]',
  '[role="link"]',
  '[role="tab"]',
  '[role="dialog"]',
  '[contenteditable=""]',
  '[contenteditable="true"]',
  '[data-no-grab]',
  '[data-project-card]',
  '[data-thread="modal-panel"]',
].join(', ');

/** null while hydrating (server snapshot) so the engine is created once, with the real value. */
const getServerReducedMotion = (): boolean | null => null;
const getClientReducedMotion = (): boolean | null => prefersReducedMotion();

/** Probe on a detached canvas so the engine's own getContext() options are not pre-empted. */
function canvasSupported(): boolean {
  try {
    const probe = document.createElement('canvas');
    return typeof probe.getContext === 'function' && probe.getContext('2d') !== null;
  } catch {
    return false;
  }
}

/**
 * The engine, director, stations and GSAP are code-split (./runtime) and fetched after
 * hydration, so they never delay first paint or LCP. One shared promise: StrictMode's
 * double effect and route changes reuse it.
 */
let runtimePromise: Promise<typeof import('./runtime')> | null = null;
function loadRuntime(): Promise<typeof import('./runtime')> {
  if (!runtimePromise) {
    runtimePromise = import('./runtime').catch((err: unknown) => {
      runtimePromise = null;
      throw err;
    });
  }
  return runtimePromise;
}

export default function ThreadRoot({ children }: { children: ReactNode }) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [store] = useState(createThreadRuntimeStore);
  const reducedMotion = useSyncExternalStore(
    subscribeReducedMotion,
    getClientReducedMotion,
    getServerReducedMotion,
  );

  useEffect(() => {
    if (reducedMotion === null) return;
    const canvas = canvasRef.current;
    if (!canvas) return;

    if (!canvasSupported()) {
      store.set(UNSUPPORTED_RUNTIME);
      return;
    }

    let cancelled = false;
    let teardown: (() => void) | null = null;

    loadRuntime().then(
      (runtime) => {
        if (cancelled) return;
        installStationFactories(runtime.STATION_FACTORIES);

        let engine: ThreadEngineAPI;
        try {
          engine = runtime.createThreadEngine({
            canvas,
            layer: canvas.parentElement,
            reducedMotion,
            colors: readThreadColors(),
            noGrabSelector: NO_GRAB_SELECTOR,
          });
        } catch (err) {
          reportThreadError('engine could not be created', err);
          store.set(UNSUPPORTED_RUNTIME);
          return;
        }

        let director: ThreadDirector;
        try {
          director = new runtime.ThreadDirector(engine);
        } catch (err) {
          reportThreadError('director could not be created', err);
          engine.destroy();
          store.set(UNSUPPORTED_RUNTIME);
          return;
        }

        // Every animated engine starts undrawn; the IntroController draws it in
        // (loader on the first home visit, a quick continuity draw otherwise).
        if (!reducedMotion) engine.setDrawRange(0, 0);

        const stopColors = watchThreadColors((colors) => engine.setColors(colors));
        store.set({ engine, director, status: 'ready' });

        teardown = () => {
          stopColors();
          store.set(PENDING_RUNTIME);
          director.destroy();
          engine.destroy();
        };
      },
      (err: unknown) => {
        reportThreadError('thread runtime failed to load', err);
        if (!cancelled) store.set(UNSUPPORTED_RUNTIME);
      },
    );

    return () => {
      cancelled = true;
      teardown?.();
      teardown = null;
    };
  }, [reducedMotion, store]);

  return (
    <ThreadContext value={store}>
      {/* The layer scrolls with the page (see .thread-layer): the thread stays glued to the
          content between frames instead of lagging a fixed canvas behind compositor scroll. */}
      <div className="thread-layer" aria-hidden="true">
        <canvas ref={canvasRef} className="thread-canvas" data-thread-canvas aria-hidden="true" />
      </div>
      <IntroController />
      <RevealController />
      {children}
    </ThreadContext>
  );
}
