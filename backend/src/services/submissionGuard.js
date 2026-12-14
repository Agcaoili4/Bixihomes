import { createHmac, randomBytes } from 'node:crypto';

// Duplicate-submit protection for the contact form. A visitor who resends the
// same request (double click, retry after a slow cold start) must not trigger a
// second email. Only an HMAC fingerprint is kept, with a per-process random
// key, in memory, for a short time; no submitted text is stored.
//
// Limitation: memory is per instance and cleared on restart. That is enough for
// a single Render instance; add a shared store if the backend is scaled out.

const normalizeText = (value) => String(value ?? '').trim().toLowerCase().replace(/\s+/g, ' ');

export const createSubmissionGuard = ({
  ttlMs = 10 * 60 * 1000,
  maxEntries = 1000,
  now = Date.now,
  secret = randomBytes(32),
} = {}) => {
  // fingerprint -> { state: 'in-flight' | 'sent', expiresAt }
  const entries = new Map();

  const fingerprintOf = ({ firstName, lastName, email, phone, service, message }) =>
    createHmac('sha256', secret)
      .update(
        JSON.stringify([
          normalizeText(firstName),
          normalizeText(lastName),
          normalizeText(email),
          String(phone ?? '').replace(/\D/g, ''),
          normalizeText(service),
          normalizeText(message),
        ])
      )
      .digest('base64url');

  const prune = () => {
    const current = now();
    for (const [key, entry] of entries) {
      if (entry.expiresAt <= current) entries.delete(key);
    }
    // Map iterates in insertion order, so the oldest entries go first.
    while (entries.size > maxEntries) {
      entries.delete(entries.keys().next().value);
    }
  };

  return {
    /** @returns {{ status: 'new' | 'in-flight' | 'sent', fingerprint: string }} */
    begin(submission) {
      prune();
      const fingerprint = fingerprintOf(submission);
      const existing = entries.get(fingerprint);
      if (existing) return { status: existing.state, fingerprint };
      entries.set(fingerprint, { state: 'in-flight', expiresAt: now() + ttlMs });
      return { status: 'new', fingerprint };
    },
    markSent(fingerprint) {
      entries.set(fingerprint, { state: 'sent', expiresAt: now() + ttlMs });
    },
    release(fingerprint) {
      entries.delete(fingerprint);
    },
  };
};
