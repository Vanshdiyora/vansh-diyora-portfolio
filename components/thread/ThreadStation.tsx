'use client';
// Dispatcher. Sections render <ThreadStation kind="…" /> as a direct child of their
// `[data-station]` element. This component finds that ancestor and registers the
// station factory for `kind` with the director. It renders an invisible marker only.
import { useEffect, useRef, useState } from 'react';
import type { StationKind } from '@/lib/thread/types';
import { useThreadStation } from './hooks';
import { stationFactory } from './station-registry';

export default function ThreadStation({ kind }: { kind: StationKind }) {
  const markerRef = useRef<HTMLSpanElement>(null);
  const sectionRef = useRef<HTMLElement | null>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const marker = markerRef.current;
    const host = marker?.parentElement?.closest<HTMLElement>('[data-station]') ?? null;
    sectionRef.current = host;
    setReady(host !== null);
  }, []);

  useThreadStation(sectionRef, stationFactory(kind), [kind, ready]);

  return <span ref={markerRef} hidden aria-hidden="true" data-thread-station={kind} />;
}
