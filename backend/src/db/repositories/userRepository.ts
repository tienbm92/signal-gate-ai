import { randomUUID } from 'crypto';
import { eq, sql, and } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { users, userExchanges, userConfigs, userPreferences } from '../schema';
import { AuditRepository } from './auditRepository';

export class UserRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(users).where(eq(users.id, id));
    return result ?? null;
  }

  async findByTelegramId(telegramUserId: string) {
    const [result] = await this.db
      .select()
      .from(users)
      .where(eq(users.telegramUserId, telegramUserId));
    return result ?? null;
  }

  async createUser(data: {
    id: string;
    telegramUserId: string;
    telegramUsername?: string;
    telegramDisplayName?: string;
    invitedBy?: string;
  }) {
    const result = await this.db
      .insert(users)
      .values({
        id: data.id,
        telegramUserId: data.telegramUserId,
        telegramUsername: data.telegramUsername,
        telegramDisplayName: data.telegramDisplayName,
        invitedBy: data.invitedBy,
        role: 'user',
        status: 'pending',
      })
      .returning();
    return result?.[0] ?? null;
  }

  async updateStatus(id: string, status: 'active' | 'paused', actor?: {
    actorId?: string;
    source?: string;
    ipAddress?: string;
    userAgent?: string;
  }) {
    // Guardrail: only 'active' and 'paused' are valid trading statuses
    // 'suspended' is intentionally excluded to prevent accidental trading lockout
    const user = await this.findById(id);
    const oldStatus = user?.status ?? 'unknown';

    const [result] = await this.db
      .update(users)
      .set({ status, updatedAt: new Date().toISOString() })
      .where(eq(users.id, id))
      .returning();

    // Audit log every status change with actor traceability
    try {
      const auditRepo = new AuditRepository(this.db);
      await auditRepo.append({
        id: randomUUID(),
        userId: id,
        action: 'user_status_change',
        entityType: 'user',
        entityId: id,
        oldValue: { status: oldStatus },
        newValue: { status, actorId: actor?.actorId, userAgent: actor?.userAgent },
        source: actor?.source ?? 'system',
        ipAddress: actor?.ipAddress,
      });
    } catch (err) {
      // Non-blocking: audit log failure should not prevent status change
      console.error(`[UserRepository] Audit log failed for status change ${id}: ${oldStatus} → ${status}`, err);
    }

    return result;
  }

  async updateLastLogin(id: string, initDataHash: string) {
    const [result] = await this.db
      .update(users)
      .set({ lastLogin: new Date().toISOString(), telegramInitDataHash: initDataHash, updatedAt: new Date().toISOString() })
      .where(eq(users.id, id))
      .returning();
    return result;
  }

  async findAll() {
    return this.db.select().from(users);
  }
}

export class ExchangeRepository {
  constructor(private db: NodePgDatabase) {}

  async findById(id: string) {
    const [result] = await this.db.select().from(userExchanges).where(eq(userExchanges.id, id));
    return result ?? null;
  }

  async findByUserId(userId: string) {
    return this.db.select().from(userExchanges).where(eq(userExchanges.userId, userId));
  }

  async findEnabledByUserId(userId: string) {
    return this.db
      .select()
      .from(userExchanges)
      .where(and(eq(userExchanges.userId, userId), eq(userExchanges.enabled, true)));
  }

  async upsertApiKey(id: string, apiKeyEncrypted: string, apiSecretEncrypted: string) {
    const [result] = await this.db
      .update(userExchanges)
      .set({ apiKeyEncrypted, apiSecretEncrypted })
      .where(eq(userExchanges.id, id))
      .returning();
    return result;
  }

  async createExchange(data: {
    id: string;
    userId: string;
    exchange: string;
    apiKeyEncrypted: string;
    apiSecretEncrypted: string;
    proxyId?: string;
  }) {
    const [result] = await this.db
      .insert(userExchanges)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        apiKeyEncrypted: data.apiKeyEncrypted,
        apiSecretEncrypted: data.apiSecretEncrypted,
        proxyId: data.proxyId,
        enabled: true,
        leverage: 5,
        maxPositionSizeUsd: '1000',
        currentCycle: 0,
      })
      .returning();
    return result;
  }

  async incrementCycle(id: string): Promise<number> {
    const result = await this.db
      .update(userExchanges)
      .set({ currentCycle: sql`${userExchanges.currentCycle} + 1` })
      .where(eq(userExchanges.id, id))
      .returning();
    return result?.[0]?.currentCycle ?? 0;
  }
}

export class ConfigRepository {
  constructor(private db: NodePgDatabase) {}

  async getLatest(userId: string, exchange: string) {
    const results = await this.db
      .select()
      .from(userConfigs)
      .where(and(eq(userConfigs.userId, userId), eq(userConfigs.exchange, exchange)))
      .orderBy(userConfigs.version);
    return results.length > 0 ? results[results.length - 1] : null;
  }

  async createConfig(data: {
    id: string;
    userId: string;
    exchange: string;
    version: number;
    config: Record<string, unknown>;
    strategyPreset?: string;
    changedBy: string;
    changeReason?: string;
    appliedAtCycle?: number;
  }) {
    const [result] = await this.db
      .insert(userConfigs)
      .values({
        id: data.id,
        userId: data.userId,
        exchange: data.exchange,
        version: data.version,
        config: data.config,
        strategyPreset: data.strategyPreset ?? 'custom',
        changedBy: data.changedBy,
        changeReason: data.changeReason,
        appliedAtCycle: data.appliedAtCycle,
      })
      .returning();
    return result;
  }

  async getVersionHistory(userId: string, exchange: string) {
    return this.db
      .select()
      .from(userConfigs)
      .where(and(eq(userConfigs.userId, userId), eq(userConfigs.exchange, exchange)))
      .orderBy(userConfigs.version);
  }
}

export class PreferencesRepository {
  constructor(private db: NodePgDatabase) {}

  async findByUserId(userId: string) {
    const [result] = await this.db
      .select()
      .from(userPreferences)
      .where(eq(userPreferences.userId, userId));
    return result ?? null;
  }

  async upsert(data: {
    userId: string;
    timezone?: string;
    language?: string;
    notificationTelegram?: boolean;
    notificationDiscord?: boolean;
    alertTradeEntry?: boolean;
    alertTradeExit?: boolean;
    alertDrawdown?: boolean;
    alertCycleSummary?: boolean;
    defaultExchange?: string;
  }) {
    const [result] = await this.db
      .insert(userPreferences)
      .values({
        userId: data.userId,
        timezone: data.timezone,
        language: data.language,
        notificationTelegram: data.notificationTelegram,
        notificationDiscord: data.notificationDiscord,
        alertTradeEntry: data.alertTradeEntry,
        alertTradeExit: data.alertTradeExit,
        alertDrawdown: data.alertDrawdown,
        alertCycleSummary: data.alertCycleSummary,
        defaultExchange: data.defaultExchange,
      })
      .onConflictDoUpdate({
        target: userPreferences.userId,
        set: {
          timezone: data.timezone,
          language: data.language,
          notificationTelegram: data.notificationTelegram,
          notificationDiscord: data.notificationDiscord,
          alertTradeEntry: data.alertTradeEntry,
          alertTradeExit: data.alertTradeExit,
          alertDrawdown: data.alertDrawdown,
          alertCycleSummary: data.alertCycleSummary,
          defaultExchange: data.defaultExchange,
          updatedAt: new Date().toISOString(),
        },
      })
      .returning();
    return result;
  }
}
