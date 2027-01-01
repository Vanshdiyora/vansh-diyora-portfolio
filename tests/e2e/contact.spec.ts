import { expect, test, type APIRequestContext } from '@playwright/test';
import { gotoHome, uniqueClientIp } from './helpers';

/** A payload that passes validation (app/lib/contact/validate.ts). */
const VALID = {
  name: 'Test Visitor',
  email: 'visitor@example.com',
  message: 'Hello! This is an automated end-to-end test message.',
};

/** Rendered well over the 3 s "too fast" threshold ago. */
const startedAt = () => Date.now() - 60_000;

function postJson(request: APIRequestContext, data: unknown) {
  return request.post('/api/contact', {
    data,
    // Own rate-limit bucket per request (the route trusts x-real-ip from the proxy).
    headers: { 'content-type': 'application/json', 'x-real-ip': uniqueClientIp() },
  });
}

test.describe('contact form (browser)', () => {
  test('shows inline validation errors on an empty submit', async ({ page }) => {
    await gotoHome(page, '#contact');

    const form = page.locator('form[action="/api/contact"]');
    await form.scrollIntoViewIfNeeded();
    // Hydrated: the client takes over validation from the browser.
    await expect.poll(() => form.evaluate((f: HTMLFormElement) => f.noValidate)).toBe(true);

    let apiCalls = 0;
    page.on('request', (req) => {
      if (req.url().includes('/api/contact')) apiCalls++;
    });

    await form.getByRole('button', { name: 'Send message' }).click();

    await expect(form.getByText('Please enter your name.')).toBeVisible();
    await expect(form.getByText('Please enter your email address.')).toBeVisible();
    await expect(form.getByText('Please write a message.')).toBeVisible();

    const name = form.getByLabel('Name', { exact: true });
    await expect(name).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByLabel('Email', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    await expect(form.getByLabel('Message', { exact: true })).toHaveAttribute('aria-invalid', 'true');
    // Focus goes to the first invalid field.
    await expect(name).toBeFocused();
    expect(apiCalls, 'nothing is posted while the form is invalid').toBe(0);

    // Fixing a field clears its error as the visitor types.
    await name.fill('Ada Lovelace');
    await expect(form.getByText('Please enter your name.')).toHaveCount(0);
    await expect(name).not.toHaveAttribute('aria-invalid', 'true');
  });
});

test.describe('contact API', () => {
  test('a filled honeypot gets a quiet success and is dropped before validation', async ({ request }) => {
    // Valid-looking message + honeypot: same answer a person gets, nothing reveals why.
    const bot = await postJson(request, { ...VALID, company: 'Acme Inc', startedAt: startedAt() });
    expect(bot.status()).toBe(200);
    expect(await bot.json()).toEqual({ ok: true });

    // Dropped before validation: even an empty message "succeeds"…
    const emptyBot = await postJson(request, { name: '', email: '', message: '', company: 'x', startedAt: startedAt() });
    expect(emptyBot.status()).toBe(200);
    expect(await emptyBot.json()).toEqual({ ok: true });

    // …whereas the same empty message without the honeypot is rejected.
    const empty = await postJson(request, { name: '', email: '', message: '', company: '', startedAt: startedAt() });
    expect(empty.status()).toBe(400);
  });

  test('JSON without a render timestamp is treated as a bot', async ({ request }) => {
    const res = await postJson(request, { name: '', email: '', message: '' });
    expect(res.status()).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  test('an invalid payload returns 400 with field errors', async ({ request }) => {
    const res = await postJson(request, {
      name: 'A',
      email: 'not-an-email',
      message: 'too short',
      company: '',
      startedAt: startedAt(),
    });
    expect(res.status()).toBe(400);
    expect(res.headers()['cache-control']).toContain('no-store');
    const body = await res.json();
    expect(body.ok).toBe(false);
    expect(body.error).toBe('invalid');
    expect(Object.keys(body.fieldErrors).sort()).toEqual(['email', 'message', 'name']);
  });

  test('a non-object JSON body returns 400 bad-request', async ({ request }) => {
    const res = await request.post('/api/contact', {
      data: '[1,2,3]',
      headers: { 'content-type': 'application/json', 'x-real-ip': uniqueClientIp() },
    });
    expect(res.status()).toBe(400);
    expect(await res.json()).toEqual({ ok: false, error: 'bad-request' });
  });

  test('an unsupported content type returns 415', async ({ request }) => {
    const res = await request.post('/api/contact', {
      data: 'hello',
      headers: { 'content-type': 'text/plain', 'x-real-ip': uniqueClientIp() },
    });
    expect(res.status()).toBe(415);
    expect(await res.json()).toEqual({ ok: false, error: 'unsupported' });
  });

  test('a cross-origin post is forbidden', async ({ request }) => {
    const res = await request.post('/api/contact', {
      data: { ...VALID, company: '', startedAt: startedAt() },
      headers: {
        'content-type': 'application/json',
        origin: 'https://evil.example',
        'x-real-ip': uniqueClientIp(),
      },
    });
    expect(res.status()).toBe(403);
    expect(await res.json()).toEqual({ ok: false, error: 'forbidden' });
  });

  test('no-JS form posts redirect (303) to the outcome pages', async ({ request }) => {
    const bot = await request.post('/api/contact', {
      form: { ...VALID, company: 'Acme Inc' },
      headers: { 'x-real-ip': uniqueClientIp() },
      maxRedirects: 0,
    });
    expect(bot.status()).toBe(303);
    expect(bot.headers()['location']).toBe('/contact/sent');

    const invalid = await request.post('/api/contact', {
      form: { name: '', email: '', message: '', company: '' },
      headers: { 'x-real-ip': uniqueClientIp() },
      maxRedirects: 0,
    });
    expect(invalid.status()).toBe(303);
    expect(invalid.headers()['location']).toBe('/contact/error?reason=invalid');
  });
});
