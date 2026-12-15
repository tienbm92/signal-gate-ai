import { Router } from 'express';
import { ConfigRepository } from '../db/repositories/configRepository';
import { getDb } from '../db/connection';
import { authMiddleware, requireAdmin } from '../auth/middleware';
import { configLimiter } from '../middleware/rateLimiter';

const router = Router();

router.get('/api/config', authMiddleware, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const exchange = (req.query.exchange as string) || 'binance_testnet';
    const configRepo = new ConfigRepository(getDb());
    const config = await configRepo.getLatest(userId, exchange);

    if (!config) {
      return res.status(404).json({ error: 'No config found' });
    }

    res.json({ config });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

router.post('/api/config', authMiddleware, configLimiter, async (req: any, res) => {
  try {
    const userId = req.user.id;
    const { exchange, strategyPreset, changeReason } = req.body;

    const configRepo = new ConfigRepository(getDb());
    const latest = await configRepo.getLatest(userId, exchange || 'binance_testnet');
    const newVersion = (latest?.version || 0) + 1;

    // TODO: Validate config against Zod schemas from Phase 2

    const config = await configRepo.createConfig({
      id: `config_${userId}_${newVersion}`,
      userId,
      exchange: exchange || 'binance_testnet',
      version: newVersion,
      config: req.body.config || latest?.config || {},
      strategyPreset: strategyPreset || 'custom',
      changedBy: `telegram:${req.user.telegramUserId}`,
      changeReason,
    });

    res.json({ config, message: 'Config updated. Applied at next cycle.' });
  } catch (err) {
    res.status(500).json({ error: (err as Error).message });
  }
});

export default router;
