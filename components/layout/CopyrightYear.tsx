'use client';

import { useSyncExternalStore } from 'react';

const subscribeNever = () => () => {};
const currentYear = () => new Date().getFullYear();

/**
 * The © year. Pages are prerendered, so the server snapshot is the build year (also
 * what no-JS visitors see); after hydration the visitor's current year replaces it, so
 * a build from late December does not show last year's © all of the next year.
 * useSyncExternalStore swaps the value without a hydration mismatch.
 */
export function CopyrightYear({ buildYear }: { buildYear: number }) {
  const year = useSyncExternalStore(subscribeNever, currentYear, () => buildYear);
  return <>{Math.max(year, buildYear)}</>;
}
