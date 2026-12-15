import { Router } from 'express';
import { AuditRepository } from '../db/repositories/auditRepository';
import { getDb } from '../db/connection';
import { authMiddleware } from '../auth/middleware';

const router = Router();

router.get('/api/audit', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const limit = parseInt(req.query.limit as string, 10) || 50;
    const auditRepo = new AuditRepository(getDb());
    const logs = await auditRepo.findByUserId(userId, limit);

    res.json({ logs });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
