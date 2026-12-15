import { and, eq } from 'drizzle-orm';
import { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { auditLogs } from '../schema';

export class AuditRepository {
  constructor(private db: NodePgDatabase) {}

  async append(data: {
    id: string;
    userId?: string;
    action: string;
    entityType: string;
    entityId?: string;
    oldValue?: Record<string, unknown>;
    newValue?: Record<string, unknown>;
    source?: string;
    ipAddress?: string;
  }) {
    const [result] = await this.db
      .insert(auditLogs)
      .values({
        id: data.id,
        userId: data.userId,
        action: data.action,
        entityType: data.entityType,
        entityId: data.entityId,
        oldValue: data.oldValue,
        newValue: data.newValue,
        source: data.source ?? 'system',
        ipAddress: data.ipAddress,
      })
      .returning();
    return result;
  }

  async findByUserId(userId: string, limit?: number) {
    const query = this.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.userId, userId));
    return limit ? query.limit(limit) : query;
  }

  async findByAction(action: string, limit?: number) {
    const query = this.db
      .select()
      .from(auditLogs)
      .where(eq(auditLogs.action, action));
    return limit ? query.limit(limit) : query;
  }
}
