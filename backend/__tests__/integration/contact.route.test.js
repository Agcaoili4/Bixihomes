import { describe, it, expect, vi, beforeAll, afterAll, beforeEach } from 'vitest';

// Full Express pipeline (rate limit -> validation -> spam guard -> controller)
// with Google and Resend replaced by fakes, so nothing leaves the machine.

const GOOGLE_PREFIX = 'https://recaptchaenterprise.googleapis.com/';
const TOKEN = '03AFcWeA-valid_looking.token-value_1234567890';

Object.assign(process.env, {
  NODE_ENV: 'test',
  PORT: '5999', // required by env.js; the test listens on a random port
  CORS_ORIGIN: 'http://localhost:5173',
  JWT_SECRET: 'integration-test-secret-at-least-32-characters',
  ADMIN_EMAIL: 'admin@example.com',
  ADMIN_PASSWORD_HASH: '$2a$12$integrationtesthashintegrationtesthashintegrati',
  RESEND_API_KEY: 're_integration_test',
  RESEND_FROM_EMAIL: 'onboarding@resend.dev',
  CONTACT_EMAIL_TO: 'owner@example.com',
  RECAPTCHA_MODE: 'enforce',
  RECAPTCHA_PROJECT_ID: 'bixi-homes-test',
  RECAPTCHA_API_KEY: 'AIza-integration-test-key-0123',
  RECAPTCHA_SITE_KEY: '6Lc_integration_site_key_0123',
  RECAPTCHA_ALLOWED_HOSTNAMES: 'www.bixihomes.com',
  CONTACT_MIN_FILL_MS: '3000',
  // One trusted hop lets each test pick its client IP via X-Forwarded-For,
  // so the per-IP contact limit (5 / 15 min) is exercised deliberately.
  TRUST_PROXY_HOPS: '1',
});

const { sendContactEmail } = vi.hoisted(() => ({
  sendContactEmail: vi.fn(async () => ({ id: 'email_123' })),
}));
vi.mock('../../src/services/email.service.js', () => ({ sendContactEmail }));

let googleVerdict;
const realFetch = globalThis.fetch;
const fakeFetch = vi.fn(async (url, init) => {
  if (String(url).startsWith(GOOGLE_PREFIX)) return googleVerdict(url, init);
  return realFetch(url, init);
});

const googleSays = (body, status = 200) => () => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const humanVerdict = googleSays({
  tokenProperties: { valid: true, hostname: 'www.bixihomes.com', action: 'contact_submit' },
  riskAnalysis: { score: 0.9 },
});

let server;
let baseUrl;
let ipCounter = 0;

beforeAll(async () => {
  globalThis.fetch = fakeFetch;
  const { default: app } = await import('../../app.js');
  server = app.listen(0);
  await new Promise((resolve) => server.once('listening', resolve));
  baseUrl = `http://127.0.0.1:${server.address().port}`;
});

afterAll(async () => {
  globalThis.fetch = realFetch;
  if (server) await new Promise((resolve) => server.close(resolve));
});

beforeEach(() => {
  sendContactEmail.mockClear();
  fakeFetch.mockClear();
  googleVerdict = humanVerdict;
});

const validForm = (overrides = {}) => ({
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane@example.com',
  phone: '(403) 555-0100',
  service: 'Roofing',
  message: `Leaking roof ${++ipCounter}`,
  website: '',
  elapsedMs: 9000,
  recaptchaToken: TOKEN,
  ...overrides,
});

const submit = (body, clientIp = `198.51.100.${(ipCounter % 250) + 1}`) =>
  realFetch(`${baseUrl}/api/contact`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Forwarded-For': clientIp },
    body: JSON.stringify(body),
  });

const googleCalls = () => fakeFetch.mock.calls.filter(([url]) => String(url).startsWith(GOOGLE_PREFIX));

describe('POST /api/contact with reCAPTCHA enforced', () => {
  it('sends the email for a verified human and forwards only the contact fields', async () => {
    const res = await submit(validForm({ message: 'Need a roof quote' }));
    expect(res.status).toBe(200);
    expect((await res.json()).success).toBe(true);

    expect(sendContactEmail).toHaveBeenCalledOnce();
    const sent = sendContactEmail.mock.calls[0][0];
    expect(sent).toEqual({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '(403) 555-0100',
      service: 'Roofing',
      message: 'Need a roof quote',
    });
    expect(googleCalls()).toHaveLength(1);
  });

  it('answers a duplicate submission without sending a second email', async () => {
    const body = validForm({ message: 'Exactly the same request' });
    expect((await submit(body)).status).toBe(200);
    const again = await submit({ ...body, recaptchaToken: `${TOKEN}-second` });
    expect(again.status).toBe(200);
    expect(sendContactEmail).toHaveBeenCalledOnce();
  });

  it('rejects a missing token without sending', async () => {
    const res = await submit(validForm({ recaptchaToken: undefined }));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/spam protection didn't load/);
    expect(sendContactEmail).not.toHaveBeenCalled();
    expect(googleCalls()).toHaveLength(0);
  });

  it('rejects an expired or reused token', async () => {
    googleVerdict = googleSays({ tokenProperties: { valid: false, invalidReason: 'DUPE' } });
    const res = await submit(validForm());
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/expired/);
    expect(sendContactEmail).not.toHaveBeenCalled();
  });

  it('rejects a low score with the generic message', async () => {
    googleVerdict = googleSays({
      tokenProperties: { valid: true, hostname: 'www.bixihomes.com', action: 'contact_submit' },
      riskAnalysis: { score: 0.1 },
    });
    const res = await submit(validForm());
    expect(res.status).toBe(400);
    expect((await res.json()).message).toMatch(/couldn't verify/);
    expect(sendContactEmail).not.toHaveBeenCalled();
  });

  it('fails closed with a retryable 503 when Google is out of quota', async () => {
    googleVerdict = googleSays({ error: { code: 429 } }, 429);
    const res = await submit(validForm());
    expect(res.status).toBe(503);
    expect((await res.json()).message).toMatch(/temporarily unavailable/);
    expect(sendContactEmail).not.toHaveBeenCalled();
  });

  it('rejects a filled honeypot without asking Google', async () => {
    const res = await submit(validForm({ website: 'https://spam.example' }));
    expect(res.status).toBe(400);
    expect(googleCalls()).toHaveLength(0);
    expect(sendContactEmail).not.toHaveBeenCalled();
  });

  it('rejects an instant submission without asking Google', async () => {
    const res = await submit(validForm({ elapsedMs: 400 }));
    expect(res.status).toBe(400);
    expect(googleCalls()).toHaveLength(0);
  });

  it('rejects a submission that does not report fill time (enforce mode)', async () => {
    const res = await submit(validForm({ elapsedMs: undefined }));
    expect(res.status).toBe(400);
    expect(googleCalls()).toHaveLength(0);
  });

  it('still validates the contact fields before any spam check', async () => {
    const res = await submit(validForm({ email: 'not-an-email' }));
    expect(res.status).toBe(400);
    expect((await res.json()).message).toBe('Validation failed');
    expect(googleCalls()).toHaveLength(0);
  });

  it('keeps the per-IP contact rate limit (5 per 15 minutes)', async () => {
    const statuses = [];
    for (let i = 0; i < 6; i += 1) {
      statuses.push((await submit(validForm(), '192.0.2.77')).status);
    }
    expect(statuses).toEqual([200, 200, 200, 200, 200, 429]);
  });

  it('counts the limit per client, so another visitor is unaffected', async () => {
    expect((await submit(validForm(), '192.0.2.78')).status).toBe(200);
  });
});
