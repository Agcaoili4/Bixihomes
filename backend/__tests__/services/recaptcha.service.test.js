import { describe, it, expect, vi } from 'vitest';
import { createRecaptchaVerifier, CONTACT_ACTION } from '../../src/services/recaptcha.service.js';

const TOKEN = '03AFcWeA-valid_looking.token-value_1234567890';
const API_KEY = 'AIza-test-api-key-0123456789';

const config = {
  projectId: 'bixi-homes-test',
  apiKey: API_KEY,
  siteKey: '6Lc_test_site_key_0123456789',
  minScore: 0.5,
  allowedHostnames: ['www.bixihomes.com', 'bixihomes.com'],
  timeoutMs: 2000,
};

const assessment = (overrides = {}) => ({
  tokenProperties: {
    valid: true,
    hostname: 'www.bixihomes.com',
    action: CONTACT_ACTION,
    createTime: '2026-12-13T10:00:00Z',
    ...overrides.tokenProperties,
  },
  riskAnalysis: { score: 0.9, reasons: [], ...overrides.riskAnalysis },
});

const jsonResponse = (body, status = 200) => ({
  ok: status >= 200 && status < 300,
  status,
  json: async () => body,
});

const verifierWith = (fetchImpl) => createRecaptchaVerifier(config, { fetchImpl });
const verifyWith = (fetchImpl, input = {}) =>
  verifierWith(fetchImpl)({ token: TOKEN, expectedAction: CONTACT_ACTION, ...input });

describe('recaptcha verifier', () => {
  it('accepts a valid token with the expected action, hostname and a passing score', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(assessment()));
    await expect(verifyWith(fetchImpl)).resolves.toEqual({ ok: true, score: 0.9 });
  });

  it('calls CreateAssessment with the token, site key, action and client context', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse(assessment()));
    await verifyWith(fetchImpl, { userIpAddress: '203.0.113.5', userAgent: 'Mozilla/5.0' });

    const [url, init] = fetchImpl.mock.calls[0];
    expect(url).toBe(
      `https://recaptchaenterprise.googleapis.com/v1/projects/bixi-homes-test/assessments?key=${API_KEY}`
    );
    expect(init.method).toBe('POST');
    expect(init.signal).toBeInstanceOf(AbortSignal);
    expect(JSON.parse(init.body)).toEqual({
      event: {
        token: TOKEN,
        siteKey: config.siteKey,
        expectedAction: CONTACT_ACTION,
        userIpAddress: '203.0.113.5',
        userAgent: 'Mozilla/5.0',
      },
    });
  });

  it.each([
    ['missing', undefined],
    ['missing', ''],
  ])('rejects a %s token without calling Google', async (reason, token) => {
    const fetchImpl = vi.fn();
    await expect(verifyWith(fetchImpl, { token })).resolves.toMatchObject({ ok: false, reason });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it.each(['short', 'has whitespace in it but is long enough', 'x'.repeat(4097)])(
    'rejects a malformed token without calling Google (%#)',
    async (token) => {
      const fetchImpl = vi.fn();
      await expect(verifyWith(fetchImpl, { token })).resolves.toMatchObject({
        ok: false,
        reason: 'invalid',
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    }
  );

  it.each([
    ['EXPIRED', 'expired'],
    ['DUPE', 'duplicate'],
    ['MALFORMED', 'invalid'],
    ['BROWSER_ERROR', 'invalid'],
    [undefined, 'invalid'],
  ])('maps invalidReason %s to %s', async (invalidReason, reason) => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(assessment({ tokenProperties: { valid: false, invalidReason } }))
    );
    await expect(verifyWith(fetchImpl)).resolves.toMatchObject({ ok: false, reason });
  });

  it('rejects a token generated for a different action', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(assessment({ tokenProperties: { action: 'login' } }))
    );
    await expect(verifyWith(fetchImpl)).resolves.toEqual({ ok: false, reason: 'action-mismatch' });
  });

  it('rejects a token solved on an unexpected hostname', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(assessment({ tokenProperties: { hostname: 'evil.example' } }))
    );
    await expect(verifyWith(fetchImpl)).resolves.toEqual({ ok: false, reason: 'hostname-mismatch' });
  });

  it('matches hostnames case-insensitively', async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse(assessment({ tokenProperties: { hostname: 'WWW.BixiHomes.com' } }))
    );
    await expect(verifyWith(fetchImpl)).resolves.toMatchObject({ ok: true });
  });

  it('rejects scores below the threshold and accepts the threshold itself', async () => {
    const low = vi.fn(async () => jsonResponse(assessment({ riskAnalysis: { score: 0.3 } })));
    await expect(verifyWith(low)).resolves.toEqual({ ok: false, reason: 'low-score', score: 0.3 });

    const edge = vi.fn(async () => jsonResponse(assessment({ riskAnalysis: { score: 0.5 } })));
    await expect(verifyWith(edge)).resolves.toEqual({ ok: true, score: 0.5 });
  });

  it.each([
    [429, 'http_429'], // free quota exhausted / rate limited
    [403, 'http_403'], // API key restricted or API disabled
    [500, 'http_500'],
  ])('treats HTTP %s from Google as unavailable, never as a pass', async (status, detail) => {
    const fetchImpl = vi.fn(async () => jsonResponse({ error: { message: 'nope' } }, status));
    await expect(verifyWith(fetchImpl)).resolves.toEqual({ ok: false, reason: 'unavailable', detail });
  });

  it('treats a timeout as unavailable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new DOMException('The operation was aborted due to timeout', 'TimeoutError');
    });
    await expect(verifyWith(fetchImpl)).resolves.toEqual({
      ok: false,
      reason: 'unavailable',
      detail: 'timeout',
    });
  });

  it('treats a network failure as unavailable', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('fetch failed');
    });
    await expect(verifyWith(fetchImpl)).resolves.toMatchObject({ reason: 'unavailable', detail: 'network' });
  });

  it.each([
    ['non-JSON body', { ok: true, status: 200, json: async () => { throw new SyntaxError('bad'); } }],
    ['missing tokenProperties', jsonResponse({ riskAnalysis: { score: 0.9 } })],
    ['missing score', jsonResponse({ tokenProperties: assessment().tokenProperties, riskAnalysis: {} })],
  ])('treats a %s as unavailable', async (_label, response) => {
    const fetchImpl = vi.fn(async () => response);
    await expect(verifyWith(fetchImpl)).resolves.toMatchObject({ ok: false, reason: 'unavailable' });
  });

  it('never returns the token or API key in a failure result', async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({}, 500));
    const result = await verifyWith(fetchImpl);
    const serialized = JSON.stringify(result);
    expect(serialized).not.toContain(TOKEN);
    expect(serialized).not.toContain(API_KEY);
  });
});
