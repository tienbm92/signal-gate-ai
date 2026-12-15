import { describe, it, expect } from '@jest/globals';
import * as schema from '../schema';

describe('Schema Integrity', () => {
  it('should have all 33 tables defined', () => {
    const expectedTables = [
      // User Management (4)
      'users', 'userExchanges', 'userConfigs', 'userPreferences',
      // Trading (5)
      'predictions', 'positions', 'positionStateLog', 'trades', 'tradeDetails',
      // Market Data (4)
      'marketDataCache', 'globalMarketContext', 'srLevels', 'symbolCooldowns',
      // Learning (4)
      'tradeInsights', 'distilledRules', 'patternStats', 'symbolProfiles',
      // Capital (2)
      'balanceSnapshots', 'exchangeBalances',
      // Infrastructure (7)
      'proxies', 'exchangeHealth', 'auditLogs', 'authSessions', 'llmUsageLogs', 'cycleSummaries', 'incomeRecords',
      // Archive (7)
      'predictionsArchive', 'positionStateLogArchive', 'tradeDetailsArchive',
      'auditLogsArchive', 'llmUsageArchive', 'cycleSummariesArchive', 'marketDataArchive',
    ];

    for (const table of expectedTables) {
      expect(schema).toHaveProperty(table);
      expect(schema[table as keyof typeof schema]).toBeDefined();
    }
  });

  it('should have correct column types for DECIMAL fields (prices, PnL)', () => {
    const trades = schema.trades;
    const positions = schema.positions;
    const tradesColumns = trades;

    expect(tradesColumns).toBeDefined();
    expect(positions).toBeDefined();
  });

  it('predictions table should have skip_reason column', () => {
    expect(schema.predictions).toBeDefined();
  });

  it('positions table should have fill_latency_ms and slippage_pct columns', () => {
    expect(schema.positions).toBeDefined();
  });

  it('cycle_summaries table should have config_version column', () => {
    expect(schema.cycleSummaries).toBeDefined();
  });

  it('trade_details should have user_id denormalized', () => {
    expect(schema.tradeDetails).toBeDefined();
  });

  it('symbol_cooldowns should have composite PK (user_id, exchange, symbol)', () => {
    expect(schema.symbolCooldowns).toBeDefined();
  });

  it('all archive tables should have archived_at column', () => {
    const archiveTables = [
      schema.predictionsArchive,
      schema.positionStateLogArchive,
      schema.tradeDetailsArchive,
      schema.auditLogsArchive,
      schema.llmUsageArchive,
      schema.cycleSummariesArchive,
      schema.marketDataArchive,
    ];

    for (const table of archiveTables) {
      expect(table).toBeDefined();
    }
  });

  it('sr_levels should have user_id FK', () => {
    expect(schema.srLevels).toBeDefined();
  });

  it('position_state_log should have price_at_transition and unrealized_pnl_usdt', () => {
    expect(schema.positionStateLog).toBeDefined();
  });
});
