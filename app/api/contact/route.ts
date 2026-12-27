/**
 * POST /api/contact — contact form endpoint.
 *
 * Accepts `application/json` (the enhanced form's fetch) and
 * `application/x-www-form-urlencoded` / `multipart/form-data` (the plain HTML form
 * when JavaScript is unavailable). JSON callers get JSON (`ContactResponse`); form
 * posts get a 303 redirect to /contact/sent or /contact/error?reason=<code>.
 *
 * Pipeline: same-origin check → flood limit → body size guard → parse → zod shape →
 * spam signals (honeypot / too fast / JSON without a render time → pretend success,
 * nothing sent) → validate → submission rate limit (valid messages only) → send.
 *
 * Privacy: never logs message bodies, names or email addresses.
 */
import { contactFloodLimiter, contactRateLimiter, getClientIp } from '@/lib/contact/rate-limit';
import { parseContactPayload } from '@/lib/contact/schema';
import { sendContactMessage } from '@/lib/contact/send';
import type { ContactErrorCode, ContactResponse, FieldErrors } from '@/lib/contact/types';
import { isLikelyBot, readSpamSignals, validateContact } from '@/lib/contact/validate';
import { siteUrl } from '@/lib/site';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** Generous for a 4000-character message (even fully multi-byte and URL-encoded) plus fields. */
const MAX_BODY_BYTES = 16 * 1024;

type BodyKind = 'json' | 'urlencoded' | 'multipart';

type Outcome =
  | { ok: true; dev?: boolean }
  | {
      ok: false;
      status: number;
      error: ContactErrorCode;
      fieldErrors?: FieldErrors;
      retryAfter?: number;
    };

// ─── request helpers ────────────────────────────────────────────────────────

function getBodyKind(contentType: string): BodyKind | null {
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? '';
  if (mime === 'application/json' || mime.endsWith('+json')) return 'json';
  if (mime === 'application/x-www-form-urlencoded') return 'urlencoded';
  if (mime === 'multipart/form-data') return 'multipart';
  return null;
}

function hostOf(value: string): string | null {
  try {
    return new URL(value).host.toLowerCase();
  } catch {
    return null;
  }
}

/** Hosts this request may legitimately originate from (handles reverse proxies). */
function allowedHosts(request: Request): Set<string> {
  const hosts = new Set<string>();
  const add = (value: string | null) => {
    if (!value) return;
    for (const part of value.split(',')) {
      const host = part.trim().toLowerCase();
      if (host) hosts.add(host);
    }
  };
  add(request.headers.get('x-forwarded-host'));
  add(request.headers.get('host'));
  add(hostOf(request.url));
  add(hostOf(siteUrl));
  return hosts;
}

/**
 * Rejects submissions made from other sites. Browsers send `Origin` on every POST;
 * when it is present it must match this host. Without a usable Origin, fall back to
 * Fetch Metadata. Non-browser clients sending neither are allowed (they are still
 * rate-limited and validated).
 */
function isCrossOrigin(request: Request): boolean {
  const origin = request.headers.get('origin');
  if (origin && origin !== 'null') {
    const host = hostOf(origin);
    return host === null || !allowedHosts(request).has(host);
  }
  return request.headers.get('sec-fetch-site') === 'cross-site';
}

/** Reads at most `limit` bytes of the body; returns null when it is larger. */
async function readBody(request: Request, limit: number): Promise<Uint8Array<ArrayBuffer> | null> {
  const declared = Number(request.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) return null;
  if (!request.body) return new Uint8Array(0);

  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > limit) {
      await reader.cancel().catch(() => undefined);
      return null;
    }
    chunks.push(value);
  }

  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

async function parseBody(
  bytes: Uint8Array<ArrayBuffer>,
  kind: BodyKind,
  contentType: string,
): Promise<Record<string, unknown> | null> {
  try {
    if (kind === 'json') {
      const value: unknown = JSON.parse(new TextDecoder().decode(bytes));
      return typeof value === 'object' && value !== null && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null;
    }
    if (kind === 'urlencoded') {
      return Object.fromEntries(new URLSearchParams(new TextDecoder().decode(bytes)));
    }
    const form = await new Response(bytes, { headers: { 'content-type': contentType } }).formData();
    const fields: Record<string, unknown> = {};
    for (const [key, value] of form.entries()) {
      if (typeof value === 'string' && !Object.prototype.hasOwnProperty.call(fields, key)) {
        fields[key] = value;
      }
    }
    return fields;
  } catch {
    return null;
  }
}

