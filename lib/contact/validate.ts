/**
 * The single contact-form validator, shared by the client form and the API route so
 * both always agree. Dependency-free on purpose: it ships in the client bundle.
 *
 * Fields:
 *  - name      trimmed, whitespace collapsed, 2–80 characters
 *  - email     trimmed, ≤ 254 characters, pragmatic RFC 5321/5322 shape
 *  - message   trimmed, CRLF → LF, 20–4000 characters, at most 3 links
 *  - company   honeypot — real visitors never see it, so it must stay empty
 *  - startedAt ms epoch of when the form was rendered (too-fast bot check); required on
 *              JSON requests (the enhanced form always sends it), absent on no-JS posts
 *
 * The honeypot and timing are not user-facing errors: the API route checks them with
 * `readSpamSignals` + `isLikelyBot` BEFORE validating, and quietly pretends success.
 */
import type { ContactField, FieldErrors } from './types';

export type { ContactField, FieldErrors } from './types';

export const CONTACT_LIMITS = {
  name: { min: 2, max: 80 },
  email: { max: 254 },
  message: { min: 20, max: 4000 },
  /** Maximum number of URLs allowed in a message. */
  maxLinks: 3,
  /** Submissions faster than this after render are treated as automated. */
  minFillMs: 3000,
} as const;

export const CONTACT_FIELDS: readonly ContactField[] = ['name', 'email', 'message'];

export interface ContactData {
  name: string;
  email: string;
  message: string;
}

export type ContactValidationResult =
  | { ok: true; data: ContactData }
  | { ok: false; fieldErrors: FieldErrors };

export interface SpamSignals {
  /** Trimmed honeypot value ('' for humans). */
  company: string;
  /** When the form was rendered (client clock, ms epoch), if the client sent it. */
  startedAt: number | null;
}

// ─── normalisation ──────────────────────────────────────────────────────────

const BIDI_CONTROLS = new Set([
  0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e, 0x2066, 0x2067, 0x2068, 0x2069,
]);

/**
 * Removes C0/C1 control characters (and, for single-line values, bidi overrides that
 * could spoof the email subject). Newlines and tabs survive only when `multiline`.
 */
function stripControls(value: string, multiline: boolean): string {
  let out = '';
  for (const ch of value) {
    const code = ch.codePointAt(0) ?? 0;
    const isControl = code < 0x20 || (code >= 0x7f && code <= 0x9f);
    if (isControl) {
      if (multiline && (code === 0x0a || code === 0x09)) out += ch;
      else out += ' ';
      continue;
    }
    if (!multiline && BIDI_CONTROLS.has(code)) continue;
    out += ch;
  }
  return out;
}

function readString(source: unknown, key: string): string {
  if (typeof source !== 'object' || source === null) return '';
  if (!Object.prototype.hasOwnProperty.call(source, key)) return '';
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'string' ? value : '';
}

export function normalizeName(value: string): string {
  return stripControls(value, false).replace(/\s+/g, ' ').trim();
}

export function normalizeEmail(value: string): string {
  return stripControls(value, false).trim();
}

export function normalizeMessage(value: string): string {
  return stripControls(value.replace(/\r\n?/g, '\n'), true).trim();
}

// ─── rules ──────────────────────────────────────────────────────────────────

/**
 * Pragmatic address check: dot-atom local part (≤ 64), hostname labels (≤ 63, no
 * leading/trailing hyphen) and an alphabetic or punycode TLD. Rejects quoted local
 * parts, IP literals, whitespace, commas and angle brackets — nothing a real visitor
 * types, and nothing that could smuggle extra recipients into a header.
 */
