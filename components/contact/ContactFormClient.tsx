'use client';

import { useEffect, useId, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import type { ContactResponse } from '@/lib/contact/types';
import {
  CONTACT_FIELDS,
  CONTACT_LIMITS,
  normalizeMessage,
  normalizeName,
  validateContact,
  validateField,
  type ContactField,
  type FieldErrors,
} from '@/lib/contact/validate';
import { emit } from '@/lib/events';

type Values = Record<ContactField, string>;
type Phase = 'idle' | 'submitting' | 'error' | 'sent';
type Failure = 'rate-limited' | 'not-configured' | 'network' | 'send-failed' | 'unknown';
type FocusTarget = ContactField | 'alert' | 'success';

/**
 * The thread's envelope folds and flies away during this gap before the thank-you
 * appears (the fields fade out over 350 ms first — see the `duration-[350ms]` class).
 */
const SUCCESS_REVEAL_MS = 1300;
/** Generous: the server gives the email provider 10 s. */
const REQUEST_TIMEOUT_MS = 20_000;
/** Longer prefilled mailto bodies get truncated by some mail clients. */
const MAX_MAILTO_BODY = 1800;

const NO_ERRORS: FieldErrors = {};
const countFormat = new Intl.NumberFormat('en-US');

const FAILURE_COPY: Record<Failure, string> = {
  'rate-limited':
    'You’ve sent several messages in a short time, so the form is paused for now. Please try again later, or email me at',
  'not-configured': 'The contact form is unavailable right now. Please email me directly at',
  network: 'The contact form is unavailable right now. Please retry in a moment, or email me directly at',
  'send-failed': 'Your message couldn’t be delivered. Please retry, or email me directly at',
  unknown: 'Something went wrong while sending your message. Please retry, or email me directly at',
};

const RETRYABLE: ReadonlySet<Failure> = new Set<Failure>(['network', 'send-failed', 'unknown']);

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches
  );
}

/** Browsers occasionally autofill off-screen fields; that is a person, not a bot. */
function isAutofilled(input: HTMLInputElement): boolean {
  for (const selector of [':autofill', ':-webkit-autofill']) {
    try {
      if (input.matches(selector)) return true;
    } catch {
      // Selector not supported by this browser — try the next spelling.
    }
  }
  return false;
}

function setFieldError(errors: FieldErrors, field: ContactField, message: string | undefined): FieldErrors {
  if (errors[field] === message) return errors;
  const next = { ...errors };
  if (message) next[field] = message;
  else delete next[field];
  return next;
}

function firstInvalid(errors: FieldErrors): ContactField | undefined {
  return CONTACT_FIELDS.find((field) => Boolean(errors[field]));
}

function failureFromResponse(status: number, body: ContactResponse | null): Failure {
  if (status === 429 || (body && !body.ok && body.error === 'rate-limited')) return 'rate-limited';
  if (status === 503 || (body && !body.ok && body.error === 'not-configured')) return 'not-configured';
  if (status === 502 || (body && !body.ok && body.error === 'send-failed')) return 'send-failed';
  return 'unknown';
}

function buildMailto(email: string, values: Values): string {
  const name = normalizeName(values.name);
  const subject = name ? `Portfolio message from ${name}` : 'Portfolio message';
  let href = `mailto:${email}?subject=${encodeURIComponent(subject)}`;
  const message = normalizeMessage(values.message);
  if (message) {
    const body = encodeURIComponent(message);
    if (body.length <= MAX_MAILTO_BODY) href += `&body=${body}`;
  }
  return href;
}

const labelClass = 'block text-xs font-medium uppercase tracking-[0.14em] text-muted';

/**
 * Editorial fields: no box, an underline that turns accent on focus / error. The resting
 * underline is the field's only visible boundary, so it uses fg at 50% (≥ 3:1 against
 * the page in both themes — WCAG 1.4.11), not the decorative --line hairline.
 */
