// Verifies reCAPTCHA (Google Cloud) score-based tokens with the CreateAssessment
// API. The legacy siteverify endpoint is deliberately not used: Google marks it
// legacy-only, and it answers `success: true` once the free quota is exhausted,
// whereas CreateAssessment returns an HTTP error we can refuse safely.
// Docs: https://docs.cloud.google.com/recaptcha/docs/create-assessment-website

export const CONTACT_ACTION = 'contact_submit';

const ASSESSMENTS_URL = 'https://recaptchaenterprise.googleapis.com/v1/projects';

// Tokens are opaque printable strings; bound the size and reject whitespace so
// obviously bogus values never cost an assessment.
const TOKEN_PATTERN = /^[\x21-\x7E]{20,4096}$/;

const INVALID_REASONS = {
  EXPIRED: 'expired',
  DUPE: 'duplicate',
};

/**
 * @returns {(input: { token?: string, expectedAction: string, userIpAddress?: string, userAgent?: string })
 *   => Promise<{ ok: true, score: number } | { ok: false, reason: string, detail?: string, score?: number }>}
 *
 * Failure reasons: missing | invalid | expired | duplicate | action-mismatch |
 * hostname-mismatch | low-score | unavailable (network, timeout, quota, bad response).
 * Never throws, and never includes the token or API key in its result.
 */
export const createRecaptchaVerifier = (
  { projectId, apiKey, siteKey, minScore, allowedHostnames, timeoutMs },
  { fetchImpl = globalThis.fetch } = {}
) => {
  const url = `${ASSESSMENTS_URL}/${encodeURIComponent(projectId)}/assessments?key=${encodeURIComponent(apiKey)}`;
  const hostnames = new Set(allowedHostnames.map((hostname) => hostname.toLowerCase()));

  return async ({ token, expectedAction, userIpAddress, userAgent }) => {
    if (typeof token !== 'string' || token.length === 0) {
      return { ok: false, reason: 'missing' };
    }
    if (!TOKEN_PATTERN.test(token)) {
      return { ok: false, reason: 'invalid', detail: 'format' };
    }

    const event = { token, siteKey, expectedAction };
    if (userIpAddress) event.userIpAddress = userIpAddress;
    if (userAgent) event.userAgent = String(userAgent).slice(0, 512);

    let response;
    try {
      response = await fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
        body: JSON.stringify({ event }),
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (err) {
      const timedOut = err?.name === 'TimeoutError' || err?.name === 'AbortError';
      return { ok: false, reason: 'unavailable', detail: timedOut ? 'timeout' : 'network' };
    }

    // 429 = free monthly quota exhausted (no billing) or rate limited; 4xx/5xx =
    // misconfiguration or outage. None of these prove the visitor is human.
    if (!response.ok) {
      return { ok: false, reason: 'unavailable', detail: `http_${response.status}` };
    }

    let assessment;
    try {
      assessment = await response.json();
    } catch {
      return { ok: false, reason: 'unavailable', detail: 'bad_json' };
    }

    const tokenProperties = assessment?.tokenProperties;
    if (!tokenProperties || typeof tokenProperties !== 'object') {
      return { ok: false, reason: 'unavailable', detail: 'malformed_response' };
    }

    if (tokenProperties.valid !== true) {
      const invalidReason =
        typeof tokenProperties.invalidReason === 'string' ? tokenProperties.invalidReason : 'UNKNOWN';
      return { ok: false, reason: INVALID_REASONS[invalidReason] ?? 'invalid', detail: invalidReason };
    }

    if (tokenProperties.action !== expectedAction) {
      return { ok: false, reason: 'action-mismatch' };
    }

    if (!hostnames.has(String(tokenProperties.hostname ?? '').toLowerCase())) {
      return { ok: false, reason: 'hostname-mismatch' };
    }

    const score = assessment?.riskAnalysis?.score;
    if (typeof score !== 'number' || !Number.isFinite(score)) {
      return { ok: false, reason: 'unavailable', detail: 'missing_score' };
    }

    if (score < minScore) {
      return { ok: false, reason: 'low-score', score };
    }

    return { ok: true, score };
  };
};
