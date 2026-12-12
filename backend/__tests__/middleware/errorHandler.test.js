import { describe, it, expect, vi } from 'vitest';

const mockRes = () => {
  const res = {};
  res.status = vi.fn().mockReturnValue(res);
  res.json = vi.fn().mockReturnValue(res);
  return res;
};

const mockReq = { originalUrl: '/test', method: 'POST' };

describe('errorHandler', () => {
  it('returns 500 with generic message in production', async () => {
    vi.doMock('../../src/config/env.js', () => ({
      default: { NODE_ENV: 'production' },
    }));
    const { default: errorHandler } = await import('../../src/middleware/errorHandler.js');

    const err = new Error('DB connection failed');
    const res = mockRes();
    errorHandler(err, mockReq, res, () => {});

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal server error',
    });

    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('returns message without stack for 4xx in development', async () => {
    vi.doMock('../../src/config/env.js', () => ({
      default: { NODE_ENV: 'development' },
    }));
    const { default: errorHandler } = await import('../../src/middleware/errorHandler.js');

    const err = new Error('Bad request');
    err.statusCode = 400;
    const res = mockRes();
    errorHandler(err, mockReq, res, () => {});

    expect(res.status).toHaveBeenCalledWith(400);
    const body = res.json.mock.calls[0][0];
    expect(body.success).toBe(false);
    expect(body.message).toBe('Bad request');
    expect(body.stack).toBeUndefined();

    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('hides parser/internal messages for 4xx in production', async () => {
    vi.doMock('../../src/config/env.js', () => ({
      default: { NODE_ENV: 'production' },
    }));
    const { default: errorHandler } = await import('../../src/middleware/errorHandler.js');

    const cases = [
      [400, "Expected property name or '}' in JSON at position 1", 'Invalid request'],
      [413, 'request entity too large', 'Request too large'],
      [418, 'some internal detail', 'Request failed'],
    ];

    for (const [status, internalMessage, expected] of cases) {
      const err = new SyntaxError(internalMessage);
      err.statusCode = status;
      const res = mockRes();
      errorHandler(err, mockReq, res, () => {});

      expect(res.status).toHaveBeenCalledWith(status);
      expect(res.json).toHaveBeenCalledWith({ success: false, message: expected });
    }

    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('honours err.status when statusCode is absent', async () => {
    vi.doMock('../../src/config/env.js', () => ({
      default: { NODE_ENV: 'production' },
    }));
    const { default: errorHandler } = await import('../../src/middleware/errorHandler.js');

    const err = new Error('payload too large');
    err.status = 413;
    const res = mockRes();
    errorHandler(err, mockReq, res, () => {});

    expect(res.status).toHaveBeenCalledWith(413);
    expect(res.json).toHaveBeenCalledWith({ success: false, message: 'Request too large' });

    vi.restoreAllMocks();
    vi.resetModules();
  });

  it('returns generic message for 500 even in development', async () => {
    vi.doMock('../../src/config/env.js', () => ({
      default: { NODE_ENV: 'development' },
    }));
    const { default: errorHandler } = await import('../../src/middleware/errorHandler.js');

    const err = new Error('internal secret leaked');
    const res = mockRes();
    errorHandler(err, mockReq, res, () => {});

    expect(res.status).toHaveBeenCalledWith(500);
    expect(res.json).toHaveBeenCalledWith({
      success: false,
      message: 'Internal server error',
    });

    vi.restoreAllMocks();
    vi.resetModules();
  });
});
