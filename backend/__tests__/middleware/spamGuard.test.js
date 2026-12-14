import { describe, it, expect, vi } from 'vitest';
import { createContactSpamGuard, SPAM_MESSAGES } from '../../src/middleware/spamGuard.js';
import { CONTACT_ACTION } from '../../src/services/recaptcha.service.js';

const TOKEN = '03AFcWeA-valid_looking.token-value_1234567890';

const makeLogger = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

const makeReq = (body = {}) => ({
  body: { firstName: 'Jane', email: 'jane@example.com', elapsedMs: 8000, recaptchaToken: TOKEN, ...body },
  ip: '203.0.113.5',
  get: (name) => (name.toLowerCase() === 'user-agent' ? 'Mozilla/5.0' : undefined),
});

const makeRes = () => {
  const res = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const run = async ({ mode = 'enforce', verdict = { ok: true, score: 0.9 }, body } = {}) => {
  const verifyRecaptcha = vi.fn(async () => verdict);
  const logger = makeLogger();
  const guard = createContactSpamGuard({ mode, minFillMs: 3000, verifyRecaptcha, logger });
  const req = makeReq(body);
  const res = makeRes();
  const next = vi.fn();
  await guard(req, res, next);
  return { verifyRecaptcha, logger, res, next };
};

describe('contact spam guard', () => {
  it('passes a human-looking submission with a good reCAPTCHA verdict', async () => {
    const { next, res, verifyRecaptcha } = await run();
    expect(next).toHaveBeenCalledOnce();
    expect(res.status).not.toHaveBeenCalled();
    expect(verifyRecaptcha).toHaveBeenCalledWith({
      token: TOKEN,
      expectedAction: CONTACT_ACTION,
      userIpAddress: '203.0.113.5',
      userAgent: 'Mozilla/5.0',
    });
  });

  it('rejects a filled honeypot in every mode, before calling Google', async () => {
    for (const mode of ['off', 'monitor', 'enforce']) {
      const { next, res, verifyRecaptcha } = await run({ mode, body: { website: 'http://spam.example' } });
      expect(next).not.toHaveBeenCalled();
      expect(res.status).toHaveBeenCalledWith(400);
      expect(res.json).toHaveBeenCalledWith({ success: false, message: SPAM_MESSAGES.rejected });
      expect(verifyRecaptcha).not.toHaveBeenCalled();
    }
  });

  it('ignores a whitespace-only honeypot (e.g. autofill of a space)', async () => {
    const { next } = await run({ body: { website: '   ' } });
    expect(next).toHaveBeenCalledOnce();
  });

  it('rejects forms submitted faster than the minimum fill time', async () => {
    const { next, res, verifyRecaptcha } = await run({ mode: 'monitor', body: { elapsedMs: 900 } });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(400);
    expect(verifyRecaptcha).not.toHaveBeenCalled();
  });

  it('requires the fill time in enforce mode but tolerates its absence while monitoring', async () => {
    const enforced = await run({ mode: 'enforce', body: { elapsedMs: undefined } });
    expect(enforced.res.status).toHaveBeenCalledWith(400);

    const monitored = await run({ mode: 'monitor', body: { elapsedMs: undefined } });
    expect(monitored.next).toHaveBeenCalledOnce();
  });

  it('skips reCAPTCHA entirely when mode is off', async () => {
    const { next, verifyRecaptcha } = await run({ mode: 'off', body: { recaptchaToken: undefined } });
    expect(next).toHaveBeenCalledOnce();
    expect(verifyRecaptcha).not.toHaveBeenCalled();
  });

  it.each([
    [{ ok: false, reason: 'low-score', score: 0.1 }, 400, SPAM_MESSAGES.rejected],
    [{ ok: false, reason: 'invalid', detail: 'MALFORMED' }, 400, SPAM_MESSAGES.rejected],
    [{ ok: false, reason: 'action-mismatch' }, 400, SPAM_MESSAGES.rejected],
    [{ ok: false, reason: 'hostname-mismatch' }, 400, SPAM_MESSAGES.rejected],
    [{ ok: false, reason: 'missing' }, 400, SPAM_MESSAGES.missing],
    [{ ok: false, reason: 'expired', detail: 'EXPIRED' }, 400, SPAM_MESSAGES.expired],
    [{ ok: false, reason: 'duplicate', detail: 'DUPE' }, 400, SPAM_MESSAGES.expired],
    [{ ok: false, reason: 'unavailable', detail: 'http_429' }, 503, SPAM_MESSAGES.unavailable],
    [{ ok: false, reason: 'unavailable', detail: 'timeout' }, 503, SPAM_MESSAGES.unavailable],
  ])('enforce mode blocks verdict %o with %s', async (verdict, status, message) => {
    const { next, res } = await run({ mode: 'enforce', verdict });
    expect(next).not.toHaveBeenCalled();
    expect(res.status).toHaveBeenCalledWith(status);
    expect(res.json).toHaveBeenCalledWith({ success: false, message });
  });

  it('monitor mode logs a failed verdict but lets the request through', async () => {
    const { next, logger } = await run({ mode: 'monitor', verdict: { ok: false, reason: 'low-score', score: 0.1 } });
    expect(next).toHaveBeenCalledOnce();
    expect(logger.warn).toHaveBeenCalledWith('reCAPTCHA check failed', {
      mode: 'monitor',
      reason: 'low-score',
      score: 0.1,
    });
  });

  it('never logs the token, IP address, or submitted content', async () => {
    const { logger } = await run({ mode: 'enforce', verdict: { ok: false, reason: 'low-score', score: 0.1 } });
    const logged = JSON.stringify([...logger.warn.mock.calls, ...logger.info.mock.calls]);
    for (const secret of [TOKEN, '203.0.113.5', 'jane@example.com', 'Jane']) {
      expect(logged).not.toContain(secret);
    }
  });

  it('refuses to build without a verifier unless mode is off', () => {
    expect(() =>
      createContactSpamGuard({ mode: 'enforce', minFillMs: 3000, verifyRecaptcha: undefined, logger: makeLogger() })
    ).toThrow(/requires a verifier/);
  });
});
