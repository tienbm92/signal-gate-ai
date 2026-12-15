import { Router } from 'express';
import { getDb, testConnection } from '../db/connection';
import { sql } from 'drizzle-orm';

const router = Router();

router.get('/health', async (req, res) => {
  try {
    // DB check
    const db = getDb();
    const result = await db.execute(sql`SELECT NOW() as now LIMIT 1`);
    const dbStatus = (result as any).rowCount > 0 ? 'connected' : 'disconnected';

    res.json({
      status: 'ok',
      uptime: process.uptime(),
      memory: process.memoryUsage(),
      database: dbStatus,
      testMode: process.env.TEST_MODE === 'true',
      timestamp: new Date().toISOString(),
    });
  } catch (err) {
    res.status(503).json({
      status: 'error',
      message: (err as Error).message,
      timestamp: new Date().toISOString(),
    });
  }
});

export default router;
