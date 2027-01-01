'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ReactNode } from 'react';
import { createThreadEngine } from '@/lib/thread/engine';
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
import { ThreadDirector, reportThreadError } from './director';
import IntroController from './IntroController';
import RevealController from './RevealController';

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

    let engine: ThreadEngineAPI;
    try {
      engine = createThreadEngine({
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
      director = new ThreadDirector(engine);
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

    return () => {
      stopColors();
      store.set(PENDING_RUNTIME);
      director.destroy();
      engine.destroy();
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