// ─── responses ──────────────────────────────────────────────────────────────

const NO_STORE = { 'Cache-Control': 'no-store' } as const;

function jsonResponse(outcome: Outcome): Response {
  if (outcome.ok) {
    const body: ContactResponse = outcome.dev ? { ok: true, dev: true } : { ok: true };
    return Response.json(body, { status: 200, headers: NO_STORE });
  }

  const body: ContactResponse = { ok: false, error: outcome.error };
  if (outcome.fieldErrors) body.fieldErrors = outcome.fieldErrors;
  if (outcome.retryAfter !== undefined) body.retryAfter = outcome.retryAfter;

  const headers: Record<string, string> = { ...NO_STORE };
  if (outcome.retryAfter !== undefined) headers['Retry-After'] = String(outcome.retryAfter);
  return Response.json(body, { status: outcome.status, headers });
}

/** No-JS form posts: Post/Redirect/Get to a static confirmation or error page. */
function redirectResponse(outcome: Outcome): Response {
  const location = outcome.ok
    ? '/contact/sent'
    : `/contact/error?reason=${encodeURIComponent(outcome.error)}`;
  return new Response(null, { status: 303, headers: { ...NO_STORE, Location: location } });
}

// ─── handler ────────────────────────────────────────────────────────────────

async function handle(request: Request, kind: BodyKind, contentType: string): Promise<Outcome> {
  if (isCrossOrigin(request)) return { ok: false, status: 403, error: 'forbidden' };

  const ip = getClientIp(request.headers);
  const flood = contactFloodLimiter.check(ip);
  if (!flood.ok) {
    return { ok: false, status: 429, error: 'rate-limited', retryAfter: flood.retryAfterSeconds };
  }

  let bytes: Uint8Array<ArrayBuffer> | null;
  try {
    bytes = await readBody(request, MAX_BODY_BYTES);
  } catch {
    return { ok: false, status: 400, error: 'bad-request' };
  }
  if (bytes === null) return { ok: false, status: 413, error: 'too-large' };

  const body = await parseBody(bytes, kind, contentType);
  // zod: known fields only, each coerced to a string (see lib/contact/schema.ts).
  const payload = body === null ? null : parseContactPayload(body);
  if (payload === null) return { ok: false, status: 400, error: 'bad-request' };

  // Bots get the same answer as people; nothing is sent and nothing reveals why.
  if (isLikelyBot(readSpamSignals(payload), Date.now(), { requireTimestamp: kind === 'json' })) {
    return { ok: true };
  }

  const result = validateContact(payload);
  if (!result.ok) {
    return { ok: false, status: 400, error: 'invalid', fieldErrors: result.fieldErrors };
  }

  // Only messages that would actually be sent use up the per-visitor quota.
  const limit = contactRateLimiter.check(ip);
  if (!limit.ok) {
    return { ok: false, status: 429, error: 'rate-limited', retryAfter: limit.retryAfterSeconds };
  }

  const sent = await sendContactMessage(result.data);
  if (sent.ok) return { ok: true, dev: sent.dev };

  if (sent.error === 'not-configured') {
    console.error('[contact] RESEND_API_KEY is not set — contact form delivery is disabled.');
    return { ok: false, status: 503, error: 'not-configured' };
  }

  console.error(`[contact] delivery failed: ${sent.detail ?? 'unknown error'}`);
  return { ok: false, status: 502, error: 'send-failed' };
}

export async function POST(request: Request): Promise<Response> {
  const contentType = request.headers.get('content-type') ?? '';
  const kind = getBodyKind(contentType);

  if (kind === null) {
    return Response.json({ ok: false, error: 'unsupported' } satisfies ContactResponse, {
      status: 415,
      headers: {
        ...NO_STORE,
        'Accept-Post': 'application/json, application/x-www-form-urlencoded, multipart/form-data',
      },
    });
  }

  const outcome = await handle(request, kind, contentType);
  return kind === 'json' ? jsonResponse(outcome) : redirectResponse(outcome);
}
