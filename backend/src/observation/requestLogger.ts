/**
 * HTTP Request Logger Middleware
 *
 * - Generates correlation ID per request
 * - Logs method, path, status, duration, IP, user-agent
 * - Propagates correlation ID via AsyncLocalStorage
 */

import { randomUUID } from 'crypto';
import { withCorrelation, logInfo, logWarn } from './logger';

export function requestLogger(req: any, res: any, next: any): void {
  const correlationId = randomUUID();
  const start = Date.now();

  // Propagate correlation ID through async context
  withCorrelation({ correlationId, requestId: correlationId }, () => {
    // Log on response finish
    res.on('finish', () => {
      const duration = Date.now() - start;
      const status = res.statusCode;
      const logFn = status >= 500 ? logWarn : logInfo;

      logFn(`${req.method} ${req.url} ${status} ${duration}ms`, {
        method: req.method,
        url: req.url,
        status,
        durationMs: duration,
        ip: req.ip || req.connection?.remoteAddress,
        userAgent: req.headers?.['user-agent'],
      });
    });

    // Add correlation ID to response headers
    res.setHeader('X-Correlation-ID', correlationId);
    res.setHeader('X-Request-ID', correlationId);

    next();
  });
}
