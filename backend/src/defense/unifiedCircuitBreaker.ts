/**
 * UnifiedCircuitBreaker — single module replacing:
 *  - exitCooldowns.ts (in-memory, bug: STOP_LOSS never called setExitCooldown)
 *  - consecutiveLossTracker.ts (broken: ::timestamp timezone bug → 0 rows)
 *  - dynamicPerformanceAdjuster.blockEntry (too slow, reactive)
 *
 * Design:
 *  - Persisted to PostgreSQL (circuit_breaker_state table)
 *  - Symbol-level: N STOP_LOSS in window → block symbol for M hours
 *  - Global: N consecutive losses → block all entries for M hours, then test trade
 *  - Test trade: allow 1 reduced-size trade after global block expires
 *  - Falls back to in-memory state if DB unavailable (degraded mode)
 */

import { getPool } from '../db/connection';
import { logInfo, logWarn } from '../observation/logger';

// ─── Types ────────────────────────────────────────────────────────────

export interface SymbolBlock {
  until: string; // ISO timestamp
  reason: string;
}

interface CircuitBreakerState {
  symbolBlocks: Record<string, SymbolBlock>;
  globalBlockUntil: string | null;
  globalBlockReason: string | null;
  consecutiveLosses: number;
  lastLossAt: string | null;
  testTradePending: boolean;
  testTradeSymbol: string | null;
}

export interface CircuitBreakerConfigInput {
  enabled?: boolean;
  symbolSlThreshold?: number;
  symbolSlWindowHours?: number;
  symbolBlockDurationHours?: number;
  globalSlThreshold?: number;
  globalSlWindowHours?: number;
  globalBlockDurationHours?: number;
  maxConsecutiveLosses?: number;
  testTradeAfterUnblock?: boolean;
  testTradeSizeRatio?: number;
}

// ─── Defaults ─────────────────────────────────────────────────────────

const DEFAULT_CONFIG = {
  enabled: true,
  symbolSlThreshold: 3,
  symbolSlWindowHours: 4,
  symbolBlockDurationHours: 4,
  globalSlThreshold: 10,
  globalSlWindowHours: 4,
  globalBlockDurationHours: 2,
  maxConsecutiveLosses: 4,
  testTradeAfterUnblock: true,
  testTradeSizeRatio: 0.3,
};

// ─── Module ───────────────────────────────────────────────────────────

export class UnifiedCircuitBreaker {
  private config: Required<CircuitBreakerConfigInput>;
  private state: CircuitBreakerState;
  private initialized = false;

  constructor(config?: CircuitBreakerConfigInput) {
    this.config = { ...DEFAULT_CONFIG, ...config } as Required<CircuitBreakerConfigInput>;
    this.state = {
      symbolBlocks: {},
      globalBlockUntil: null,
      globalBlockReason: null,
      consecutiveLosses: 0,
      lastLossAt: null,
      testTradePending: false,
      testTradeSymbol: null,
    };
  }

  // ─── Persistence ────────────────────────────────────────────────

  /** Load persisted state from DB. Call once at startup. */
  async loadState(): Promise<void> {
    if (!this.config.enabled) return;
    try {
      const pool = getPool();
      const result = await pool.query(
        `SELECT * FROM circuit_breaker_state WHERE id = 'default'`
      );
      if (result.rows.length > 0) {
        const row = result.rows[0];
        this.state.symbolBlocks = row.symbol_blocks || {};
        this.state.globalBlockUntil = row.global_block_until;
        this.state.globalBlockReason = row.global_block_reason;
        this.state.consecutiveLosses = row.consecutive_losses || 0;
        this.state.lastLossAt = row.last_loss_at;
        this.state.testTradePending = row.test_trade_pending || false;
        this.state.testTradeSymbol = row.test_trade_symbol;
        this.initialized = true;
        const blockedCount = Object.keys(this.state.symbolBlocks).length;
        logInfo(
          `[CircuitBreaker] Loaded state: ${blockedCount} symbol blocks, ${this.state.consecutiveLosses} consec losses` +
          (this.state.globalBlockUntil ? `, global block until ${this.state.globalBlockUntil}` : '')
        );
      } else {
        // First run — insert default row
        await pool.query(
          `INSERT INTO circuit_breaker_state (id) VALUES ('default') ON CONFLICT DO NOTHING`
        );
        this.initialized = true;
        logInfo('[CircuitBreaker] Initialized — no previous state');
      }
    } catch (err) {
      logWarn(`[CircuitBreaker] Failed to load state (degraded mode): ${err}`);
      this.initialized = true; // Proceed with in-memory state
    }
  }

