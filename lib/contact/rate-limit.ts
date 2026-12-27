/**
 * In-memory sliding-window rate limiter for the contact endpoint.
 *
 * BEST-EFFORT ONLY. State lives in this server instance's memory: on serverless
 * platforms every cold start begins empty and concurrent instances do not share
 * counts, so a determined sender can exceed the limit. It still stops accidental
 * double-submits and naive floods for free. If abuse ever becomes real, swap
 * `contactRateLimiter` for a shared store (e.g. Redis/Upstash) behind the same
 * `check()` signature.
 *
 * Memory is bounded: at most `maxKeys` clients are tracked (least-recently-seen
 * evicted first) and each keeps at most `limit` timestamps.
 */

export interface RateLimitResult {
  /** Whether this attempt is allowed (and was counted). */
  ok: boolean;
  /** Attempts left in the current window after this one. */
  remaining: number;
  /** Seconds until the next attempt can succeed (0 when `ok`). */
  retryAfterSeconds: number;
}

export interface RateLimiterOptions {
  /** Attempts allowed per window. */
  limit: number;
  /** Window length in milliseconds. */
  windowMs: number;
  /** Maximum number of distinct keys kept in memory. */
  maxKeys: number;
}

export interface RateLimiter {
  /** Counts an attempt for `key` and reports whether it is allowed. */
  check(key: string, now?: number): RateLimitResult;
  /** Forgets `key` (e.g. for tests). */
  reset(key: string): void;
}

export function createRateLimiter({ limit, windowMs, maxKeys }: RateLimiterOptions): RateLimiter {
  /** key → ascending attempt timestamps inside the window. Map order = least recently seen first. */
  const hits = new Map<string, number[]>();
  let lastSweep = 0;

  /** Drops keys whose newest attempt has left the window (at most once per window). */
  function sweep(now: number): void {
    if (now - lastSweep < windowMs) return;
    lastSweep = now;
    for (const [key, stamps] of hits) {
      const newest = stamps[stamps.length - 1];
      if (newest === undefined || newest <= now - windowMs) hits.delete(key);
    }
  }

  return {
    check(key, now = Date.now()) {
      sweep(now);

      const windowStart = now - windowMs;
      const stamps = (hits.get(key) ?? []).filter((t) => t > windowStart);

      // Re-insert so the Map's iteration order tracks recency (LRU eviction below).
      hits.delete(key);

      if (stamps.length >= limit) {
        hits.set(key, stamps);
        const oldest = stamps[0] ?? now;
        return {
          ok: false,
          remaining: 0,
          retryAfterSeconds: Math.max(1, Math.ceil((oldest + windowMs - now) / 1000)),
        };
      }

      stamps.push(now);
      hits.set(key, stamps);

      while (hits.size > maxKeys) {
        const leastRecent = hits.keys().next().value;
        if (leastRecent === undefined) break;
        hits.delete(leastRecent);
      }

      return { ok: true, remaining: limit - stamps.length, retryAfterSeconds: 0 };
    },
    reset(key) {
      hits.delete(key);
    },
  };
}

/**
 * 5 accepted submissions per 10 minutes per client IP. Counted only for requests that
 * passed validation, so a visitor fixing a few invalid no-JS posts is not locked out.
 */
export const contactRateLimiter: RateLimiter = createRateLimiter({
  limit: 5,
  windowMs: 10 * 60 * 1000,
  maxKeys: 5000,
});

/** Looser limit on every request, checked before the body is read (floods only). */
export const contactFloodLimiter: RateLimiter = createRateLimiter({
  limit: 30,
  windowMs: 10 * 60 * 1000,
  maxKeys: 5000,
});

function firstEntry(value: string | null): string | null {
  const first = value?.split(',')[0]?.trim();
  return first ? first : null;
}

/**
 * Best-effort client IP. The left-most `X-Forwarded-For` entry is whatever the client
 * wrote, so it is never trusted. In order:
 *  1. `x-vercel-forwarded-for` — set by Vercel's edge, which overwrites any client value;
 *  2. `x-real-ip` — set (overwritten) by Vercel and by typical nginx / Caddy setups;
 *  3. the RIGHT-most `X-Forwarded-For` entry — the address the nearest proxy saw;
 *  4. a shared bucket.
 * Behind no proxy at all every header is client-controlled; that deployment should put
 * a reverse proxy that sets `x-real-ip` in front (see README).
 */
export function getClientIp(headers: Headers): string {
  const ip =
    firstEntry(headers.get('x-vercel-forwarded-for')) ??
    firstEntry(headers.get('x-real-ip')) ??
    headers
      .get('x-forwarded-for')
      ?.split(',')
      .map((part) => part.trim())
      .filter(Boolean)
      .pop() ??
    'unknown';
  return ip.slice(0, 64);
}
