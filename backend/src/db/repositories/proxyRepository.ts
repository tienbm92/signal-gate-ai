/**
 * Proxy Repository
 *
 * CRUD proxies, query active proxies, update assigned_users.
 */

import { eq, and, gt, lt, sql } from 'drizzle-orm';
import { getDb } from '../connection';
import { proxies } from '../schema';

export interface ProxyRow {
  id: string;
  url: string;
  status: 'active' | 'degraded' | 'down';
  healthCheckAt: string | null;
  assignedUsers: number;
  maxUsers: number;
  region: string | null;
  createdAt: string;
}

export class ProxyRepository {
  private db;

  constructor(db = getDb()) {
    this.db = db;
  }

  async findActiveProxy(): Promise<ProxyRow | null> {
    const [result] = await this.db
      .select()
      .from(proxies)
      .where(and(eq(proxies.status, 'active'), lt(proxies.assignedUsers, proxies.maxUsers)))
      .limit(1);
    return result ?? null;
  }

  async findByProxyId(id: string): Promise<ProxyRow | null> {
    const [result] = await this.db
      .select()
      .from(proxies)
      .where(eq(proxies.id, id));
    return result ?? null;
  }

  async updateStatus(id: string, status: 'active' | 'degraded' | 'down'): Promise<void> {
    await this.db
      .update(proxies)
      .set({
        status,
        healthCheckAt: new Date().toISOString(),
      })
      .where(eq(proxies.id, id));
  }

  async incrementAssignedUsers(id: string): Promise<void> {
    await this.db
      .update(proxies)
      .set({ assignedUsers: sql`${proxies.assignedUsers} + 1` })
      .where(eq(proxies.id, id));
  }

  async decrementAssignedUsers(id: string): Promise<void> {
    await this.db
      .update(proxies)
      .set({ assignedUsers: sql`${proxies.assignedUsers} - 1` })
      .where(and(eq(proxies.id, id), gt(proxies.assignedUsers, 0)));
  }

  async create(proxy: { url: string; region?: string; maxUsers?: number }): Promise<ProxyRow> {
    const [result] = await this.db
      .insert(proxies)
      .values({
        id: crypto.randomUUID(),
        url: proxy.url,
        status: 'active',
        maxUsers: proxy.maxUsers || 10,
        region: proxy.region || null,
        assignedUsers: 0,
        createdAt: new Date().toISOString(),
      })
      .returning();
    return result;
  }

  async findAll(): Promise<ProxyRow[]> {
    return this.db.select().from(proxies);
  }
}
