import { Router } from 'express';
import { authMiddleware, requireAdmin } from '../auth/middleware';
import { UserRepository } from '../db/repositories/userRepository';
import { getDb } from '../db/connection';
import logger from '../utils/logger';

const router = Router();

// All admin routes require auth + admin role
router.use(authMiddleware);
router.use(requireAdmin);

router.get('/api/admin/users', async (req: any, res) => {
  try {
    const userRepo = new UserRepository(getDb());
    const users = await userRepo.findAll();
    res.json({ users });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/api/admin/trading/pause', async (req: any, res) => {
  try {
    const userId = req.body.userId || 'default';
    const actorId = req.user?.telegramUserId || req.user?.id || 'unknown';
    const actorInfo = {
      actorId,
      source: 'api:admin:pause',
      ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
    };
    const userRepo = new UserRepository(getDb());
    await userRepo.updateStatus(userId, 'paused', actorInfo);
    logger.info(`[Admin] Trading paused for user ${userId} | actor=${actorId} ip=${actorInfo.ipAddress} ua=${actorInfo.userAgent}`);
    res.json({ message: 'Trading paused', userId, status: 'paused' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/api/admin/trading/resume', async (req: any, res) => {
  try {
    const userId = req.body.userId || 'default';
    const actorId = req.user?.telegramUserId || req.user?.id || 'unknown';
    const actorInfo = {
      actorId,
      source: 'api:admin:resume',
      ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
    };
    const userRepo = new UserRepository(getDb());
    await userRepo.updateStatus(userId, 'active', actorInfo);
    logger.info(`[Admin] Trading resumed for user ${userId} | actor=${actorId} ip=${actorInfo.ipAddress} ua=${actorInfo.userAgent}`);
    res.json({ message: 'Trading resumed', userId, status: 'active' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
