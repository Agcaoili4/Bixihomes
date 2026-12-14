import { Router } from 'express';
import env from '../config/env.js';
import { submitContact } from '../controllers/contact.controller.js';
import validate from '../middleware/validate.js';
import { contactSchema } from '../validators/contact.validator.js';
import { contactLimiter } from '../middleware/rateLimiter.js';
import { createContactSpamGuard } from '../middleware/spamGuard.js';
import { createRecaptchaVerifier } from '../services/recaptcha.service.js';
import logger from '../utils/logger.js';

const verifyRecaptcha =
  env.RECAPTCHA_MODE === 'off'
    ? undefined
    : createRecaptchaVerifier({
        projectId: env.RECAPTCHA_PROJECT_ID,
        apiKey: env.RECAPTCHA_API_KEY,
        siteKey: env.RECAPTCHA_SITE_KEY,
        minScore: env.RECAPTCHA_MIN_SCORE,
        allowedHostnames: env.RECAPTCHA_ALLOWED_HOSTNAMES,
        timeoutMs: env.RECAPTCHA_TIMEOUT_MS,
      });

const contactSpamGuard = createContactSpamGuard({
  mode: env.RECAPTCHA_MODE,
  minFillMs: env.CONTACT_MIN_FILL_MS,
  verifyRecaptcha,
  logger,
});

const router = Router();

// Cheapest checks first: rate limit -> schema -> honeypot/fill time -> reCAPTCHA -> send.
router.post('/', contactLimiter, validate(contactSchema), contactSpamGuard, submitContact);

export default router;
