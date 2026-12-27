/**
 * Tiny typed event bus for cross-component signals (UI ↔ thread choreography).
 * Client-only; safe to import on the server (no side effects).
 */
export interface SiteEvents {
  /** Contact form delivered successfully → envelope folds and flies away. */
  'contact:sent': void;
  /** A project case study opened (card → modal). */
  'project:open': { slug: string };
  /** A project case study closed. */
  'project:close': { slug: string };
  /** Loader finished; hero content revealed. */
  'intro:done': void;
  /** Theme toggled. */
  'theme:change': { theme: 'light' | 'dark' };
  /** A skill knot was loosened (open) or re-tied (closed). */
  'skills:knot': { index: number; open: boolean };
  /** DOM layout changed in a way that moves thread anchors (filtering, expanding…). */
  'layout:change': void;
}

type Handler<T> = (payload: T) => void;

const handlers = new Map<keyof SiteEvents, Set<Handler<unknown>>>();

export function on<K extends keyof SiteEvents>(type: K, handler: Handler<SiteEvents[K]>): () => void {
  let set = handlers.get(type);
  if (!set) {
    set = new Set();
    handlers.set(type, set);
  }
  set.add(handler as Handler<unknown>);
  return () => {
    set!.delete(handler as Handler<unknown>);
  };
}

export function emit<K extends keyof SiteEvents>(
  type: K,
  ...payload: SiteEvents[K] extends void ? [] : [SiteEvents[K]]
): void {
  const set = handlers.get(type);
  if (!set) return;
  for (const h of [...set]) {
    try {
      h(payload[0]);
    } catch (err) {
      console.error(`[events] handler for "${String(type)}" failed`, err);
    }
  }
}
