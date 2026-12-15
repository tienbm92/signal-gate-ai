import { verifyJwt } from './sessionManager';
import { testModeMiddleware, isTestMode } from './testModeBypass';

export interface AuthenticatedRequest {
  user?: {
    id: string;
    telegramUserId: string;
    role: string;
    status: string;
    isTestUser?: boolean;
  };
}

export function authMiddleware(req: any, res: any, next: any): void {
  // Test mode bypass
  if (isTestMode()) {
    testModeMiddleware(req, res, next);
    return;
  }

  const authHeader = req.headers.authorization;
  if (!authHeader || !authHeader.startsWith('Bearer ')) {
    res.status(401).json({ error: 'No token provided' });
    return;
  }

  const token = authHeader.slice(7);

  verifyJwt(token)
    .then((payload) => {
      if (!payload) {
        res.status(401).json({ error: 'Invalid or expired token' });
        return;
      }

      req.user = {
        id: payload.userId,
        telegramUserId: payload.telegramUserId,
        role: payload.role,
        status: 'active',
      };

      next();
    })
    .catch(() => {
      res.status(401).json({ error: 'Token verification failed' });
    });
}

export function requireAdmin(req: any, res: any, next: any): void {
  if (!req.user) {
    res.status(401).json({ error: 'Authentication required' });
    return;
  }

  if (req.user.role !== 'admin') {
    res.status(403).json({ error: 'Admin access required' });
    return;
  }

  next();
}
