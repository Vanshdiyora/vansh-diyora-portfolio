import { z } from 'zod';

/**
 * Server-side shape of a contact submission (parsed JSON body or form fields), checked
 * with zod before anything else reads it: unknown keys are dropped and every field is
 * coerced to the type the shared validator expects (a wrong type becomes '' — the same
 * "counts as empty" rule the validator applies — so the visitor still gets field
 * errors instead of a bare 400).
 *
 * The content RULES (lengths, e-mail shape, link limit, control characters) live in
 * the dependency-free validator in ./validate.ts, which the client form shares; zod is
 * kept server-side so it never ships in the client bundle.
 */
export const contactPayloadSchema = z.object({
  name: z.string().catch(''),
  email: z.string().catch(''),
  message: z.string().catch(''),
  /** Honeypot. */
  company: z.string().catch(''),
  /** Render time (ms epoch) from the enhanced form; validated by readSpamSignals. */
  startedAt: z.union([z.number(), z.string()]).optional().catch(undefined),
});

export type ContactPayload = z.infer<typeof contactPayloadSchema>;

/** Never throws: every field has a fallback. Returns null only for a non-object body. */
export function parseContactPayload(input: unknown): ContactPayload | null {
  const result = contactPayloadSchema.safeParse(input);
  return result.success ? result.data : null;
}
