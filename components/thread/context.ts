'use client';

import { createContext, useContext, useSyncExternalStore } from 'react';
import type { ThreadEngineAPI } from '@/lib/thread/types';
import type { ThreadDirector } from './director';

/**
 * Thread runtime shared through React context.
 *
 * The context carries a tiny external store (not the engine itself) so the engine can be
 * created inside an effect and published without a cascading setState; consumers read it
 * with useSyncExternalStore.
 */

export type ThreadStatus = 'pending' | 'ready' | 'unsupported';

export interface ThreadRuntime {
  /** null until ready (and always null without canvas support). */
  engine: ThreadEngineAPI | null;
  director: ThreadDirector | null;
  status: ThreadStatus;
}

export interface ThreadRuntimeStore {
  get(): ThreadRuntime;
  set(next: ThreadRuntime): void;
  subscribe(listener: () => void): () => void;
}

export const PENDING_RUNTIME: ThreadRuntime = Object.freeze({
  engine: null,
  director: null,
  status: 'pending',
});

export const UNSUPPORTED_RUNTIME: ThreadRuntime = Object.freeze({
  engine: null,
  director: null,
  status: 'unsupported',
});

export function createThreadRuntimeStore(): ThreadRuntimeStore {
  let current: ThreadRuntime = PENDING_RUNTIME;
  const listeners = new Set<() => void>();
  return {
    get: () => current,
    set: (next) => {
      if (
        next.engine === current.engine &&
        next.director === current.director &&
        next.status === current.status
      ) {
        return;
      }
      current = next;
      for (const listener of [...listeners]) listener();
    },
    subscribe: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
  };
}

/** Used outside <ThreadRoot>: stays pending forever, so hooks degrade to no-ops. */
const detachedStore = createThreadRuntimeStore();

export const ThreadContext = createContext<ThreadRuntimeStore>(detachedStore);

const getServerRuntime = (): ThreadRuntime => PENDING_RUNTIME;

export function useThreadRuntime(): ThreadRuntime {
  const store = useContext(ThreadContext);
  return useSyncExternalStore(store.subscribe, store.get, getServerRuntime);
}

/* ------------------------------------------------------------------ */
/* Raised canvas (modal stacking)                                      */
/* ------------------------------------------------------------------ */

let raiseCount = 0;

/**
 * Ref-counted toggle for `<html data-thread-raised="true">`, which lifts the canvas above
 * the modal backdrop. Every raise(true) must be paired with one raise(false).
 */
export function raiseThread(on: boolean): void {
  if (typeof document === 'undefined') return;
  raiseCount = Math.max(0, raiseCount + (on ? 1 : -1));
  const root = document.documentElement;
  if (raiseCount > 0) root.dataset.threadRaised = 'true';
  else delete root.dataset.threadRaised;
}

/* ------------------------------------------------------------------ */
/* Reduced motion                                                      */
/* ------------------------------------------------------------------ */

export const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia(REDUCED_MOTION_QUERY).matches
  );
}

export function subscribeReducedMotion(listener: () => void): () => void {
  if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return () => {};
  const query = window.matchMedia(REDUCED_MOTION_QUERY);
  query.addEventListener('change', listener);
  return () => query.removeEventListener('change', listener);
}