  /** Persist state to DB asynchronously (fire-and-forget safe). */
  private async saveState(): Promise<void> {
    if (!this.config.enabled) return;
    try {
      const pool = getPool();
      await pool.query(
        `INSERT INTO circuit_breaker_state (id, symbol_blocks, global_block_until, global_block_reason,
         consecutive_losses, last_loss_at, test_trade_pending, test_trade_symbol, updated_at)
         VALUES ('default', $1, $2, $3, $4, $5, $6, $7, NOW())
         ON CONFLICT (id) DO UPDATE SET
           symbol_blocks = $1, global_block_until = $2, global_block_reason = $3,
           consecutive_losses = $4, last_loss_at = $5, test_trade_pending = $6, test_trade_symbol = $7,
           updated_at = NOW()`,
        [
          JSON.stringify(this.state.symbolBlocks),
          this.state.globalBlockUntil,
          this.state.globalBlockReason,
          this.state.consecutiveLosses,
          this.state.lastLossAt,
          this.state.testTradePending,
          this.state.testTradeSymbol,
        ]
      );
    } catch (err) {
      logWarn(`[CircuitBreaker] Failed to save state: ${err}`);
    }
  }

  // ─── Symbol-Level Circuit Breaker ───────────────────────────────

  /**
   * Record a STOP_LOSS exit for a symbol.
   * Counts recent SL in the configured window. Blocks symbol if threshold hit.
   */
  async recordStopLoss(symbol: string, timestamp: Date): Promise<void> {
    if (!this.config.enabled) return;
    const norm = this.normalize(symbol);

    try {
      const pool = getPool();
      const windowStart = new Date(
        timestamp.getTime() - this.config.symbolSlWindowHours * 3600 * 1000
      );
      const result = await pool.query(
        `SELECT COUNT(*) as count FROM trades
         WHERE symbol = $1
           AND exit_reason LIKE 'STOP_LOSS%'
           AND closed_at::timestamptz > $2`,
        [norm, windowStart.toISOString()]
      );

      const slCount = parseInt(result.rows[0]?.count || '0') + 1; // +1 for the one just recorded

      if (slCount >= this.config.symbolSlThreshold) {
        const blockUntil = new Date(
          timestamp.getTime() + this.config.symbolBlockDurationHours * 3600 * 1000
        );
        this.state.symbolBlocks[norm] = {
          until: blockUntil.toISOString(),
          reason: `${slCount} STOP_LOSS in ${this.config.symbolSlWindowHours}h`,
        };
        logWarn(
          `[CircuitBreaker] 🔒 BLOCKED ${norm}: ${slCount} SL in ${this.config.symbolSlWindowHours}h → blocked until ${blockUntil.toISOString()}`
        );
        await this.saveState();
      }
    } catch (err) {
      logWarn(`[CircuitBreaker] Failed to record STOP_LOSS for ${norm}: ${err}`);
    }
  }

  /** Check if a symbol is currently blocked. Auto-expires stale blocks. */
  isSymbolBlocked(symbol: string): boolean {
    if (!this.config.enabled) return false;
    const norm = this.normalize(symbol);
    const block = this.state.symbolBlocks[norm];
    if (!block) return false;

    const expired = new Date(block.until).getTime() < Date.now();
    if (expired) {
      delete this.state.symbolBlocks[norm];
      this.saveState().catch(() => {});
      return false;
    }
    return true;
  }

  /** Get remaining block time in seconds (0 = not blocked). */
  getSymbolBlockRemaining(symbol: string): number {
    const norm = this.normalize(symbol);
    const block = this.state.symbolBlocks[norm];
    if (!block) return 0;
    const remaining = new Date(block.until).getTime() - Date.now();
    return Math.max(0, Math.round(remaining / 1000));
  }

  /** Get block reason for logging. */
  getSymbolBlockReason(symbol: string): string | null {
    const norm = this.normalize(symbol);
    return this.state.symbolBlocks[norm]?.reason || null;
  }

  // ─── Global Consecutive Loss Circuit Breaker ─────────────────────

  /** Record any trade loss. Increments consecutive loss counter. */
  async recordLoss(symbol: string, _pnlPct: number): Promise<void> {
    if (!this.config.enabled) return;
    this.state.consecutiveLosses++;
    this.state.lastLossAt = new Date().toISOString();

    if (this.state.consecutiveLosses >= this.config.maxConsecutiveLosses) {
      const blockUntil = new Date(
        Date.now() + this.config.globalBlockDurationHours * 3600 * 1000
      );
      this.state.globalBlockUntil = blockUntil.toISOString();
      this.state.globalBlockReason = `${this.state.consecutiveLosses} consecutive losses`;
      logWarn(
        `[CircuitBreaker] 🌐 GLOBAL BLOCK: ${this.state.consecutiveLosses} consecutive losses → blocked until ${blockUntil.toISOString()}`
      );
    }

    await this.saveState();
  }

