import { sendContactEmail } from '../services/email.service.js';
import { createSubmissionGuard } from '../services/submissionGuard.js';
import logger from '../utils/logger.js';

const SUCCESS_MESSAGE = 'Your message has been sent. We will get back to you soon.';

export const createSubmitContact = ({ sendEmail, guard, log }) => async (req, res) => {
  // Only the fields the business needs; spam-check fields are not forwarded.
  const { firstName, lastName, email, phone, service, message } = req.body;
  const contact = { firstName, lastName, email, phone, service, message };

  const attempt = guard.begin(contact);

  if (attempt.status === 'sent') {
    // Same request already delivered recently: answer as before, send nothing.
    log.info('Duplicate contact submission ignored');
    return res.status(200).json({ success: true, message: SUCCESS_MESSAGE });
  }

  if (attempt.status === 'in-flight') {
    return res.status(409).json({
      success: false,
      message: 'Your request is already being sent. Please wait a moment.',
    });
  }

  try {
    await sendEmail(contact);
    guard.markSent(attempt.fingerprint);

    // No submitted content (name, email, phone, message) in logs.
    log.info('Contact form submitted');

    return res.status(200).json({ success: true, message: SUCCESS_MESSAGE });
  } catch (err) {
    guard.release(attempt.fingerprint);

    // Log the provider error server-side but never expose it to the client.
    log.error('Failed to send contact email', {
      error: err.message,
      code: err.code,
    });

    return res.status(503).json({
      success: false,
      message: 'Unable to send your message right now. Please try again later or contact us directly.',
    });
  }
};

export const submitContact = createSubmitContact({
  sendEmail: sendContactEmail,
  guard: createSubmissionGuard(),
  log: logger,
});
