import { Router } from 'express';
import { PositionRepository } from '../db/repositories/positionRepository';
import { getDb } from '../db/connection';
import { authMiddleware } from '../auth/middleware';

const router = Router();

router.get('/api/positions', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const posRepo = new PositionRepository(getDb());
    const positions = await posRepo.findOpenByUserId(userId);

    res.json({ positions });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
