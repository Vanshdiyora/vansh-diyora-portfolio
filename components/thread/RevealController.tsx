'use client';

import { useEffect } from 'react';
import { usePathname } from 'next/navigation';
import { on } from '@/lib/events';
import { reportThreadError } from './report';
import type { RevealSession } from './reveal-session';

/**
 * RevealController — `[data-reveal]` elements fade (and rise) in as they enter the
 * viewport. The session (and GSAP with it) is code-split and loaded after hydration:
 * it only ever hides elements that start below the fold, so arriving a moment later
 * changes nothing visible, and it keeps GSAP out of the critical path.
 */
export default function RevealController() {
  const pathname = usePathname();

  useEffect(() => {
    let session: RevealSession | null = null;
    let cancelled = false;
    const offLayout = on('layout:change', () => session?.relayout());
    const offIntro = on('intro:done', () => session?.scanSoon());
    const onBeforePrint = () => session?.revealAll();
    window.addEventListener('beforeprint', onBeforePrint);
    import('./reveal-session').then(
      (mod) => {
        if (cancelled) return;
        session = new mod.RevealSession();
        session.scanSoon();
      },
      (err: unknown) => reportThreadError('reveal controller failed to load', err),
    );
    return () => {
      cancelled = true;
      offLayout();
      offIntro();
      window.removeEventListener('beforeprint', onBeforePrint);
      session?.destroy();
      session = null;
    };
  }, [pathname]);

  return null;
}
