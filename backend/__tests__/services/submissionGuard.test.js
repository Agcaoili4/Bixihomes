import { describe, it, expect } from 'vitest';
import { createSubmissionGuard } from '../../src/services/submissionGuard.js';

const submission = {
  firstName: 'Jane',
  lastName: 'Doe',
  email: 'jane@example.com',
  phone: '(403) 555-0100',
  service: 'Roofing',
  message: 'Leaking roof over the garage.',
};

describe('submission guard', () => {
  it('reports a first submission as new, then in-flight while it is being sent', () => {
    const guard = createSubmissionGuard();
    expect(guard.begin(submission).status).toBe('new');
    expect(guard.begin(submission).status).toBe('in-flight');
  });

  it('reports a delivered submission as sent until the TTL expires', () => {
    let clock = 0;
    const guard = createSubmissionGuard({ ttlMs: 1000, now: () => clock });
    const { fingerprint } = guard.begin(submission);
    guard.markSent(fingerprint);

    clock = 999;
    expect(guard.begin(submission).status).toBe('sent');

    clock = 2000;
    expect(guard.begin(submission).status).toBe('new');
  });

  it('allows a retry after a failed send is released', () => {
    const guard = createSubmissionGuard();
    const { fingerprint } = guard.begin(submission);
    guard.release(fingerprint);
    expect(guard.begin(submission).status).toBe('new');
  });

  it('treats case, spacing and phone formatting differences as the same request', () => {
    const guard = createSubmissionGuard();
    const { fingerprint } = guard.begin(submission);
    guard.markSent(fingerprint);

    const retyped = {
      ...submission,
      email: ' JANE@example.com ',
      phone: '403-555-0100',
      message: 'Leaking  roof over the GARAGE.',
    };
    expect(guard.begin(retyped).status).toBe('sent');
  });

  it('treats a different message as a new request', () => {
    const guard = createSubmissionGuard();
    guard.markSent(guard.begin(submission).fingerprint);
    expect(guard.begin({ ...submission, message: 'Also need new gutters.' }).status).toBe('new');
  });

  it('does not keep submitted text, only an opaque fingerprint', () => {
    const guard = createSubmissionGuard();
    const { fingerprint } = guard.begin(submission);
    expect(fingerprint).toMatch(/^[A-Za-z0-9_-]{43}$/);
    for (const value of Object.values(submission)) {
      expect(fingerprint).not.toContain(value);
    }
  });

  it('evicts the oldest entries beyond the size cap', () => {
    const guard = createSubmissionGuard({ maxEntries: 2 });
    const first = guard.begin({ ...submission, message: 'one' });
    guard.markSent(first.fingerprint);
    guard.markSent(guard.begin({ ...submission, message: 'two' }).fingerprint);
    guard.markSent(guard.begin({ ...submission, message: 'three' }).fingerprint);

    expect(guard.begin({ ...submission, message: 'one' }).status).toBe('new');
  });
});
