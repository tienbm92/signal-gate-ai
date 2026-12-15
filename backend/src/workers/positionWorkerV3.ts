/**
 * PositionWorker V3 - Wired to V3 repositories
 *
 * Business logic copied from positionWorker.ts (V2 legacy, kept as reference).
 * Database calls replaced with V3 repository methods.
 *
 * Responsibilities:
 * - Fetch open positions + real-time prices
 * - Monitor PnL -> Check SL/TP -> Handle exits
 * - Batch price fetch (1 API call for all symbols)
 * - Deterministic exit pipeline: SL > TP > SL/TP Recovery > Recovery > Time-based
 *
 * Frequency: 1 minute/cycle
 */

import { and, eq, or, sql, gte } from 'drizzle-orm';
import { signalOutcomes } from '../db/schema/signalOutcomes';
import { positions } from '../db/schema/trading';
import { getEntryConfig } from '../config/entryConfig';
import { getScoreConfig } from '../config/scoreConfigLoader.js';
import { logInfo, logWarn, logError, logDebug } from '../observation/logger';
import { setExitCooldown } from '../position/exitCooldowns';
import { CooldownRepository } from '../db/repositories/cooldownRepository';
import { UnifiedCircuitBreaker } from '../defense/unifiedCircuitBreaker';
import { rescorePosition, type PositionReScoreInput } from '../position/positionScoreReEvaluator';
import { getExitThresholds, shouldEmergencyOverride } from '../config/exitThresholdResolver';
import { symbolCooldownRegistry } from '../dataFilter/symbolCooldown';
import { rollingPerformanceTracker } from '../dataFilter/rollingPerformanceScore';
import type { ExchangeAdapter } from '../adapters/types';
import { LearningOrchestrator } from '../domains/learning/index';
import {
  computeEdge,
  buildPositionFactors,
  hardCancel,
  MIN_EDGE,
  type EdgeResult,
  type EdgeContext,
} from '../edge/edgeCalculator';
import {
  handleContraPosition,
  type PositionData,
  type PredictionData,
} from '../position/v2ContraHandler';
import { resolveForAgent, resolveByProfile } from '../config/modelConfig';
import type { TradeInsight } from '../evolution/learningEngine';
import { DiscordWebhook } from '../observation/discordWebhook';
import { ScaleInEngine, type ScaleInPosition, type ScaleInContext } from '../position/scaleInEngine';
import { InsightCollector } from '../evolution/insightCollector';
import type { TradeForAnalysis } from '../evolution/learningEngine';
import { DynamicThresholdCalculator, type ThresholdInput } from '../safety/dynamicThreshold';
import { ThesisTracker } from '../position/thesisTracker';
import { ThesisValidator } from '../position/thesisValidator';
import { PnLTracker } from '../position/pnlTracker';
import { PositionStateMachine, PositionState, type PositionStateInput } from '../position/positionStateMachine';
import { ExitManagerV3 } from '../position/exitManagerV3';
import { OrderExecutorV3 } from '../execution/executorV3';
import { SLGuardianV3 } from '../execution/slGuardianV3';
import { PositionOrchestrator } from './PositionOrchestrator';
import { calculateTimeStop, parseTimeframeHours, calculateMtfChandelierStop, type MtfSlInput } from '../utils/helpers';
import { MtfDataProvider } from '../data/mtfDataProvider';
import type { PositionRepository } from '../db/repositories/positionRepository';
import type { PredictionRepository } from '../db/repositories/predictionRepository';
import type { LearningRepository } from '../db/repositories/learningRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';

// ─── Refactored modules (extracted from this file) ─────────────────────────
import { isStopLossHit as checkStopLoss, isTakeProfitHit as checkTakeProfit, calculatePnlPercent as computePnl, calculateDrawdown as computeDrawdown, calculatePeakPnl as computePeak, EMERGENCY_PNL_THRESHOLD, ExitPriority, EXIT_PRIORITY_ORDER } from '../domains/position/exitEvaluator';

// ===========================================================================
// Exit Priority chain (higher number = higher priority)
// ===========================================================================
// (imported from exitEvaluator: ExitPriority, EXIT_PRIORITY_ORDER)
import { fetchLearningContext } from '../domains/learning/learningContextProvider';

/** V3 Position row - maps to V3 positions table */
export interface V3PositionRow {
  id: string;
  userId: string;
  exchange: string;
  predictionId: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  size: string;
  entryPrice: string;
  leverage: string;
  stopLoss: string | null;
  takeProfit: string | null;
  state: string;
  peakPrice: string | null;
  unrealizedPnlPct: string;
  peakPnlPct: string;
  drawdownFromPeak: string;
  breakevenSet: boolean;
  timeInPositionMin: number;
  exchangePositionId: string | null;
  gateScoreAtEntry: string | null; // Phase 2: score-driven exit thresholds
  createdAt: string;
  updatedAt: string;
}

/** V3 Prediction row - maps to V3 predictions table */
export interface V3PredictionRow {
  id: string;
  userId: string;
  exchange: string;
  cycleNumber: number;
  symbol: string;
  direction: string;
  confidence: string;
  entryZoneHigh: string;
  entryZoneLow: string;
  invalidationLevel: string;
  targetPrice: string;
  reasoning: string | null;
  status: string;
  skipReason: string | null;
  edgeRetention: string | null;
  createdAt: string;
  expiresAt: string | null;
}

/** Adapted position for internal processing (numeric values) */
interface AdaptedPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  size: number;
  entryPrice: number;
  leverage: number;
  stopLoss: number | null;
  takeProfit: number | null;
  state: string;
  unrealizedPnlPct: number;
  peakPnlPct: number;
  drawdownFromPeak: number;
  predictionId: string;
  exchange: string;
  createdAt: string;
  updatedAt: string;
  // Phase 2: score-driven exit thresholds
  gateScoreAtEntry?: number;
  // V2 compatibility fields for existing logic
  isContra?: boolean;
  contraReason?: string | null;
  trailingStopActive?: boolean;
  trailingStopDistance?: number;
  version?: number;
  amount?: number;
  baseEdge?: number | null;
  entryEdge?: number | null;
  liveEdge?: number | null;
  openedAt?: string;
}

export class PositionWorkerV3 {
  private positionRepo: PositionRepository;
  private predictionRepo: PredictionRepository;
  private learningRepo: LearningRepository;
  private tradeRepo: TradeRepository;
  private db: NodePgDatabase;
  private adapter: ExchangeAdapter;
  private slGuardian: SLGuardianV3;
  private orchestrator: PositionOrchestrator;
  private config = getEntryConfig();
  private cachedDailyPnl?: number;
  private cachedDailyPnlTime = 0;
  private static readonly DAILY_PNL_CACHE_TTL_MS = 60000;

  // Thesis-based exit system
  private thesisTracker: ThesisTracker;
  private thesisValidator: ThesisValidator;
  private pnlTracker: PnLTracker;
  private stateMachine: PositionStateMachine;
  private exitManager?: ExitManagerV3;

  // AI Decision cache
  private aiDecisionCache = new Map<string, CachedAiDecision>();
  private static readonly HOLD_CACHE_TTL_MS = 15 * 60 * 1000;
  private static readonly TP_CACHE_TTL_MS = 5 * 60 * 1000;
  private static readonly PNL_CHANGE_THRESHOLD = 3;
  private static readonly MAX_AI_DECISION_CACHE = 100;

  // Breaking news symbols
  private breakingNewsSymbols: Set<string> = new Set();

  // Market data cache
  private marketDataStore?: import('../market/marketDataStore').MarketDataStore;

  /** Inject MarketDataStore for cached market data */
  setMarketDataStore(store: import('../market/marketDataStore').MarketDataStore): void {
    this.marketDataStore = store;
  }

  // Exit prioritization
  private highestExitPriorityInCycle = 0;

  // Discord notifications
  private discordWebhook: DiscordWebhook | null = null;

  // Learning pipeline
  private insightCollector: InsightCollector | null = null;

  // L8 Outcome Tracking
  private outcomeTracker?: import('../learning/outcomeTracker').OutcomeTracker;

  /** Emergency reconcile callback — triggered when orphan position detected */
  private emergencyReconcile?: () => Promise<void>;

  /** Inject emergency reconcile callback (set by bootstrapV3) */
  setEmergencyReconcile(callback: () => Promise<void>): void {
    this.emergencyReconcile = callback;
  }

  /** Inject L8 OutcomeTracker for signal outcome capture */
  setOutcomeTracker(tracker: import('../learning/outcomeTracker').OutcomeTracker): void {
    this.outcomeTracker = tracker;
  }

  // Cycle counter
  private _cycleCount = 0;

  // Cycle counter
  private marketVolatilityBaseline = 30.0;
  private targetAssetUsd = 100000;

  // Notification deduplication
  private sentNotifications = new Map<string, number>();
  private closeFailureCount = new Map<string, number>();
  private static readonly CLOSE_FAILURE_THRESHOLD = 5;
  private static readonly NOTIFICATION_DEDUPE_MS = 5 * 60 * 1000;
  private static readonly MAX_NOTIFICATION_CACHE = 500;

  // Exit lock deduplication — prevent same exit reason triggering repeatedly
  private exitLocks = new Map<string, { reason: string; timestamp: number }>();
  private static readonly EXIT_LOCK_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private static readonly MIN_HOLD_BEFORE_THESIS_EXIT_MS = 5 * 60 * 1000; // 5 minutes — prevent premature scale-out on noise indicators

  // Recovery grace period — recovered positions get protected warm-up time
  private static readonly RECOVERY_GRACE_PERIOD_MS = 5 * 60 * 1000; // 5 minutes

  // State cleanup

  // Scale-out tracking — prevent profit protection triggering on same symbol after scale-out
  private recentScaleOuts = new Map<string, number>(); // symbol → timestamp
  private static readonly SCALE_OUT_COOLDOWN_MS = 10 * 60 * 1000; // 10 min cooldown

  // Cycle lock
  private isCycling = false;
  private cleanupTimer: NodeJS.Timeout | null = null;

  // Learning orchestrator
  private learningOrchestrator = new LearningOrchestrator();

  // Circuit breaker — replaces in-memory exit cooldowns with DB-backed state
  private circuitBreaker: UnifiedCircuitBreaker;
  private scaleInEngine: ScaleInEngine;

  // User ID for single-tenant mode
  private cooldownRepo: CooldownRepository;
  private readonly userId: string;

  constructor(
    repos: {
      position: PositionRepository;
      prediction: PredictionRepository;
      learning: LearningRepository;
      trade: TradeRepository;
      cooldown: CooldownRepository;
    },
    db: NodePgDatabase,
    adapter: ExchangeAdapter,
    slGuardian: SLGuardianV3,
    userId: string = 'default',
    discordWebhook?: DiscordWebhook,
    insightCollector?: InsightCollector,
    circuitBreaker?: UnifiedCircuitBreaker,
  ) {
    this.positionRepo = repos.position;
    this.predictionRepo = repos.prediction;
    this.learningRepo = repos.learning;
    this.tradeRepo = repos.trade;
    this.cooldownRepo = repos.cooldown;
    this.db = db;
    this.adapter = adapter;
    this.slGuardian = slGuardian;
    this.userId = userId;
    this.discordWebhook = discordWebhook || null;
    this.insightCollector = insightCollector || null;
    this.circuitBreaker = circuitBreaker ?? new UnifiedCircuitBreaker();
    if (!circuitBreaker) {
      this.circuitBreaker.loadState().catch(() => {});
    }

    this.scaleInEngine = new ScaleInEngine();

    this.thesisTracker = new ThesisTracker();
    this.thesisValidator = new ThesisValidator(this.thesisTracker, adapter);
    this.pnlTracker = new PnLTracker();
    this.stateMachine = new PositionStateMachine();
    this.exitManager = new ExitManagerV3(
          repos.position,
          repos.trade,
          adapter,
          new OrderExecutorV3(adapter, {
            apiKey: process.env.EXCHANGE_API_KEY,
            apiSecret: process.env.EXCHANGE_API_SECRET,
            testnet: true,
            allowAutoMainnet: false,
          }, repos.trade, repos.position, undefined, userId),
          this.thesisTracker,
          userId,
        );

        // Initialize pipeline orchestrator
        this.orchestrator = new PositionOrchestrator({
          runSlGuardian: this.runSlGuardian.bind(this),
          processAllPositions: this.processAllPositions.bind(this),
        });

        this.startStateCleanupTimer();
  }

  // ===========================================================================
  // State cleanup timer
  // ===========================================================================

  private startStateCleanupTimer(): void {
    const CLEANUP_INTERVAL_MS = 5 * 60 * 1000;

    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
    }

