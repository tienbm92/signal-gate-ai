import { rateLimit } from 'express-rate-limit';
import { Request } from 'express';

interface AuthenticatedRequest extends Request {
  user?: { id: string; role: string };
}

// General rate limit: 60 req/min per user
export const generalLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 60,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many requests, please try again later.' },
  keyGenerator: (req) => {
    return (req as AuthenticatedRequest).user?.id || req.ip;
  },
});

// Config changes: 5/min
export const configLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 5,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many config changes, please try again later.' },
  keyGenerator: (req) => {
    return (req as AuthenticatedRequest).user?.id || req.ip;
  },
});

// Telegram messages: 30/min
export const telegramLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 30,
  standardHeaders: true,
  legacyHeaders: false,
  message: { error: 'Too many messages, please try again later.' },
  keyGenerator: (req) => {
    return (req as AuthenticatedRequest).user?.id || req.ip;
  },
});
