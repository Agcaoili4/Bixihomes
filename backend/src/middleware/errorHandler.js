import logger from '../utils/logger.js';
import env from '../config/env.js';

// Fixed client-facing messages for 4xx errors in production. Raw messages
// (e.g. JSON parser errors) can reveal implementation details.
const PUBLIC_4XX_MESSAGES = {
  400: 'Invalid request',
  401: 'Unauthorized',
  403: 'Forbidden',
  404: 'Not found',
  413: 'Request too large',
  415: 'Unsupported media type',
  429: 'Too many requests',
};

const errorHandler = (err, req, res, _next) => {
  const rawStatus = Number(err.statusCode || err.status);
  const statusCode = rawStatus >= 400 && rawStatus <= 599 ? rawStatus : 500;

  if (statusCode >= 500) {
    // Server faults: log the full error server-side.
    logger.error(err.message, {
      statusCode,
      path: req.originalUrl,
      method: req.method,
      stack: err.stack,
    });
  } else {
    // Client errors: log the category only. Parser messages can quote the
    // request body, which may contain what the visitor typed.
    logger.warn('Client request rejected', {
      statusCode,
      type: err.type,
      path: req.originalUrl,
      method: req.method,
    });
  }

  // Never expose stack traces or internal error details to client
  // even in development — prevents leaking file paths, dependencies, config
  if (env.NODE_ENV === 'production' || statusCode >= 500) {
    return res.status(statusCode).json({
      success: false,
      message:
        statusCode >= 500
          ? 'Internal server error'
          : PUBLIC_4XX_MESSAGES[statusCode] || 'Request failed',
    });
  }

  // Development only: expose message for 4xx client errors (no stack)
  return res.status(statusCode).json({
    success: false,
    message: err.message,
  });
};

export default errorHandler;
