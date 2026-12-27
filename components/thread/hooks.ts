'use client';

import { useEffect, useMemo, useRef } from 'react';
import type { DependencyList, RefObject } from 'react';
import type { Station, StationFactory, ThreadEngineAPI } from '@/lib/thread/types';
import { raiseThread, useThreadRuntime } from './context';
import { reportThreadError } from './director';

export interface ThreadHandle {
  /** null until the engine has mounted (and always null without canvas support). */
  engine: ThreadEngineAPI | null;
  /** Raise the canvas above the modal backdrop (below the modal panel) while true. */
  raise(on: boolean): void;
  /** Ask the director to rebuild all station geometry (layout changed). */
  invalidate(): void;
}

export function useThread(): ThreadHandle {
  const { engine, director } = useThreadRuntime();
  return useMemo<ThreadHandle>(
    () => ({
      engine,
      raise: raiseThread,
      invalidate: () => {
        director?.invalidate();
      },
    }),
    [engine, director],
  );
}

/**
 * Register a station for the element in `ref`. The factory is (re)invoked when the
 * engine is ready or deps change; the station unregisters on unmount.
 */
export function useThreadStation<T extends HTMLElement>(
  ref: RefObject<T | null>,
  factory: StationFactory,
  deps: DependencyList = [],
): void {
  const { engine, director } = useThreadRuntime();

  // Always call the latest factory without making its identity a dependency.
  const factoryRef = useRef(factory);
  useEffect(() => {
    factoryRef.current = factory;
  });

  useEffect(() => {
    const el = ref.current;
    if (!engine || !director || !el) return;

    let station: Station;
    try {
      station = factoryRef.current(el, {
        engine,
        invalidate: () => director.invalidate(),
      });
    } catch (err) {
      reportThreadError('station factory failed', err);
      return;
    }

    const unregister = director.register(station, el);
    return () => {
      unregister();
      try {
        station.dispose?.();
      } catch (err) {
        reportThreadError(`station "${station.id}" dispose() failed`, err);
      }
    };
    // `deps` is the caller's dependency list (same contract as useEffect's).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [engine, director, ref, ...deps]);
}
