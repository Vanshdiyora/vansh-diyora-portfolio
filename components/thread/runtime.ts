/**
 * The thread runtime: engine, director, station factories and GSAP. Loaded with a
 * dynamic import() from ThreadRoot after hydration, so none of it (≈ 95 KB gzip) is on
 * the critical path of first paint / LCP. Nothing in the initial bundle may import these
 * modules statically.
 */
export { createThreadEngine } from '@/lib/thread/engine';
export { ThreadDirector } from './director';
export { STATION_FACTORIES } from './stations';
