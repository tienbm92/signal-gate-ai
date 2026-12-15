import { Router } from 'express';
import { authMiddleware } from '../auth/middleware';
import { BalanceRepository } from '../db/repositories/balanceRepository';
import { TradeRepository } from '../db/repositories/tradeRepository';
import { UserRepository } from '../db/repositories/userRepository';
import { getDb } from '../db/connection';
import { logInfo } from '../observation/logger';
import { getV3Result } from '../server';

const router = Router();

router.post('/api/trading/pause', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const actorId = req.user.telegramUserId || req.user.id;
    const actorInfo = {
      actorId,
      source: 'api:trading:pause',
      ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
    };
    const userRepo = new UserRepository(getDb());
    await userRepo.updateStatus(userId, 'paused', actorInfo);
    logInfo(`[Trading] User ${userId} paused trading | actor=${actorId} ip=${actorInfo.ipAddress} ua=${actorInfo.userAgent}`);
    res.json({ message: 'Trading paused', status: 'paused' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/api/trading/resume', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const actorId = req.user.telegramUserId || req.user.id;
    const actorInfo = {
      actorId,
      source: 'api:trading:resume',
      ipAddress: req.ip || req.connection?.remoteAddress || 'unknown',
      userAgent: req.headers['user-agent'] || 'unknown',
    };
    const userRepo = new UserRepository(getDb());
    await userRepo.updateStatus(userId, 'active', actorInfo);
    logInfo(`[Trading] User ${userId} resumed trading | actor=${actorId} ip=${actorInfo.ipAddress} ua=${actorInfo.userAgent}`);
    res.json({ message: 'Trading resumed', status: 'active' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/api/trading/status', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const userRepo = new UserRepository(getDb());
    const user = await userRepo.findById(userId);
    res.json({ userId, status: user?.status || 'unknown' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/api/balance', authMiddleware, async (req: any, res) => {
  try {
    const v3 = getV3Result();
    if (!v3) {
      return res.status(503).json({ error: 'System not initialized' });
    }
    
    // Fetch latest from exchange (real-time, single source of truth)
    const balance = await v3.adapter.fetchBalance();
    
    // Return exchange balance directly (never stale DB value)
    res.json({ 
      balance: {
        totalBalanceUsdt: String(balance.total),
        availableUsdt: String(balance.free),
        unrealizedPnlUsdt: '0',
        peakBalanceUsdt: String(balance.total),
        drawdownFromPeakPct: '0',
        snapshotType: 'realtime',
      }
    });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.get('/api/pnl', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const tradeRepo = new TradeRepository(getDb());
    const pnl = await tradeRepo.getPnlAggregation(userId);

    res.json({ pnl });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