    this.cleanupTimer = setInterval(() => {
      const now = Date.now();
      let cleanedCount = 0;

      for (const [key, timestamp] of this.sentNotifications.entries()) {
        if (now - timestamp > PositionWorkerV3.NOTIFICATION_DEDUPE_MS) {
          this.sentNotifications.delete(key);
          cleanedCount++;
        }
      }

      while (this.sentNotifications.size > PositionWorkerV3.MAX_NOTIFICATION_CACHE) {
        const firstKey = this.sentNotifications.keys().next().value;
        if (firstKey) {
          this.sentNotifications.delete(firstKey);
          cleanedCount++;
        }
      }

      if (cleanedCount > 0) {
        logInfo(`[PositionWorkerV3] State cleanup: cleared ${cleanedCount} stale entries`);
      }
    }, CLEANUP_INTERVAL_MS);
  }

  dispose(): void {
    if (this.cleanupTimer) {
      clearInterval(this.cleanupTimer);
      this.cleanupTimer = null;
    }
    this.aiDecisionCache.clear();
    this.sentNotifications.clear();
    this.closeFailureCount.clear();
    this.exitLocks.clear();
    logInfo('[PositionWorkerV3] dispose() - all state cleared');
  }

  // ===========================================================================
  // Learning context
  // ===========================================================================

  private async getLearningContext(symbol: string): Promise<{
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
    lowConsensusLosses: number;
  }> {
    try {
      const insights = await this.learningRepo.getInsightsBySymbol(this.userId, symbol, 20) as any;
      if (insights.length === 0) {
        return { symbolWinRate: 0, totalTrades: 0, recentLessons: [], avoidPatterns: [], lowConsensusLosses: 0 };
      }
      const { computeLearningContextWithConsensus } = await import('../domains/learning/learningContextProvider');
      return computeLearningContextWithConsensus(insights);
    } catch (err) {
      logError('[PositionWorkerV3.LearningContext] Failed', err);
      return { symbolWinRate: 0, totalTrades: 0, recentLessons: [], avoidPatterns: [], lowConsensusLosses: 0 };
    }
  }

  // ===========================================================================
  // Position fetching - V3 repos
  // ===========================================================================

  /** Fetch open positions from V3 repository */
  private async getOpenPositions(): Promise<AdaptedPosition[]> {
    try {
      const rows = await this.positionRepo.findOpenByUserId(this.userId);
      return rows.map(r => this.adaptPosition(r));
    } catch (err) {
      logWarn('[PositionWorkerV3] Failed to fetch open positions', err);
      return [];
    }
  }

  /** Fetch single position by ID */
  private async getPositionById(id: string): Promise<AdaptedPosition | null> {
    try {
      const row = await this.positionRepo.findById(id);
      if (!row) return null;
      return this.adaptPosition(row);
    } catch (err) {
      logWarn(`[PositionWorkerV3] Failed to fetch position ${id}`, err);
      return null;
    }
  }

  /** Fetch prediction by ID */
  private async getPredictionById(id: string): Promise<V3PredictionRow | null> {
    try {
      return this.predictionRepo.findById(id);
    } catch (err) {
      logWarn(`[PositionWorkerV3] Failed to fetch prediction ${id}`, err);
      return null;
    }
  }

  /** Adapt V3 position row to internal format */
  private adaptPosition(row: any): AdaptedPosition {
    return {
      id: row.id,
      symbol: row.symbol,
      side: row.side as 'LONG' | 'SHORT',
      size: Number(row.size),
      entryPrice: Number(row.entryPrice),
      leverage: Number(row.leverage),
      stopLoss: row.stopLoss != null ? Number(row.stopLoss) : null,
      takeProfit: row.takeProfit != null ? Number(row.takeProfit) : null,
      state: row.state,
      unrealizedPnlPct: Number(row.unrealizedPnlPct ?? 0),
      peakPnlPct: Number(row.peakPnlPct ?? 0),
      drawdownFromPeak: Number(row.drawdownFromPeak ?? 0),
      predictionId: row.predictionId,
      exchange: row.exchange,
      createdAt: row.createdAt,
      updatedAt: row.updatedAt,
      // Phase 2: score-driven exit thresholds
      gateScoreAtEntry: row.gateScoreAtEntry != null ? Number(row.gateScoreAtEntry) : undefined,
      // V2 compatibility
      isContra: false,
      contraReason: null,
      trailingStopActive: false,
      trailingStopDistance: undefined,
      version: 1,
      amount: Number(row.size),
      baseEdge: null,
      entryEdge: null,
      liveEdge: null,
      openedAt: row.createdAt,
    };
  }

  // ===========================================================================
  // Batch fetch prices
  // ===========================================================================

  private async batchFetchPrices(symbols: string[]): Promise<Map<string, number>> {
    const priceMap = new Map<string, number>();

    try {
      const tickers = await this.adapter.fetchTickers();
      for (const symbol of symbols) {
        // CCXT returns keys like 'AVAX/USDT:USDT' — convert to internal 'AVAXUSDT'
        const ticker = tickers[symbol];
        if (ticker?.lastPrice) {
          priceMap.set(symbol, ticker.lastPrice);
        } else {
          // Fallback: try CCXT format conversion
          const ccxtKey = this.adapter.toExchangeSymbol(symbol);
          const ccxtTicker = tickers[ccxtKey];
          if (ccxtTicker?.lastPrice) {
            priceMap.set(symbol, ccxtTicker.lastPrice);
          }
        }
      }
    } catch (err) {
      logError('[PositionWorkerV3] Batch fetch prices failed', err);
      for (const symbol of symbols) {
        try {
          let ticker: any;
          if (this.marketDataStore) {
            ticker = await this.marketDataStore.get('ticker', symbol, { ttlMs: 1_000 });
          } else {
            ticker = await this.adapter.fetchTicker(symbol);
          }
          if (ticker.lastPrice) {
            priceMap.set(symbol, ticker.lastPrice);
          }
        } catch (e) {
          logWarn(`[PositionWorkerV3] Failed to fetch price for ${symbol}`, e);
        }
      }
    }

    return priceMap;
  }

  // ===========================================================================
  // Main cycle
  // ===========================================================================

  async runCycle(): Promise<void> {
    const cycleStart = Date.now();
    this._cycleCount++;
    logDebug('[PositionWorkerV3] Starting cycle #' + this._cycleCount);

    this.resetExitPriorities();

    if (this.isCycling) {
      logWarn('[PositionWorkerV3] Cycle already running, skipping...');
      return;
    }

    this.isCycling = true;

    try {
      this.cleanupNotifications();

      // STEP 1: Fetch all open positions from V3 DB
      const positions = await this.getOpenPositions();
      logDebug(`[PositionWorkerV3] Found ${positions.length} open positions`);

      // CRITICAL ALERT + EMERGENCY RECONCILE: Binance has positions but DB is empty
      const binanceCount = await this.adapter.fetchOpenPositions().then(p => p.length).catch(() => 0);
      if (binanceCount > 0 && positions.length === 0) {
        logError(`[PositionWorkerV3] CRITICAL: Binance has ${binanceCount} positions but DB has 0!`);
        logError('[PositionWorkerV3] Triggering emergency reconcile...');
        if (this.emergencyReconcile) {
          try {
            await this.emergencyReconcile();
            logInfo('[PositionWorkerV3] Emergency reconcile completed');
          } catch (err) {
            logError(`[PositionWorkerV3] Emergency reconcile failed: ${err}`);
          }
        } else {
          logError('[PositionWorkerV3] No emergency reconcile callback registered — positions NOT being monitored');
        }
      }

      if (positions.length === 0) {
        logDebug('[PositionWorkerV3] No positions - skipping cycle');
        return;
      }

      // STEP 2: Batch fetch prices
      const uniqueSymbols = [...new Set(positions.map(p => p.symbol))];
      const priceMap = await this.batchFetchPrices(uniqueSymbols);
      logInfo(`[PositionWorkerV3] Fetched prices cho ${uniqueSymbols.length} symbols`);

      // STEP 2.5: State Machine evaluation - update position states
      await this.evaluatePositionStates(positions, priceMap);

      // STEP 2.55: Recovery grace period expiry — transition RECOVERED → HOLD after grace period
      await this.checkRecoveryGraceExpiry(positions);

      // STEP 2.6: SLGuardian + Exit pipeline (via orchestrator)
      const pipelineResult = await this.orchestrator.runCycle({
        positions: positions.map(p => ({
          ...p,
          entryPrice: Number(p.entryPrice),
          stopLoss: p.stopLoss ? Number(p.stopLoss) : null,
          takeProfit: p.takeProfit ? Number(p.takeProfit) : null,
          unrealizedPnlPct: Number(p.unrealizedPnlPct),
          size: Number(p.size),
          leverage: p.leverage ? Number(p.leverage) : 1,
          createdAt: p.createdAt,
        })),
        priceMap,
      });
      const exitedIds = pipelineResult.exitedIds;
      logInfo(`[PositionWorkerV3] Pipeline: ${pipelineResult.guardedCount} guarded, ${pipelineResult.guardEmergencyClosed} emergency closed, ${exitedIds.size} exited`);

      const activePositions = positions.filter(p => !exitedIds.has(p.id));
      logInfo(`[PositionWorkerV3] ${exitedIds.size} position(s) exited, ${activePositions.length} active`);

      if (activePositions.length === 0) {
        logInfo('[PositionWorkerV3] All positions exited - skipping AI/thesis phases');
      } else {
        // STEP 4: Filter positions needing AI review
        const positionsNeedingReview = await this.filterPositionsForReview(activePositions, priceMap);
        logInfo(`[PositionWorkerV3] ${positionsNeedingReview.length}/${activePositions.length} positions need AI review`);

        if (positionsNeedingReview.length === 0) {
          logInfo('[PositionWorkerV3] No positions need review - skipping AI phase');
        } else {
          const BATCH_SIZE = 6;
          const batches = this.chunkArray(positionsNeedingReview, BATCH_SIZE);
          logInfo(`[PositionWorkerV3] Split into ${batches.length} batches`);

          for (let i = 0; i < batches.length; i++) {
            const batch = batches[i];
            logInfo(`[PositionWorkerV3] Processing batch ${i + 1}/${batches.length}...`);

            const reviewResults = await this.batchEdgeMonitor(batch, priceMap);
            await this.applyReviewResults(reviewResults);

            logInfo(`[PositionWorkerV3] Batch ${i + 1} done`);
          }
        }

        // STEP 5: Thesis Monitoring
        logInfo('[PositionWorkerV3] Thesis Monitoring...');
        for (const position of activePositions) {
          const currentPrice = priceMap.get(position.symbol);
          if (!currentPrice || !position.predictionId) continue;

          try {
            const mtf = MtfDataProvider.isInitialized()
              ? await MtfDataProvider.getInstance().getContext(position.symbol)
              : null;
            const atr1h = mtf?.atr['1h'] ?? 2.0;

            const pnlPercent = position.unrealizedPnlPct;

            const pnlResult = await this.pnlTracker.updatePnL(
              position.predictionId,
              position.symbol,
              pnlPercent,
              position.leverage,
              atr1h,
              position.gateScoreAtEntry,
            );

            const peakPnl = pnlResult.snapshot.peakPnl;

            const thesisStatus = await this.thesisValidator.checkThesisValidity(
              position.predictionId,
              position.symbol,
              currentPrice,
              pnlPercent,
              peakPnl,
              atr1h,
              position.side,
            );

            // Fix 2 (2026-07-06): GateScore gate before thesis validator
            // HIGH score positions should NOT be scaled out on minor thesis flags
            const gateResult = (() => {
              const { gateScoreGate } = require('../config/gateScoreGate');
              const holdMinutes = position.createdAt
                ? (Date.now() - new Date(position.createdAt).getTime()) / 60000
                : 0;
              return gateScoreGate({
                gateScore: position.gateScoreAtEntry,
                pnlPct: pnlPercent,
                durationMinutes: holdMinutes,
                thesisWeakening: thesisStatus.weakening.volumeDecline || thesisStatus.weakening.momentumLoss || thesisStatus.weakening.rsiDivergence,
                thesisInvalid: thesisStatus.invalid.resistanceBroke || thesisStatus.invalid.supportBroke,
              });
            })();

            // Thesis weakening -> Scale Out with ESCALATION
            // After 1 scale-out (state=SCALE_OUT), force close remainder instead of repeated scale-outs.
            // Previous bug: exit lock (5min dedup) → thesis still weak → scale-out again → hit SL.
            // Fix: 1st scale-out sets state=SCALE_OUT → 2nd check → force close.
            // Phase 4-B: Multi-condition guard — require ≥2 weakening triggers for scale-out
            // Prevents false scale-outs from single noisy signals (Volume decline alone, etc.)
            const weakeningSignals = [
              { name: 'RSI divergence', active: thesisStatus.weakening.rsiDivergence },
              { name: 'Volume decline', active: thesisStatus.weakening.volumeDecline },
              { name: 'Momentum loss', active: thesisStatus.weakening.momentumLoss },
            ];
            const activeCount = weakeningSignals.filter(s => s.active).length;

            if (activeCount >= 2) {
              const detailReason = weakeningSignals.filter(s => s.active).map(s => s.name).join(', ');

              // Fix 2: GateScore override — skip scale-out for HIGH score positions
              if (gateResult.overrideThesis) {
                logInfo(`[GateScoreGate] ${position.symbol}: SKIP scale-out — ${gateResult.reason} (${detailReason})`);
                // Skip to thesis invalid check below
              } else {

              // FIX: Minimum hold time before thesis exit
              const holdTimeMs = Date.now() - new Date(position.createdAt).getTime();
              if (holdTimeMs < PositionWorkerV3.MIN_HOLD_BEFORE_THESIS_EXIT_MS) {
                const remainingSec = Math.ceil((PositionWorkerV3.MIN_HOLD_BEFORE_THESIS_EXIT_MS - holdTimeMs) / 1000);
                logInfo(`[MinHoldGuard] ${position.symbol}: skipping — held ${Math.floor(holdTimeMs / 1000)}s, need ${Math.floor(PositionWorkerV3.MIN_HOLD_BEFORE_THESIS_EXIT_MS / 1000)}s (${remainingSec}s remaining)`);
              } else if (this.isInRecoveryGrace(position)) {
                logInfo(`[RecoveryGrace] ${position.symbol}: skipping during grace period`);
              } else if (position.state === 'SCALE_OUT') {
                // ESCALATION: Already scaled out once, thesis STILL weak → force close remainder
                if (this.shouldExecuteExit('EARLY_EXIT') && this.canExecuteExit(position.id, 'EARLY_EXIT') && this.exitManager) {
                  logWarn(
                    `[ScaleOutEscalation] ${position.symbol}: Already scaled out, thesis STILL weak (${detailReason}) — force closing ${(position.size * 100).toFixed(1)}% remainder`,
                  );
                  await this.exitManager.executeEarlyExit(
                    position.id,
                    position.symbol,
                    await this.thesisTracker.getThesis(position.predictionId),
                    `Scale-out escalation: thesis still weak after scale-out (${detailReason})`,
                  );
                  this.recordExit('EARLY_EXIT');
                  this.setExitLock(position.id, 'EARLY_EXIT');
                  await this.applyExitCooldown(position.symbol, 'EARLY_EXIT', position.unrealizedPnlPct * (position.leverage || 1) * 0.01, position.leverage || 1);
                }
              } else if (this.shouldExecuteExit('SCALE_OUT') && this.canExecuteExit(position.id, 'SCALE_OUT') && this.exitManager) {
                // First scale-out
                await this.exitManager.executeScaleOut(
                  position.id,
                  position.symbol,
                  await this.thesisTracker.getThesis(position.predictionId),
                  detailReason,
                );
                // CRITICAL: Update in-memory position state immediately — prevents profit protection from triggering in same cycle
                position.state = 'SCALE_OUT';
                this.recordExit('SCALE_OUT');
                this.setExitLock(position.id, 'SCALE_OUT');
                await this.forceCloseIfEmpty(position.id, position.symbol);
                await this.applyExitCooldown(position.symbol, 'SCALE_OUT', position.unrealizedPnlPct * (position.leverage || 1) * 0.01, position.leverage || 1);
              }
              }
            } else if (position.state === 'SCALE_OUT') {
              // Thesis recovered after scale-out → transition back to HOLD
              logInfo(`[ScaleOutRecovery] ${position.symbol}: Thesis recovered after scale-out — transitioning SCALE_OUT → HOLD`);
              await this.positionRepo.updateState(position.id, 'HOLD');
            }

            // Thesis invalid -> Early Exit
            if (thesisStatus.invalid.resistanceBroke || thesisStatus.invalid.supportBroke) {
              const exitReason = 'EARLY_EXIT';
              const detailReason = thesisStatus.invalid.resistanceBroke
                ? 'Resistance broke (SHORT thesis invalid)'
                : 'Support broke (LONG thesis invalid)';

              if (this.isInRecoveryGrace(position)) {
                logInfo(`[RecoveryGrace] ${position.symbol}: skipping EARLY_EXIT during grace period`);
              } else if (this.shouldExecuteExit(exitReason) && this.canExecuteExit(position.id, exitReason)) {
                if (this.exitManager) {
                  await this.exitManager.executeEarlyExit(
                    position.id,
                    position.symbol,
                    await this.thesisTracker.getThesis(position.predictionId),
                    detailReason,
                  );
                  this.recordExit(exitReason);
                  this.setExitLock(position.id, exitReason);
                  // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
                  await this.applyExitCooldown(position.symbol, exitReason, position.unrealizedPnlPct * (position.leverage || 1) * 0.01, position.leverage || 1);
                }
              }
            }

            // Drawdown exit (emergency — allowed during grace period)
            if (pnlResult.drawdownTriggered) {
              const exitReason = 'DRAWDOWN_EXIT';
              if (this.shouldExecuteExit(exitReason) && this.canExecuteExit(position.id, exitReason)) {
                if (this.exitManager) {
                  await this.exitManager.executeDrawdownExit(
                    position.id,
                    position.symbol,
                    await this.thesisTracker.getThesis(position.predictionId),
                    pnlResult.drawdownPercent,
                    peakPnl,
                    position.gateScoreAtEntry,
                  );
                  this.recordExit(exitReason);
                  this.setExitLock(position.id, exitReason);
                  await this.forceCloseIfEmpty(position.id, position.symbol);
                  // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
                  await this.applyExitCooldown(position.symbol, exitReason, position.unrealizedPnlPct * (position.leverage || 1) * 0.01, position.leverage || 1);
                }
              }
            }
          } catch (err) {
            logError(`[PositionWorkerV3] Thesis monitoring failed for ${position.symbol}`, err);
          }
        }
        logInfo('[PositionWorkerV3] Thesis Monitoring complete');
      }

      // STEP 6: Time Stop - safety net
      const winRate7d = await this.getRecentWinRate(30);

      for (const position of activePositions) {
        if (!position.predictionId) continue;
        const currentPrice = priceMap.get(position.symbol);
        if (!currentPrice) continue;

        try {
          const prediction = await this.getPredictionById(position.predictionId);
          if (!prediction) continue;

          const timeframeHours = parseTimeframeHours('1h'); // TODO: store timeframe in predictions
          const confidence = Number(prediction.confidence) || 0.7;
          const isContra = position.isContra ?? false;
          const side = position.side;

          // Fetch MTF trendBias — align với SL Chandelier formula
          const mtfContext = MtfDataProvider.isInitialized()
            ? await MtfDataProvider.getInstance().getContext(position.symbol).catch(() => null)
            : null;
          const trendBias = mtfContext?.trendBias ?? 'NEUTRAL';

          const timeStopLimit = Math.max(1.0, calculateTimeStop( // minimum 1 hour safety margin
            timeframeHours,
            winRate7d,
            confidence,
            isContra,
            trendBias,
            side,
          ));

          const durationHours = (Date.now() - new Date(position.createdAt).getTime()) / 3600000;

          // Skip if position is too new (< 5 minutes) — avoid premature time stop
          if (durationHours < 5 / 60) continue;

          if (durationHours > timeStopLimit) {
            const pnlPercent = position.unrealizedPnlPct;
            const peakPnl = (await this.pnlTracker.getPnLSnapshot(position.predictionId))?.peakPnl ?? 0;

            if (pnlPercent < 0 || peakPnl < 0.3) {
              logInfo(
                `[TimeStop] ${position.symbol}: Dead money ${durationHours.toFixed(1)}h > ${timeStopLimit.toFixed(1)}h (PnL: ${pnlPercent.toFixed(2)}%, peak: ${peakPnl.toFixed(2)}%)`,
              );

              const exitReason = 'TIME_STOP';
              if (this.isInRecoveryGrace(position)) {
                logInfo(`[RecoveryGrace] ${position.symbol}: skipping TIME_STOP during grace period`);
              } else if (this.canExecuteExit(position.id, exitReason)) {
                if (this.exitManager) {
                  await this.exitManager.executeEarlyExit(
                    position.id,
                    position.symbol,
                    await this.thesisTracker.getThesis(position.predictionId),
                    `time_stop: ${durationHours.toFixed(1)}h > ${timeStopLimit.toFixed(1)}h (PnL: ${pnlPercent.toFixed(2)}%)`,
                  );
                  this.recordExit(exitReason);
                  this.setExitLock(position.id, exitReason);
                  // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
                  await this.applyExitCooldown(position.symbol, exitReason, pnlPercent * 0.01, position.leverage || 1);
                }
              }
            }
          }
        } catch (err) {
          logError(`[TimeStop] Failed for ${position.symbol}`, err);
        }
      }

      // STEP 7: Recovery Mode
      for (const position of activePositions) {
        const currentPrice = priceMap.get(position.symbol);
        if (!currentPrice) continue;

        const pnlPercent = position.unrealizedPnlPct;

        const symbolVolatility = await this.getAtrPercent(position.symbol);
        const balance = await this.adapter.fetchBalance().then(b => b.free ?? b.total ?? 1000).catch(() => 1000);

        const thresholdInput: ThresholdInput = {
          baseThreshold: 3.0,
          symbolVolatility,
          marketVolatility: this.marketVolatilityBaseline,
          currentAssetUsd: balance,
          targetAssetUsd: this.targetAssetUsd,
          openPositions: activePositions.length,
          maxPositions: this.config.maxConcurrentPositions || 5,
        };
        const thresholdResult = DynamicThresholdCalculator.calculate(thresholdInput);

        if (pnlPercent < -thresholdResult.threshold) {
          logInfo(`[PositionWorkerV3] ${position.symbol}: PnL ${pnlPercent.toFixed(2)}% < -${thresholdResult.threshold.toFixed(2)}% -> Recovery Mode`);
          const shouldContinue = await this.runRecoveryMode(position, currentPrice, pnlPercent);
          if (!shouldContinue) {
            // Recovery mode triggered emergency close
            logWarn(`[PositionWorkerV3] ${position.symbol}: Emergency close from recovery mode`);
            const exitReason = 'RECOVERY_EMERGENCY';
            if (this.canExecuteExit(position.id, exitReason)) {
              if (this.exitManager && position.predictionId) {
                const thesis = await this.thesisTracker.getThesis(position.predictionId);
                await this.exitManager.executeEarlyExit(
                  position.id,
                  position.symbol,
                  thesis,
                  `recovery_mode: PnL ${pnlPercent.toFixed(2)}% near SL`,
                );
                this.recordExit(exitReason);
                this.setExitLock(position.id, exitReason);
                // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
                await this.applyExitCooldown(position.symbol, exitReason, pnlPercent * 0.01, position.leverage || 1);
              }
            }
          }
        }
      }

      // STEP 8: Cleanup
      activePositions.forEach(p => this.clearPositionMemory(p));

      const openPositionIds = new Set(activePositions.map(p => p.id));
      for (const [cachedId] of this.aiDecisionCache.entries()) {
        if (!openPositionIds.has(cachedId)) {
          this.aiDecisionCache.delete(cachedId);
        }
      }

      while (this.aiDecisionCache.size > PositionWorkerV3.MAX_AI_DECISION_CACHE) {
        const firstKey = this.aiDecisionCache.keys().next().value;
        if (firstKey) this.aiDecisionCache.delete(firstKey);
      }

      this.cleanupStateMaps();

      if (typeof global.gc === 'function') {
        global.gc();
        logInfo('[PositionWorkerV3] GC completed');
      }

      const cycleDuration = Date.now() - cycleStart;
      logInfo(`[PositionWorkerV3] Cycle completed in ${cycleDuration}ms`);

      // L8: Catch-up fill outcomes for positions closed by ExitManager (bypasses normal closePath)
      if (this.outcomeTracker) {
        await this.catchUpOutcomeFills().catch(err =>
          logWarn(`[PositionWorkerV3] Catch-up outcome fills failed: ${err}`)
        );
      }

    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      logError('[PositionWorkerV3] Cycle failed', error);
      throw new Error(msg);
    } finally {
      this.isCycling = false;
    }
  }

  // ===========================================================================
  // Exit pipeline - process all positions
  // ===========================================================================

  private async processAllPositions(
    positions: AdaptedPosition[],
    priceMap: Map<string, number>,
  ): Promise<Set<string>> {
    const exitedIds = new Set<string>();

    for (const position of positions) {
      // Skip CLOSE_FAILED positions — they can't be closed on exchange (notional < $5).
      // ReconcileWorker handles these as ghost closes.
      if (position.state === 'CLOSE_FAILED') {
        continue;
      }

      const currentPrice = priceMap.get(position.symbol);
      if (!currentPrice) continue;

      const pnlPercent = position.unrealizedPnlPct;
      const openPositionsCount = positions.length;

      // 1. SL hit
      if (position.stopLoss && checkStopLoss(position.side, position.stopLoss, currentPrice)) {
        logInfo(`[ExitPipeline] ${position.symbol}: SL hit at ${position.stopLoss}`);
        await this.closePosition(position.id, position.symbol, position.side, 'STOP_LOSS', position.size);
        exitedIds.add(position.id);
        continue;
      }

      // 2. TP hit
      if (position.takeProfit && checkTakeProfit(position.side, position.takeProfit, currentPrice)) {
        logInfo(`[ExitPipeline] ${position.symbol}: TP hit at ${position.takeProfit}`);
        await this.closePosition(position.id, position.symbol, position.side, 'TAKE_PROFIT', position.size);
        exitedIds.add(position.id);
        continue;
      }

      // 3. SL/TP Recovery
      if (!position.isContra) {
        const holdTimeMs = Date.now() - new Date(position.createdAt).getTime();
        if (holdTimeMs > 60000) {
          await this.recoverMissingSlTp(position, currentPrice);
        }
      }

      // 4. Recovery Mode
      const isInRecovery = await this.needsRecoveryMode(pnlPercent, position.symbol, openPositionsCount);
      if (isInRecovery) {
        const shouldContinue = await this.runRecoveryMode(position, currentPrice, pnlPercent);
        if (!shouldContinue) {
          exitedIds.add(position.id);
          continue;
        }
      }

      // 5. Time-based exit
      if (!isInRecovery && pnlPercent > -3.0) {
        const timeExitResult = await this.checkTimeBasedExit(position, pnlPercent);
        if (timeExitResult.shouldExit) {
          logInfo(`[ExitPipeline] ${position.symbol}: Time-based exit - ${timeExitResult.reason}`);
          await this.closePosition(position.id, position.symbol, position.side, 'TIME_BASED', position.size);
          exitedIds.add(position.id);
          continue;
        }
      }
    }

    return exitedIds;
  }

  // ===========================================================================
  // SL/TP checks
  // ===========================================================================


  // ===========================================================================
  // Close position - V3 repo
  // ===========================================================================

  private async closePosition(
    positionId: string,
    symbol: string,
    side: 'LONG' | 'SHORT',
    reason: string,
    size?: number,
  ): Promise<void> {
    // STEP 1: Close position on exchange FIRST (prevent reconcile recovery loop)
    let exchangeCloseSucceeded = false;
    let exitFeeUsdt = 0; // FIX: capture fee from close order
    let pnlPct = 0; // circuit breaker needs this in outer scope
    try {
      const closeSize = size ?? (await this.positionRepo.findById(positionId))?.size;
      const numericSize = parseFloat(String(closeSize));
      if (numericSize > 0) {
        const closeSide = side === 'LONG' ? 'SELL' : 'BUY';
        // Attempt 1: reduceOnly (safe)
        try {
          const closeResult = await this.adapter.createOrder({
            symbol,
            side: closeSide,
            type: 'MARKET',
            quantity: numericSize,
            reduceOnly: true,
          });
          if (closeResult.status === 'FILLED' || closeResult.status === 'NEW') {
            exchangeCloseSucceeded = true;
            exitFeeUsdt = closeResult.feeUsdt ?? 0; // FIX: capture exit fee
            logInfo(`[PositionWorkerV3] Exchange close ${symbol} ${side}: ${closeResult.orderId} (${closeResult.status})`);
          } else {
            logWarn(`[PositionWorkerV3] Exchange close order rejected ${symbol}: status=${closeResult.status}`);
          }
        } catch (firstErr) {
          const errMsg = firstErr instanceof Error ? firstErr.message : String(firstErr);
          if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
            // Attempt 2: non-reduceOnly emergency close — position must be closed to prevent orphan
            logWarn(`[PositionWorkerV3] reduceOnly rejected for ${symbol} — trying non-reduceOnly emergency close`);
            try {
              const closeResult = await this.adapter.createOrder({
                symbol,
                side: closeSide,
                type: 'MARKET',
                quantity: numericSize,
              });
              if (closeResult.status === 'FILLED' || closeResult.status === 'NEW') {
                exchangeCloseSucceeded = true;
                exitFeeUsdt = closeResult.feeUsdt ?? 0; // FIX: capture exit fee from emergency close
                logInfo(`[PositionWorkerV3] Emergency close ${symbol} ${side}: ${closeResult.orderId} (${closeResult.status})`);
              }
            } catch (secondErr) {
              logError(`[PositionWorkerV3] Emergency close also failed for ${symbol}: ${secondErr instanceof Error ? secondErr.message : String(secondErr)}`);
            }
          } else {
            logWarn(`[PositionWorkerV3] Exchange close failed for ${symbol}: ${errMsg}`);
          }
        }
      } else {
        logWarn(`[PositionWorkerV3] Cannot close exchange position ${symbol} - size invalid (${closeSize})`);
      }
    } catch (err) {
      logWarn(`[PositionWorkerV3] Exchange close failed for ${symbol} - will rely on reconcile: ${err instanceof Error ? err.message : String(err)}`);
    }

    // STEP 2: Update position state in DB based on exchange result
    const finalState = exchangeCloseSucceeded ? 'CLOSED' : 'CLOSE_FAILED';
    await this.positionRepo.updateState(positionId, finalState);

    // FIX: Clear PnL cache when position is successfully closed to prevent memory leak
    if (finalState === 'CLOSED') {
      this.pnlTracker.clearCache(positionId);
    }

    try {
      // V3: Update trade record with real exit data
      const position = await this.positionRepo.findById(positionId);
      if (position) {
        const entryPrice = parseFloat(String(position.entryPrice));
        const size = parseFloat(String(position.size));
        const leverage = parseFloat(String(position.leverage ?? '1'));
        const durationMinutes = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);

        // Fetch current price for PnL calculation (use the price we closed at if available)
        let exitPrice = entryPrice;
        try {
          const ticker = await this.adapter.fetchTicker(symbol);
          const bid = ticker.bid || ticker.lastPrice || 0;
          const ask = ticker.ask || ticker.lastPrice || 0;
          exitPrice = side === 'LONG' ? (bid || entryPrice) : (ask || entryPrice);
        } catch {
          logWarn(`[PositionWorkerV3] Cannot fetch exit price for ${symbol} — using entry price`);
        }

        // Validate exit price
        if (exitPrice <= 0 || isNaN(exitPrice)) {
          exitPrice = entryPrice;
        }

        // Calculate PnL
        const rawPnlPct = side === 'LONG'
          ? ((exitPrice - entryPrice) / entryPrice) * 100
          : ((entryPrice - exitPrice) / entryPrice) * 100;
        pnlPct = rawPnlPct * leverage;
        const sizeUsd = size * entryPrice;
        const pnlUsdt = sizeUsd * (rawPnlPct / 100); // FIX: use rawPnlPct

        // FIX: get entry fee from existing trade record
        let entryFeeUsdt = 0;
        try {
          const existingTrades = await this.tradeRepo.findByPositionId(positionId);
          if (existingTrades && existingTrades.length > 0) {
            entryFeeUsdt = parseFloat(existingTrades[0].entryFeeUsdt ?? '0');
          }
        } catch {
          // ignore — entryFee stays 0
        }

        await this.tradeRepo.updateExit(positionId, {
          exitPrice: String(exitPrice),
          pnlUsdt: String(pnlUsdt),
          pnlPct: String(pnlPct),
          exitReason: reason,
          durationMinutes,
          closedAt: new Date().toISOString(),
          closedSize: String(size),
          netPnlUsdt: String(pnlUsdt),
          rawPnlPct: String(rawPnlPct),
          exitFeeUsdt: String(exitFeeUsdt),
          totalFeesUsdt: String(entryFeeUsdt + exitFeeUsdt),
        });

        logInfo(`[PositionWorkerV3] Trade record updated: ${symbol} ${side} exit=${exitPrice} PnL=${pnlPct.toFixed(2)}% ($${pnlUsdt.toFixed(2)})`);

        // Record trade for rolling performance tracking (per symbol+side)
        rollingPerformanceTracker.recordTrade(symbol, side, pnlPct, pnlUsdt);

        // P1-4: Record loss for symbol cooldown tracking
        if (pnlUsdt < 0) {
          symbolCooldownRegistry.recordLoss(symbol, pnlUsdt).catch(() => {});
        }

        // Scale-In Engine: track position close for loss streak safety
        if (this.scaleInEngine.isEnabled) {
          try {
            this.scaleInEngine.onPositionClosed(positionId, symbol, pnlUsdt);
          } catch (scaleInErr) {
            logWarn(`[ScaleInEngine] onPositionClosed failed for ${symbol}: ${scaleInErr instanceof Error ? scaleInErr.message : String(scaleInErr)}`);
          }
        }
      }

      logInfo(`[PositionWorkerV3] Closed ${symbol} ${side} - reason: ${reason}`);

      // L8: Fill outcome in signal_outcomes (best-effort, does not block flow)
      await this.fillOutcomeForClosedPosition(positionId, symbol, side, reason);

      // Learning pipeline: collect insight from closed trade
      await this.collectInsightForClosedPosition(positionId, symbol, side, reason);

      // Set exit cooldown — in-memory + persistent DB (preserved for backward compat)
      const expiry = setExitCooldown(symbol, reason);
      try {
        await this.cooldownRepo.upsert({
          userId: this.userId,
          exchange: 'binance',
          symbol: symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
          cancelStreak: 0,
          cooldownUntil: expiry.toISOString(),
          lastCancelled: new Date().toISOString(),
        });
        logInfo(`[PositionWorkerV3] Exit cooldown set for ${symbol}: ${reason} (until ${expiry.toISOString()})`);
      } catch (err) {
        logWarn(`[PositionWorkerV3] Failed to persist exit cooldown to DB for ${symbol}`, err);
      }

      // Circuit breaker: record STOP_LOSS, wins, and losses for DB-backed circuit breaking
      if (reason === 'STOP_LOSS') {
        this.circuitBreaker.recordStopLoss(symbol, new Date()).catch(() => {});
      }
      if (pnlPct < 0) {
        this.circuitBreaker.recordLoss(symbol, pnlPct).catch(() => {});
      }
      if (pnlPct > 0) {
        this.circuitBreaker.recordWin(symbol, pnlPct).catch(() => {});
      }

      // Discord notification
      if (this.discordWebhook) {
        try {
          // TODO: Wire proper Discord trade exit notification
          // await this.discordWebhook.postTradeDecision({ symbol, side, action: reason }, 'executed');
        } catch (err) {
          logWarn('[PositionWorkerV3] Discord notification failed', err);
        }
      }
    } catch (err) {
      logError(`[PositionWorkerV3] Failed to close position ${positionId}`, err);
      // Track failure count
      const count = this.closeFailureCount.get(positionId) || 0;
      this.closeFailureCount.set(positionId, count + 1);

      if (count + 1 >= PositionWorkerV3.CLOSE_FAILURE_THRESHOLD) {
        logError(`[PositionWorkerV3] Circuit breaker: ${positionId} closed ${count + 1} times - stopping`);
      }
    }
  }

  /**
   * L8: Fill outcome in signal_outcomes when position closes.
   * Best-effort - if outcomeTracker not injected or lookup fails, log warn and continue.
   */
  private async fillOutcomeForClosedPosition(
    positionId: string,
    symbol: string,
    side: 'LONG' | 'SHORT',
    reason: string,
  ): Promise<void> {
    if (!this.outcomeTracker) { return; }

    try {
      // Look up signal_outcomes by position's prediction cycle
      const position = await this.positionRepo.findById(positionId);
      if (!position) {
        logWarn(`[OutcomeTracker] Position not found for outcome fill: ${positionId}`);
        return;
      }

      const prediction = position.predictionId
        ? await this.predictionRepo.findById(position.predictionId)
        : null;
      if (!prediction) {
        logWarn(`[OutcomeTracker] Prediction not found for outcome fill: ${positionId}`);
        return;
      }

      // Query signal_outcomes by (userId, exchange, symbol, cycleNumber)
      const signals = await this.db
        .select()
        .from(signalOutcomes)
        .where(
          and(
            eq(signalOutcomes.userId, this.userId),
            eq(signalOutcomes.exchange, position.exchange),
            eq(signalOutcomes.symbol, symbol),
            eq(signalOutcomes.cycleNumber, prediction.cycleNumber),
          ),
        )
        .limit(1);

      let signalId: string | null = null;

      if (signals.length > 0) {
        signalId = signals[0].id;
      } else {
        // FALLBACK: try time-proximity match (same symbol+direction, within 10 min)
        logInfo(`[OutcomeTracker] Cycle match failed for ${symbol} cycle=${prediction.cycleNumber}, trying time-proximity fallback`);
        const fallbackSignals = await this.db
          .select()
          .from(signalOutcomes)
          .where(
            and(
              eq(signalOutcomes.userId, this.userId),
              eq(signalOutcomes.exchange, position.exchange),
              eq(signalOutcomes.symbol, symbol),
              eq(signalOutcomes.decisionDirection, side),
            ),
          )
          .orderBy(sql`ABS(EXTRACT(EPOCH FROM (${signalOutcomes.createdAt}::timestamptz - ${position.createdAt}::timestamptz)))`)
          .limit(1);

        if (fallbackSignals.length > 0) {
          const timeDiff = Math.abs(
            new Date(fallbackSignals[0].createdAt).getTime() - new Date(position.createdAt).getTime()
          ) / 1000;
          if (timeDiff < 600) {
            signalId = fallbackSignals[0].id;
            logInfo(`[OutcomeTracker] Time-proximity fallback matched for ${symbol} (diff=${timeDiff.toFixed(0)}s)`);
          }
        }

        if (!signalId) {
          logWarn(`[OutcomeTracker] No signal_outcomes row found for ${symbol} (cycle or time-proximity)`);
          return;
        }
      }

      // Compute outcome data from position state
      const entryPrice = Number(position.entryPrice);
      const size = Number(position.size);
      const pnlPct = Number(position.unrealizedPnlPct);
      const peakPnlPct = Math.max(0, Number(position.peakPnlPct ?? 0));
      const maxDrawdownPct = Number(position.drawdownFromPeak ?? 0);
      const wasWin = pnlPct > 0;

      // Binance: unrealizedPnlPct = unRealizedProfit / (size * entryPrice) * 100
      // So: netPnlUsdt = pnlPct / 100 * size * entryPrice
      const netPnlUsdt = size > 0 ? (pnlPct / 100) * size * entryPrice : 0;

      // Derive exit price from PnL: currentPrice = entryPrice +/- netPnlUsdt / size
      const exitPrice = size > 0
        ? side === 'LONG'
          ? entryPrice + netPnlUsdt / size
          : entryPrice - netPnlUsdt / size
        : entryPrice;

      const result = await this.outcomeTracker.fillOutcome(signalId, {
        entryPrice,
        exitPrice,
        closedPnlUsdt: netPnlUsdt,
        netPnlUsdt,
        holdTimeMin: position.timeInPositionMin,
        exitReason: reason,
        peakPnlPct,
        maxDrawdownPct,
        wasWin,
      });

      if (!result.ok) {
        const error = (result as { ok: false; error: { code: string; message: string } }).error;
        logWarn('[OutcomeTracker] Outcome fill failed', {
          signalId,
          error: error.code,
        });
      }
    } catch (err) {
      logWarn(`[OutcomeTracker] Outcome fill failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Catch-up: fill outcomes for positions closed by ExitManagerV3 (bypasses closePosition).
   * Scans recently closed positions that don't have matching filled signal_outcomes yet.
   */
  private async catchUpOutcomeFills(): Promise<void> {
    if (!this.outcomeTracker) return;

    try {
      // Find recently closed positions (last 10 min) via direct query
      const cutoff = new Date(Date.now() - 10 * 60 * 1000).toISOString();
      const closedPositions = await this.db
        .select()
        .from(positions)
        .where(
          and(
            eq(positions.userId, this.userId),
            eq(positions.state, 'CLOSED'),
            gte(positions.updatedAt, cutoff),
          ),
        )
        .limit(20);

      let filled = 0;
      for (const pos of closedPositions) {
        // Skip if already has a filled signal_outcome
        if (!pos.predictionId) continue;
        const prediction = await this.predictionRepo.findById(pos.predictionId);
        if (!prediction) continue;

        // Check if already filled
        const existingSignals = await this.db
          .select()
          .from(signalOutcomes)
          .where(
            and(
              eq(signalOutcomes.userId, this.userId),
              eq(signalOutcomes.exchange, pos.exchange),
              eq(signalOutcomes.symbol, pos.symbol),
              eq(signalOutcomes.cycleNumber, prediction.cycleNumber),
            ),
          )
          .limit(1);

        if (existingSignals.length > 0 && existingSignals[0].wasWin !== null) continue; // Already filled

        // Call the standard fill method
        await this.fillOutcomeForClosedPosition(
          pos.id, pos.symbol, pos.side as "LONG" | "SHORT", 
          `catch_up: ${pos.state}`
        );
        filled++;
      }

      if (filled > 0) {
        logInfo(`[OutcomeTracker] Catch-up: filled ${filled} missed outcomes`);
      }
    } catch (err) {
      // Best-effort, don't break the cycle
      logWarn(`[OutcomeTracker] Catch-up scan failed: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  /**
   * Set exit cooldown after a position closes via ExitManager.
   * CRITICAL FIX: ExitManager exits (SCALE_OUT, EARLY_EXIT, DRAWDOWN_EXIT)
   * were NOT setting cooldowns, allowing immediate re-entry on same symbol.
   * This caused FIDAUSDT to enter 6 times in 1.5 hours with 5 consecutive losses.
   */
  private async applyExitCooldown(symbol: string, exitReason: string, pnlUsdt: number, leverage: number): Promise<void> {
    // Set exit cooldown (in-memory + persistent DB)
    const expiry = setExitCooldown(symbol, exitReason);
    try {
      await this.cooldownRepo.upsert({
        userId: this.userId,
        exchange: 'binance',
        symbol: symbol.replace(/[^A-Z0-9]/gi, '').toUpperCase(),
        cancelStreak: 0,
        cooldownUntil: expiry.toISOString(),
        lastCancelled: new Date().toISOString(),
      });
      logInfo(`[PositionWorkerV3] Exit cooldown set for ${symbol}: ${exitReason} (until ${expiry.toISOString()})`);
    } catch (err) {
      logWarn(`[PositionWorkerV3] Failed to persist exit cooldown to DB for ${symbol}`, err);
    }

    // Record loss for dynamic symbol cooldown (blocks re-entry after 3+ losses in 2h)
    if (pnlUsdt < 0) {
      symbolCooldownRegistry.recordLoss(symbol, pnlUsdt).catch(() => {});
      logInfo(`[PositionWorkerV3] Loss recorded for ${symbol}: ${pnlUsdt.toFixed(2)} USDT (${leverage}x)`);
    }
  }

  // ===========================================================================
  // Learning Pipeline - Insight Collection
  // ===========================================================================

  /**
   * Collect insight khi position close - feed vào LearningEngine.
   * Gọi từ closePosition() sau khi update state thành CLOSED.
   */
  private async collectInsightForClosedPosition(
    positionId: string,
    symbol: string,
    side: 'LONG' | 'SHORT',
    reason: string,
  ): Promise<void> {
    if (!this.insightCollector) { return; }

    try {
      // Fetch position data từ DB để build TradeForAnalysis
      const position = await this.positionRepo.findById(positionId);
      if (!position) {
        logWarn(`[InsightCollect] Position not found: ${positionId}`);
        return;
      }

      // Fetch prediction để có entry context
      const prediction = position.predictionId
        ? await this.predictionRepo.findById(position.predictionId)
        : null;

      const pnlPct = parseFloat(String(position.unrealizedPnlPct ?? '0'));
      const entryPrice = parseFloat(String(position.entryPrice ?? '0'));

      // Determine outcome từ PnL
      const outcome: 'WIN' | 'LOSS' | 'BREAKEVEN' =
        pnlPct > 0.5 ? 'WIN' : pnlPct < -0.5 ? 'LOSS' : 'BREAKEVEN';

      const tradeForAnalysis: TradeForAnalysis = {
        id: `trade-${positionId}`,
        symbol,
        side,
        entryPrice,
        exitPrice: entryPrice * (1 + pnlPct / 100),
        pnlPct,
        leverage: parseInt(String(position.leverage ?? '1')),
        consensusPct: prediction ? parseFloat(String(prediction.confidence ?? '0')) : 0,
        gatePath: prediction?.direction ?? 'UNKNOWN',
        openedAt: position.createdAt,
        closedAt: new Date().toISOString(),
        entryContext: prediction?.reasoning ?? undefined,
      };

      await this.insightCollector.collectFromTrade(tradeForAnalysis);
    } catch (err) {
      logWarn(`[InsightCollect] Failed for ${symbol}: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // ===========================================================================
  // Stubbed methods (business logic from V2, not yet fully implemented)
  // ===========================================================================

  private async runRecoveryMode(
    position: AdaptedPosition,
    currentPrice: number,
    pnlPercent: number,
  ): Promise<boolean> {
    const slPrice = position.stopLoss;

    // FIX: CRITICAL PnL guard — trigger emergency close regardless of SL distance
    // Recovered positions often have no SL (null/undefined) → distanceToSL = Infinity → bypassed
    // Any position losing > 10% MUST be closed immediately
    if (pnlPercent < EMERGENCY_PNL_THRESHOLD) {
      // P3 FIX: Log recovery context for tracking (gate score, position age, PnL)
      const positionAgeMs = Date.now() - new Date(position.createdAt).getTime();
      const positionAgeMin = Math.round(positionAgeMs / 60000);
      const gateScoreStr = position.gateScoreAtEntry != null
        ? position.gateScoreAtEntry.toFixed(2)
        : 'unknown';
      logWarn(
        `[RecoveryMode][Context] ${position.symbol} ${position.side}: gateScore=${gateScoreStr}, pnl=${pnlPercent.toFixed(2)}%, age=${positionAgeMin}min, id=${position.id}`,
      );
      logWarn(
        `[RecoveryMode][EMERGENCY] ${position.symbol} ${position.side}: PnL ${pnlPercent.toFixed(2)}% < ${EMERGENCY_PNL_THRESHOLD}% — EMERGENCY CLOSE (bypassing SL distance check)`,
      );
      // Try to close on exchange immediately
      try {
        const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
        const size = parseFloat(String(position.size));
        if (size > 0.0001) {
          await this.adapter.createOrder({
            symbol: position.symbol,
            side: closeSide,
            type: 'MARKET',
            quantity: size,
            reduceOnly: true,
          });
          logInfo(`[RecoveryMode][EMERGENCY] ${position.symbol}: Market close executed (${size.toFixed(4)})`);
          // Mark position CLOSED in DB
          await this.positionRepo.updateState(position.id, 'CLOSED');
          // FIX: approximate exit fee for recovery emergency
          const sizeUsd = position.size * position.entryPrice;
          const approxFee = Math.abs(sizeUsd * 0.0005);
          // Calculate actual PnL
          const actualPnlUsdt = position.side === 'LONG'
            ? (currentPrice - position.entryPrice) * size
            : (position.entryPrice - currentPrice) * size;
          const netPnl = actualPnlUsdt - approxFee;

          // Create trade record
          await this.tradeRepo.updateExit(position.id, {
            exitPrice: String(currentPrice),
            pnlUsdt: String(actualPnlUsdt),
            pnlPct: String(pnlPercent),
            exitReason: 'RECOVERY_EMERGENCY_PNL',
            durationMinutes: Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000),
            closedAt: new Date().toISOString(),
            closedSize: String(size),
            netPnlUsdt: String(netPnl),
            rawPnlPct: String(pnlPercent / (position.leverage || 1)),
            exitFeeUsdt: String(approxFee),
            totalFeesUsdt: String(approxFee),
          });
          
          // Record trade for rolling performance tracking
          rollingPerformanceTracker.recordTrade(position.symbol, position.side, pnlPercent, actualPnlUsdt);
          this.recordExit('RECOVERY_EMERGENCY_PNL');
          this.setExitLock(position.id, 'RECOVERY_EMERGENCY_PNL');
          // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
          await this.applyExitCooldown(position.symbol, 'RECOVERY_EMERGENCY_PNL', pnlPercent * 0.01, position.leverage || 1);
          // FIX: Ban recovery trades on this symbol for 4h (2026-07-30 audit)
          symbolCooldownRegistry.recordRecoveryFail(position.symbol).catch(() => {});
        }
      } catch (err) {
        logError(`[RecoveryMode][EMERGENCY] Close failed for ${position.symbol}`, err);
        // If reduceOnly rejected → position already closed on exchange
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
          logWarn(`[RecoveryMode][EMERGENCY] ${position.symbol}: Already closed on exchange — marking DB CLOSED`);
          await this.positionRepo.updateState(position.id, 'CLOSED');
          // FIX: Create trade record with STOP_LOSS exit reason to prevent TradeHistorySyncV3 from creating EXTERNAL records
          const closePrice = currentPrice;
          const entryPriceNum = position.entryPrice;
          const actualPnlPct = position.side === 'LONG'
            ? (closePrice - entryPriceNum) / entryPriceNum * 100
            : (entryPriceNum - closePrice) / entryPriceNum * 100;
          const lev = position.leverage || 1;
          const actualPnlPctWithLev = actualPnlPct * lev;
          const durationMin = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
          const sizeNum = position.size;
          const pnlUsdtVal = entryPriceNum > 0 ? (actualPnlPct / 100) * (entryPriceNum * sizeNum) : 0;
          // FIX: approximate exit fee (recovery STOP_LOSS)
          const sizeUsd = entryPriceNum * sizeNum;
          const approxFee = Math.abs(sizeUsd * 0.0005);
          try {
            await this.tradeRepo.updateExit(position.id, {
              exitPrice: String(closePrice),
              pnlUsdt: String(pnlUsdtVal.toFixed(2)),
              pnlPct: String(actualPnlPctWithLev.toFixed(2)),
              exitReason: 'STOP_LOSS',
              durationMinutes: durationMin,
              closedAt: new Date().toISOString(),
              closedSize: String(sizeNum),
              netPnlUsdt: String(pnlUsdtVal.toFixed(2)),
              rawPnlPct: String(actualPnlPct.toFixed(2)),
              exitFeeUsdt: String(approxFee),
              totalFeesUsdt: String(approxFee),
            });
            logInfo(`[RecoveryMode] Trade record created for ${position.symbol} with STOP_LOSS exit (was closed on exchange)`);
          } catch (tradeErr) {
            logWarn(`[RecoveryMode] Failed to create trade record for ${position.symbol}: ${tradeErr}`);
          }
          this.recordExit('ALREADY_CLOSED_ON_EXCHANGE');
        }
      }
      return false; // Signal to stop processing
    }

    // Calculate distance to SL (only used for non-critical recovery)
    const distanceToSL = slPrice && slPrice > 0
      ? Math.abs(currentPrice - slPrice) / slPrice * 100
      : Infinity;

    // Recovery zone: within 1.5% of SL
    const RECOVERY_DISTANCE_PCT = 1.5;

    if (distanceToSL > RECOVERY_DISTANCE_PCT) {
      return true; // Not in recovery zone — normal monitoring
    }

    logWarn(
      `[RecoveryMode] ${position.symbol} ${position.side}: Price ${distanceToSL.toFixed(2)}% from SL (at ${slPrice?.toFixed(4)}), PnL ${pnlPercent.toFixed(2)}% — activating recovery mode`,
    );

    // Discord alert
    if (this.discordWebhook) {
      try {
        await this.discordWebhook.postMonitorAlert([{
          symbol: position.symbol,
          side: position.side,
          pnlPct: pnlPercent,
          reason: `Recovery Mode: ${distanceToSL.toFixed(2)}% from SL (${slPrice?.toFixed(4)})`,
          alertType: 'recovery_mode',
        }]);
      } catch {
        // Discord send failure — log but don't block
      }
    }

    // P3 FIX 2026-05-24: Check if position still exists on exchange before retrying close
    // Prevents infinite retry loop when position already closed on exchange but DB not updated
    try {
      const positionsOnExchange = await (this.adapter as any).fetchOpenPositions();
      const exchangePos = (positionsOnExchange as any[]).find((p: any) =>
        p.symbol === position.symbol || p.info?.s === position.symbol
      );
      if (!exchangePos) {
        logWarn(`[RecoveryMode] ${position.symbol}: Position NOT on exchange — already closed, marking DB CLOSED`);
        await this.positionRepo.updateState(position.id, 'CLOSED');
        // FIX: Create trade record with STOP_LOSS exit reason to prevent TradeHistorySyncV3 from creating EXTERNAL records
        const closePrice = currentPrice;
        const entryPriceNum = position.entryPrice;
        const actualPnlPct = position.side === 'LONG'
          ? (closePrice - entryPriceNum) / entryPriceNum * 100
          : (entryPriceNum - closePrice) / entryPriceNum * 100;
        const lev = position.leverage || 1;
        const actualPnlPctWithLev = actualPnlPct * lev;
        const durationMin = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
        const sizeNum = position.size;
        const pnlUsdtVal = entryPriceNum > 0 ? (actualPnlPct / 100) * (entryPriceNum * sizeNum) : 0;
        // FIX: approximate exit fee (recovery STOP_LOSS)
        const sizeUsd = entryPriceNum * sizeNum;
        const approxFee = Math.abs(sizeUsd * 0.0005);
        try {
          await this.tradeRepo.updateExit(position.id, {
            exitPrice: String(closePrice),
            pnlUsdt: String(pnlUsdtVal.toFixed(2)),
            pnlPct: String(actualPnlPctWithLev.toFixed(2)),
            exitReason: 'STOP_LOSS',
            durationMinutes: durationMin,
            closedAt: new Date().toISOString(),
            closedSize: String(sizeNum),
            netPnlUsdt: String(pnlUsdtVal.toFixed(2)),
            rawPnlPct: String(actualPnlPct.toFixed(2)),
            exitFeeUsdt: String(approxFee),
            totalFeesUsdt: String(approxFee),
          });
          logInfo(`[RecoveryMode] Trade record created for ${position.symbol} with STOP_LOSS exit (was closed on exchange)`);
        } catch (tradeErr) {
          logWarn(`[RecoveryMode] Failed to create trade record for ${position.symbol}: ${tradeErr}`);
        }
        this.recordExit('ALREADY_CLOSED_ON_EXCHANGE');
        return false;
      }
    } catch (err) {
      logWarn(`[RecoveryMode] ${position.symbol}: Failed to check exchange position, proceeding with close`, err);
    }

    // If PnL also losing → prepare emergency close
    if (pnlPercent < -1.0) {
      // P3 FIX: Log recovery context for tracking
      const positionAgeMs = Date.now() - new Date(position.createdAt).getTime();
      const positionAgeMin = Math.round(positionAgeMs / 60000);
      const gateScoreStr = position.gateScoreAtEntry != null
        ? position.gateScoreAtEntry.toFixed(2)
        : 'unknown';
      logWarn(
        `[RecoveryMode][Context] ${position.symbol} ${position.side}: gateScore=${gateScoreStr}, pnl=${pnlPercent.toFixed(2)}%, age=${positionAgeMin}min, nearSL=true`,
      );
      logWarn(
        `[RecoveryMode] ${position.symbol}: PnL ${pnlPercent.toFixed(2)}% + near SL — emergency close triggered`,
      );
      // P3 FIX: Actually close the position on exchange (not just signal to skip)
      try {
        const closeSide = position.side === 'LONG' ? 'SELL' : 'BUY';
        const size = parseFloat(String(position.size));
        if (size > 0.0001) {
          await this.adapter.createOrder({
            symbol: position.symbol,
            side: closeSide,
            type: 'MARKET',
            quantity: size,
            reduceOnly: true,
          });
          logInfo(`[RecoveryMode] ${position.symbol}: Market close executed (${size.toFixed(4)})`);
          await this.positionRepo.updateState(position.id, 'CLOSED');
          // FIX: approximate exit fee (recovery NEAR_SL)
          const sizeUsdNearSL = position.size * position.entryPrice;
          const approxFeeNearSL = Math.abs(sizeUsdNearSL * 0.0005);
          await this.tradeRepo.updateExit(position.id, {
            exitPrice: String(currentPrice),
            pnlUsdt: '0',
            pnlPct: String(pnlPercent),
            exitReason: 'RECOVERY_NEAR_SL',
            durationMinutes: Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000),
            closedAt: new Date().toISOString(),
            closedSize: String(size),
            netPnlUsdt: '0',
            rawPnlPct: String(pnlPercent / (position.leverage || 1)),
            exitFeeUsdt: String(approxFeeNearSL),
            totalFeesUsdt: String(approxFeeNearSL),
          });
          this.recordExit('RECOVERY_NEAR_SL');
          this.setExitLock(position.id, 'RECOVERY_NEAR_SL');
          await this.applyExitCooldown(position.symbol, 'RECOVERY_NEAR_SL', pnlPercent * 0.01, position.leverage || 1);
        }
      } catch (err) {
        logError(`[RecoveryMode] Close failed for ${position.symbol}`, err);
        const errMsg = err instanceof Error ? err.message : String(err);
        if (errMsg.includes('ReduceOnly') || errMsg.includes('-2022')) {
          logWarn(`[RecoveryMode] ${position.symbol}: Already closed on exchange — marking DB CLOSED`);
          await this.positionRepo.updateState(position.id, 'CLOSED');
          // FIX: Create trade record with STOP_LOSS exit reason to prevent TradeHistorySyncV3 from creating EXTERNAL records
          const closePrice = currentPrice;
          const entryPriceNum = position.entryPrice;
          const actualPnlPct = position.side === 'LONG'
            ? (closePrice - entryPriceNum) / entryPriceNum * 100
            : (entryPriceNum - closePrice) / entryPriceNum * 100;
          const lev = position.leverage || 1;
          const actualPnlPctWithLev = actualPnlPct * lev;
          const durationMin = Math.round((Date.now() - new Date(position.createdAt).getTime()) / 60000);
          const sizeNum = position.size;
          const pnlUsdtVal = entryPriceNum > 0 ? (actualPnlPct / 100) * (entryPriceNum * sizeNum) : 0;
          // FIX: approximate exit fee (recovery STOP_LOSS fallback)
          const sizeUsdFallback = entryPriceNum * sizeNum;
          const approxFeeFallback = Math.abs(sizeUsdFallback * 0.0005);
          try {
            await this.tradeRepo.updateExit(position.id, {
              exitPrice: String(closePrice),
              pnlUsdt: String(pnlUsdtVal.toFixed(2)),
              pnlPct: String(actualPnlPctWithLev.toFixed(2)),
              exitReason: 'STOP_LOSS',
              durationMinutes: durationMin,
              closedAt: new Date().toISOString(),
              closedSize: String(sizeNum),
              netPnlUsdt: String(pnlUsdtVal.toFixed(2)),
              rawPnlPct: String(actualPnlPct.toFixed(2)),
              exitFeeUsdt: String(approxFeeFallback),
              totalFeesUsdt: String(approxFeeFallback),
            });
            logInfo(`[RecoveryMode] Trade record created for ${position.symbol} with STOP_LOSS exit (was closed on exchange)`);
          } catch (tradeErr) {
            logWarn(`[RecoveryMode] Failed to create trade record for ${position.symbol}: ${tradeErr}`);
          }
          this.recordExit('ALREADY_CLOSED_ON_EXCHANGE');
        }
      }
      return false;
    }

    return true; // Continue monitoring
  }

  private async checkDcaOpportunity(
    position: AdaptedPosition,
    currentPrice: number,
  ): Promise<boolean> {
    logInfo(`[DCA] ${position.symbol}: Checking DCA opportunity at ${currentPrice} - not implemented`);
    return false;
  }

  private async checkDynamicExitLevels(
    position: AdaptedPosition,
    currentPrice: number,
  ): Promise<void> {
    // TODO: Implement dynamic exit levels
  }

  private async runPostEntryEdgeMonitor(
    position: AdaptedPosition,
    currentPrice: number,
  ): Promise<{ decision: string; reasoning: string }> {
    return { decision: 'HOLD', reasoning: 'Edge-based monitor - deterministic' };
  }

  private async filterPositionsForReview(
    positions: AdaptedPosition[],
    priceMap: Map<string, number>,
  ): Promise<AdaptedPosition[]> {
    // Filter positions that need edge review
    return positions.filter(p => {
      const price = priceMap.get(p.symbol);
      if (!price) return false;

      // Recovery grace period — skip edge review for newly recovered positions
      if (p.state === 'RECOVERED') {
        const age = Date.now() - new Date(p.createdAt).getTime();
        if (age < PositionWorkerV3.RECOVERY_GRACE_PERIOD_MS) {
          const remaining = Math.ceil((PositionWorkerV3.RECOVERY_GRACE_PERIOD_MS - age) / 60000);
          logInfo(`[RecoveryGrace] ${p.symbol}: skipping edge review, ${remaining}m grace remaining`);
          return false;
        }
      }

      const pnl = p.unrealizedPnlPct;
      // Review if PnL changed significantly or near SL/TP
      return pnl < -1 || pnl > 2;
    });
  }

  private async batchEdgeMonitor(
    positions: AdaptedPosition[],
    priceMap: Map<string, number>,
  ): Promise<any[]> {
    const decisions: any[] = [];

    for (const position of positions) {
      const currentPrice = priceMap.get(position.symbol);
      if (!currentPrice) continue;

      const pnlPercent = position.unrealizedPnlPct ?? 0;
      const leverage = position.leverage ?? 1;
      const rawPnlPct = leverage > 1 ? pnlPercent / leverage : pnlPercent; // RAW (unleveraged)
      
      const baseEdge = position.baseEdge ?? 0.5;
      const edgeResult = await this.calculateLiveEdge(position, currentPrice, pnlPercent, baseEdge);

      if (edgeResult.computedEdge < MIN_EDGE) {
        // 2026-07-28: Guard — skip edge erosion if PnL hasn't reached breakeven (1% raw).
        // Edge erosion cuts winners too early before trailing stop can activate.
        // Let original SL protect the downside until position proves itself.
        const BREAKEVEN_RAW_PCT = 1.0;
        if (rawPnlPct < BREAKEVEN_RAW_PCT) {
          logInfo(`[ScoreSystem] ${position.symbol}: Edge ${edgeResult.computedEdge.toFixed(3)} < MIN_EDGE but raw PnL ${rawPnlPct.toFixed(2)}% < ${BREAKEVEN_RAW_PCT}% breakeven — skipping edge erosion, letting SL guard`);
        } else {
          logWarn(`[ScoreSystem] ${position.symbol}: Edge ${edgeResult.computedEdge.toFixed(3)} < MIN_EDGE (${MIN_EDGE}) -> exit`);
          decisions.push({
            positionId: position.id,
            symbol: position.symbol,
            side: position.side,
            decision: 'CLOSE',
            reason: `Edge erosion: ${edgeResult.computedEdge.toFixed(3)} < ${MIN_EDGE}`,
            edgeResult,
            _adaptedPosition: position,
          });
        }
      } else if (edgeResult.edgeRetention < 0.70) {
        // Edge weakened significantly - flag for review
        logWarn(
          `[ScoreSystem] ${position.symbol}: Edge weakened (retention ${edgeResult.edgeRetention.toFixed(3)}) - flag for thesis review`,
        );
        decisions.push({
          positionId: position.id,
          symbol: position.symbol,
          side: position.side,
          decision: 'REVIEW',
          reason: `Edge weakening: retention ${edgeResult.edgeRetention.toFixed(3)}`,
          edgeResult,
        });
      } else {
        // Edge confirmed - hold
        decisions.push({
          positionId: position.id,
          symbol: position.symbol,
          side: position.side,
          decision: 'HOLD',
          reason: `Edge confirmed: ${edgeResult.computedEdge.toFixed(3)}`,
          edgeResult,
        });
      }
    }

    return decisions;
  }

  private async applyReviewResults(results: any[]): Promise<void> {
    for (const result of results) {
      if (result.decision === 'CLOSE') {
        // Double-check grace period — filterPositionsForReview should have skipped these
        const position = result._adaptedPosition;
        if (position && this.isInRecoveryGrace(position)) {
          logInfo(`[RecoveryGrace] ${result.symbol}: skipping EDGE_EROSION during grace period`);
          continue;
        }
        // BUG FIX #1: Use ExitManagerV3 instead of closePosition()
        // This ensures proper PnL calculation, trade record update, and exit audit trail
        if (this.exitManager) {
          try {
            const thesis = position?.predictionId
              ? await this.thesisTracker.getThesis(position.predictionId).catch(() => undefined)
              : undefined;
            await this.exitManager.executeEarlyExit(
              result.positionId,
              result.symbol,
              thesis ?? { direction: result.side, entryPrice: 0, stopLoss: 0, takeProfit: 0, reasoning: 'Edge erosion' },
              `EDGE_EROSION: computedEdge ${result.edgeResult?.computedEdge?.toFixed(3) ?? 'unknown'} < MIN_EDGE`,
            );
            this.recordExit('EDGE_EROSION');
            this.setExitLock(result.positionId, 'EDGE_EROSION');
            await this.forceCloseIfEmpty(result.positionId, result.symbol);
            // FIX: Set exit cooldown + record loss (was missing for ExitManager exits)
            await this.applyExitCooldown(result.symbol, 'EDGE_EROSION', result.edgeResult?.pnlUsd ?? 0, position?.leverage ?? 1);
          } catch (err) {
            logError(`[PositionWorkerV3] ExitManager EDGE_EROSION failed for ${result.symbol}, fallback to closePosition`, err);
            await this.closePosition(result.positionId, result.symbol, result.side, 'EDGE_EROSION');
          }
        } else {
          // Fallback if ExitManager not available
          await this.closePosition(result.positionId, result.symbol, result.side, 'EDGE_EROSION');
        }
      }
    }
  }

  private async checkTimeBasedExit(
    position: AdaptedPosition,
    pnlPercent: number,
  ): Promise<{ shouldExit: boolean; reason: string }> {
    // TODO: Implement proper time-based exit with prediction context
    return { shouldExit: false, reason: '' };
  }

  private async recoverMissingSlTp(
    position: AdaptedPosition,
    currentPrice: number,
  ): Promise<void> {
    // TODO: Implement SL/TP recovery
  }

  private async needsRecoveryMode(
    pnlPercent: number,
    symbol: string,
    openPositions: number,
  ): Promise<boolean> {
    const symbolVolatility = await this.getAtrPercent(symbol);
    const balance = await this.adapter.fetchBalance().then(b => b.free ?? b.total ?? 1000).catch(() => 1000);

    const input: ThresholdInput = {
      baseThreshold: 3.0,
      symbolVolatility,
      marketVolatility: this.marketVolatilityBaseline,
      currentAssetUsd: balance,
      targetAssetUsd: this.targetAssetUsd,
      openPositions,
      maxPositions: this.config.maxConcurrentPositions || 5,
    };

    const result = DynamicThresholdCalculator.calculate(input);
    return pnlPercent < -result.threshold;
  }

  private async getAtrPercent(symbol: string): Promise<number> {
    try {
      // Fetch 50 1h candles and calculate ATR
      // Simplified ATR calculation for re-scoring
      // TODO: use market data cache when available
      return 2.0;
    } catch {
      return 2.0;
    }
  }

  private async getRecentWinRate(days: number): Promise<number> {
    // TODO: Calculate from tradeRepository
    return 0.5;
  }

  /** Get BTC trend from market data — simple heuristic from BTCUSDT 4h candles */
  private async getBtcTrend(): Promise<string> {
    try {
      // Fetch BTCUSDT 4h candles and determine trend
      // Simplified: check if current price > SMA20 → BULLISH, < SMA20 → BEARISH
      // TODO: use market direction detector when available
      return 'NEUTRAL';
    } catch {
      return 'NEUTRAL';
    }
  }

  // ===========================================================================
  // State Machine evaluation
  // ===========================================================================

  private async evaluatePositionStates(
    positions: AdaptedPosition[],
    priceMap: Map<string, number>,
  ): Promise<void> {
    let stateChanges = 0;

    for (const position of positions) {
      // Skip state machine evaluation for RECOVERED positions during grace period
      // Prevents premature transition to HOLD before grace period expires
      if (position.state === 'RECOVERED') {
        const age = Date.now() - new Date(position.createdAt).getTime();
        if (age < PositionWorkerV3.RECOVERY_GRACE_PERIOD_MS) {
          continue; // Let checkRecoveryGraceExpiry handle transition after grace
        }
      }

      const currentPrice = priceMap.get(position.symbol);
      if (!currentPrice) continue;

      const timeInMin = (Date.now() - new Date(position.createdAt).getTime()) / 60000;

      // Calculate real-time PnL from priceMap instead of stale DB value
      const realPnl = computePnl(position.side, position.entryPrice, currentPrice, position.leverage);

      // Track peak PnL and drawdown for downstream systems (drawdown exit, outcome tracker)
      // Peak PnL must always be >= 0 — clamp to prevent corrupted negative values in DB
      const currentPeakPnl = Math.max(0, Number(position.peakPnlPct ?? 0));
      const newPeakPnl = computePeak(currentPeakPnl, realPnl);
      const newDrawdown = computeDrawdown(currentPeakPnl, realPnl);

      // Update DB with real PnL, peak, drawdown, AND time_in_position_min
      // BUG FIX: time_in_position_min was set to 0 at creation and NEVER updated,
      // causing state machine to see stale values and masking real position age.
      const pnlChanged = Math.abs(realPnl - position.unrealizedPnlPct) > 0.01;
      const peakChanged = Math.abs(newPeakPnl - currentPeakPnl) > 0.01;
      // FIX 2026-05-22: Drawdown threshold now uses absolute %, not ratio (was 0.001 for ratio)
      const ddChanged = Math.abs(newDrawdown - position.drawdownFromPeak) > 0.01;
      const timeInPositionMin = Math.round(timeInMin);

      if (pnlChanged || peakChanged || ddChanged) {
        await this.positionRepo.update(position.id, {
          unrealizedPnlPct: String(realPnl),
          peakPnlPct: String(newPeakPnl),
          drawdownFromPeak: String(newDrawdown),
          timeInPositionMin,
        });
      } else {
        // PnL unchanged but time advanced — update time only
        await this.positionRepo.update(position.id, {
          timeInPositionMin,
        });
      }

      // Update in-memory values for state machine evaluation
      position.unrealizedPnlPct = realPnl;
      position.peakPnlPct = newPeakPnl;
      position.drawdownFromPeak = newDrawdown;

      const input: PositionStateInput = {
        pnlPct: realPnl,
        drawdownFromPeak: newDrawdown,
        timeInMin,
        breakevenSet: position.state === 'LOCK_BE' || false,
        currentState: position.state,
        gateScoreAtEntry: position.gateScoreAtEntry != null ? Number(position.gateScoreAtEntry) : undefined,
        leverage: position.leverage,
      };

      // G4: Post-entry Score Re-evaluation
      // Re-score position based on current conditions — may adjust exit thresholds mid-flight
      const gateScoreAtEntry = position.gateScoreAtEntry != null ? Number(position.gateScoreAtEntry) : undefined;
      let effectiveGateScore = gateScoreAtEntry;
      if (gateScoreAtEntry != null) {
        const atrPct = await this.getAtrPercent(position.symbol);
        const btcTrend = await this.getBtcTrend();
        const reScoreInput: PositionReScoreInput = {
          gateScoreAtEntry,
          currentPnlPct: realPnl,
          peakPnlPct: newPeakPnl,
          timeInMin,
          atrPct,
          btcTrend,
          direction: position.side,
        };
        const reScoreResult = rescorePosition(reScoreInput);
        if (reScoreResult.shouldOverride) {
          effectiveGateScore = reScoreResult.rescoredScore;
          logInfo(
            `[ReScore] ${position.symbol}: Entry score ${gateScoreAtEntry.toFixed(1)} → rescored ${reScoreResult.rescoredScore.toFixed(1)} (${reScoreResult.adjustment > 0 ? '+' : ''}${reScoreResult.adjustment.toFixed(1)}) — ${reScoreResult.reason.join('; ')}`,
          );
        }
      }

      // Override gateScoreAtEntry with rescored value if significantly changed
      if (effectiveGateScore != null && effectiveGateScore !== gateScoreAtEntry) {
        input.gateScoreAtEntry = effectiveGateScore;
      }

      const result = this.stateMachine.evaluate(input);

      if (result.transitioned) {
        logInfo(
          `[StateMachine] ${position.symbol}: ${result.previousState} -> ${result.state} (action: ${result.action}, PnL: ${realPnl.toFixed(2)}%, DD: ${(newDrawdown * 100).toFixed(1)}%)`,
        );

        await this.positionRepo.updateState(position.id, result.state);
        stateChanges++;

        // Emergency override: if position just transitioned to EMERGENCY_CLOSE and PnL is critically bad,
        // force close immediately instead of waiting for SLGuardianV3's 5-minute cycle.
        // This prevents losses from compounding during the scan gap.
        if (result.state === 'EMERGENCY_CLOSE') {
          const ageMin = (Date.now() - new Date(position.createdAt).getTime()) / 60000;
          const gateScore = position.gateScoreAtEntry != null ? position.gateScoreAtEntry * 10 : undefined;
          const overrideTriggered = shouldEmergencyOverride(realPnl, gateScore, ageMin);

          if (overrideTriggered) {
            logWarn(
              `[PositionWorkerV3] EMERGENCY OVERRIDE: ${position.symbol} state=EMERGENCY_CLOSE, PnL ${realPnl.toFixed(2)}% critical (score ${position.gateScoreAtEntry}, age ${ageMin.toFixed(1)}min < guard) — force closing NOW`,
            );
            try {
              await this.emergencyClosePosition(position, `emergency_override: PnL ${realPnl.toFixed(2)}% critical, bypassing age guard`);
            } catch (err) {
              logError(`[PositionWorkerV3] Emergency override close failed for ${position.symbol}`, err);
            }
          }
        }
      }

      // ─── Scale-In Engine: dynamic position management ───────────────
      // Evaluates mid-trade actions: SCALE_IN, PARTIAL_EXIT, TRAIL_SL
      // Runs independently of state machine — complementary to profit protection
      if (this.scaleInEngine.isEnabled && position.state !== 'CLOSED') {
        try {
          const scaleInPos: ScaleInPosition = {
            id: position.id,
            symbol: position.symbol,
            side: position.side as 'LONG' | 'SHORT',
            entryPrice: position.entryPrice,
            currentPrice,
            size: position.size,
            leverage: position.leverage,
            unrealizedPnlPct: realPnl,
            peakPnlPct: newPeakPnl,
            drawdownFromPeak: newDrawdown,
            timeInMin,
            gateScoreAtEntry: position.gateScoreAtEntry != null ? Number(position.gateScoreAtEntry) : undefined,
            stopLoss: position.stopLoss,
          };

          // Use simple edge retention estimate (full edge pipeline is expensive per-cycle)
          // PositionWorker evaluates edge via buildPositionFactors elsewhere; reuse if available
          const edgeRetention = 0.65; // Conservative default

          const scaleInCtx: ScaleInContext = {
            edgeRetention,
            rescoreAdjustment: effectiveGateScore != null && gateScoreAtEntry != null
              ? effectiveGateScore - gateScoreAtEntry
              : 0,
            balanceUsdt: await this.adapter.fetchBalance().then(b => b?.free ?? b?.total ?? 100).catch(() => 100),
            circuitBreakerBlocked: this.circuitBreaker.isSymbolBlocked(position.symbol),
          };

          const action = this.scaleInEngine.evaluate(scaleInPos, scaleInCtx);
          const isDryRun = (this.scaleInEngine as any).config?.dryRun ?? true;

          if (action.type === 'SCALE_IN') {
            if (isDryRun) {
              logInfo(`[ScaleInEngine] 🔍 DRY-RUN: would SCALE_IN ${position.symbol} #${action.scaleNumber} ratio=${action.scaleInRatio} @ ~${currentPrice}`);
            } else {
              const addSize = position.size * (action.scaleInRatio ?? 0.5);
              const orderSide = position.side === 'LONG' ? 'BUY' : 'SELL';
              try {
                const orderResult = await this.adapter.createOrder({
                  symbol: position.symbol,
                  side: orderSide,
                  type: 'MARKET',
                  quantity: addSize,
                  reduceOnly: false,
                });
                if (orderResult) {
                  logInfo(
                    `[ScaleInEngine] ✅ ${position.symbol}: Scale-in #${action.scaleNumber} executed — added ${addSize} @ ~${currentPrice} (ratio: ${action.scaleInRatio})`,
                  );
                  const newSize = position.size + addSize;
                  await this.positionRepo.update(position.id, { size: newSize } as any);
                }
              } catch (orderErr) {
                logError(`[ScaleInEngine] ❌ ${position.symbol}: Scale-in order failed — ${orderErr instanceof Error ? orderErr.message : String(orderErr)}`);
              }
            }
          } else if (action.type === 'PARTIAL_EXIT') {
            const exitRatio = action.partialExitRatio ?? 0.3;
            try {
              const thesis = {
                predictionId: position.predictionId,
                symbol: position.symbol,
                direction: position.side as 'LONG' | 'SHORT',
                entryPrice: position.entryPrice,
                entrySignals: {},
                invalidationLevels: {},
                createdAt: position.createdAt,
              };
              // Use executePartialExit (respects custom ratio) instead of executeScaleOut (hardcoded 50%)
              const result = await this.exitManager?.executePartialExit(
                position.id, position.symbol, thesis,
                `ScaleInEngine: ${action.partialExitReason}`,
                exitRatio,
              );
              // Mark as ScaleInEngine-managed to prevent Profit Protection escalation
              // Only set if the partial exit didn't force full close (notional floor)
              if (result && !result.forcedFullClose) {
                await this.positionRepo.update(position.id, { scaleInManaged: true } as any);
              }
            } catch (exitErr) {
              logError(`[ScaleInEngine] ❌ ${position.symbol}: Partial exit failed — ${exitErr instanceof Error ? exitErr.message : String(exitErr)}`);
            }
          } else if (action.type === 'TRAIL_SL' && action.newStopLoss) {
            // TRAIL_SL: logged only for now — actual SL modification via SLGuardian pending
            logInfo(`[ScaleInEngine] 🎯 ${position.symbol}: TRAIL_SL suggested → ${action.newStopLoss} (reason: ${action.reason})`);
          }
        } catch (scaleInErr) {
          logError(`[ScaleInEngine] Evaluation error for ${position.symbol}: ${scaleInErr instanceof Error ? scaleInErr.message : String(scaleInErr)}`);
        }
      }

      // Phase 3 P2: Profit Protection — scale out + move to breakeven when peak PnL hits threshold
      // FIX 2026-06-13 (VVVUSDT): Three-part fix:
      //   1. Set profitProtected BEFORE scale-out (not after) to prevent re-trigger
      //   2. If state === 'SCALE_OUT', force close remainder instead of scaling out again
      //   3. Respect recentScaleOuts cooldown to prevent profit protection bypassing thesis escalation
      const profitProtected = (position as any).profitProtected ?? false;

      // FIX 2: If position already scaled out BY PROFIT PROTECTION, force close remainder.
      // FIX 2026-08-08 v2: Only escalate when Profit Protection itself did the first scale-out
      // (profitProtected===true). StateMachine/ScaleInEngine SCALE_OUT should NOT trigger escalation.
      const scaleInManaged = (position as any).scaleInManaged ?? false;
      if (position.state === 'SCALE_OUT' && profitProtected && newPeakPnl > 0 && !scaleInManaged) {
        logWarn(
          `[ProfitProtection] ${position.symbol}: Already in SCALE_OUT state — force closing remainder instead of repeated scale-out`,
        );
        try {
          const thesis = {
            predictionId: position.predictionId,
            symbol: position.symbol,
            direction: position.side as 'LONG' | 'SHORT',
            entryPrice: position.entryPrice,
            entrySignals: {},
            invalidationLevels: {},
            createdAt: position.createdAt,
          };
          // Force close 100% of remaining
          await this.exitManager?.executeEarlyExit(
            position.id,
            position.symbol,
            thesis,
            `SCALE_OUT_ESCALATION: Force close remainder after prior scale-out`,
          );
          await this.positionRepo.updateState(position.id, 'CLOSED');
          await this.positionRepo.update(position.id, { profitProtected: true } as any);
          logInfo(`[ProfitProtection] ${position.symbol}: Remainder force-closed after scale-out escalation`);
        } catch (err) {
          logError(`[ProfitProtection] ${position.symbol}: Force close after scale-out failed`, err);
        }
        continue;
      }

      // FIX 3: Respect recentScaleOuts cooldown — profit protection must not bypass thesis escalation
      const lastScaleOut = this.recentScaleOuts.get(position.symbol);
      const scaleOutOnCooldown = lastScaleOut && (Date.now() - lastScaleOut) < PositionWorkerV3.SCALE_OUT_COOLDOWN_MS;

      if (!profitProtected && newPeakPnl > 0 && position.state !== 'SCALE_OUT' && !scaleOutOnCooldown) {
        const scoreConfig = getScoreConfig() as any;
        const ppConfig = scoreConfig.profitProtection;
        const gateScore = position.gateScoreAtEntry != null ? Number(position.gateScoreAtEntry) : undefined;

        // Determine threshold based on gate score tier (0-10 scale)
        let peakThreshold = 10; // default mid
        let scaleOutRatio = 0.5;
        if (ppConfig) {
          if (gateScore != null && gateScore >= 7) {
            peakThreshold = ppConfig.high?.peakThreshold ?? 10;
            scaleOutRatio = ppConfig.high?.scaleOutRatio ?? 0.5;
          } else if (gateScore != null && gateScore < 5) {
            peakThreshold = ppConfig.low?.peakThreshold ?? 8;
            scaleOutRatio = ppConfig.low?.scaleOutRatio ?? 0.7;
          } else {
            peakThreshold = ppConfig.mid?.peakThreshold ?? 15;
            scaleOutRatio = ppConfig.mid?.scaleOutRatio ?? 0.3;
          }
        }

        if (newPeakPnl >= peakThreshold) {
          logInfo(
            `[ProfitProtection] ${position.symbol}: Peak PnL ${newPeakPnl.toFixed(2)}% >= ${peakThreshold}% threshold (score ${gateScore?.toFixed(1) ?? 'N/A'}) — locking ${scaleOutRatio * 100}% profit`,
          );
          try {
            // FIX 1: Set profitProtected flag BEFORE executing scale-out to prevent re-trigger
            await this.positionRepo.update(position.id, { profitProtected: true } as any);

            // 2. Execute scale out
            const thesis = {
              predictionId: position.predictionId,
              symbol: position.symbol,
              direction: position.side as 'LONG' | 'SHORT',
              entryPrice: position.entryPrice,
              entrySignals: {},
              invalidationLevels: {},
              createdAt: position.createdAt,
            };
            await this.exitManager?.executeScaleOut(position.id, position.symbol, thesis, `Profit protection: peak ${newPeakPnl.toFixed(2)}% >= ${peakThreshold}%`);

            // 3. Move SL to breakeven
            const moved = await this.slGuardian.moveToBreakEven(
              position.id,
              position.symbol,
              position.side as 'LONG' | 'SHORT',
              position.entryPrice,
              gateScore,
            );

            // 4. Fallback: nếu moveToBreakEven fail và PnL > 1% → set emergency breakeven
            if (!moved && newPeakPnl > 1.0 && !(position as any).breakevenSet) {
              logWarn(`[ProfitProtection] ${position.symbol}: moveToBreakEven failed but PnL ${newPeakPnl.toFixed(2)}% > 1% — setting emergency breakeven at entry`);
              const emergencySet = await this.slGuardian.setEmergencyBreakeven(
                position.id,
                position.symbol,
                position.side as 'LONG' | 'SHORT',
                position.entryPrice,
              );
              if (!emergencySet) {
                logError(`[ProfitProtection] ${position.symbol}: Emergency breakeven also failed — position unprotected!`);
              }
            }

            logInfo(`[ProfitProtection] ${position.symbol}: Profit protection complete — scale out ${scaleOutRatio * 100}% + SL moved to breakeven`);
          } catch (err) {
            logError(`[ProfitProtection] ${position.symbol}: Profit protection failed`, err);
          }
        }
      }
    }

    if (stateChanges > 0) {
      logInfo(`[StateMachine] ${stateChanges}/${positions.length} positions changed state`);
    }
  }

  /**
   * Recovery grace period expiry — transition RECOVERED → HOLD after grace period passes.
   * Called every cycle to check if recovered positions have passed their protected warm-up time.
   */
  private async checkRecoveryGraceExpiry(positions: AdaptedPosition[]): Promise<void> {
    let transitions = 0;
    for (const position of positions) {
      if (position.state !== 'RECOVERED') continue;
      const age = Date.now() - new Date(position.createdAt).getTime();
      if (age >= PositionWorkerV3.RECOVERY_GRACE_PERIOD_MS) {
        logInfo(`[RecoveryGrace] ${position.symbol}: grace period expired, transitioning RECOVERED → HOLD`);
        await this.positionRepo.updateState(position.id, 'HOLD');
        transitions++;
      }
    }
    if (transitions > 0) {
      logInfo(`[RecoveryGrace] ${transitions} position(s) transitioned to HOLD after grace period`);
    }
  }

  // ===========================================================================
  // SLGuardian - trailing stop + SL/TP recovery + emergency close
  // ===========================================================================

  private async runSlGuardian(
    positions: AdaptedPosition[],
    priceMap: Map<string, number>,
  ): Promise<void> {
    const guardPositions = positions.map(p => ({
      symbol: p.symbol,
      side: p.side,
      entry: p.entryPrice,
      quantity: p.size,
      leverage: p.leverage,
      current: priceMap.get(p.symbol) ?? p.entryPrice,
      pnlPct: p.unrealizedPnlPct,
      id: p.id,
      createdAt: p.createdAt,
    }));

    const results = await this.slGuardian.guardPositions(guardPositions);

    // Remove positions that were emergency-closed by SLGuardian from active list
    const emergencyClosed = new Set(
      results.filter(r => r.error?.includes('emergency')).map(r => r.symbol),
    );
    if (emergencyClosed.size > 0) {
      logInfo(`[SLGuardian] ${emergencyClosed.size} position(s) emergency closed: ${[...emergencyClosed].join(', ')}`);
    }
  }

  // ===========================================================================
  // Utility methods
  // ===========================================================================

  private resetExitPriorities(): void {
    this.highestExitPriorityInCycle = 0;
  }

  private shouldExecuteExit(exitType: string): boolean {
    const priority = EXIT_PRIORITY_ORDER[exitType] ?? 0;
    if (priority > this.highestExitPriorityInCycle) {
      this.highestExitPriorityInCycle = priority;
      return true;
    }
    return false;
  }

  private recordExit(exitType: string): void {
    logInfo(`[PositionWorkerV3] Exit recorded: ${exitType}`);
  }

  private chunkArray<T>(array: T[], size: number): T[][] {
    const chunks: T[][] = [];
    for (let i = 0; i < array.length; i += size) {
      chunks.push(array.slice(i, i + size));
    }
    return chunks;
  }

  private cleanupNotifications(): void {
    const now = Date.now();
    for (const [key, timestamp] of this.sentNotifications.entries()) {
      if (now - timestamp > PositionWorkerV3.NOTIFICATION_DEDUPE_MS) {
        this.sentNotifications.delete(key);
      }
    }
  }

  private clearPositionMemory(position: AdaptedPosition): void {
    // Clear any cached data for this position
  }

  private cleanupStateMaps(): void {
    // Cleanup stale recovery/DCA states

    // Cleanup expired exit locks
    const now = Date.now();
    for (const [key, lock] of this.exitLocks.entries()) {
      if (now - lock.timestamp > PositionWorkerV3.EXIT_LOCK_TTL_MS) {
        this.exitLocks.delete(key);
      }
    }
  }

  /**
   * Recovery grace period check — recovered positions get protected warm-up time.
   * During grace period, only emergency exits (DRAWDOWN_EXIT) are allowed.
   */
  private isInRecoveryGrace(position: AdaptedPosition): boolean {
    if (position.state !== 'RECOVERED') return false;
    const age = Date.now() - new Date(position.createdAt).getTime();
    return age < PositionWorkerV3.RECOVERY_GRACE_PERIOD_MS;
  }

  /**
   * Exit lock dedup — prevent same exit reason triggering repeatedly for same position.
   * Pattern: After exit (SCALE_OUT, DRAWDOWN_EXIT, etc.), block same reason for 5 minutes.
   * Key is composite (positionId:reason) so one blocked reason doesn't block others.
   */
  private canExecuteExit(positionId: string, reason: string): boolean {
    const lockKey = `${positionId}:${reason}`;
    const lock = this.exitLocks.get(lockKey);
    if (!lock) return true;
    const elapsed = Date.now() - lock.timestamp;
    if (elapsed < PositionWorkerV3.EXIT_LOCK_TTL_MS) {
      logWarn(`[ExitLock] ${positionId}: ${reason} blocked — same reason within 5min`);
      return false;
    }
    return true;
  }

  private setExitLock(positionId: string, reason: string): void {
    const lockKey = `${positionId}:${reason}`;
    this.exitLocks.set(lockKey, { reason, timestamp: Date.now() });
  }

  /**
   * Position size check — force transition to CLOSED if remaining size negligible.
   */
  private async forceCloseIfEmpty(positionId: string, symbol: string): Promise<boolean> {
    try {
      const pos = await this.positionRepo.findById(positionId);
      if (!pos) return false;
      const remaining = parseFloat(String(pos.size));
      const entryPrice = parseFloat(String(pos.entryPrice));

      // FIX 2026-06-13 (VVVUSDT): Notional-based threshold instead of hardcoded size.
      // Hardcoded 0.0001 is meaningless for high-price symbols (e.g. BTC @ $100K)
      // and too large for low-price symbols (e.g. VVV @ $17).
      const MIN_NOTIONAL = 7; // $5 Binance minimum + $2 buffer
      const notional = remaining * entryPrice;

      if (notional < MIN_NOTIONAL || remaining <= 0.0001) {
        await this.positionRepo.updateState(positionId, 'CLOSED');
        logInfo(`[SizeCheck] ${symbol}: remaining ${remaining.toFixed(6)} (notional $${notional.toFixed(2)}) → force CLOSED`);
        return true;
      }
    } catch {
      // Non-critical
    }
    return false;
  }

  /**
   * Emergency close position — bypass age guard and close 100% immediately.
   * Called by emergency override when PnL is critically bad.
   */
  private async emergencyClosePosition(position: AdaptedPosition, reason: string): Promise<void> {
    try {
      if (!this.exitManager) {
        logError(`[PositionWorkerV3] No exitManager available for emergency close of ${position.symbol}`);
        return;
      }

      const thesis = await this.thesisTracker.getThesis(position.predictionId);
      await this.exitManager.executeEarlyExit(
        position.id,
        position.symbol,
        thesis,
        reason,
      );

      await this.positionRepo.updateState(position.id, 'CLOSED');
      logInfo(`[PositionWorkerV3] Emergency close completed: ${position.symbol} — ${reason}`);
    } catch (err) {
      logError(`[PositionWorkerV3] Emergency close failed for ${position.symbol}: ${err}`);
    }
  }

  /**
   * Get prediction for position (V2 compatibility wrapper)
   */
  private async getPredictionForPosition(predictionId: string | null | undefined): Promise<PredictionData | null> {
    if (!predictionId) return null;
    const pred = await this.getPredictionById(predictionId);
    if (!pred) return null;

    return {
      id: pred.id,
      direction: pred.direction as 'LONG' | 'SHORT',
      invalidationLevel: Number(pred.invalidationLevel),
      expiresAt: pred.expiresAt,
      targetPrice: Number(pred.targetPrice),
    };
  }

  /**
   * Handle contra position (V2 compatibility wrapper)
   */
  private async handleContraPositionWrapper(
    position: AdaptedPosition,
    currentPrice: number,
    prediction: PredictionData,
  ): Promise<void> {
    const positionData: PositionData = {
      id: position.id,
      symbol: position.symbol,
      side: position.side,
      entryPrice: position.entryPrice,
      currentPrice,
      stopLoss: position.stopLoss,
      takeProfit: position.takeProfit,
      isContra: position.isContra || false,
      predictionId: position.predictionId,
    };

    // V3 NOTE: handleContraPosition still needs Database - stub for now
    // Will be wired in Giai đoạn 4
    logInfo(`[ContraHandler] ${position.symbol} ${position.side} - contra handler stubbed`);
    // await handleContraPosition(positionData, prediction, this.database);
  }

  /**
   * Calculate live edge for position monitoring
   */
  private async calculateLiveEdge(
    position: AdaptedPosition,
    currentPrice: number,
    pnlPercent: number,
    baseEdge: number,
  ): Promise<EdgeResult> {
    const thesisIntact = position.stopLoss !== null && position.stopLoss !== undefined;

    const hoursSinceEntry = (Date.now() - new Date(position.createdAt).getTime()) / 3600000;

    // Calculate SL proximity (% distance to SL)
    let slProximity = 1.0;
    if (position.stopLoss && position.stopLoss > 0) {
      const slDistance = Math.abs(currentPrice - position.stopLoss);
      slProximity = position.stopLoss !== 0 ? slDistance / Math.abs(currentPrice) : 1.0;
    }

    // BTC trend check from MtfDataProvider
    let btcReversed = false;
    if (MtfDataProvider.isInitialized()) {
      try {
        const btcCtx = await MtfDataProvider.getInstance().getContext('BTC/USDT:USDT');
        const atr1h = btcCtx?.atr['1h'] ?? 0;
        const rsi1h = btcCtx?.rsi['1h'] ?? 50;
        // BTC reversed against position: LONG position + BTC bearish, or SHORT + BTC bullish
        if (position.side === 'LONG' && rsi1h < 40) btcReversed = true;
        if (position.side === 'SHORT' && rsi1h > 60) btcReversed = true;
      } catch {
        // MTF data unavailable - assume no reversal
      }
    }

    // Recovered positions use relaxed threshold during grace period (half MIN_EDGE)
    const isRecovered = this.isInRecoveryGrace(position);
    const effectiveMinEdge = isRecovered ? MIN_EDGE * 0.5 : MIN_EDGE;

    const factors = buildPositionFactors({
      thesisIntact,
      macdDivergence: false,  // Requires real-time MACD calculation from market data
      volumeDecline: false,   // Requires volume history comparison
      rsiDivergence: false,   // Requires RSI divergence detection
      slProximity,
      btcReversed,
      hoursSinceEntry,
      pnlPercent,
    });

    const ctx: EdgeContext = {
      baseEdge,
      minEdge: effectiveMinEdge,
    };

    return computeEdge(ctx, factors);
  }
}

interface CachedAiDecision {
  positionId: string;
  decision: 'HOLD' | 'CLOSE' | 'TAKE_PROFIT' | 'CUT_LOSS';
  reasoning: string;
  validUntil: number;
  pnlAtDecision: number;
  aiModel: string;
}