const controlClass = [
  'mt-3 block w-full appearance-none rounded-none border-0 border-b border-fg/50 bg-transparent px-0 py-3',
  'font-sans text-lg text-fg placeholder:text-muted',
  'focus:border-accent aria-[invalid=true]:border-accent read-only:opacity-70',
  'focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent',
].join(' ');
const inputClass = `${controlClass} min-h-12 leading-snug`;
const textareaClass = `${controlClass} min-h-44 resize-none leading-relaxed`;

const textLinkClass =
  'inline-flex min-h-11 items-center underline decoration-1 underline-offset-4 hover:decoration-2 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent';

export interface ContactFormClientProps {
  /** Address for the direct-email fallback (from content/profile.ts). */
  email: string;
}

/**
 * Progressive contact form. Without JavaScript it is a plain POST to /api/contact
 * (the server answers with a redirect). With JavaScript it validates inline, posts
 * JSON, and choreographs the success state with the thread's envelope:
 * `contact:sent` is emitted immediately, the fields fade out while the box keeps its
 * size, and the thank-you fades in once the envelope has flown away.
 */
export default function ContactFormClient({ email }: ContactFormClientProps) {
  const uid = useId();
  const ids = {
    name: `${uid}-name`,
    email: `${uid}-email`,
    message: `${uid}-message`,
    nameError: `${uid}-name-error`,
    emailError: `${uid}-email-error`,
    messageError: `${uid}-message-error`,
    messageHint: `${uid}-message-hint`,
    messageCount: `${uid}-message-count`,
    honeypot: `${uid}-company`,
  };

  const [values, setValues] = useState<Values>({ name: '', email: '', message: '' });
  const [errors, setErrors] = useState<FieldErrors>(NO_ERRORS);
  const [phase, setPhase] = useState<Phase>('idle');
  const [failure, setFailure] = useState<Failure | null>(null);
  const [sentName, setSentName] = useState('');
  /** The thank-you is shown (after the envelope has flown away). */
  const [revealed, setRevealed] = useState(false);

  const formRef = useRef<HTMLFormElement>(null);
  const nameRef = useRef<HTMLInputElement>(null);
  const emailRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);
  const honeypotRef = useRef<HTMLInputElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);
  const progressRef = useRef<HTMLSpanElement>(null);
  const alertActionRef = useRef<HTMLButtonElement>(null);
  const alertLinkRef = useRef<HTMLAnchorElement>(null);
  const successRef = useRef<HTMLParagraphElement>(null);

  /** Fields the visitor has typed in (blur validation starts after the first interaction). */
  const dirty = useRef<Record<ContactField, boolean>>({ name: false, email: false, message: false });
  const startedAt = useRef<number | null>(null);
  const inFlight = useRef(false);
  const abortRef = useRef<AbortController | null>(null);
  const pendingFocus = useRef<FocusTarget | null>(null);
  const layoutReady = useRef(false);

  const submitting = phase === 'submitting';
  const sent = phase === 'sent';
  const showAlert = phase === 'error' && failure !== null;
  const errorSignature = CONTACT_FIELDS.filter((field) => errors[field]).join(',');

  // Mount: stamp the render time (spam timing) and take over validation from the browser.
  useEffect(() => {
    startedAt.current = Date.now();
    const form = formRef.current;
    if (form) form.noValidate = true;
    return () => {
      abortRef.current?.abort();
    };
  }, []);

  // Deferred focus moves, applied after React has committed the matching UI.
  useEffect(() => {
    const target = pendingFocus.current;
    if (!target) return;
    pendingFocus.current = null;

    const active = document.activeElement;
    const focusLost = !active || active === document.body;

    if (target === 'alert') {
      if (focusLost || active === submitRef.current) (alertActionRef.current ?? alertLinkRef.current)?.focus();
      return;
    }

    if (target === 'success') {
      const form = formRef.current;
      if (focusLost || (form !== null && form.contains(active))) successRef.current?.focus({ preventScroll: true });
      return;
    }

    const field = { name: nameRef, email: emailRef, message: messageRef }[target].current;
    field?.focus();
  });

  // Success: the fields fade out at once; the thank-you appears after the envelope's flight.
  useEffect(() => {
    if (phase !== 'sent') return;
    const timer = window.setTimeout(
      () => {
        pendingFocus.current = 'success';
        setRevealed(true);
      },
      prefersReducedMotion() ? 0 : SUCCESS_REVEAL_MS,
    );
    return () => window.clearTimeout(timer);
  }, [phase]);

  // Sending indicator: a short accent segment sweeping along the hairline (transform only).
  useEffect(() => {
    if (phase !== 'submitting') return;
    const bar = progressRef.current;
    if (!bar || typeof bar.animate !== 'function' || prefersReducedMotion()) return;
    const animation = bar.animate(
      [{ transform: 'translateX(-100%)' }, { transform: 'translateX(250%)' }],
      { duration: 1100, iterations: Infinity, easing: 'cubic-bezier(0.45, 0, 0.55, 1)' },
    );
    return () => animation.cancel();
  }, [phase]);

  // The alert and inline errors can change the box height the thread is wrapped around.
  useEffect(() => {
    if (!layoutReady.current) {
      layoutReady.current = true;
      return;
    }
    emit('layout:change');
  }, [showAlert, errorSignature]);

  function handleChange(field: ContactField) {
    return (event: ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
      const value = event.target.value;
      dirty.current[field] = true;
      setValues((prev) => ({ ...prev, [field]: value }));
      // Once a field shows an error, re-check it as the visitor fixes it.
      if (errors[field]) setErrors((prev) => setFieldError(prev, field, validateField(field, value)));
    };
  }

  function handleBlur(field: ContactField) {
    return () => {
      if (!dirty.current[field] || submitting || sent) return;
      setErrors((prev) => setFieldError(prev, field, validateField(field, values[field])));
    };
  }

  function readHoneypot(): string {
    const input = honeypotRef.current;
    if (!input || isAutofilled(input)) return '';
    return input.value;
  }

  async function submit() {
    if (inFlight.current) return;

    const result = validateContact(values);
    if (!result.ok) {
      dirty.current = { name: true, email: true, message: true };
      setErrors(result.fieldErrors);
      setFailure(null);
      setPhase('idle');
      pendingFocus.current = firstInvalid(result.fieldErrors) ?? null;
      return;
    }

    inFlight.current = true;
    setErrors(NO_ERRORS);
    setFailure(null);
    setPhase('submitting');

    const controller = new AbortController();
    abortRef.current = controller;
    let timedOut = false;
    const timer = window.setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, REQUEST_TIMEOUT_MS);

    let response: Response | null = null;
    let body: ContactResponse | null = null;
    try {
      response = await fetch('/api/contact', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({
          ...result.data,
          company: readHoneypot(),
          startedAt: startedAt.current ?? undefined,
        }),
        credentials: 'same-origin',
        cache: 'no-store',
        signal: controller.signal,
      });
      body = (await response.json().catch(() => null)) as ContactResponse | null;
    } catch {
      response = null;
    } finally {
      window.clearTimeout(timer);
      if (abortRef.current === controller) abortRef.current = null;
      inFlight.current = false;
    }

    // Aborted because the form unmounted: nothing left to update.
    if (controller.signal.aborted && !timedOut) return;

    if (response && response.ok && body?.ok) {
      emit('contact:sent');
      setSentName(result.data.name);
      setPhase('sent');
      return;
    }

    if (body && !body.ok && body.error === 'invalid' && body.fieldErrors) {
      const first = firstInvalid(body.fieldErrors);
      if (first) {
        dirty.current = { name: true, email: true, message: true };
        setErrors(body.fieldErrors);
        setPhase('idle');
        pendingFocus.current = first;
        return;
      }
    }

    setFailure(response ? failureFromResponse(response.status, body) : 'network');
    setPhase('error');
    pendingFocus.current = 'alert';
  }

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    void submit();
  }

  function startOver() {
    startedAt.current = Date.now();
    dirty.current = { name: false, email: false, message: false };
    setValues((prev) => ({ ...prev, message: '' }));
    setErrors(NO_ERRORS);
    setFailure(null);
    setRevealed(false);
    setPhase('idle');
    pendingFocus.current = 'message';
  }

  const messageLength = values.message.length;
  const messageMax = CONTACT_LIMITS.message.max;
  const describedBy = (...list: (string | false)[]) => list.filter(Boolean).join(' ') || undefined;

  return (
    <form
      ref={formRef}
      method="post"
      action="/api/contact"
      onSubmit={handleSubmit}
      aria-busy={submitting || undefined}
      className="relative grid"
    >
      {/* Form fields. They keep occupying their space after success so the box never resizes. */}
      <div
        inert={sent}
        className={`col-start-1 row-start-1 transition-[opacity,visibility] duration-[350ms] ease-out motion-reduce:transition-none ${
          sent ? 'invisible opacity-0' : 'visible opacity-100'
        }`}
      >
        <div className="grid gap-x-10 gap-y-8 md:grid-cols-2">
          <div>
            <label htmlFor={ids.name} className={labelClass}>
              Name
            </label>
            <input
              ref={nameRef}
              id={ids.name}
              name="name"
              type="text"
              autoComplete="name"
              autoCapitalize="words"
              spellCheck={false}
              required
              maxLength={CONTACT_LIMITS.name.max}
              value={values.name}
              onChange={handleChange('name')}
              onBlur={handleBlur('name')}
              readOnly={submitting}
              aria-invalid={errors.name ? true : undefined}
              aria-describedby={describedBy(Boolean(errors.name) && ids.nameError)}
              className={inputClass}
            />
            <p id={ids.nameError} className="mt-2 min-h-5 text-sm leading-5 text-accent">
              {errors.name}
            </p>
          </div>

          <div>
            <label htmlFor={ids.email} className={labelClass}>
              Email
            </label>
            <input
              ref={emailRef}
              id={ids.email}
              name="email"
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              required
              maxLength={CONTACT_LIMITS.email.max}
              value={values.email}
              onChange={handleChange('email')}
              onBlur={handleBlur('email')}
              readOnly={submitting}
              aria-invalid={errors.email ? true : undefined}
              aria-describedby={describedBy(Boolean(errors.email) && ids.emailError)}
              className={inputClass}
            />
            <p id={ids.emailError} className="mt-2 min-h-5 text-sm leading-5 text-accent">
              {errors.email}
            </p>
          </div>

          <div className="md:col-span-2">
            <label htmlFor={ids.message} className={labelClass}>
              Message
            </label>
            <textarea
              ref={messageRef}
              id={ids.message}
              name="message"
              rows={6}
              required
              minLength={CONTACT_LIMITS.message.min}
              maxLength={messageMax}
              value={values.message}
              onChange={handleChange('message')}
              onBlur={handleBlur('message')}
              readOnly={submitting}
              aria-invalid={errors.message ? true : undefined}
              aria-describedby={describedBy(
                errors.message ? ids.messageError : ids.messageHint,
                ids.messageCount,
              )}
              className={textareaClass}
            />
            <div className="mt-2 flex items-start justify-between gap-6 text-sm leading-5">
              {errors.message ? (
                <p id={ids.messageError} className="min-h-5 text-accent">
                  {errors.message}
                </p>
              ) : (
                <p id={ids.messageHint} className="min-h-5 text-muted">
                  At least {CONTACT_LIMITS.message.min} characters.
                </p>
              )}
              <p
                id={ids.messageCount}
                className={`shrink-0 tabular-nums ${messageLength >= messageMax * 0.9 ? 'text-fg' : 'text-muted'}`}
              >
                <span aria-hidden="true">
                  {countFormat.format(messageLength)} / {countFormat.format(messageMax)}
                </span>
                <span className="sr-only">
                  {countFormat.format(messageLength)} of {countFormat.format(messageMax)} characters used
                </span>
              </p>
            </div>
          </div>
        </div>

        {/* Honeypot: invisible to people and assistive tech; bots that fill every field reveal themselves. */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -left-[10000px] top-0 h-px w-px overflow-hidden opacity-0"
        >
          <label htmlFor={ids.honeypot}>Leave this field empty</label>
          <input
            ref={honeypotRef}
            id={ids.honeypot}
            name="company"
            type="text"
            tabIndex={-1}
            autoComplete="off"
            defaultValue=""
            data-1p-ignore=""
            data-lpignore="true"
            data-form-type="other"
          />
        </div>

        <div aria-hidden="true" className="relative mt-10 h-px overflow-hidden bg-line">
          <span
            ref={progressRef}
            className={`absolute inset-y-0 left-0 w-2/5 bg-accent transition-opacity duration-300 motion-reduce:transition-none ${
              submitting ? 'opacity-100' : 'opacity-0'
            }`}
          />
        </div>

        <div className="mt-8 flex flex-wrap items-center gap-x-8 gap-y-4">
          <button
            ref={submitRef}
            type="submit"
            disabled={submitting}
            className="group relative isolate inline-flex min-h-12 items-center gap-3 overflow-hidden rounded-full bg-accent px-7 py-3 font-sans text-base font-medium text-bg before:absolute before:inset-0 before:-z-10 before:bg-fg before:opacity-0 before:transition-opacity before:duration-300 hover:before:opacity-15 focus-visible:outline-2 focus-visible:outline-offset-[3px] focus-visible:outline-accent disabled:cursor-progress disabled:opacity-80 disabled:before:opacity-0 motion-reduce:before:transition-none"
          >
            <span>{submitting ? 'Sending…' : 'Send message'}</span>
            {!submitting && (
              <span
                aria-hidden="true"
                className="inline-block transition-transform duration-300 ease-out group-hover:translate-x-1 motion-reduce:transition-none"
              >
                →
              </span>
            )}
          </button>
        </div>

        <div role="alert">
          {showAlert && failure && (
            <div className="mt-8 max-w-prose border-l-2 border-accent pl-5">
              <p className="text-base leading-relaxed text-fg">
                {FAILURE_COPY[failure]}{' '}
                <a
                  ref={alertLinkRef}
                  href={buildMailto(email, values)}
                  className="text-accent underline decoration-1 underline-offset-4 hover:decoration-2"
                >
                  {email}
                </a>
                .
              </p>
              {RETRYABLE.has(failure) && (
                <button
                  ref={alertActionRef}
                  type="button"
                  onClick={() => void submit()}
                  className={`${textLinkClass} mt-2 font-medium text-fg`}
                >
                  Retry
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Success: same grid cell, so the box (and the envelope drawn around it) keeps its size.
          The live region is always rendered (empty) so its content is announced when it appears. */}
      <div
        className={`col-start-1 row-start-1 self-center transition-opacity duration-500 ease-out motion-reduce:transition-none ${
          revealed ? 'opacity-100' : 'opacity-0'
        }`}
      >
        <div role="status">
          {sent && revealed && (
            <>
              <p className={labelClass}>Message sent</p>
              <p
                ref={successRef}
                tabIndex={-1}
                className="mt-4 break-words font-display text-[clamp(2rem,5vw,3.25rem)] leading-[1.05] tracking-[-0.02em] text-fg focus:outline-none"
              >
                Thank you, {sentName}.
              </p>
              <p className="mt-5 max-w-prose text-base leading-relaxed text-muted md:text-lg">
                Your message is on its way to my inbox.
              </p>
            </>
          )}
        </div>
        {sent && revealed && (
          <button type="button" onClick={startOver} className={`${textLinkClass} mt-6 font-medium text-fg`}>
            Send another message
          </button>
        )}
      </div>
    </form>
  );
}