const EMAIL_PATTERN =
  /^(?=[^@]{1,64}@)[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[A-Za-z0-9!#$%&'*+/=?^_`{|}~-]+)*@(?:[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?\.)+(?:[A-Za-z]{2,63}|xn--[A-Za-z0-9-]{1,59})$/;

const LINK_PATTERN = /(?:\bhttps?:\/\/|\bwww\.)[^\s<>"']+|\[url[=\]]/gi;
const HAS_LINK = /\bhttps?:\/\/|\bwww\./i;
const HAS_LETTER_OR_DIGIT = /[\p{L}\p{N}]/u;

const numberFormat = new Intl.NumberFormat('en-US');

/** Number of URLs in a piece of text. */
export function countLinks(text: string): number {
  return text.match(LINK_PATTERN)?.length ?? 0;
}

function nameError(name: string): string | undefined {
  const { min, max } = CONTACT_LIMITS.name;
  if (name.length === 0) return 'Please enter your name.';
  if (name.length < min || !HAS_LETTER_OR_DIGIT.test(name)) {
    return `Please enter your name (at least ${min} characters).`;
  }
  if (name.length > max) return `Please keep your name to ${max} characters or fewer.`;
  if (HAS_LINK.test(name)) return 'Please enter just your name, without links.';
  return undefined;
}

function emailError(email: string): string | undefined {
  if (email.length === 0) return 'Please enter your email address.';
  if (email.length > CONTACT_LIMITS.email.max) return 'That email address is too long.';
  if (!EMAIL_PATTERN.test(email)) return 'Please enter a valid email address, like name@example.com.';
  return undefined;
}

function messageError(message: string): string | undefined {
  const { min, max } = CONTACT_LIMITS.message;
  if (message.length === 0) return 'Please write a message.';
  if (message.length < min) return `Please write a little more — at least ${min} characters.`;
  if (message.length > max) {
    return `Please keep your message to ${numberFormat.format(max)} characters or fewer.`;
  }
  if (countLinks(message) > CONTACT_LIMITS.maxLinks) {
    return `Please include at most ${CONTACT_LIMITS.maxLinks} links.`;
  }
  return undefined;
}

/** Validates one raw (un-normalised) field value; returns a friendly message or undefined. */
export function validateField(field: ContactField, rawValue: string): string | undefined {
  switch (field) {
    case 'name':
      return nameError(normalizeName(rawValue));
    case 'email':
      return emailError(normalizeEmail(rawValue));
    case 'message':
      return messageError(normalizeMessage(rawValue));
  }
}

/**
 * Validates an untrusted payload (parsed JSON, form data, or the client's own state).
 * Non-string values count as empty. On success the data is normalised.
 */
export function validateContact(input: unknown): ContactValidationResult {
  const data: ContactData = {
    name: normalizeName(readString(input, 'name')),
    email: normalizeEmail(readString(input, 'email')),
    message: normalizeMessage(readString(input, 'message')),
  };

  const fieldErrors: FieldErrors = {};
  const name = nameError(data.name);
  if (name) fieldErrors.name = name;
  const email = emailError(data.email);
  if (email) fieldErrors.email = email;
  const message = messageError(data.message);
  if (message) fieldErrors.message = message;

  return Object.keys(fieldErrors).length > 0 ? { ok: false, fieldErrors } : { ok: true, data };
}

// ─── spam signals ───────────────────────────────────────────────────────────

/** Extracts the honeypot value and render timestamp from an untrusted payload. */
export function readSpamSignals(input: unknown): SpamSignals {
  const company = stripControls(readString(input, 'company'), false).trim();

  let startedAt: number | null = null;
  if (typeof input === 'object' && input !== null && Object.prototype.hasOwnProperty.call(input, 'startedAt')) {
    const raw = (input as Record<string, unknown>).startedAt;
    const value = typeof raw === 'number' ? raw : typeof raw === 'string' && raw.trim() ? Number(raw) : NaN;
    if (Number.isFinite(value) && value > 0) startedAt = value;
  }

  return { company, startedAt };
}

export interface BotCheckOptions {
  /**
   * The submission must carry `startedAt`; a missing one counts as a bot. Set for
   * JSON requests: the enhanced form always sends it, so only scripted posts omit it.
   * Plain HTML form posts (no JavaScript) cannot carry a client timestamp and the
   * home page is static, so it cannot embed a server-issued one either; those posts
   * rely on the honeypot, validation and the rate limits.
   */
  requireTimestamp?: boolean;
}

/**
 * True when the honeypot is filled, the form was submitted less than `minFillMs`
 * after it rendered, or (with `requireTimestamp`) no render time was sent. A
 * timestamp in the future (client clock ahead of the server) is ignored rather than
 * punished, so clock skew never drops a real message.
 */
export function isLikelyBot(
  signals: SpamSignals,
  now: number = Date.now(),
  options: BotCheckOptions = {},
): boolean {
  if (signals.company !== '') return true;
  if (signals.startedAt === null) return options.requireTimestamp === true;
  const elapsed = now - signals.startedAt;
  return elapsed >= 0 && elapsed < CONTACT_LIMITS.minFillMs;
}
