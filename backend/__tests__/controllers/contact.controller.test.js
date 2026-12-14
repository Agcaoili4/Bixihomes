import { describe, it, expect, vi } from 'vitest';

// The real email service would build a Resend client from env at import time.
vi.mock('../../src/services/email.service.js', () => ({ sendContactEmail: vi.fn() }));
vi.mock('../../src/config/env.js', () => ({ default: { NODE_ENV: 'test' } }));

const { createSubmitContact } = await import('../../src/controllers/contact.controller.js');
const { createSubmissionGuard } = await import('../../src/services/submissionGuard.js');

const body = {
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane@example.com',
  phone: '(403) 555-0100',
  service: 'Roofing',
  message: 'Quote please',
  recaptchaToken: '03AFcWeA-token-value-123456',
  website: '',
  elapsedMs: 9000,
};

const makeRes = () => {
  const res = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const makeLog = () => ({ info: vi.fn(), warn: vi.fn(), error: vi.fn() });

describe('submitContact controller', () => {
  it('emails only the contact fields and logs nothing the visitor typed', async () => {
    const sendEmail = vi.fn(async () => ({ id: 'x' }));
    const log = makeLog();
    const handler = createSubmitContact({ sendEmail, guard: createSubmissionGuard(), log });
    const res = makeRes();

    await handler({ body }, res);

    expect(res.status).toHaveBeenCalledWith(200);
    expect(sendEmail).toHaveBeenCalledWith({
      firstName: 'Jane',
      lastName: 'Doe',
      email: 'jane@example.com',
      phone: '(403) 555-0100',
      service: 'Roofing',
      message: 'Quote please',
    });
    const logged = JSON.stringify(log.info.mock.calls);
    for (const value of ['Jane', 'jane@example.com', '555-0100', 'Quote please']) {
      expect(logged).not.toContain(value);
    }
  });

  it('returns a safe 503 and allows a retry when the email provider fails', async () => {
    const sendEmail = vi
      .fn()
      .mockRejectedValueOnce(new Error('Resend: domain not verified'))
      .mockResolvedValueOnce({ id: 'x' });
    const handler = createSubmitContact({ sendEmail, guard: createSubmissionGuard(), log: makeLog() });

    const failed = makeRes();
    await handler({ body }, failed);
    expect(failed.status).toHaveBeenCalledWith(503);
    expect(JSON.stringify(failed.json.mock.calls)).not.toContain('Resend');

    const retried = makeRes();
    await handler({ body }, retried);
    expect(retried.status).toHaveBeenCalledWith(200);
    expect(sendEmail).toHaveBeenCalledTimes(2);
  });

  it('answers 409 while the same request is still being sent', async () => {
    let finish;
    const sendEmail = vi.fn(() => new Promise((resolve) => { finish = resolve; }));
    const handler = createSubmitContact({ sendEmail, guard: createSubmissionGuard(), log: makeLog() });

    const first = makeRes();
    const pending = handler({ body }, first);

    const second = makeRes();
    await handler({ body }, second);
    expect(second.status).toHaveBeenCalledWith(409);

    finish({ id: 'x' });
    await pending;
    expect(first.status).toHaveBeenCalledWith(200);
    expect(sendEmail).toHaveBeenCalledOnce();
  });
});
