/**
 * Delivers a validated contact message by email through Resend.
 * Server-only: imported exclusively by `app/api/contact/route.ts`.
 *
 * Environment:
 *  - RESEND_API_KEY      required in production. Without it: development logs a one-line
 *                        notice and reports success (`dev: true`); production reports
 *                        'not-configured' so the form can point visitors to email instead.
 *  - CONTACT_TO_EMAIL    recipient; defaults to the email in content/profile.ts.
 *  - CONTACT_FROM_EMAIL  verified sender; defaults to Resend's shared test sender.
 *
 * The email is plain text only (no HTML, so nothing a visitor types can be rendered as
 * markup). Reply-To is the visitor's address, so replying answers them directly.
 * Nothing here logs message content or addresses.
 */
import { Resend } from 'resend';
import { getProfile } from '@/lib/content';
import { siteUrl } from '@/lib/site';
import type { ContactData } from './validate';

export const SEND_TIMEOUT_MS = 10_000;

const DEFAULT_FROM = 'Portfolio <onboarding@resend.dev>';
const RULE = '—'.repeat(24);

export type SendResult =
  | {
      ok: true;
      /** True when nothing was delivered because no API key is set (development only). */
      dev: boolean;
      /** Resend message id. */
      id?: string;
    }
  | {
      ok: false;
      error: 'not-configured' | 'send-failed';
      /** Provider error name/status for server logs. Never contains message content or addresses. */
      detail?: string;
    };

let cached: { key: string; client: Resend } | null = null;

function getClient(apiKey: string): Resend {
  if (!cached || cached.key !== apiKey) cached = { key: apiKey, client: new Resend(apiKey) };
  return cached.client;
}

function env(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

function siteHost(): string {
  try {
    return new URL(siteUrl).host;
  } catch {
    return siteUrl;
  }
}

export function buildSubject(data: ContactData): string {
  return `Portfolio message from ${data.name}`;
}

export function buildTextBody(data: ContactData, sentAt: Date): string {
  return [
    `${data.name} sent you a message through the contact form on ${siteHost()}.`,
    '',
    `From:  ${data.name} <${data.email}>`,
    `Sent:  ${sentAt.toUTCString()}`,
    '',
    RULE,
    '',
    data.message,
    '',
    RULE,
    `Reply to this email to answer ${data.name} directly.`,
  ].join('\n');
}

/** Rejects if `promise` has not settled within `ms` (backstop for the abort signal). */
function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('Contact email delivery timed out')), ms);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

export async function sendContactMessage(data: ContactData, sentAt: Date = new Date()): Promise<SendResult> {
  const apiKey = env('RESEND_API_KEY');

  if (!apiKey) {
    if (process.env.NODE_ENV !== 'production') {
      console.info(
        '[contact] RESEND_API_KEY is not set — message accepted but not delivered (development only).',
      );
      return { ok: true, dev: true };
    }
    return { ok: false, error: 'not-configured' };
  }

  const to = env('CONTACT_TO_EMAIL') ?? getProfile().email;
  const from = env('CONTACT_FROM_EMAIL') ?? DEFAULT_FROM;

  try {
    const { data: sent, error } = await withTimeout(
      getClient(apiKey).emails.send(
        {
          from,
          to,
          replyTo: data.email,
          subject: buildSubject(data),
          text: buildTextBody(data, sentAt),
        },
        { signal: AbortSignal.timeout(SEND_TIMEOUT_MS) },
      ),
      SEND_TIMEOUT_MS + 500,
    );

    if (error) {
      return {
        ok: false,
        error: 'send-failed',
        detail: error.statusCode ? `${error.name} (${error.statusCode})` : error.name,
      };
    }
    return { ok: true, dev: false, id: sent?.id };
  } catch (err) {
    return {
      ok: false,
      error: 'send-failed',
      detail: err instanceof Error ? err.name : 'unknown error',
    };
  }
}