  /** Record a win — resets consecutive loss counter and clears global block on test trade success. */
  async recordWin(symbol: string, _pnlPct: number): Promise<void> {
    if (!this.config.enabled) return;
    const norm = this.normalize(symbol);
    const wasReset = this.state.consecutiveLosses > 0;

    this.state.consecutiveLosses = 0;
    this.state.lastLossAt = null;

    // If test trade won, clear global block
    if (this.state.testTradePending && this.state.testTradeSymbol === norm) {
      this.state.testTradePending = false;
      this.state.testTradeSymbol = null;
      this.state.globalBlockUntil = null;
      this.state.globalBlockReason = null;
      logInfo(
        `[CircuitBreaker] ✅ Test trade on ${norm} won — global block cleared, normal trading resumed`
      );
    }

    if (wasReset) {
      logInfo(`[CircuitBreaker] Consecutive loss counter reset after win on ${norm}`);
    }

    await this.saveState();
  }

  /** Check if global block is active. Transitions to test trade mode on expiry. */
  isGlobalBlocked(): boolean {
    if (!this.config.enabled) return false;
    if (!this.state.globalBlockUntil) return false;

    const expired = new Date(this.state.globalBlockUntil).getTime() < Date.now();
    if (expired) {
      // Transition to test trade mode if enabled
      if (this.config.testTradeAfterUnblock && !this.state.testTradePending) {
        this.state.testTradePending = true;
        this.state.globalBlockUntil = null;
        this.state.globalBlockReason = null;
        logInfo('[CircuitBreaker] Global block expired → entering test trade mode');
        this.saveState().catch(() => {});
        return false; // Allow test trade
      }
      this.state.globalBlockUntil = null;
      this.state.globalBlockReason = null;
      this.saveState().catch(() => {});
      return false;
    }
    return true;
  }

  /** Get global block remaining time in seconds (0 = not blocked). */
  getGlobalBlockRemaining(): number {
    if (!this.state.globalBlockUntil) return 0;
    const remaining = new Date(this.state.globalBlockUntil).getTime() - Date.now();
    return Math.max(0, Math.round(remaining / 1000));
  }

  // ─── Test Trade Mode ─────────────────────────────────────────────

  /**
   * Check if a test trade is allowed for this symbol.
   * Only one test trade can be pending at a time.
   */
  allowTestTrade(symbol: string): boolean {
    if (!this.config.enabled || !this.config.testTradeAfterUnblock) return true;
    if (!this.state.testTradePending) return true; // Not in test mode
    const norm = this.normalize(symbol);
    if (this.state.testTradeSymbol && this.state.testTradeSymbol !== norm) {
      return false; // Different symbol already has pending test trade
    }
    // First test trade — lock it to this symbol
    if (!this.state.testTradeSymbol) {
      this.state.testTradeSymbol = norm;
      logInfo(`[CircuitBreaker] Test trade locked to ${norm}`);
      this.saveState().catch(() => {});
    }
    return true;
  }

  /** Get test trade size ratio (1.0 = normal size, 0.3 = 30% in test mode). */
  getTestTradeSizeRatio(): number {
    if (this.state.testTradePending) return this.config.testTradeSizeRatio;
    return 1.0;
  }

  /** Get the symbol currently pending a test trade. */
  getTestTradeSymbol(): string | null {
    return this.state.testTradeSymbol;
  }

  /**
   * Normalize symbol for consistent key usage.
   * 'BTC/USDT:USDT' → 'BTCUSDT', 'BTCUSDT' → 'BTCUSDT', 'btcusdt' → 'BTCUSDT'
   */
  private normalize(symbol: string): string {
    // If format is BASE/QUOTE:SETTLE, extract BASE
    const slashIdx = symbol.indexOf('/');
    const base = slashIdx >= 0 ? symbol.slice(0, slashIdx) : symbol;
    // Strip any remaining separators, uppercase
    let cleaned = base.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    // If we have a quote currency part, append USDT
    if (slashIdx >= 0) {
      const afterSlash = symbol.slice(slashIdx + 1);
      const quote = afterSlash.replace(/:.*$/, '').replace(/[^A-Z0-9]/gi, '').toUpperCase();
      if (quote && !cleaned.endsWith(quote)) {
        cleaned = cleaned + quote;
      }
    }
    return cleaned;
  }

  /** Reset all state (for testing only). */
  reset(): void {
    this.state = {
      symbolBlocks: {},
      globalBlockUntil: null,
      globalBlockReason: null,
      consecutiveLosses: 0,
      lastLossAt: null,
      testTradePending: false,
      testTradeSymbol: null,
    };
  }
}
