import { CONTACT_ACTION } from '../services/recaptcha.service.js';

// Client-facing messages. The same generic message is used for every spam
// signal so the response never tells a bot which check it failed.
export const SPAM_MESSAGES = Object.freeze({
  rejected:
    "We couldn't verify this request. Please try again, or call or email us directly.",
  missing:
    "Our spam protection didn't load, so your request wasn't sent. Please refresh the page and try again, or call or email us directly.",
  expired: 'Your verification expired before it reached us. Please submit the form again.',
  unavailable:
    "Our spam check is temporarily unavailable, so your request wasn't sent. Please try again in a few minutes, or call or email us directly.",
});

/**
 * Contact-form spam checks, run after Zod validation:
 *   1. Honeypot field must be empty (all modes).
 *   2. Form must have been open at least `minFillMs` (all modes when reported;
 *      a missing value is only rejected in enforce mode, so a cached older
 *      frontend keeps working during rollout).
 *   3. reCAPTCHA assessment (monitor: log only; enforce: block).
 *
 * Logs never contain the token, the IP address, or anything the visitor typed.
 */
export const createContactSpamGuard = ({ mode, minFillMs, verifyRecaptcha, logger }) => {
  if (mode !== 'off' && typeof verifyRecaptcha !== 'function') {
    throw new Error(`reCAPTCHA mode "${mode}" requires a verifier`);
  }

  const reject = (res, status, message) => res.status(status).json({ success: false, message });

  return async (req, res, next) => {
    const { website, elapsedMs, recaptchaToken } = req.body;

    if (typeof website === 'string' && website.trim() !== '') {
      logger.warn('Contact spam check failed', { check: 'honeypot' });
      return reject(res, 400, SPAM_MESSAGES.rejected);
    }

    if (elapsedMs === undefined) {
      if (mode === 'enforce') {
        logger.warn('Contact spam check failed', { check: 'fill-time', detail: 'missing' });
        return reject(res, 400, SPAM_MESSAGES.rejected);
      }
    } else if (elapsedMs < minFillMs) {
      logger.warn('Contact spam check failed', { check: 'fill-time', detail: 'too-fast' });
      return reject(res, 400, SPAM_MESSAGES.rejected);
    }

    if (mode === 'off') return next();

    const result = await verifyRecaptcha({
      token: recaptchaToken,
      expectedAction: CONTACT_ACTION,
      userIpAddress: req.ip,
      userAgent: req.get('user-agent'),
    });

    if (result.ok) {
      logger.info('reCAPTCHA passed', { score: result.score });
      return next();
    }

    logger.warn('reCAPTCHA check failed', {
      mode,
      reason: result.reason,
      ...(result.detail ? { detail: result.detail } : {}),
      ...(typeof result.score === 'number' ? { score: result.score } : {}),
    });

    if (mode === 'monitor') return next();

    switch (result.reason) {
      case 'unavailable':
        return reject(res, 503, SPAM_MESSAGES.unavailable);
      case 'missing':
        return reject(res, 400, SPAM_MESSAGES.missing);
      case 'expired':
      case 'duplicate':
        return reject(res, 400, SPAM_MESSAGES.expired);
      default:
        return reject(res, 400, SPAM_MESSAGES.rejected);
    }
  };
};
