import { eq, and, desc, gt } from 'drizzle-orm';
import { getDb } from '../connection';
import { userConfigs } from '../schema';

export interface UserConfigRow {
  id: string;
  userId: string;
  exchange: string;
  version: number;
  config: Record<string, unknown>;
  strategyPreset: string;
  appliedAtCycle: number | null;
  changedBy: string;
  changeReason: string | null;
  createdAt: string;
}

export class ConfigRepository {
  private db;

  constructor(db = getDb()) {
    this.db = db;
  }

  async getLatest(userId: string, exchange: string): Promise<UserConfigRow | null> {
    const [result] = await this.db
      .select()
      .from(userConfigs)
      .where(and(eq(userConfigs.userId, userId), eq(userConfigs.exchange, exchange)))
      .orderBy(desc(userConfigs.version))
      .limit(1);
    return result ?? null;
  }

  async getVersionHistory(userId: string, exchange: string): Promise<UserConfigRow[]> {
    return this.db
      .select()
      .from(userConfigs)
      .where(and(eq(userConfigs.userId, userId), eq(userConfigs.exchange, exchange)))
      .orderBy(desc(userConfigs.version));
  }

  async createConfig(config: {
    id?: string;
    userId: string;
    exchange: string;
    version: number;
    config: Record<string, unknown>;
    strategyPreset: string;
    changedBy: string;
    changeReason?: string;
  }): Promise<UserConfigRow> {
    const [result] = await this.db
      .insert(userConfigs)
      .values({
        id: config.id || crypto.randomUUID(),
        userId: config.userId,
        exchange: config.exchange,
        version: config.version,
        config: config.config,
        strategyPreset: config.strategyPreset,
        changedBy: config.changedBy,
        changeReason: config.changeReason,
        createdAt: new Date().toISOString(),
      })
      .returning();
    return result;
  }
}
