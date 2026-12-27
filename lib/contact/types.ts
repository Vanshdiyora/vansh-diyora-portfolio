/**
 * Wire types shared by the contact API route (`app/api/contact/route.ts`) and the
 * client form. Type-only module: importing it adds nothing to the client bundle.
 */

/** User-facing fields that can carry an inline validation error. */
export type ContactField = 'name' | 'email' | 'message';

export type FieldErrors = Partial<Record<ContactField, string>>;

/**
 * Machine-readable failure codes. The JSON API returns them as `error`; no-JS form
 * posts are redirected to `/contact/error?reason=<code>`.
 */
export type ContactErrorCode =
  /** Field validation failed (`fieldErrors` says which). */
  | 'invalid'
  /** Too many submissions from this client; see `retryAfter` / the Retry-After header. */
  | 'rate-limited'
  /** Email delivery is not configured on the server (production without RESEND_API_KEY). */
  | 'not-configured'
  /** The email provider rejected the message or timed out. */
  | 'send-failed'
  /** Cross-origin submission. */
  | 'forbidden'
  /** Request body over the size limit. */
  | 'too-large'
  /** Unreadable body (malformed JSON / form data). */
  | 'bad-request'
  /** Content-Type the endpoint does not accept. */
  | 'unsupported';

export type ContactResponse =
  | {
      ok: true;
      /** Present (true) only in development when no RESEND_API_KEY is set: nothing was delivered. */
      dev?: true;
    }
  | {
      ok: false;
      error: ContactErrorCode;
      /** Only with `error: 'invalid'`. */
      fieldErrors?: FieldErrors;
      /** Seconds until another attempt can succeed. Only with `error: 'rate-limited'`. */
      retryAfter?: number;
    };
