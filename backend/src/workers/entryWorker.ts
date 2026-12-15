/**
 * V2 Entry Worker — Follower + Entry Manager
 *
 * Responsibilities:
 * - Fetch pending predictions from DB (status=pending)
 * - Check prediction expiry/invalidation
 * - Detect entry setup with Weighted Scoring
 * - Trigger entry if score >= threshold
 *
 * Frequency: 5 minutes/cycle
 * Related docs: docs/architecture/v2/v2-entry-logic.md
 */

import { getDb } from '../db/connection';
import { getEntryConfig } from '../config/entryConfig';
import { users } from '../db/schema';
import { eq } from 'drizzle-orm';
import { getScoreConfig } from '../config/scoreConfigLoader.js';
import { getTradeFrequencyMultiplier } from '../execution/tradeFrequencyAdjuster';
import { checkDailyCircuitBreaker } from '../execution/dailyCircuitBreaker';
import { checkAPILatencyCircuitBreaker } from '../execution/apiLatencyCircuitBreaker';
import { calculatePositionSizePct, reloadPositionSizer } from '../config/positionSizer';
import { getEntryThresholdAdjustment, reloadEntryThresholds } from '../config/entryThresholdResolver';
import { getLeverageMultiplier, getEntryZoneMultiplier, reloadLeverageConfig, reloadEntryZoneConfig } from '../config/dynamicLeverage';
import { getPerformanceAdjustment, reloadPerformanceTiers, type PerformanceAdjustmentResult } from '../config/dynamicPerformanceAdjuster';
import { rollingPerformanceTracker } from '../dataFilter/rollingPerformanceScore';
import { symbolCooldownRegistry } from '../dataFilter/symbolCooldown';
import { isSymbolOnCooldown, reloadCooldownConfig } from '../config/consecutiveLossTracker';
import { checkDailyLossGuard, reloadDailyLossGuard } from '../config/dailyLossGuard';
import { logInfo, logWarn, logError, logPerformance } from '../observation/logger';
import { UnifiedCircuitBreaker } from '../defense/unifiedCircuitBreaker';
import { isCounterTrend } from '../defense/symbolTrendFilter';
import type { TrendFilterResult } from '../defense/symbolTrendFilter';
import { readFileSync, existsSync } from 'fs';
import { resolve } from 'path';
import { isOnExitCooldown, getCooldownRemainingSeconds } from '../position/exitCooldowns';
import { SymbolCooldownRegistry } from '../dataFilter/symbolCooldown';
import { isBlacklisted } from '../dataFilter/symbolBlacklist';
import { getMultiplierForSymbol, computeSymbolPerformance, classifyAllSymbols, type SymbolRiskData } from '../dataFilter/symbolRiskService';
import type { SymbolPerformance } from '../dataFilter/symbolRiskEngine';
import { EntryInProgressLock } from './entryInProgressLock';
import { normalizeSymbol } from './symbolUtils';
import type { PredictionRepository } from '../db/repositories/predictionRepository';
import type { PositionRepository } from '../db/repositories/positionRepository';
import type { LearningRepository } from '../db/repositories/learningRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import type { CooldownRepository } from '../db/repositories/cooldownRepository';
import { auditService } from '../audit/auditService';
import type { Tier1AuditData, Tier2AuditData, Tier3AuditData, EntryAuditData } from '../audit/types';
import {
  calculateEntryScore as computeEntryScore,
  shouldTriggerEntry as checkShouldTriggerEntry,
  detectSupportResistance as detectSR,
  type EntryScoreResult,
  type SRLevel as SRLevelFromEntryLogic,
} from '../dataFilter/v2EntryLogic';
import {
  computeEdge,
  calculateMinEdge,
  buildEntryFactors,
  hardCancel,
  MIN_EDGE,
  MIN_POSITION_PCT,
  confidenceToBaseEdge,
  gateScoreToEdge,
  type EdgeResult,
  type EdgeFactor,
} from '../edge/edgeCalculator';
import type { CandleData, MarketBrief } from '../types/market';
import type { ExchangeAdapter, AccountBalance } from '../adapters/types';
import { OrderExecutorV3 } from '../execution/executorV3';
import { ThesisTracker } from '../position/thesisTracker';
import { ThesisBuilder } from '../position/thesisBuilder';
import type { SafetyConfig } from '../types/config';
import { ThresholdAgent, buildMarketContext, type ThresholdResult } from '../agents/thresholdAgent';
import { updateWithOptimisticLock, isOptimisticLockError } from '../utils/optimisticLock';
import { sleep } from '../utils/helpers';
import { triggerEntryOpened } from '../notifications/eventTrigger';
import { PnLTracker } from '../position/pnlTracker';
import { calculateSlDistanceFromAtr } from '../utils/helpers';
import * as fs from 'fs';
import { loadAllConfigs } from '../config/loader';
import * as path from 'path';

// ─── Refactored modules (extracted from this file) ─────────────────────────
import { checkTradFi, checkExpiry, checkInvalidation, checkEntryZone, checkChasing, TRADEFI_SYMBOLS } from '../domains/entry/cooldownGuard';
import { calculateStopLoss as computeStopLoss, calculateTakeProfit as computeTakeProfit, getLeverageFromNumericConfidence as computeLeverageFromConfidence, calculateZoneBuffer as computeZoneBuffer, calculateNoiseBuffer as computeNoiseBuffer, getTimeBasedScoreAdjustment as computeTimeBasedAdjustment } from '../domains/entry/orderBuilder';
import { calculateAtr, calculateRSI, calculateEMA, calculateMACD, parseTtlToMs } from '../domains/entry/indicators';
import { evaluateLeadAnalyst, type LeadAnalystInput, type LeadAnalystResult } from '../domains/entry/leadAnalyst';
import { recalcEntryZoneFromSR } from '../domains/entry/entryZoneManager';
import { fetchLearningContext } from '../domains/learning/learningContextProvider';
import { fetchMarketTrendContext } from '../domains/market/marketDataProvider';
import { EntryOrchestrator } from './EntryOrchestrator';
import {
  checkInvalidation as checkInv,
  checkBtcDoubleOversold as checkBtcOversold,
  checkVolumeDecline as checkVolDecline,
  runTier1CodeFilter,
  runTier2RiskFilter,
  buildTier1AuditData,
  buildTier2AuditData,
  type Tier1Input,
  type Tier2Input,
  type Tier1Result,
  type Tier2Result,
  type RiskLevel,
  type RiskFactor,
  type Tier1AuditInput,
} from '../domains/entry/entryGate';

// Symbols requiring TradFi-Perps agreement on Binance (imported via cooldownGuard)

/**
 * Normalize symbol for comparison — strip exchange suffix variants
 * Handles: "BTCUSDT", "BTC/USDT:USDT", "BTC/USDT", "BTCUSDT:USDT"
 */
const normalizeSymbolHelper = (sym: string): string =>
  sym.replace(/\/?USDT:USDT$/, '').replace(/USDT$/, '').trim();

// ─────────────────────────────────────────────────────────────────────────────
// 3-TIER HYBRID GATE TYPES (now imported from entryGate.ts)
// ─────────────────────────────────────────────────────────────────────────────

// Re-export for backward compatibility
export type { RiskLevel, Tier1Result, Tier2Result, RiskFactor } from '../domains/entry/entryGate';

export interface Tier3Result {
    confirmed: boolean;
    leadVote?: 'LONG' | 'SHORT' | 'SKIP';
    timeout: boolean;
    reasoning?: string;
}

export interface HybridGateResult {
    tier1: Tier1Result;
    tier2: Tier2Result;
    tier3?: Tier3Result;
    shouldEnter: boolean;
    requiresAiConfirm: boolean;
    aiConfirmTimeoutMs: number;
    marketContext?: { btcTrend: string; fearGreed: number }; // Market context at entry time

    // ✅ LEARNING CONTEXT — Historical wisdom injected at entry time
    learningContext?: {
        symbolWinRate: number;          // Win rate của symbol này
        totalTrades: number;            // Số lệnh đã trade của symbol
        recentLessons: string[];        // 3 bài học gần nhất
        avoidPatterns: string[];        // Patterns nên tránh (từ losses)
    };
}

export interface PendingPredictionRow {
  id: string;
  symbol: string;
  status: 'PENDING' | 'FILLED' | 'CANCELLED' | 'EXPIRED';
  direction: 'LONG' | 'SHORT';
  target_price: number | null;
  invalidation_level: number | null;
  confidence: 'HIGH' | 'MEDIUM' | 'LOW' | null;
  numeric_confidence?: number | null;  // Probability-First: numeric confidence 0.50-0.90
  base_edge?: number | null;           // Probability-First: base edge from Lead AI
  edge_retention?: number | null;      // Probability-First: cumulative edge retention
  timeframe: string | null;
  timeframe_candles: number | null;
  created_at: string;
  expires_at: string | null;
  version: number;
  ai_agent_id: string | null;
  reasoning: string | null;
  thesis_ttl: string | null;       // AI-set thesis duration in minutes ("30", "60", "120")
  entry_zone_high: number | null;  // Upper bound of entry zone
  entry_zone_low: number | null;   // Lower bound of entry zone
  mfr_score: number | null;        // MFR risk score 0-1
  gate_score: number | null;       // Phase 2: gate score from scanner
}

export interface SRLevel {
  type: 'support' | 'resistance';
  price: number;
  strength: number;
  lastTestedAt: Date;
}

export class EntryWorker {
  private predictionRepo: PredictionRepository;
  private positionRepo: PositionRepository;
  private learningRepo: LearningRepository;
  private tradeRepo: TradeRepository;
  private cooldownRepo: CooldownRepository;
  private adapter: ExchangeAdapter;
  private config = getEntryConfig();
  private executor: OrderExecutorV3;
  private thesisTracker: ThesisTracker;
  private thesisBuilder: ThesisBuilder;
  private thresholdAgent?: ThresholdAgent;
  private lastThresholdResult?: ThresholdResult;
  private cachedSafetyConfig?: SafetyConfig;
  private cachedSafetyConfigTime: number = 0;
  private static readonly SAFETY_CONFIG_TTL_MS = 5 * 60 * 1000; // 5 minutes
  private cachedDailyPnl?: number;
  private cachedDailyPnlTime = 0;
  private static readonly DAILY_PNL_CACHE_TTL_MS = 60000; // 1 minute
  private regimeDetector?: import('../market/marketRegimeDetector').MarketRegimeDetector;
  private _cycleRegime?: { type: string; volatility?: number; trend?: string };
  private _perfAdjustment?: PerformanceAdjustmentResult;
  private circuitBreaker: UnifiedCircuitBreaker;
  private cooldownRegistry?: SymbolCooldownRegistry;
  private userId: string;
  private marketDataStore?: import('../market/marketDataStore').MarketDataStore;
  private orchestrator: EntryOrchestrator;

  /** Phase 3 Dynamic Risk: cached symbol risk map per cycle */
  private _riskMap: Map<string, SymbolRiskData> = new Map();
  private _lastRiskMapUpdate = 0;
  private static readonly RISK_MAP_TTL_MS = 15 * 60 * 1000; // refresh every 15 min
  /** Force risk map refresh after N entries in current cycle (bypasses TTL cache) */
  private _recentEntriesInCycle = 0;
  private static readonly FORCE_RISK_REFRESH_AFTER_ENTRIES = 3;

  /** Inject MarketDataStore for cached market data */
  setMarketDataStore(store: import('../market/marketDataStore').MarketDataStore): void {
    this.marketDataStore = store;
  }

  /** Set ExchangeBalanceRepository for balance persistence */
  private exchangeBalanceRepo?: import('../db/repositories/exchangeBalanceRepository').ExchangeBalanceRepository;
  setExchangeBalanceRepository(repo: import('../db/repositories/exchangeBalanceRepository').ExchangeBalanceRepository): void {
    this.exchangeBalanceRepo = repo;
  }

  /** Track previous balance for delta detection between cycles */
  private prevBalanceTotal: number | null = null;
  private balanceChangeThresholdPct = 1; // Alert if balance changes >= 1% between cycles

  /** Callback to clear reconcile cooldown when verify fails — prevents orphan re-recovery blocking */
  private orphanCleanupCallback?: (symbol: string, side: 'LONG' | 'SHORT') => void;
  setOrphanCleanupCallback(callback: (symbol: string, side: 'LONG' | 'SHORT') => void): void {
    this.orphanCleanupCallback = callback;
  }

  /** BalanceSnapshotWorker — record balance snapshots for daily PnL tracking */
  private balanceSnapshotWorker?: import('./balanceSnapshotWorker').BalanceSnapshotWorker;
  setBalanceSnapshotWorker(worker: import('./balanceSnapshotWorker').BalanceSnapshotWorker): void {
    this.balanceSnapshotWorker = worker;
    logInfo(`[EntryWorker] BalanceSnapshotWorker set: ${!!worker}`);
  }

  constructor(
    repos: {
      prediction: PredictionRepository;
      position: PositionRepository;
      learning: LearningRepository;
      trade: TradeRepository;
      cooldown: CooldownRepository;
    },
    adapter: ExchangeAdapter,
    executor?: OrderExecutorV3,
    userId: string = 'default',
  ) {
    this.predictionRepo = repos.prediction;
    this.positionRepo = repos.position;
    this.learningRepo = repos.learning;
    this.tradeRepo = repos.trade;
    this.cooldownRepo = repos.cooldown;
    this.adapter = adapter;
    this.userId = userId;
    // Use provided executor or create default one
    this.executor = executor || new OrderExecutorV3(adapter, {
      apiKey: process.env.EXCHANGE_API_KEY,
      apiSecret: process.env.EXCHANGE_API_SECRET,
      testnet: true,
      allowAutoMainnet: false,
      skipAutoIncrease: true,
    }, repos.trade, repos.position, undefined, userId);

    // Initialize ThesisTracker and ThesisBuilder
    this.thesisTracker = new ThesisTracker();
    this.thesisBuilder = new ThesisBuilder();

    // Initialize Threshold Agent (simplified - using rule-based fallback if router not available)
    try {
      // Note: ThresholdAgent will use rule-based calculation if router is not available
      // Full AgentRouter requires ProviderFactory which is initialized later in bootstrap
      this.thresholdAgent = undefined; // Will use rule-based fallback
      logInfo('[EntryWorker] ThresholdAgent using rule-based fallback (router not available at init)');
    } catch (err) {
      logWarn('[EntryWorker] Failed to initialize ThresholdAgent, using rule-based fallback', err);
    }

    // CLEANUP: Cancel expired predictions on startup
    this.cleanupExpiredPredictionsOnStartup();
    // Load persistent exit cooldowns from DB (survive restarts)
    this.loadExitCooldownsFromDB();

    // Initialize unified circuit breaker from config
    try {
      const scoreConfig = getScoreConfig() as any;
      const cbConfig = scoreConfig.dynamicAdjustments?.circuitBreaker ?? {};
      this.circuitBreaker = new UnifiedCircuitBreaker(cbConfig.enabled !== false ? cbConfig : { enabled: false });
      this.circuitBreaker.loadState().catch(() => {});
    } catch {
      this.circuitBreaker = new UnifiedCircuitBreaker({ enabled: true });
      this.circuitBreaker.loadState().catch(() => {});
    }

    // Initialize pipeline orchestrator
    this.orchestrator = new EntryOrchestrator({
      fetchCandles: this.fetchCandles.bind(this),
      fetchMarketTrendContext: this.getMarketTrendContext.bind(this),
      fetchLearningContext: (symbol: string) => this.getLearningContext(symbol),
    });
  }

  private async cleanupExpiredPredictionsOnStartup(): Promise<void> {
    try {
      // V3: Use predictionRepo directly instead of PredictionStore
      await this.predictionRepo.expireByStatus(new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString());
    } catch (err) {
      logWarn('[EntryWorker] Failed to cleanup expired predictions on startup', err);
    }
  }

  /** Load persistent exit cooldowns from DB — survives restarts */
  private async loadExitCooldownsFromDB(): Promise<void> {
    try {
      const activeCooldowns = await this.cooldownRepo.getActiveCooldowns(this.userId);
      let loadedCount = 0;
      for (const cd of activeCooldowns) {
        if (cd.cooldownUntil) {
          const expiry = new Date(cd.cooldownUntil);
          if (expiry > new Date()) {
            // Set in-memory cooldown so EntryWorker respects it immediately
            const normalized = normalizeSymbol(cd.symbol);
            const { setExitCooldownFromExpiry } = await import('../position/exitCooldowns');
            setExitCooldownFromExpiry(normalized, expiry);
            loadedCount++;
            logInfo(`[EntryWorker] Loaded exit cooldown from DB: ${cd.symbol} until ${cd.cooldownUntil}`);
          }
        }
      }
      if (loadedCount > 0) {
        logInfo(`[EntryWorker] Loaded ${loadedCount} persistent exit cooldown(s) from DB`);
      }
    } catch (err) {
      logWarn('[EntryWorker] Failed to load exit cooldowns from DB on startup', err);
    }
  }

  /** Cleanup predictions where expiresAt has passed — runs every cycle */
  private async cleanupExpiredPredictions(): Promise<number> {
    try {
      const result = await this.predictionRepo.expireByExpiryDate(new Date().toISOString());
      return result.rowCount ?? 0;
    } catch (err) {
      logWarn('[EntryWorker] Failed to cleanup expired predictions', err);
      return 0;
    }
  }

  setRegimeDetector(regimeDetector: import('../market/marketRegimeDetector').MarketRegimeDetector): void {
    this.regimeDetector = regimeDetector;
  }

  setCooldownRegistry(registry: SymbolCooldownRegistry): void {
    this.cooldownRegistry = registry;
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // LEARNING CONTEXT — Inject historical wisdom into entry decisions
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Get learning context for a symbol — historical patterns and lessons
   * Called BEFORE entry decision to inform with past experience
   */
  private async getLearningContext(symbol: string): Promise<{
    symbolWinRate: number;
    totalTrades: number;
    recentLessons: string[];
    avoidPatterns: string[];
    distilledRules: Array<{ ruleTag: string; lesson: string; action: string; confidence: string }>;
  }> {
    return fetchLearningContext(this.userId, symbol, {
      getInsightsBySymbol: (userId, sym, limit) => this.learningRepo.getInsightsBySymbol(userId, sym, limit) as any,
      getActiveRules: (userId, exchange) => this.learningRepo.getActiveRules(userId, exchange),
    });
  }

  /**
   * Pre-Entry Learning Check — Reject entries based on historical patterns
   * Returns: { shouldEnter: boolean; reason: string }
   */
  private async shouldEnterWithLearning(
    symbol: string,
    entryScore: number,
  ): Promise<{ shouldEnter: boolean; reason: string }> {
    const learningCtx = await this.getLearningContext(symbol);

    // Rule 1: Nếu symbol có win rate < 25% → Require score ≥ 75
    if (learningCtx.totalTrades >= 3 && learningCtx.symbolWinRate < 0.25) {
      if (entryScore < 75) {
        return {
          shouldEnter: false,
          reason: `${symbol} win rate ${(learningCtx.symbolWinRate * 100).toFixed(0)}% < 25%, entry score ${entryScore} < 75`,
        };
      }
      logInfo(`[LearningCheck] ⚠️ ${symbol} low win rate but score ${entryScore} ≥ 75 → ALLOW`);
    }

    // FIX 2026-04-13: Rule 2 removed — consensusPct is deprecated (always 0 in BATCH mode).
    // The old check: `if (learningCtx.lowConsensusLosses >= 1 && consensusPct < 40)`
    // Since consensusPct is always 0, this rule would ALWAYS reject symbols with any past loss.

    // Rule 3: Nếu có avoid patterns và entry score không đủ cao → Warning
    if (learningCtx.avoidPatterns.length > 0 && entryScore < 60) {
      logWarn(`[LearningCheck] ⚠️ ${symbol} has avoid patterns: ${learningCtx.avoidPatterns.slice(0, 2).join(', ')}`);
    }

    // Rule 4: Tier 0.5 — Check distilled rules từ Learning Domain
    // Nếu có "avoid" hoặc "filter" rule với confidence cao → FAIL
    for (const rule of learningCtx.distilledRules) {
      const action = rule.action.toUpperCase();
      if ((action === 'AVOID' || action === 'FILTER') && parseFloat(rule.confidence) >= 0.6) {
        return {
          shouldEnter: false,
          reason: `Distilled rule [${rule.ruleTag}]: ${rule.lesson} (confidence: ${rule.confidence})`,
        };
      }
    }

    return { shouldEnter: true, reason: 'OK' };
  }

  /** Get safety config from my-settings.yaml (cached with TTL) */
  private getSafetyConfig(): SafetyConfig {
    const now = Date.now();
    if (this.cachedSafetyConfig && (now - this.cachedSafetyConfigTime) < EntryWorker.SAFETY_CONFIG_TTL_MS) {
      return this.cachedSafetyConfig;
    }

    try {
      // Resolve config from compiled module location, not process.cwd()
      // __dirname = backend/dist/workers/ → go up 3 levels → project root → config/
      const projectRoot = path.resolve(__dirname, '../../../');
      const configDir = path.join(projectRoot, 'config');
      const appConfig = loadAllConfigs(configDir);
      this.cachedSafetyConfig = appConfig.trading.execution.safety;

      // Load maxLossPct from score-config.json (entry.risk.max_loss_pct)
      try {
        const scoreConfigPath = path.join(configDir, 'score-config.json');
        if (existsSync(scoreConfigPath)) {
          const scoreRaw = JSON.parse(readFileSync(scoreConfigPath, 'utf-8'));
          this.cachedSafetyConfig.maxLossPct = scoreRaw.entry?.risk?.max_loss_pct ?? 50.0;
        }
      } catch {
        // Fallback to default if score-config load fails
        if (!this.cachedSafetyConfig.maxLossPct) this.cachedSafetyConfig.maxLossPct = 50.0;
      }

      this.cachedSafetyConfigTime = now;
      return this.cachedSafetyConfig;
    } catch (err) {
      logWarn('[EntryWorker] Failed to load safety config, using defaults', err);
      // Fallback defaults
      return {
        maxLeverage: 5,
        minLeverage: 1,
        maxPositionPct: 5,
        stopLossRequired: true,
        marginMode: 'cross',
        maxOpenPositions: 3,
        dailyLossLimitPct: 3,
        maxTradesPerDay: 10,
        testnetFirst: false,
        maxLossPct: 50.0,
      };
    }
  }

  /** Get daily PnL (cached) */
  private async getDailyPnl(): Promise<number> {
    const now = Date.now();
    if (this.cachedDailyPnl && (now - this.cachedDailyPnlTime) < EntryWorker.DAILY_PNL_CACHE_TTL_MS) {
      return this.cachedDailyPnl;
    }
    try {
      // Fetch from database or calculate from trade history
      // Fallback to 0 if method not available
      const pnl = 0;
      this.cachedDailyPnl = pnl;
      this.cachedDailyPnlTime = now;
      return pnl;
    } catch {
      return 0;
    }
  }

  /** Calculate ATR from candles */

  // ═══════════════════════════════════════════════════════════════════════════
  // 3-TIER HYBRID GATE IMPLEMENTATION
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * TIER 1: Code Filter — Entry Score validation
   * - Entry Score >= 45
   * - Price at S/R (atSR = true)
   * - Invalidation check
   */
  private async runTier1CodeFilter(
    prediction: PendingPredictionRow,
    currentPrice: number,
  ): Promise<Tier1Result> {
    logInfo(`[Tier1] Running Code Filter for ${prediction.symbol}...`);

    // Calculate entry score (async — delegated to v2EntryLogic)
    const entryScore = await this.calculateEntryScore(prediction, currentPrice);
    const atSR = entryScore.hasSupportResistance;
    const invalidationOk = checkInv(prediction.invalidation_level, prediction.direction, currentPrice);

    // Gather adjustments (fetching logic stays in worker)
    const wrAdjustment = this.cooldownRegistry?.getMinScoreAdjustment(prediction.symbol) ?? 0;
    if (wrAdjustment > 0) {
      const wr = this.cooldownRegistry?.get24hWinRate(prediction.symbol);
      logInfo(`[Tier1] ${prediction.symbol}: Low 24h winrate (${(((wr?.winRate ?? 0) * 100).toFixed(0))}%, ${wr?.totalTrades ?? 0} trades) → min_score +${wrAdjustment}`);
    }

    const timeAdjustment = computeTimeBasedAdjustment();
    if (timeAdjustment > 0) {
      logInfo(`[Tier1] Risky hour (${new Date().getUTCHours()} UTC) → min_score +${timeAdjustment}`);
    }

    const perfBoost = this._perfAdjustment?.scoreBoost ?? 0;
    if (perfBoost !== 0) {
      logInfo(`[Tier1] ${prediction.symbol}: Performance tier [${this._perfAdjustment?.tier ?? 'unknown'}] ${this._perfAdjustment?.reason ?? ''} → min_score ${perfBoost >= 0 ? '+' : ''}${perfBoost}`);
    }

    const gateScore = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;
    const thresholdResult = getEntryThresholdAdjustment(gateScore);
    if (thresholdResult.adjustment !== 0) {
      logInfo(`[Tier1] ${prediction.symbol}: Score-driven threshold [${thresholdResult.tier}] gateScore=${gateScore?.toFixed(1) ?? 'N/A'} → ${thresholdResult.reason}`);
    }

    // Delegate to pure function
    const result = runTier1CodeFilter({
      entryScore,
      atSR,
      invalidationOk,
      config: {
        weightedEntryThreshold: this.config.weightedEntryThreshold,
        mustHaveSupportResistance: this.config.mustHaveSupportResistance,
      },
      minScoreAdjustment: wrAdjustment,
      timeAdjustment,
      perfBoost,
      gateScoreThresholdAdjustment: thresholdResult.adjustment,
      thresholdAgentFloor: this.lastThresholdResult?.threshold,
    });

    logInfo(`[Tier1] ${prediction.symbol}: Score=${entryScore.totalScore} (Req: ${this.lastThresholdResult?.threshold ?? this.config.weightedEntryThreshold}), atSR=${atSR}, invalidation=${invalidationOk} → ${result.passed ? 'PASS' : 'FAIL'}`);

    return result;
  }

  /**
   * Build Tier1 audit data from code filter result.
   * Call this after runTier1CodeFilter to capture audit trail.
   */
  private buildTier1AuditData(
    prediction: PendingPredictionRow,
    _currentPrice: number,
    result: Tier1Result,
  ): Tier1AuditData {
    const adjustments: Array<{ name: string; value: number; reason: string }> = [];

    // Symbol winrate adjustment
    const wrAdjustment = this.cooldownRegistry?.getMinScoreAdjustment(prediction.symbol) ?? 0;
    if (wrAdjustment > 0) {
      adjustments.push({ name: 'symbol_winrate', value: wrAdjustment, reason: `Low 24h winrate → min_score +${wrAdjustment}` });
    }

    // Time-based adjustment
    const timeAdjustment = computeTimeBasedAdjustment();
    if (timeAdjustment > 0) {
      adjustments.push({ name: 'time_based', value: timeAdjustment, reason: `Risky hour (${new Date().getUTCHours()} UTC)` });
    }

    const gateScore = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;
    const thresholdResult = getEntryThresholdAdjustment(gateScore);

    return buildTier1AuditData({
      tier1: result,
      baseThreshold: this.config.weightedEntryThreshold,
      adjustments,
      gateScore,
      gateThresholdTier: thresholdResult.tier,
      gateThresholdAdjustment: thresholdResult.adjustment,
      perfTier: this._perfAdjustment?.tier,
      perfBoost: this._perfAdjustment?.scoreBoost,
      thresholdAgentFloor: this.lastThresholdResult?.threshold,
      thresholdAgentRegime: this.lastThresholdResult?.marketRegime,
    });
  }

  /**
   * TIER 2: Risk Filter — Calculate risk level
   * - Volume check (< 10M → HIGH risk)
   * - ATR check (> 5% → HIGH risk)
   * - Position size check (> 3% portfolio → HIGH risk)
   * - BTC correlation check
   * - Daily PnL check
   */
  private async runTier2RiskFilter(
    symbol: string,
    currentPrice: number,
    positionSizePct: number,
  ): Promise<Tier2Result> {
    logInfo(`[Tier2] Running Risk Filter for ${symbol}...`);

    try {
      // Fetch market data (async — stays in worker)
      const candles = await this.fetchCandles(symbol, '4h', 100);
      const volume24h = candles.reduce((sum, c) => sum + c.volume, 0) * currentPrice;
      const atr = calculateAtr(candles, 14);
      const atrPercent = atr ? (atr / currentPrice) * 100 : 0;

      const dailyPnl = await this.getDailyPnl();
      const openPositions = (await this.positionRepo.findOpenByUserId(this.userId))?.length ?? 0;

      // Delegate to pure function
      const result = runTier2RiskFilter({
        volume24hUsd: volume24h,
        atrPercent,
        positionSizePct,
        dailyPnl,
        openPositions,
      });

      logInfo(`[Tier2] ${symbol}: Risk=${result.riskLevel} (score=${result.riskScore}) — ${result.factors.map(f => `${f.name}=${f.level}`).join(', ')}`);

      return result;
    } catch (err) {
      logWarn(`[Tier2] Failed to fetch risk data for ${symbol}, defaulting to MEDIUM`, err);
      return {
        riskLevel: 'MEDIUM',
        riskScore: 1,
        factors: [{ name: 'error', level: 'MEDIUM', value: 'Failed to fetch data' }],
      };
    }
  }

  /**
   * Probability-First Edge Evaluation at Entry
   *
   * Replaces binary validateThesisAtEntry with edge-based evaluation.
   * Fetches BTC multi-timeframe data, builds edge factors, computes entry edge.
   *
   * Hard-cancel conditions (edge = 0):
   *   - TTL expired
   *   - Invalidation level broken
   *
   * All other conditions are multiplicative factors on edge retention.
   *
   * @returns EdgeResult with computedEdge, decision, and sizeRatio
   */
  private async evaluateEdgeAtEntry(
    prediction: PendingPredictionRow,
    currentPrice: number,
  ): Promise<EdgeResult> {
    const baseEdge = prediction.base_edge ?? prediction.numeric_confidence ?? confidenceToBaseEdge(prediction.confidence ?? 'MEDIUM');

    // ═══════════════════════════════════════════════════════════════
    // HARD CANCEL: TTL expired
    // ═══════════════════════════════════════════════════════════════
    if (prediction.thesis_ttl && prediction.created_at) {
      const createdAt = new Date(prediction.created_at + 'Z');
      const now = new Date();
      const ageMs = now.getTime() - createdAt.getTime();
      const ttlMs = parseTtlToMs(prediction.thesis_ttl);

      if (ageMs > ttlMs) {
        const ageMin = (ageMs / 60000).toFixed(0);
        const ttlH = (ttlMs / 3600000).toFixed(1);
        logInfo(`[EdgeEntry] TTL expired: thesis age ${ageMin}min > TTL ${ttlH}h`);
        return hardCancel(baseEdge, `TTL expired: age ${ageMin}min > ${ttlH}h`, 'ttl_expired');
      }
    }

    // ═══════════════════════════════════════════════════════════════
    // HARD CANCEL: Invalidation broken
    // ═══════════════════════════════════════════════════════════════
    if (prediction.invalidation_level) {
      if (prediction.direction === 'LONG' && currentPrice < prediction.invalidation_level) {
        logInfo(`[EdgeEntry] Invalidation broken: LONG thesis, price ${currentPrice} < ${prediction.invalidation_level}`);
        return hardCancel(baseEdge, `Invalidation broken: price below ${prediction.invalidation_level}`, 'invalidation_broken');
      }
      if (prediction.direction === 'SHORT' && currentPrice > prediction.invalidation_level) {
        logInfo(`[EdgeEntry] Invalidation broken: SHORT thesis, price ${currentPrice} > ${prediction.invalidation_level}`);
        return hardCancel(baseEdge, `Invalidation broken: price above ${prediction.invalidation_level}`, 'invalidation_broken');
      }
    }

    // ═══════════════════════════════════════════════════════════════
    // FETCH BTC MULTI-TIMEFRAME DATA
    // ═══════════════════════════════════════════════════════════════
    let btcRsi4h: number | null = null;
    let btcRsi1h: number | null = null;
    let btcRsi15m: number | null = null;

    try {
      const btcCandles4h = await this.fetchCandles('BTCUSDT', '4h', 50);
      const btcCandles1h = await this.fetchCandles('BTCUSDT', '1h', 50);
      const btcCandles15m = await this.fetchCandles('BTCUSDT', '15m', 50);

      if (btcCandles4h.length >= 14) btcRsi4h = calculateRSI(btcCandles4h);
      if (btcCandles1h.length >= 14) btcRsi1h = calculateRSI(btcCandles1h);
      if (btcCandles15m.length >= 14) btcRsi15m = calculateRSI(btcCandles15m);

      logInfo(
        `[EdgeEntry] BTC RSI: 4h=${btcRsi4h?.toFixed(0) ?? 'N/A'}, 1h=${btcRsi1h?.toFixed(0) ?? 'N/A'}, 15m=${btcRsi15m?.toFixed(0) ?? 'N/A'}`,
      );
    } catch (err) {
      logWarn(`[EdgeEntry] Failed to fetch BTC candles — using null values (slight uncertainty)`, err);
    }

    // ═══════════════════════════════════════════════════════════════
    // CALCULATE INVALIDATION PROXIMITY
    // ═══════════════════════════════════════════════════════════════
    let invalidationProximity = 1.0; // Far from invalidation by default
    if (prediction.invalidation_level && currentPrice) {
      if (prediction.direction === 'LONG') {
        const distance = (currentPrice - prediction.invalidation_level) / currentPrice;
        invalidationProximity = Math.max(0, Math.min(1, distance));
      } else {
        const distance = (prediction.invalidation_level - currentPrice) / currentPrice;
        invalidationProximity = Math.max(0, Math.min(1, distance));
      }
    }

    // ═══════════════════════════════════════════════════════════════
    // PRICE ZONE CHECK
    // ═══════════════════════════════════════════════════════════════
    const priceInZone = prediction.entry_zone_low != null && prediction.entry_zone_high != null
      && currentPrice >= prediction.entry_zone_low && currentPrice <= prediction.entry_zone_high;
    const nearZoneBuffer = computeZoneBuffer(2.0); // 0.5% default → ATR-based
    // FIX 2026-05-06: Buffer chỉ áp dụng phía DƯỚI zone (pullback), KHÔNG phía trên (chasing)
    const priceNearZone = prediction.entry_zone_low != null && prediction.entry_zone_high != null
      && currentPrice >= prediction.entry_zone_low * (1 - nearZoneBuffer)
      && currentPrice <= prediction.entry_zone_high;

    // ═══════════════════════════════════════════════════════════════
    // BUILD ENTRY FACTORS + COMPUTE EDGE
    // ═══════════════════════════════════════════════════════════════
    const factors = buildEntryFactors({
      btcRsi4h,
      btcRsi1h,
      btcRsi15m,
      direction: prediction.direction,
      priceInZone,
      priceNearZone,
      invalidationProximity,
      mfrScore: prediction.mfr_score,
    });

    const regimeType = this._cycleRegime?.type;
    const minEdge = calculateMinEdge(regimeType);
    const edgeResult = computeEdge({ baseEdge, minEdge }, factors);

    logInfo(
      `[EdgeEntry] ${prediction.symbol}: baseEdge=${baseEdge.toFixed(2)}, edgeRetention=${edgeResult.edgeRetention.toFixed(3)}, ` +
      `computedEdge=${edgeResult.computedEdge.toFixed(3)}, decision=${edgeResult.decision}`,
    );

    return edgeResult;
  }

  /**
   * Build edge audit data from edge evaluation result.
   */
  private buildEdgeAuditData(
    baseEdge: number,
    edgeResult: EdgeResult,
  ): import('../audit/types').EdgeAuditData {
    return {
      baseEdge,
      hardCancel: {
        triggered: edgeResult.computedEdge === 0,
        reason: edgeResult.computedEdge === 0 ? 'cancel' : undefined,
      },
      factors: edgeResult.factors.map(f => ({
        name: f.name,
        retention: f.value,
        reason: f.reason,
      })),
      edgeRetention: edgeResult.edgeRetention,
      computedEdge: edgeResult.computedEdge,
      minEdge: 0.2, // TODO: Get actual minEdge from computeEdge
      decision: edgeResult.decision,
    };
  }

  /** Parse TTL string to milliseconds
   * Support formats:
   * - Pure number (minutes): "30", "60", "120"
   * - With unit: "4h", "6h", "240m"
   */

  /** Calculate MACD from candles — proper EMA-based signal line */

  /** Calculate EMA from price array */

  /**
   * Run full 3-Tier Hybrid Gate with Market Trend Filter
   * Returns: shouldEnter, requiresAiConfirm, aiConfirmTimeoutMs
   */
  private async runHybridGate(
    prediction: PendingPredictionRow,
    currentPrice: number,
    positionSizePct: number,
    entryCycleId: number,
  ): Promise<HybridGateResult> {
    logInfo(`[HybridGate] Running 3-Tier Gate for ${prediction.symbol}...`);

    const auditCollector = auditService.getCollector();

    // ═══════════════════════════════════════════════════════════════════════════
    // TIER 0: MARKET TREND FILTER — Check BTC trend + Fear & Greed + Regime
    // ═══════════════════════════════════════════════════════════════════════════
    const marketContext = await this.getMarketTrendContext();
    const regime = marketContext.regime;
    const isBearishMarket = marketContext.btcTrend === 'BEARISH' || marketContext.fearGreed < 25;

    // Log regime info
    logInfo(`[HybridGate] Market Regime: ${regime?.type || 'N/A'} | ADX=${regime?.adx.toFixed(0) || 'N/A'} | ATR=${(regime?.atr || 0) * 100 || 0}%`);

    if (isBearishMarket && prediction.direction === 'LONG') {
      logWarn(`[HybridGate] ${prediction.symbol}: LONG signal in BEARISH market (BTC=${marketContext.btcTrend}, F&G=${marketContext.fearGreed}) — requires strong AI confirm`);
    }

    // Block SHORT in BULLISH + Extreme Fear — counter-trend risk too high
    const isBullishExtreme = marketContext.btcTrend === 'BULLISH' && marketContext.fearGreed < 30;
    if (isBullishExtreme && prediction.direction === 'SHORT') {
      logWarn(`[HybridGate] ${prediction.symbol}: 🛑 BLOCKED — SHORT in BULLISH + Extreme Fear market (BTC=${marketContext.btcTrend}, F&G=${marketContext.fearGreed}). Counter-trend risk too high.`);
      return {
        tier1: { passed: false, entryScore: { totalScore: 0, hasSupportResistance: false, hasRsiSignal: false, hasPattern: false, hasVolume: false, srScore: 0, rsiScore: 0, patternScore: 0, volumeScore: 0, emaBounceScore: 0, breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 } }, atSR: false, invalidationOk: false },
        tier2: { riskLevel: 'LOW', riskScore: 0, factors: [] },
        tier3: undefined,
        shouldEnter: false,
        requiresAiConfirm: false,
        aiConfirmTimeoutMs: 0,
        learningContext: undefined,
      };
    }

    // Block LONG when BTC double oversold + Extreme Fear — bounce trap risk
    if (prediction.direction === 'LONG' && marketContext.fearGreed < 30) {
      const doubleOversold = await this.checkBtcDoubleOversold();
      if (doubleOversold) {
        logWarn(`[HybridGate] ${prediction.symbol}: 🛑 BLOCKED — LONG in BTC double oversold + Extreme Fear (F&G=${marketContext.fearGreed}). High risk of continued selloff.`);
        return {
          tier1: { passed: false, entryScore: { totalScore: 0, hasSupportResistance: false, hasRsiSignal: false, hasPattern: false, hasVolume: false, srScore: 0, rsiScore: 0, patternScore: 0, volumeScore: 0, emaBounceScore: 0, breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 } }, atSR: false, invalidationOk: false },
          tier2: { riskLevel: 'LOW', riskScore: 0, factors: [] },
          tier3: undefined,
          shouldEnter: false,
          requiresAiConfirm: false,
          aiConfirmTimeoutMs: 0,
          learningContext: undefined,
        };
      }
    }

    // Block entry when volume is in severe decline (< 0.5x average) — no participation without volume
    const volumeDecline = await this.checkVolumeDecline(prediction.symbol);
    if (volumeDecline) {
      logWarn(`[HybridGate] ${prediction.symbol}: 🛑 BLOCKED — Volume in severe decline (< 0.5x average). No momentum without volume participation.`);
      return {
        tier1: { passed: false, entryScore: { totalScore: 0, hasSupportResistance: false, hasRsiSignal: false, hasPattern: false, hasVolume: false, srScore: 0, rsiScore: 0, patternScore: 0, volumeScore: 0, emaBounceScore: 0, breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 } }, atSR: false, invalidationOk: false },
        tier2: { riskLevel: 'LOW', riskScore: 0, factors: [] },
        tier3: undefined,
        shouldEnter: false,
        requiresAiConfirm: false,
        aiConfirmTimeoutMs: 0,
        learningContext: undefined,
      };
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // TIER 0.5: LEARNING CONTEXT CHECK — Inject historical wisdom
    // ═══════════════════════════════════════════════════════════════════════════
    const learningCtx = await this.getLearningContext(prediction.symbol);

    // TIER 1: Code Filter
    const tier1 = await this.runTier1CodeFilter(prediction, currentPrice);
    
    // Audit: Push Tier 1 data
    const tier1Audit = this.buildTier1AuditData(prediction, currentPrice, tier1);
    auditCollector.pushEntryData(prediction.symbol, entryCycleId, {
      tier1: tier1Audit,
      tier2: undefined, // Will be pushed after tier2
      tier3: undefined, // Will be pushed after tier3
    });
    
    if (!tier1.passed) {
      logInfo(`[HybridGate] ${prediction.symbol}: TIER 1 FAILED → SKIP`);
      // Note: Finalize sẽ được gọi ở processPrediction với reason
      return {
        tier1,
        tier2: { riskLevel: 'LOW', riskScore: 0, factors: [] },
        tier3: undefined,
        shouldEnter: false,
        requiresAiConfirm: false,
        aiConfirmTimeoutMs: 0,
        learningContext: learningCtx,
      };
    }

    // TIER 2: Risk Filter
    const tier2 = await this.runTier2RiskFilter(prediction.symbol, currentPrice, positionSizePct);
    
    // Audit: Push Tier 2 data
    const tier2Audit = buildTier2AuditData(tier2);
    auditCollector.pushEntryData(prediction.symbol, entryCycleId, {
      tier1: tier1Audit,
      tier2: tier2Audit,
      tier3: undefined,
    });

    // ═══════════════════════════════════════════════════════════════════════════
    // TIER 3: Thesis Validation — Rule-based, KHÔNG gọi AI lại
    // ═══════════════════════════════════════════════════════════════════════════
    // FIX 2026-04-16: Replace AI re-call với thesis validation
    // Thesis đã được validate ở processPrediction (validateThesisAtEntry)
    // Ở đây chỉ cần confirm là thesis còn valid
    const requiresAiConfirm = false; // KHÔNG cần AI confirm nữa
    const aiConfirmTimeoutMs = 0;

    // Tier 3 luôn pass vì thesis đã được validate trước khi vào đây
    const tier3: Tier3Result = {
      confirmed: true,
      leadVote: prediction.direction,
      timeout: false,
      reasoning: 'Thesis validated (rule-based)',
    };
    
    // Audit: Push Tier 3 data
    const tier3Audit: Tier3AuditData = {
      confirmed: tier3.confirmed,
      leadVote: tier3.leadVote ?? 'SKIP',
      timeout: tier3.timeout,
      reasoning: tier3.reasoning ?? '',
    };
    auditCollector.pushEntryData(prediction.symbol, entryCycleId, {
      tier1: tier1Audit,
      tier2: tier2Audit,
      tier3: tier3Audit,
    });

    logInfo(`[HybridGate] ${prediction.symbol}: ALL TIERS PASSED → ENTER`);
    return {
      tier1,
      tier2,
      tier3,
      shouldEnter: true,
      requiresAiConfirm,
      aiConfirmTimeoutMs,
      marketContext, // Include market context for logging
      learningContext: learningCtx, // ✅ Include learning context for AI prompt injection
    };
  }

  /**
   * Check BTC double oversold — RSI < 30 trên cả 15m và 1h.
   * Dùng cho Tier 0 guard: block LONG khi market đang trong selloff mạnh.
   */
  private async checkBtcDoubleOversold(): Promise<boolean> {
    try {
      const btc15m = await this.fetchCandles('BTCUSDT', '15m', 50);
      const btc1h = await this.fetchCandles('BTCUSDT', '1h', 50);

      if (btc15m.length < 14 || btc1h.length < 14) return false;

      const rsi15m = calculateRSI(btc15m);
      const rsi1h = calculateRSI(btc1h);

      const doubleOversold = checkBtcOversold(rsi15m, rsi1h);
      if (doubleOversold) {
        logWarn(`[BtcDoubleOversold] BTC RSI 15m=${rsi15m.toFixed(0)}, 1h=${rsi1h.toFixed(0)} — DOUBLE OVERSOLD`);
      }
      return doubleOversold;
    } catch (err) {
      logWarn('[BtcDoubleOversold] Failed to check, returning false', err);
      return false;
    }
  }

  /**
   * Check volume decline — volume 5 nến gần nhất < 0.5x trung bình 20 nến.
   * Dùng cho Tier 0 guard: block entry khi không có volume participation.
   */
  private async checkVolumeDecline(symbol: string): Promise<boolean> {
    try {
      const candles = await this.fetchCandles(symbol, '1h', 50);
      if (candles.length < 20) return false;

      const severeDecline = checkVolDecline(candles);
      if (severeDecline) {
        const recent5 = candles.slice(-5).reduce((s, c) => s + c.volume, 0) / 5;
        const avg20 = candles.slice(-20).reduce((s, c) => s + c.volume, 0) / 20;
        const ratio = avg20 > 0 ? recent5 / avg20 : 0;
        logWarn(`[VolumeDecline] ${symbol}: volume ratio=${ratio.toFixed(2)}x — SEVERE DECLINE (< 0.5x)`);
      }
      return severeDecline;
    } catch (err) {
      logWarn(`[VolumeDecline] Failed to check ${symbol}, returning false`, err);
      return false;
    }
  }

  /** Main cycle: Process pending predictions */
  async runCycle(): Promise<void> {
    logInfo('[EntryWorker] Starting cycle...');
    const cycleStart = Date.now();

    try {
      // Balance persistence — save to DB every cycle (not just when predictions exist)
      await this.saveBalanceToDB();

      // Step 0: Check user trading status (pause/resume)
      const db = getDb();
      const [userRow] = await db.select({ status: users.status }).from(users).where(eq(users.id, this.userId));
      const userStatus = userRow?.status || 'active';
      if (userStatus !== 'active') {
        logWarn(`[EntryWorker] ⏸️ Trading ${userStatus} for user ${this.userId} — skipping all entries this cycle`);
        return;
      }

      // Step 0.1: Daily Loss Guard — stop trading if daily PnL exceeds thresholds
      const dailyGuard = await checkDailyLossGuard();
      if (dailyGuard.shouldStop) {
        logWarn(`[EntryWorker] 🛑 ${dailyGuard.reason} — stopping trading this cycle`);
        return;
      }
      if (dailyGuard.shouldPause) {
        logWarn(`[EntryWorker] ⚠️ ${dailyGuard.reason} — continuing but cautious`);
      }

      // Step 0.2: Performance Tier — query real-time WR/PnL for dynamic adjustments
      this._perfAdjustment = await getPerformanceAdjustment();
      if (this._perfAdjustment.tier !== 'normal') {
        logInfo(`[EntryWorker] 📊 ${this._perfAdjustment.reason}`);
      }

      // Step 0a: Cleanup expired predictions (expiresAt < now) before fetching
      const expiredCount = await this.cleanupExpiredPredictions();
      if (expiredCount > 0) {
        logInfo(`[EntryWorker] Expired ${expiredCount} prediction(s) with elapsed expiresAt`);
      }

      // Step 0b: Reconcile stuck PENDING predictions with open positions
      await this.reconcileStuckPredictions();

      // P1 FIX 2026-04-28: Cache regime per cycle thay vì gọi per-predictor
      this._cycleRegime = await this.regimeDetector?.getRegime();

      // Step 1: Calculate dynamic threshold for this cycle
      const dynamicThreshold = await this.calculateDynamicThreshold();

      // Step 2: Fetch pending predictions
      const predictions = await this.getPendingPredictions();
      logInfo(`[EntryWorker] Found ${predictions.length} pending predictions`);

      if (predictions.length === 0) {
        return;
      }

      // Circuit Breaker: prevent rapid-fire entries
      const CIRCUIT_BREAKER_MAX_PER_HOUR = this.config.circuitBreakerThreshold || 10;
      const oneHourAgo = new Date(Date.now() - 3600000);
      const recentEntries = await this.positionRepo.countEntriesSince(this.userId, oneHourAgo);
      if (recentEntries >= CIRCUIT_BREAKER_MAX_PER_HOUR) {
        logWarn(
          `[EntryWorker] 🚨 Circuit Breaker: ${recentEntries} entries in last hour (limit: ${CIRCUIT_BREAKER_MAX_PER_HOUR}) — pausing new entries`,
        );
        return;
      }

      // UnifiedCircuitBreaker: global block check
      if (this.circuitBreaker.isGlobalBlocked()) {
        const remaining = this.circuitBreaker.getGlobalBlockRemaining();
        logWarn(`[EntryWorker] 🌐 Circuit breaker: GLOBAL BLOCK — ${Math.round(remaining / 60)}min remaining, skipping entire cycle`);
        return;
      }

      // Step 2: Process each prediction
      for (const prediction of predictions) {
        if (TRADEFI_SYMBOLS.has(prediction.symbol.toUpperCase())) {
          logWarn(`[EntryWorker] ${prediction.symbol}: SKIPPED — TradFi-Perps symbol requires manual agreement on Binance`);
          continue;
        }
        await this.processPrediction(prediction, dynamicThreshold);
      }

      logInfo('[EntryWorker] Cycle completed');
    } finally {
      const durationMs = Date.now() - cycleStart;
      logPerformance('entryWorker.cycle', durationMs);
      // Clear accumulated state to prevent memory leak
      this.lastThresholdResult = undefined;
      this._cycleRegime = undefined;  // Clear cached regime

      // FIX P13 (2026-04-04): Force GC after each cycle to free memory
      if (global.gc) {
        global.gc();
        logInfo('[EntryWorker] 🧹 GC after cycle');
      }
    }
  }

  /** Calculate dynamic threshold using ThresholdAgent (rule-based fallback) */
  private async calculateDynamicThreshold(): Promise<number> {
    // Fetch market data for threshold calculation
    // Use BTCUSDT as market sentiment proxy
    try {
      const btcCandles = await this.fetchCandles('BTCUSDT', '4h', 50);
      const marketContext = buildMarketContext('BTCUSDT', btcCandles);

      // Fetch Fear & Greed for additional market sentiment
      let fearGreed = 30; // default: conservative (fear)
      let fgSource = 'default(30)';
      try {
        const altResponse = await fetch('https://api.alternative.me/fng/?limit=1', {
          signal: AbortSignal.timeout(8000),
        });
        if (altResponse.ok) {
          const json = await altResponse.json() as { data: Array<{ value: string }> };
          if (json.data && json.data.length > 0) {
            fearGreed = parseInt(json.data[0].value, 10);
            fgSource = 'alternative.me';
          }
        }
      } catch {
        logWarn(`[EntryWorker] Fear & Greed fetch failed, using default=30 (${fgSource})`);
      }

      // Use rule-based calculation (ThresholdAgent not available)
      if (!this.thresholdAgent) {
        // Import inline to avoid circular dependency
        const { ThresholdAgent } = require('../agents/thresholdAgent') as typeof import('../agents/thresholdAgent');
        const agent = new ThresholdAgent(null as any, []);
        const result = agent.calculateQuick(marketContext);
        this.lastThresholdResult = result;

        // ═══════════════════════════════════════════════════════════════════════════
        // MARKET REGIME ADJUSTMENT — Increase threshold in bad markets
        // ═══════════════════════════════════════════════════════════════════════════
        let adjustedThreshold = result.threshold;
        // Note: marketContext.trend không tồn tại, dùng fearGreed làm proxy
        const isExtremeFear = fearGreed < 25;

        if (isExtremeFear) {
          // FIX 2026-04-16: Sideways strategy — vào sớm thoát sớm, không tăng quá cao
          // Previous: +25 (threshold 70-90) — quá strict, không entry được
          // New: +10 (threshold ~55-65) — vẫn cautious nhưng cho phép entry
          adjustedThreshold = Math.min(75, result.threshold + 10);
          logInfo(`[EntryWorker] 🚨 Extreme Fear (${fearGreed}) → threshold ${result.threshold} → ${adjustedThreshold}`);
        }

        logInfo(`[EntryWorker] Dynamic threshold: ${adjustedThreshold} (${result.marketRegime}) - ${result.reasoning}`);
        return adjustedThreshold;
      }

      const result = await this.thresholdAgent.calculateThreshold(marketContext, btcCandles);
      this.lastThresholdResult = result;

      // Apply market regime adjustment to AI-calculated threshold
      let adjustedThreshold = result.threshold;
      const isExtremeFear = fearGreed < 25;
      if (isExtremeFear) {
        adjustedThreshold = Math.min(85, result.threshold + 15);
        logInfo(`[EntryWorker] ⚠️ Extreme Fear (${fearGreed}) → threshold ${result.threshold} → ${adjustedThreshold}`);
      }

      logInfo(`[EntryWorker] Dynamic threshold: ${adjustedThreshold} (${result.marketRegime}) - ${result.reasoning}`);
      return adjustedThreshold;
    } catch (err) {
      logWarn('[EntryWorker] Failed to calculate dynamic threshold, using default 65', err);
      return 65;
    }
  }

  /** Fetch pending predictions from DB */
  private async getPendingPredictions(): Promise<PendingPredictionRow[]> {
    try {
      const rows = await this.predictionRepo.getPendingPredictions(this.userId);
      return rows
        .filter(r => r.status?.toUpperCase() === 'PENDING')
        .map(r => this.adaptPredictionRow(r));
    } catch (err) {
      logWarn('[EntryWorker] Failed to fetch pending predictions', err);
      return [];
    }
  }

  /** Adapt V3 prediction (camelCase) → EntryWorker format (snake_case) */
  private adaptPredictionRow(v3: any): PendingPredictionRow {
    return {
      id: v3.id,
      symbol: v3.symbol,
      status: v3.status as PendingPredictionRow['status'],
      direction: v3.direction as 'LONG' | 'SHORT',
      target_price: Number(v3.targetPrice) ?? null,
      invalidation_level: Number(v3.invalidationLevel) ?? null,
      confidence: (() => {
        const raw = v3.confidence;
        // Categorical string passthrough
        if (typeof raw === 'string' && ['HIGH', 'MEDIUM', 'LOW'].includes(raw)) return raw as 'HIGH' | 'MEDIUM' | 'LOW';
        // Numeric → categorical mapping (0.7+ = HIGH, 0.4-0.7 = MEDIUM, <0.4 = LOW)
        const num = typeof raw === 'number' ? raw : typeof raw === 'string' ? parseFloat(raw) : NaN;
        if (!Number.isNaN(num)) {
          if (num >= 0.7) return 'HIGH';
          if (num >= 0.4) return 'MEDIUM';
          return 'LOW';
        }
        return undefined;
      })(),
      numeric_confidence: (() => {
        const raw = v3.confidence;
        if (typeof raw === 'number' && !Number.isNaN(raw)) return raw;
        if (typeof raw === 'string') {
          const parsed = parseFloat(raw);
          if (!Number.isNaN(parsed) && parsed > 0 && parsed < 1) return parsed;
        }
        return typeof raw === 'string' && ['HIGH', 'MEDIUM', 'LOW'].includes(raw)
          ? confidenceToBaseEdge(raw as 'HIGH' | 'MEDIUM' | 'LOW')
          : null;
      })(),
      base_edge: null,
      edge_retention: Number(v3.edgeRetention) ?? null,
      timeframe: null,
      timeframe_candles: null,
      created_at: v3.createdAt,
      expires_at: v3.expiresAt ?? null,
      version: 1,
      ai_agent_id: null,
      reasoning: v3.reasoning ?? null,
      thesis_ttl: v3.thesisTtlMinutes ? String(v3.thesisTtlMinutes) : null,
      entry_zone_high: Number(v3.entryZoneHigh) ?? null,
      entry_zone_low: Number(v3.entryZoneLow) ?? null,
      mfr_score: null,
      gate_score: v3.gateScore != null ? Number(v3.gateScore) : null,
    };
  }

  /** Process single prediction */
  private async processPrediction(
    prediction: PendingPredictionRow,
    dynamicThreshold: number,
  ): Promise<void> {
    const now = new Date();

    // Step 1: Check expiry
    if (prediction.expires_at) {
      const expiresAt = new Date(prediction.expires_at);
      if (now > expiresAt) {
        logInfo(`[EntryWorker] Prediction ${prediction.id} expired — cancelling`);
        await this.cancelPrediction(prediction.id, 'expired', prediction.version);
        return;
      }
    }

    // Fix 4: Daily Circuit Breaker — pause trading when daily loss > 3%
    const breaker = await checkDailyCircuitBreaker();
    if (breaker.state !== 'OK') {
      logInfo(`[EntryWorker] ${prediction.symbol}: Circuit breaker ${breaker.state} — ${breaker.reason} (loss ${breaker.dailyLossPct.toFixed(2)}%)`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', `circuit_breaker_${breaker.state.toLowerCase()}`);
      return;
    }

    // API Latency Circuit Breaker — pause entries when SL placement keeps failing (NAKED positions detected)
    const apiBreaker = await checkAPILatencyCircuitBreaker();
    if (apiBreaker.state === 'TRIGGERED') {
      logWarn(`[EntryWorker] ${prediction.symbol}: API latency circuit breaker TRIGGERED — ${apiBreaker.reason}. Pausing all entries.`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'api_latency_circuit_breaker');
      return;
    }

    // Step 2: Check exit cooldown — skip if symbol recently exited
    if (isOnExitCooldown(prediction.symbol)) {
      const remaining = getCooldownRemainingSeconds(prediction.symbol);
      logInfo(`[EntryWorker] ${prediction.symbol} on exit cooldown (${remaining}s remaining) — skipping`);
      // FIX: Record in cooldown registry so scanner picks up the progressive cooldown
      this.cooldownRegistry?.recordCancel(prediction.symbol, prediction.id);
      return;
    }

    // Step 2a: Check consecutive loss cooldown — skip if symbol has multiple recent losses
    const consecutiveLossCheck = await isSymbolOnCooldown(prediction.symbol);
    if (consecutiveLossCheck.blocked) {
      logInfo(`[EntryWorker] ${prediction.symbol} on consecutive loss cooldown (${consecutiveLossCheck.lossCount} losses, ${consecutiveLossCheck.cooldownMin}min) — ${consecutiveLossCheck.reason}`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'consecutive_loss_cooldown');
      return;
    }

    // Phase 3 P0: Check symbol blacklist — defense-in-depth, skip entry for blacklisted symbols
    const scoreConfig = getScoreConfig() as any;
    const blacklist: string[] = scoreConfig.symbolFilter?.blacklist ?? [];
    if (await isBlacklisted(prediction.symbol, blacklist)) {
      logInfo(`[EntryWorker] ${prediction.symbol}: BLACKLISTED — skipping entry (defense-in-depth check)`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'blacklisted_symbol');
      return;
    }

    // Phase 3 P1: Check recovery cooldown — skip if symbol had RECOVERY_EMERGENCY_PNL recently
    const isRecoveryBanned = await this.cooldownRegistry?.isRecoveryBanned(prediction.symbol);
    if (isRecoveryBanned) {
      logInfo(`[EntryWorker] ${prediction.symbol}: RECOVERY_BANNED — skipping entry (recent RECOVERY_EMERGENCY_PNL exit)`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'recovery_banned');
      return;
    }

    // ADAPTIVE: Check if symbol is FREEZE based on historical performance
    // Unlike static blacklist, this is dynamic — based on actual trade results
    await this.updateRiskMap();  // Ensure risk map is fresh
    const riskMultiplier = this.getRiskMultiplier(prediction.symbol);
    const riskTier = this._riskMap.get(prediction.symbol.toUpperCase())?.tier.name ?? 'UNKNOWN';
    if (riskMultiplier === 0) {
      logInfo(`[EntryWorker] ${prediction.symbol}: FREEZE (tier=${riskTier}) — historical performance too poor, skipping entry`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'symbol_freeze');
      return;
    }
    if (riskMultiplier < 1.0) {
      logInfo(`[EntryWorker] ${prediction.symbol}: risk tier=${riskTier} multiplier=${riskMultiplier}x — position size reduced`);
    }

    // Step 2b: EntryInProgressLock — set+check atomically to prevent double-entry
    // ROOT CAUSE (2026-07-21): Lock was only CHECKED here but SET in triggerEntry() 700+ lines later.
    // Race condition: 2 cycles check lock → both pass (no one set yet) → both enter → DOUBLE POSITION.
    // FIX: Set lock IMMEDIATELY after check passes. 3-min auto-expiry prevents stale locks.
    const existingLock = EntryInProgressLock.isLocked(prediction.symbol, prediction.direction as 'LONG' | 'SHORT');
    if (existingLock) {
      logWarn(
        `[EntryWorker] 🚫 ${prediction.symbol} ${prediction.direction}: Entry already in progress (lock from prediction ${existingLock.predictionId}, ${((Date.now() - existingLock.startedAt) / 1000).toFixed(0)}s ago) — cancelling duplicate prediction ${prediction.id}`,
      );
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'duplicate_entry_blocked');
      return;
    }
    // SET lock now — prevents concurrent cycles from processing same symbol+side
    EntryInProgressLock.set(prediction.symbol, prediction.direction as 'LONG' | 'SHORT', prediction.id);

    // Step 3: Check prediction validity (invalidation level)
    const currentPrice = await this.getCurrentPrice(prediction.symbol);
    if (!currentPrice) {
      logWarn(`[EntryWorker] Cannot fetch price for ${prediction.symbol} — skipping`);
      return;
    }

    // FIX 2026-04-03: Price drift check — cancel if price moved >10% from creation
    // Profit first: stale predictions = no entry
    // FIX 2026-04-04 04:23: Parse created_at as UTC (SQLite datetime('now') returns UTC without 'Z')
    // FIX 2026-04-16: Use thesis_ttl expiry instead of hardcoded 30-min age check
    if (prediction.created_at) {
      // SQLite returns UTC like "2026-04-03 21:20:52" — append 'Z' to parse as UTC
      const createdAt = new Date(prediction.created_at + 'Z');
      const now = new Date();
      const ageMs = now.getTime() - createdAt.getTime();
      const ageMinutes = ageMs / (1000 * 60);

      // Use thesis_ttl if available, fallback to 30-min for old predictions without TTL
      if (prediction.thesis_ttl) {
        let ttlMs = parseTtlToMs(prediction.thesis_ttl);

        // P1 FIX 2026-04-28: SIDEWAYS/LOW_VOL regime cần nhiều thời gian hơn cho giá chạm entry zone
        // regime cached per cycle thay vì gọi per-predictor
        const regime = this._cycleRegime;
        if ((regime?.type === 'SIDEWAYS' || regime?.type === 'LOW_VOLATILITY') && ttlMs < 120 * 60 * 1000) {
          logInfo(`[EntryWorker] Regime=${regime.type}, extending TTL to 120min for ${prediction.symbol}`);
          ttlMs = 120 * 60 * 1000;
        }

        if (ageMs > ttlMs) {
          const ttlH = (ttlMs / 3600000).toFixed(1);
          logInfo(`[EntryWorker] Prediction ${prediction.id} TTL expired (${ageMinutes.toFixed(0)}min > ${ttlH}h) — cancelling`);
          await this.cancelPrediction(prediction.id, 'expired', prediction.version);
          return;
        }
      } else {
        // Legacy predictions without thesis_ttl — use hardcoded 30 min
        if (ageMinutes > 30) {
          logInfo(`[EntryWorker] Prediction ${prediction.id} too old (${ageMinutes.toFixed(0)} min > 30 min) — cancelling`);
          await this.cancelPrediction(prediction.id, 'expired', prediction.version);
          return;
        }
      }
    }

    // Log current price vs invalidation for debugging
    if (prediction.invalidation_level) {
      logInfo(
        `[EntryWorker] Price check for ${prediction.symbol}: current=${currentPrice}, invalidation=${prediction.invalidation_level} (direction: ${prediction.direction})`
      );

      // FIX 2026-04-13: Staleness check — cancel if price already drifted PAST invalidation
      // by a significant margin (>5% beyond). This catches predictions that were invalidated
      // between Scanner creation and EntryWorker processing (e.g., coin pumps 20% in 5 min).
      const driftPastInvalidation = prediction.direction === 'SHORT'
        ? (currentPrice - prediction.invalidation_level) / prediction.invalidation_level
        : (prediction.invalidation_level - currentPrice) / prediction.invalidation_level;

      if (driftPastInvalidation > 1.0) {
        // FIX 2026-04-13: Extreme drift (>100%) — invalidation is clearly wrong (e.g., 币安人生USDT)
        // Instead of cancelling, repair the invalidation level to entry ± 10%
        const repairedInvalidation = prediction.direction === 'LONG'
          ? currentPrice * 0.90  // 10% below current for LONG
          : currentPrice * 1.10; // 10% above current for SHORT
        logWarn(
          `[EntryWorker] 🔧 Prediction ${prediction.id} EXTREME DRIFT ${(driftPastInvalidation * 100).toFixed(0)}% — repairing invalidation: ${prediction.invalidation_level} → ${repairedInvalidation.toFixed(6)}. ` +
          `(current: ${currentPrice}, direction: ${prediction.direction})`
        );
        await this.predictionRepo.updateInvalidation(prediction.id, String(repairedInvalidation));
        prediction.invalidation_level = repairedInvalidation;
      } else if (driftPastInvalidation > 0.05) {
        // Moderate drift (5-100%) — genuinely stale, cancel
        logInfo(
          `[EntryWorker] Prediction ${prediction.id} STALE — price drifted ${(driftPastInvalidation * 100).toFixed(1)}% past invalidation. ` +
          `Thesis broken, cancelling. (current: ${currentPrice}, inv: ${prediction.invalidation_level})`
        );
        await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'invalidated');
        return;
      }
    }

    if (this.isPredictionInvalid(prediction, currentPrice)) {
      logInfo(`[EntryWorker] Prediction ${prediction.id} invalidated — cancelling (current: ${currentPrice}, invalidation: ${prediction.invalidation_level})`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'invalidated');
      return;
    }

    // Step 3: Check if already has position for this symbol
    if (await this.hasOpenPosition(prediction.symbol)) {
      // Position exists but prediction is still PENDING — likely filled via PositionWorker reconciliation.
      // Update prediction status to FILLED to prevent stuck predictions.
      logInfo(`[EntryWorker] ${prediction.symbol}: Open position found — marking prediction FILLED (was stuck PENDING)`);
      try {
        await this.predictionRepo.updateStatus(prediction.id, 'FILLED');
      } catch {
        // Prediction may have been updated by another worker — safe to skip
        logInfo(`[EntryWorker] ${prediction.symbol}: Prediction already updated by another worker`);
      }
      return;
    }

    // ─── UnifiedCircuitBreaker: symbol-level & test trade checks ───────
    // Checked BEFORE edge evaluation to skip expensive computation on blocked symbols
    if (this.circuitBreaker.isSymbolBlocked(prediction.symbol)) {
      const reason = this.circuitBreaker.getSymbolBlockReason(prediction.symbol);
      const remaining = this.circuitBreaker.getSymbolBlockRemaining(prediction.symbol);
      logInfo(`[EntryWorker] 🔒 ${prediction.symbol}: Circuit breaker — ${reason}, ${Math.round(remaining / 60)}min remaining`);
      await this.cancelPrediction(prediction.id, 'circuit_breaker_symbol_blocked', prediction.version);
      return;
    }
    if (!this.circuitBreaker.allowTestTrade(prediction.symbol)) {
      logInfo(`[EntryWorker] 🔒 ${prediction.symbol}: Circuit breaker — test trade pending on different symbol`);
      await this.cancelPrediction(prediction.id, 'circuit_breaker_test_trade', prediction.version);
      return;
    }

    // ═══════════════════════════════════════════════════════════════════════════
    // PIPELINE ORCHESTRATOR — Run 6 stages: MarketData → Learning → EntryZone →
    //                                CodeFilter → RiskFilter → Thesis
    // ═══════════════════════════════════════════════════════════════════════════
    const entryScore = await this.calculateEntryScore(prediction, currentPrice);
    const safety = this.getSafetyConfig();
    const balance = await this.getBalance();
    let positionSizePct = await this.calculatePositionSize(
      prediction,
      safety.maxPositionPct,
      undefined, // edgeRetention sẽ được tính trong orchestrator
    );

    const openPositions = (await this.positionRepo.findOpenByUserId(this.userId))?.length ?? 0;
    const dailyPnl = await this.getDailyPnl();
    const atrPct = await this.getAtrPercent(prediction.symbol);

    const orchestratorResult = await this.orchestrator.processPrediction(
      {
        symbol: prediction.symbol,
        direction: prediction.direction as 'LONG' | 'SHORT',
        gate_score: prediction.gate_score,
        entry_zone_high: prediction.entry_zone_high,
        entry_zone_low: prediction.entry_zone_low,
        invalidation_level: prediction.invalidation_level,
        base_edge: prediction.base_edge,
        numeric_confidence: prediction.numeric_confidence,
        confidence: prediction.confidence,
        thesis_ttl: prediction.thesis_ttl,
        created_at: prediction.created_at,
        mfr_score: prediction.mfr_score,
        timeframe: prediction.timeframe,
      },
      currentPrice,
      entryScore,
      {
        volume24hUsd: undefined,
        atrPercent: atrPct,
        positionSizePct,
        dailyPnl,
        openPositions,
        cycleRegime: this._cycleRegime,
      },
    );

    if (!orchestratorResult.shouldEnter) {
      logInfo(`[EntryWorker] ❌ ${prediction.symbol}: Pipeline rejected — ${orchestratorResult.reason}`);
      await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'pipeline_rejected');
      return;
    }

    logInfo(`[EntryWorker] ✅ ${prediction.symbol}: Pipeline PASSED — ${orchestratorResult.reason}`);

    // Trigger entry
    await this.triggerEntry(prediction, entryScore, undefined as any, Date.now());
  }

  /** Check if prediction is invalid (hit invalidation level) */
  private isPredictionInvalid(prediction: PendingPredictionRow, currentPrice: number): boolean {
    if (!prediction.invalidation_level) {
      return false; // No invalidation level set
    }

    // FIX 2026-04-27: Tăng noise buffer 2% → 5% để tránh false cancel do price noise trong sideways market
    // BTC SHORT example: AI đặt invalidation=72500 (giá lúc tạo=72000), 3 phút sau giá=73022
    // Với buffer 5%: 72500 * 1.05 = 76125 → 73022 < 76125 → KHÔNG invalid
    const noiseBuffer = computeNoiseBuffer(2.0); // 5% default → ATR-based (no ATR available here)

    if (prediction.direction === 'LONG') {
      return currentPrice < (prediction.invalidation_level * (1 - noiseBuffer));
    } else {
      return currentPrice > (prediction.invalidation_level * (1 + noiseBuffer));
    }
  }

  /** Reconcile stuck PENDING predictions with open positions.
   *  If a prediction is PENDING but there's already an open position for the same symbol,
   *  the prediction was likely filled via PositionWorker reconciliation — mark it FILLED.
   *  Also cancels truly orphaned predictions (>30 min with no activity).
   */
  private async reconcileStuckPredictions(): Promise<void> {
    const openPositions = await this.positionRepo.findOpenByUserId(this.userId);

    const pendingPredictions = await this.getPendingPredictions();
    if (pendingPredictions.length === 0) return;

    for (const prediction of pendingPredictions) {
      // Case 1: PENDING prediction with open position for same symbol → mark FILLED
      const hasOpenPosition = openPositions.some(p =>
        normalizeSymbolHelper(p.symbol) === normalizeSymbolHelper(prediction.symbol)
      );

      if (hasOpenPosition) {
        logInfo(`[EntryWorker] 🔧 Reconcile: ${prediction.symbol} — open position found, marking PENDING prediction FILLED`);
        try {
          await this.predictionRepo.updateStatus(prediction.id, 'FILLED');
        } catch {
          logInfo(`[EntryWorker] Reconcile: ${prediction.symbol} — prediction already updated`);
        }
        continue;
      }

      // Case 2: Truly orphaned — PENDING > 30 min with no position → cancel
      const age = Date.now() - new Date(prediction.created_at + 'Z').getTime();
      if (age > 30 * 60 * 1000) {
        logInfo(`[EntryWorker] 🗑️ Reconcile: ${prediction.symbol} — orphaned prediction (${Math.round(age / 60000)}m old), cancelling`);
        try {
          await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'orphaned');
        } catch {
          logInfo(`[EntryWorker] Reconcile: ${prediction.symbol} — prediction already updated`);
        }
      }
    }
  }

  /** Check if symbol has open position — checks V3 positions table + Binance */
  private async hasOpenPosition(symbol: string): Promise<boolean> {
    // 1. Check V3 positions table
    const dbPositions = await this.positionRepo.findOpenByUserId(this.userId);
    if (dbPositions.some(p => p.symbol === symbol)) {
      return true;
    }

    // 2. Check Binance for real open positions
    try {
      const exchangePositions = await this.adapter.fetchOpenPositions();
      const normalizedSymbol = normalizeSymbolHelper(symbol);
      const binanceHasPosition = exchangePositions.some(p => {
        const posSymbol = normalizeSymbolHelper(p.symbol);
        return posSymbol === normalizedSymbol;
      });
      return binanceHasPosition;
    } catch (err) {
      logWarn(`[EntryWorker] Failed to fetch exchange positions for ${symbol}, relying on DB only`);
      return false;
    }
  }

  /** Fetch current price from exchange — uses cache if available */
  private async getCurrentPrice(symbol: string): Promise<number | null> {
    try {
      let ticker: any;
      if (this.marketDataStore) {
        ticker = await this.marketDataStore.get('ticker', symbol, { ttlMs: 1_000 });
      } else {
        ticker = await this.adapter.fetchTicker(symbol);
      }
      return ticker.lastPrice ?? null;
    } catch (err) {
      logWarn(`[EntryWorker] Failed to fetch price for ${symbol}`, err);
      return null;
    }
  }

  /** Calculate entry score — delegate to v2EntryLogic module */
  private async calculateEntryScore(
    prediction: PendingPredictionRow,
    currentPrice: number,
  ): Promise<EntryScoreResult> {
    try {
      // Fetch candles for technical analysis
      const candles = await this.fetchCandles(prediction.symbol, prediction.timeframe || '1h');
      logInfo(`[EntryWorker] Fetched ${candles.length} candles for ${prediction.symbol} (${prediction.timeframe})`);
      if (candles.length < 50) {
        logWarn(`[EntryWorker] Not enough candles for ${prediction.symbol} — got ${candles.length}, need 50`);
        return {
          totalScore: 0,
          hasSupportResistance: false,
          hasRsiSignal: false,
          hasPattern: false,
          hasVolume: false,
          srScore: 0,
          rsiScore: 0,
          patternScore: 0,
          volumeScore: 0,
          emaBounceScore: 0,
          breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
        };
      }

      // Use v2EntryLogic module — truyền regime + direction probability
      const marketCtx = await this.getMarketTrendContext();
      const scoreResult = computeEntryScore(candles, prediction.direction, currentPrice, {
        btcTrend: marketCtx.btcTrend,
        fearGreed: marketCtx.fearGreed,
        regime: marketCtx.regime?.type,
        directionProb: marketCtx.directionProb, // P(bullish), P(bearish) from MarketDirectionDetector
      });
      logInfo(`[EntryWorker] Score for ${prediction.symbol}: ${scoreResult.totalScore} (SR=${scoreResult.srScore}, RSI=${scoreResult.rsiScore}, Pattern=${scoreResult.patternScore}, Vol=${scoreResult.volumeScore})`);
      return scoreResult;
    } catch (err) {
      logError(`[EntryWorker] Failed to calculate entry score for ${prediction.symbol}`, err);
      return {
        totalScore: 0,
        hasSupportResistance: false,
        hasRsiSignal: false,
        hasPattern: false,
        hasVolume: false,
        srScore: 0,
        rsiScore: 0,
        patternScore: 0,
        volumeScore: 0,
        emaBounceScore: 0,
        breakdown: { atSR: false, rsiOversold: false, patternName: 'none', volumeRatio: 0 },
      };
    }
  }

  /** Check if should trigger entry based on score with dynamic threshold */

  /**
   * P0-1: Atomic position save with retry logic
   * Prevents orphan positions by retrying DB operations, emergency close if all fail
   */
  private async atomicPositionSave(
    positionId: string,
    prediction: PendingPredictionRow,
    fillPrice: number,
    leverage: number,
    stopLoss: number,
    takeProfit: number,
    amount: number,
    thesisJson: string | null,
    gateScore: number | null,
    finalEdge: EdgeResult,
  ): Promise<void> {
    const MAX_RETRIES = 5;
    const RETRY_DELAY_MS = 2000;

    for (let attempt = 1; attempt <= MAX_RETRIES; attempt++) {
      try {
        // Insert position to DB
        await this.positionRepo.create({
          id: positionId,
          userId: this.userId,
          exchange: 'binance',
          predictionId: prediction.id,
          symbol: prediction.symbol,
          side: prediction.direction,
          size: String(amount),
          entryPrice: String(fillPrice),
          leverage: String(leverage),
          stopLoss: String(stopLoss),
          takeProfit: String(takeProfit),
          thesisJson,
          gateScoreAtEntry: gateScore != null ? gateScore : undefined,
        });

        logInfo(`[EntryWorker] 💾 Position saved to DB (attempt ${attempt}): ${prediction.symbol} ${prediction.direction} @ ${fillPrice}`);

        // Initialize PnL tracking
        await PnLTracker.initPnLTracking(prediction.id, prediction.symbol, 0);

        // Log trade to DB
        const tradeId = `trade-${prediction.symbol.replace(/[^a-zA-Z0-9]/g, '')}-${Date.now()}`;
        await this.tradeRepo.create({
          id: tradeId,
          userId: this.userId,
          exchange: 'binance',
          positionId: positionId,
          predictionId: prediction.id,
          symbol: prediction.symbol,
          side: prediction.direction,
          entryPrice: String(fillPrice),
          exitPrice: String(fillPrice),
          slPrice: String(stopLoss),
          size: String(amount),
          closedSize: '0',
          leverage: String(leverage),
          pnlUsdt: '0',
          pnlPct: '0',
          rawPnlPct: '0',
          netPnlUsdt: '0',
          exitReason: 'OPEN',
          durationMinutes: 0,
          peakPnlPct: '0',
          maxDrawdownPct: '0',
          closedAt: new Date().toISOString(),
          expectedEntryPrice: String(prediction.target_price ?? fillPrice),
          finalSlPrice: String(stopLoss),
          takeProfit: String(takeProfit),
          entryFeeUsdt: '0',
          exitFeeUsdt: '0',
          totalFundingUsdt: '0',
          totalFeesUsdt: '0',
          isPartial: false,
          scaleOutCount: 0,
          gateScoreAtEntry: gateScore != null ? String(gateScore) : undefined,
          marketDirectionAtEntry: finalEdge.factors?.map(f => f.name).join(',') ?? '',
        });

        logInfo(`[EntryWorker] ✅ Atomic save succeeded on attempt ${attempt}`);
        return;
      } catch (err) {
        logError(`[EntryWorker] ❌ Atomic save attempt ${attempt}/${MAX_RETRIES} failed: ${err instanceof Error ? err.message : String(err)}`);
        if (attempt < MAX_RETRIES) {
          await sleep(RETRY_DELAY_MS);
        }
      }
    }

    // All retries failed — EMERGENCY CLOSE on exchange
    logError(`[EntryWorker] 🚨 CRITICAL: All ${MAX_RETRIES} DB save attempts failed — EMERGENCY CLOSE on exchange to prevent orphan position`);
    try {
      const closeSide = prediction.direction === 'LONG' ? 'SELL' : 'BUY';
      await this.adapter.createOrder({
        symbol: prediction.symbol,
        side: closeSide,
        type: 'MARKET',
        quantity: amount,
        reduceOnly: true,
      });
      logInfo(`[EntryWorker] ✅ Emergency close succeeded for ${prediction.symbol}`);
    } catch (closeErr) {
      logError(`[EntryWorker] 🚨 EMERGENCY CLOSE FAILED for ${prediction.symbol}: ${closeErr instanceof Error ? closeErr.message : String(closeErr)} — ORPHAN POSITION REQUIRES MANUAL INTERVENTION`);
    }
  }

  private async triggerEntry(
    prediction: PendingPredictionRow,
    scoreResult: EntryScoreResult,
    edgeResult: EdgeResult,
    entryCycleId?: number,
  ): Promise<void> {
    const auditCollector = auditService.getCollector();
    const cycleId = entryCycleId ?? Date.now();
    let finalEdge = edgeResult;
    try {
      // ═══════════════════════════════════════════════════════════════════════════
      // 1 ENTRY/SYMBOL LIMIT — Check in DB AND Binance exchange to avoid duplicates
      // ═══════════════════════════════════════════════════════════════════════════
      const existingPositions = await this.positionRepo.findOpenByUserId(this.userId);
      let hasExistingPosition = existingPositions.some(
        pos => normalizeSymbolHelper(pos.symbol) === normalizeSymbolHelper(prediction.symbol)
      );

      // Also check Binance directly — DB may be out of sync
      if (!hasExistingPosition) {
        try {
          const exchangePositions = await this.adapter.fetchOpenPositions();
          const normalizedSymbol = normalizeSymbolHelper(prediction.symbol);
          hasExistingPosition = exchangePositions.some(p => {
            const posSymbol = normalizeSymbolHelper(p.symbol);
            return posSymbol === normalizedSymbol;
          });
          if (hasExistingPosition) {
            logWarn(`[EntryWorker] Exchange has open position for ${prediction.symbol} — blocking duplicate entry`);
          }
        } catch (err) {
          logWarn(`[EntryWorker] Failed to check exchange positions for duplicate entry: ${err}`);
        }
      }

      if (hasExistingPosition) {
        logWarn(`[EntryWorker] 🚨 DOUBLE-ENTRY BLOCKED: ${prediction.symbol} already has position! Cancelling duplicate prediction ${prediction.id}`);
        await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'double_entry_blocked');
        return;
      }

      // Fetch current price for entry
      const currentPrice = await this.getCurrentPrice(prediction.symbol);
      if (!currentPrice) {
        logError(`[EntryWorker] Cannot fetch price for ${prediction.symbol} — aborting entry`);
        return;
      }

      // CHASING DETECTION: reject entry nếu current price > entry_zone_high (1% tolerance)
      // FIX 2026-05-06: Tránh entry tại đỉnh pump — price đã vượt qua zone = không còn entry point tốt
      if (prediction.entry_zone_high && currentPrice > prediction.entry_zone_high * 1.01) {
        logWarn(
          `[EntryWorker] 🚫 ${prediction.symbol}: CHASING DETECTED — price ${currentPrice} > zone high ${prediction.entry_zone_high} (1% tolerance). Cancelling to avoid buying the top.`,
        );
        await this.cancelPrediction(prediction.id, 'chasing_detected', prediction.version);
        return;
      }

      // Build decision from prediction
      // FIX: Use numeric confidence for leverage calculation (DB stores numeric 0.50-0.90, not categorical)
      const numericConf = prediction.confidence ? parseFloat(prediction.confidence) : NaN;
      let baseLeverage = !isNaN(numericConf)
        ? computeLeverageFromConfidence(numericConf)
        : 2; // default fallback

      // Fetch balance early for dynamic leverage min-notional floor
      const balance = await this.getBalance();
      const balanceUsd = typeof balance === 'number' ? balance : 1000; // getBalance returns number
      const edgeSizeRatio = edgeResult?.sizeRatio ?? 1.0;
      const gateScoreAtEntry = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;

      // Apply dynamic leverage adjustment (volatility, BTC trend, position crowding)
      // Includes min-notional floor to avoid Binance $5 minimum rejection
      const leverage = await this.calculateDynamicLeverage(baseLeverage, prediction.symbol, currentPrice, balanceUsd, edgeSizeRatio, gateScoreAtEntry);

      // Fetch ATR for SL distance cap calculation
      const atrPct = await this.getAtrPercent(prediction.symbol);

      const stopLoss = computeStopLoss({
        direction: prediction.direction as 'LONG' | 'SHORT',
        currentPrice,
        invalidationLevel: prediction.invalidation_level ?? null,
        gateScore: prediction.gate_score != null ? Number(prediction.gate_score) : null,
        atrPercent: atrPct,
      });
      const takeProfit = prediction.target_price ?? computeTakeProfit(prediction.direction as 'LONG' | 'SHORT', currentPrice, prediction.target_price ?? null);

      // ═══════════════════════════════════════════════════════════════════════════
      // SL VALIDATION GATE — Block entry khi SL không hợp lệ
      // Prevents catastrophic losses from missing/invalid stop loss.
      // 11 historical trades had sl_price=0 → avg loss -23.5% per trade.
      // ═══════════════════════════════════════════════════════════════════════════

      // Gate 1: SL must be a valid, positive, finite number
      if (!stopLoss || stopLoss <= 0 || isNaN(stopLoss) || !isFinite(stopLoss)) {
        logWarn(
          `[EntryWorker] ❌ ${prediction.symbol}: REJECTED — invalid SL price (${stopLoss}). ` +
          `Cannot enter without valid stop loss.`,
        );
        await this.cancelPrediction(prediction.id, 'invalid_sl', prediction.version);
        return;
      }

      // Gate 2: SL distance sanity checks
      const slDistancePctRaw = Math.abs(currentPrice - stopLoss) / currentPrice;
      const MAX_SL_DISTANCE_PCT = 0.15;  // 15% absolute max
      const MIN_SL_DISTANCE_PCT = 0.005; // 0.5% absolute min (avoid noise stop)

      if (slDistancePctRaw > MAX_SL_DISTANCE_PCT) {
        logWarn(
          `[EntryWorker] ❌ ${prediction.symbol}: REJECTED — SL distance ${(slDistancePctRaw * 100).toFixed(2)}% > ${MAX_SL_DISTANCE_PCT * 100}% max. ` +
          `SL=${stopLoss.toFixed(6)}, entry=${currentPrice.toFixed(6)}. Too far — excessive risk.`,
        );
        await this.cancelPrediction(prediction.id, 'sl_too_far', prediction.version);
        return;
      }

      if (slDistancePctRaw < MIN_SL_DISTANCE_PCT) {
        logWarn(
          `[EntryWorker] ❌ ${prediction.symbol}: REJECTED — SL distance ${(slDistancePctRaw * 100).toFixed(2)}% < ${MIN_SL_DISTANCE_PCT * 100}% min. ` +
          `SL=${stopLoss.toFixed(6)}, entry=${currentPrice.toFixed(6)}. Too tight — noise stop risk.`,
        );
        await this.cancelPrediction(prediction.id, 'sl_too_tight', prediction.version);
        return;
      }

      // ═══════════════════════════════════════════════════════════════════════════
      // LEVERAGE-BASED SL DISTANCE SAFETY GATE
      // Không cắt giảm leverage — chỉ REJECT nếu SL × leverage quá rủi ro.
      // Max loss threshold from config (default 50%).
      // ═══════════════════════════════════════════════════════════════════════════
      const slDistancePct = slDistancePctRaw * 100;
      const potentialLossPct = slDistancePct * leverage;

      const maxLossPct = this.getSafetyConfig().maxLossPct ?? 50.0;
      if (potentialLossPct > maxLossPct) {
        logWarn(
          `[EntryWorker] ❌ ${prediction.symbol}: REJECTED — SL distance ${slDistancePct.toFixed(2)}% × ${leverage}x = ${potentialLossPct.toFixed(2)}% > ${maxLossPct}% max loss`,
        );
        await this.cancelPrediction(prediction.id, 'invalidated', prediction.version);
        return;
      }

      // Log warning nếu loss tiềm năng > 30% (cảnh báo, không reject)
      if (potentialLossPct > 30.0) {
        logWarn(
          `[EntryWorker] ⚠️ ${prediction.symbol}: High risk — SL distance ${slDistancePct.toFixed(2)}% × ${leverage}x = ${potentialLossPct.toFixed(2)}% potential loss`,
        );
      }

      const decision = {
        symbol: prediction.symbol,
        action: prediction.direction === 'LONG' ? 'LONG' : 'SHORT',
        entry: currentPrice,
        leverage,
        stopLoss,
        takeProfit,
      };

      // Get safety config from my-settings.yaml (cross margin by default)
      const safety = this.getSafetyConfig();
      // Balance already fetched above for dynamic leverage calculation

      // ═══════════════════════════════════════════════════════════════════════════
      // PRE-FLIGHT EDGE CHECK — Real-time edge validation before order placement
      // Check: price delta from prediction, BTC sudden move, invalidation proximity
      // ═══════════════════════════════════════════════════════════════════════════
      const preFlightResult = await this.preFlightEdgeCheck(prediction, decision, edgeResult);
      if (preFlightResult.decision === 'cancel') {
        logInfo(
          `[EntryWorker] ❌ ${prediction.symbol}: Pre-flight edge CANCEL — computedEdge=${preFlightResult.computedEdge.toFixed(3)} — ${preFlightResult.factors.find(f => f.value === 0)?.reason ?? 'hard cancel'}`,
        );
        await this.logEdgeFlow(prediction.id, null, 'executor', preFlightResult);
        await this.cancelPrediction(prediction.id, 'invalidated', prediction.version);
        return;
      }
      if (preFlightResult.decision === 'size_reduced') {
        logInfo(
          `[EntryWorker] ⚠️ ${prediction.symbol}: Pre-flight edge reduced — retention=${preFlightResult.edgeRetention.toFixed(3)}`,
        );
        // Merge pre-flight edge into final edge
        finalEdge = {
          ...finalEdge,
          edgeRetention: finalEdge.edgeRetention * preFlightResult.edgeRetention,
          computedEdge: preFlightResult.computedEdge,
          factors: [...finalEdge.factors, ...preFlightResult.factors.filter(f => f.value < 1.0)],
          sizeRatio: Math.max(0, Math.min(1, preFlightResult.computedEdge)),
        };
      }

      // Apply edge-based size ratio BEFORE placing order so exchange size matches DB
      const sizeRatio = finalEdge.sizeRatio;
      if (sizeRatio < 1.0) {
        logInfo(
          `[EntryWorker] ⚠️ ${prediction.symbol}: Edge size ratio ${sizeRatio.toFixed(2)} will be applied to order`,
        );
      }

      // Double-check lock (safety net — already set in processPrediction, but verify)
      const existingLock = EntryInProgressLock.isLocked(prediction.symbol, prediction.direction as 'LONG' | 'SHORT');
      if (existingLock && existingLock.predictionId !== prediction.id) {
        logWarn(
          `[EntryWorker] 🚫 ${prediction.symbol} ${prediction.direction}: DOUBLE-ENTRY BLOCKED at trigger time — entry already in progress (prediction ${existingLock.predictionId}). Cancelling ${prediction.id}`,
        );
        await this.predictionRepo.updateStatus(prediction.id, 'CANCELLED', 'duplicate_entry_blocked');
        return;
      }
      // Lock already set in processPrediction — no need to set again

      // ═══════════════════════════════════════════════════════════════
      // ATOMIC GUARD: Mark prediction FILLED BEFORE placing order.
      // If another concurrent call already updated it, the update fails
      // and we skip — preventing double-entry at the DB level.
      // ═══════════════════════════════════════════════════════════════
      try {
        const updated = await this.predictionRepo.updateStatusIfPending(prediction.id, 'FILLED');
        if (!updated) {
          logWarn(`[EntryWorker] 🚫 ${prediction.symbol}: Prediction ${prediction.id} already FILLED by another process — skipping duplicate entry`);
          return;
        }
      } catch (err) {
        logWarn(`[EntryWorker] ⚠️ ${prediction.symbol}: Failed to update prediction status, proceeding with caution`, err);
      }

      // Execute order — pass predictionId so executor can link trade_record to prediction
      logInfo(`[EntryWorker] 📡 Calling placeMarketOrder for ${prediction.symbol} (action=${decision.action}, sizeRatio=${sizeRatio.toFixed(2)}, balance=${(balance as any)?.availableBalance ?? 'unknown'})`);
      const result = await this.executor.placeMarketOrder(decision, safety, balance, sizeRatio, { 
        predictionId: prediction.id,
        gateScore: scoreResult.totalScore, // Pass weighted entry score (0-100) to PositionSizer
      });
      logInfo(`[EntryWorker] 📡 placeMarketOrder result for ${prediction.symbol}: success=${result.success}, error=${result.error ?? 'none'}, simulated=${result.simulated ?? false}`);

      if (result.success) {
        // ==========================================
        // STEP 1: Verify position on exchange (non-blocking)
        // ExecutorV3 already confirmed order fill before placing SL/TP.
        // This check is informational — if position isn't visible yet
        // (cross margin timing), we still save to DB and let PositionWorker
        // reconcile from exchange data on next cycle.
        // ==========================================
        const VERIFY_RETRY_COUNT = 5; // Increased from 3 → 5 to handle Binance position visibility lag (TRUMPUSDT bug 2026-06-12)
        const VERIFY_RETRY_DELAY_MS = 3000; // 3s between retries (15s total instead of 6s)

        let posOnExchange = false;

        for (let attempt = 1; attempt <= VERIFY_RETRY_COUNT; attempt++) {
          try {
            const exchangePositions = await this.adapter.fetchOpenPositions();
            // Use normalizeSymbol() from symbolUtils — handles CCXT format ("ADA/USDT:USDT" → "ADAUSDT")
            // Old replace(/[^A-Z0-9]/g, '') broke on CCXT symbols: "ADA/USDT:USDT" → "ADAUSDTUSDT" (never matched)
            const normalizedSymbol = normalizeSymbol(prediction.symbol);
            posOnExchange = exchangePositions.some(ep => {
              const epNorm = normalizeSymbol(ep.symbol || '');
              return epNorm === normalizedSymbol && ep.side === prediction.direction;
            });

            if (posOnExchange) {
              logInfo(`[EntryWorker] 🔒 ${prediction.symbol}: Exchange position verified (attempt ${attempt})`);
              break;
            }

            if (attempt < VERIFY_RETRY_COUNT) {
              logWarn(
                `[EntryWorker] ⚠️ ${prediction.symbol}: Position not yet visible on exchange (attempt ${attempt}/${VERIFY_RETRY_COUNT}), retrying in ${VERIFY_RETRY_DELAY_MS / 1000}s...`,
              );
              await new Promise(resolve => setTimeout(resolve, VERIFY_RETRY_DELAY_MS));
            }
          } catch (verifyErr) {
            logWarn(`[EntryWorker] ⚠️ ${prediction.symbol}: Exchange verification failed (attempt ${attempt}) — ${verifyErr instanceof Error ? verifyErr.message : String(verifyErr)}`);
            if (attempt < VERIFY_RETRY_COUNT) {
              await new Promise(resolve => setTimeout(resolve, VERIFY_RETRY_DELAY_MS));
            }
          }
        }

        if (!posOnExchange) {
          logWarn(
            `[EntryWorker] ⚠️ ${prediction.symbol}: Position not visible on exchange after ${VERIFY_RETRY_COUNT} retries — executor confirmed fill, proceeding to save DB. PositionWorker will reconcile.`,
          );
        }

        // ==========================================
        // STEP 1b: Exchange verified — now save position to DB
        // ==========================================
        let positionSaved = false;
        let positionId: string | null = null;
        try {
          positionId = `${normalizeSymbol(prediction.symbol)}_${prediction.direction}_${Date.now()}`;

          // Build thesis for position record
          let thesisJson: string | null = null;
          try {
            const candles = await this.fetchCandles(prediction.symbol, prediction.timeframe || '1h', 50);
            const marketContext = await this.getMarketTrendContext();

            if (candles.length > 0) {
              const thesisResult = this.thesisBuilder.buildThesis(
                prediction,
                currentPrice,
                candles,
                {
                  btcTrend: marketContext.btcTrend,
                  fearGreed: marketContext.fearGreed,
                }
              );
              thesisJson = JSON.stringify(thesisResult.thesis);
              logInfo(
                `[EntryWorker] 📝 Thesis built for ${prediction.symbol}: ${thesisResult.reasoning}`,
              );

              // PHASE 1 MFR: Inject MFR data from prediction into thesis for learning
              if (thesisJson && (prediction as any).mfr_score != null) {
                try {
                  const thesis = JSON.parse(thesisJson);
                  thesis.mfr = {
                    score: (prediction as any).mfr_score,
                    label: (prediction as any).mfr_label,
                    adjustment: (prediction as any).mfr_adjustment,
                    evidence: (prediction as any).mfr_evidence_json
                      ? JSON.parse((prediction as any).mfr_evidence_json)
                      : null,
                  };
                  thesisJson = JSON.stringify(thesis);
                  logInfo(
                    `[EntryWorker] 📊 MFR data injected into thesis for ${prediction.symbol}: ` +
                    `${(prediction as any).mfr_label} (P=${(prediction as any).mfr_score.toFixed(3)})`,
                  );
                } catch {
                  // Non-critical — thesis already saved without MFR
                }
              }
            } else {
              logWarn(`[EntryWorker] No candles available to build thesis for ${prediction.symbol}`);
            }
          } catch (thesisErr) {
            logError(`[EntryWorker] Failed to build thesis for ${prediction.symbol}`, thesisErr);
            // Non-critical — proceed without thesis
          }

          // Use actual fill price from Binance order result (not market price at entry time)
          const fillPrice = (result.raw as any)?.price ?? (result.raw as any)?.average ?? currentPrice;
          if (fillPrice !== currentPrice) {
            logInfo(`[EntryWorker] 📊 Fill price ${fillPrice} differs from market price ${currentPrice} — using actual fill`);
          }

          await this.positionRepo.create({
            id: positionId,
            userId: this.userId,
            exchange: 'binance',
            predictionId: prediction.id,
            symbol: prediction.symbol,
            side: prediction.direction,
            size: String(result.amount),
            entryPrice: String(fillPrice),
            leverage: String(decision.leverage),
            stopLoss: decision.stopLoss ? String(decision.stopLoss) : undefined,
            takeProfit: decision.takeProfit ? String(decision.takeProfit) : undefined,
            thesisJson: thesisJson ?? undefined,
            gateScoreAtEntry: prediction.gate_score != null ? Number(prediction.gate_score) : undefined,
          });
          logInfo(
            `[EntryWorker] 💾 Position saved: ${positionId} ` +
            `(${prediction.direction} ${prediction.symbol} @ ${fillPrice})`,
          );
          positionSaved = true;

          // FIX: Initialize PnL tracking with actual initial PnL (= 0 at entry)
          // This prevents the bug where peak_pnl_pct defaults to 0 in schema,
          // and the first negative PnL tick triggers a false drawdown exit.
          await PnLTracker.initPnLTracking(prediction.id, prediction.symbol, 0);

          // Log trade to DB — position already exists, FK constraint satisfied
          const actualFillPrice = result.actualFillPrice ?? fillPrice;
          try {
            await this.executor.logTradeToDb(
              positionId,
              prediction.symbol,
              prediction.direction,
              fillPrice,
              decision.leverage,
              result.amount ?? 0,
              decision.stopLoss ?? 0,
              decision.takeProfit ?? 0,
              prediction.gate_score,  // Phase 2: use actual gate score from scanner, not entry score
              undefined,
              undefined,
              finalEdge?.factors?.map(f => f.name).join(', '),
              prediction.id,
              actualFillPrice,
              result.feeUsdt,  // T-03: Pass fee from order result
            );
          } catch (tradeErr) {
            logError(`[EntryWorker] Trade log failed for ${prediction.symbol} — position exists but trade record missing`, tradeErr);
          }
        } catch (posErr) {
          logError(
            `[EntryWorker] CRITICAL: Failed to save position to open_positions for ${prediction.symbol} — ` +
            `prediction will remain PENDING for PositionWorker reconciliation from Binance`,
            posErr,
          );

          // P0-1 FIX: Emergency close on exchange to prevent orphan position
          // Position exists on Binance but DB save failed — leave unprotected = risk
          logError(`[EntryWorker] 🚨 P0-1: Attempting EMERGENCY CLOSE on exchange for ${prediction.symbol} to prevent orphan position`);
          try {
            const emergencyCloseSide = prediction.direction === 'LONG' ? 'SELL' : 'BUY';
            await this.adapter.createOrder({
              symbol: prediction.symbol,
              side: emergencyCloseSide,
              type: 'MARKET',
              quantity: result.amount ?? 0,
              reduceOnly: true,
            });
            logInfo(`[EntryWorker] ✅ P0-1: Emergency close succeeded for ${prediction.symbol}`);
          } catch (closeErr) {
            logError(`[EntryWorker] 🚨 P0-1: EMERGENCY CLOSE FAILED for ${prediction.symbol}: ${closeErr instanceof Error ? closeErr.message : String(closeErr)} — ORPHAN POSITION ON EXCHANGE REQUIRES MANUAL INTERVENTION`);
          }

          // Do NOT mark FILLED — leave PENDING so PositionWorker can reconcile
          this.cooldownRegistry?.resetCooldown(prediction.symbol);
          EntryInProgressLock.clear(prediction.symbol, prediction.direction as 'LONG' | 'SHORT');
          return;
        }

        // ==========================================
        // STEP 2: Verify SL exists on exchange (prevent NAKED positions)
        // ExecutorV3 places SL after order fill, but it can fail silently.
        // If SL is missing → NAKED position = unlimited risk.
        // FIX: Verify SL exists, retry placement if missing, emergency close if can't fix.
        // ==========================================
        let slVerified = false;
        const SL_VERIFY_RETRIES = 3;
        const SL_VERIFY_DELAY_MS = 2000;

        for (let slAttempt = 1; slAttempt <= SL_VERIFY_RETRIES; slAttempt++) {
          try {
            const openOrders = await this.adapter.fetchOpenOrders?.(prediction.symbol);
            const closeSide = prediction.direction === 'LONG' ? 'SELL' : 'BUY';
            const slExists = openOrders?.some(order =>
              order.type?.toLowerCase() === 'stop_market' &&
              order.side === closeSide &&
              order.reduceOnly === true
            );

            if (slExists) {
              logInfo(`[EntryWorker] ✅ SL verified on exchange for ${prediction.symbol} (attempt ${slAttempt})`);
              slVerified = true;
              break;
            }

            logWarn(`[EntryWorker] ⚠️ SL NOT found on exchange for ${prediction.symbol} (attempt ${slAttempt}/${SL_VERIFY_RETRIES}) — attempting to place SL`);

            // Try to place SL
            const slOrder = await this.adapter.createOrder({
              symbol: prediction.symbol,
              side: closeSide,
              type: 'STOP_MARKET',
              quantity: result.amount ?? 0,
              stopPrice: decision.stopLoss,
              params: { triggerPrice: decision.stopLoss },
              reduceOnly: true,
              timeInForce: 'GTC',
            });

            if (slOrder) {
              logInfo(`[EntryWorker] ✅ SL placed on exchange for ${prediction.symbol} @ ${decision.stopLoss}`);
              slVerified = true;
              break;
            }

            if (slAttempt < SL_VERIFY_RETRIES) {
              await sleep(SL_VERIFY_DELAY_MS);
            }
          } catch (slErr) {
            logWarn(`[EntryWorker] SL verification failed (attempt ${slAttempt}): ${slErr instanceof Error ? slErr.message : String(slErr)}`);
            if (slAttempt < SL_VERIFY_RETRIES) {
              await sleep(SL_VERIFY_DELAY_MS);
            }
          }
        }

        if (!slVerified) {
          // SL verification failed after all retries — position has NO protection!
          logError(`[EntryWorker] 🚨 CRITICAL: SL could not be placed for ${prediction.symbol} after ${SL_VERIFY_RETRIES} attempts — position is NAKED. EMERGENCY CLOSE to prevent unlimited loss.`);
          try {
            const emergencyCloseSide = prediction.direction === 'LONG' ? 'SELL' : 'BUY';
            await this.adapter.createOrder({
              symbol: prediction.symbol,
              side: emergencyCloseSide,
              type: 'MARKET',
              quantity: result.amount ?? 0,
              reduceOnly: true,
            });
            logInfo(`[EntryWorker] ✅ Emergency close succeeded for ${prediction.symbol} (NAKED position)`);
            // Update DB to reflect closed state
            if (positionId) {
              await this.positionRepo.updateState(positionId, 'CLOSED');
            }
          } catch (closeErr) {
            logError(`[EntryWorker] 🚨 EMERGENCY CLOSE FAILED for ${prediction.symbol} (NAKED): ${closeErr instanceof Error ? closeErr.message : String(closeErr)}`);
          }
        }

        // ==========================================
        // STEP 3: Only mark FILLED after position + SL are safely saved
        // ==========================================
        if (positionSaved) {
          try {
            await this.predictionRepo.updateStatus(prediction.id, 'FILLED');
            logInfo(
              `[EntryWorker] ✅ Entry completed for ${prediction.symbol} (${prediction.direction}) ` +
              `@ ${currentPrice} | Leverage: ${decision.leverage}x | Score: ${scoreResult.totalScore}`,
            );

            // 🔔 Trigger OpenClaw notification for successful entry
            triggerEntryOpened({
              symbol: prediction.symbol,
              direction: prediction.direction as 'LONG' | 'SHORT',
              entryPrice: Number(currentPrice),
              leverage: decision.leverage,
              amount: result.amount ?? 0,
              stopLoss: decision.stopLoss,
              score: scoreResult.totalScore,
              confidence: prediction.confidence ?? 'MEDIUM',
            });
          } catch (updateErr) {
            logWarn(`[EntryWorker] Prediction update conflict for ${prediction.id} — position saved, status may need reconciliation`);
          }

          // Reset cooldown — entry was fully successful
          this.cooldownRegistry?.resetCooldown(prediction.symbol);
          EntryInProgressLock.clear(prediction.symbol, prediction.direction as 'LONG' | 'SHORT');

          // Track entries for risk map force refresh (bypass TTL cache after N entries)
          this._recentEntriesInCycle++;
          
          // AUDIT: Finalize + persist successful entry
          const entryAudit = auditCollector.finalize(prediction.symbol, cycleId, {
            shouldEnter: true,
            direction: prediction.direction,
            confidence: prediction.confidence ?? 'MEDIUM',
            targetPrice: prediction.target_price ?? 0,
            invalidationLevel: prediction.invalidation_level ?? 0,
            reason: 'Entry successful - position opened',
          });
          if (entryAudit) {
            auditService.persist(entryAudit).catch(err => 
              logWarn(`[EntryWorker] Audit persist failed for ${prediction.symbol}: ${err}`)
            );
          }
        }
      } else {
        // Entry failed — clear lock
        EntryInProgressLock.clear(prediction.symbol, prediction.direction as 'LONG' | 'SHORT');
        logError(
          `[EntryWorker] Entry failed for ${prediction.symbol}: ${result.error}`,
        );
        // Set extended cooldown on failed entry to prevent rapid retry loops
        // that drain balance through repeated order fees
        this.cooldownRegistry?.recordCancel(prediction.symbol, prediction.id);
        
        // AUDIT: Finalize + persist failed entry
        const failAudit = auditCollector.finalize(prediction.symbol, cycleId, {
          shouldEnter: false,
          direction: prediction.direction,
          confidence: prediction.confidence ?? 'MEDIUM',
          targetPrice: prediction.target_price ?? 0,
          invalidationLevel: prediction.invalidation_level ?? 0,
          reason: `Entry failed: ${result.error ?? 'unknown error'}`,
        });
        if (failAudit) {
          auditService.persist(failAudit).catch(err =>
            logWarn(`[EntryWorker] Audit persist failed for ${prediction.symbol}: ${err}`)
          );
        }
      }
    } catch (err) {
      logError(`[EntryWorker] Failed to trigger entry for ${prediction.symbol}`, err);
      const exceptAudit = auditCollector.finalize(prediction.symbol, cycleId, {
        shouldEnter: false,
        direction: prediction.direction,
        confidence: prediction.confidence ?? 'MEDIUM',
        targetPrice: prediction.target_price ?? 0,
        invalidationLevel: prediction.invalidation_level ?? 0,
        reason: `Entry failed with exception: ${err instanceof Error ? err.message : String(err)}`,
      });
      if (exceptAudit) {
        auditService.persist(exceptAudit).catch(err2 =>
          logWarn(`[EntryWorker] Audit persist failed for ${prediction.symbol}: ${err2}`)
        );
      }
    }
  }

  /**
   * Dynamic leverage adjustment — applies market-based factors to base leverage.
   * Factors: ATR volatility, BTC trend, concurrent positions.
   * CRITICAL: Never drops below what's needed for Binance min notional ($5).
   * Returns adjusted leverage clamped to [minForNotional, maxLeverage].
   */
  private async calculateDynamicLeverage(
    baseLeverage: number,
    symbol: string,
    currentPrice: number,
    balanceUsd: number,
    sizeRatio: number,
    gateScore?: number,
  ): Promise<number> {
    try {
      const safety = this.getSafetyConfig();
      const maxLeverage = safety.maxLeverage ?? 5;

      // Fetch ATR for volatility factor
      let volatilityMultiplier = 1.0;
      try {
        const candles = await this.fetchCandles(symbol, '1h', 50);
        if (candles && candles.length >= 15) {
          const atr = calculateAtr(candles, 14);
          const atrPercent = atr ? (atr / currentPrice) * 100 : 0;
          // High ATR → reduce leverage; clamp(1.0 - (ATR% - 1.0) * 0.5, 0.4, 1.0)
          volatilityMultiplier = Math.max(0.4, Math.min(1.0, 1.0 - (atrPercent - 1.0) * 0.5));
        }
      } catch {
        // If ATR fetch fails, use neutral multiplier
      }

      // BTC trend factor: NEUTRAL/SIDEWAYS → reduce, clear trend → maintain
      let trendFactor = 1.0;
      try {
        const marketCtx = await this.getMarketTrendContext();
        const btcTrend = marketCtx?.btcTrend || 'NEUTRAL';
        if (btcTrend === 'NEUTRAL' || btcTrend === 'SIDEWAYS') {
          trendFactor = 0.8; // Reduce in unclear markets
        }
      } catch {
        // If market context fails, use neutral factor
      }

      // Position crowding factor: more open positions → reduce per-position leverage
      let positionCrowding = 1.0;
      try {
        const openPositions = await this.positionRepo.findOpenByUserId(this.userId);
        const maxPositions = 3; // Default max concurrent
        if (openPositions && openPositions.length > 0) {
          positionCrowding = Math.max(0.5, 1.0 - (openPositions.length / maxPositions) * 0.5);
        }
      } catch {
        // If position check fails, use neutral factor
      }

      // G2: Score-driven leverage multiplier — apply to base FIRST so high-conviction entries
      // get a boost even when market conditions are poor (vol, trend, crowding reduce leverage)
      const leverageResult = getLeverageMultiplier(gateScore);
      const scoreMultiplier = leverageResult.multiplier;
      const scoreAdjustedBase = baseLeverage * scoreMultiplier;
      if (scoreMultiplier !== 1.0) {
        logInfo(
          `[EntryWorker] Leverage score adjustment [${leverageResult.tier}] gateScore=${gateScore?.toFixed(1) ?? 'N/A'} → base ${baseLeverage}x × ${scoreMultiplier} = ${scoreAdjustedBase.toFixed(1)}x — ${leverageResult.reason}`,
        );
      }

      // Performance tier leverage multiplier — applied after score adjustment
      const perfLevMult = this._perfAdjustment?.leverageMultiplier ?? 1.0;

      const adjusted = scoreAdjustedBase * volatilityMultiplier * trendFactor * positionCrowding * perfLevMult;

      let leverage = Math.max(3, Math.min(maxLeverage, Math.round(adjusted))); // floor 3x per docs spec

      // ── Min Notional Floor — ensure notional >= $5 (Binance requirement) ──
      // positionUsd = balance * positionPct * sizeRatio (simplified estimate)
      // We don't have exact positionPct here, so use conservative estimate
      const MIN_NOTIONAL = 5;
      const estimatedPositionPct = 0.05; // ~5% of balance (typical position size)
      const estimatedPositionUsd = Math.max(1, balanceUsd * estimatedPositionPct * Math.min(1, sizeRatio));
      const minLeverageForNotional = Math.ceil(MIN_NOTIONAL / estimatedPositionUsd);

      if (leverage < minLeverageForNotional) {
        const boostedLeverage = Math.min(minLeverageForNotional, maxLeverage);
        if (boostedLeverage > leverage) {
          logInfo(
            `[EntryWorker] Min notional floor: leverage ${leverage}x → ${boostedLeverage}x for ${symbol} ` +
            `(est position $${estimatedPositionUsd.toFixed(2)}, need $${MIN_NOTIONAL} notional)`,
          );
          leverage = boostedLeverage;
        }
      }

      if (leverage !== baseLeverage) {
        logInfo(
          `[EntryWorker] Leverage adjusted: ${baseLeverage}x → ${leverage}x for ${symbol} ` +
          `(vol=${volatilityMultiplier.toFixed(2)}, trend=${trendFactor.toFixed(2)}, crowd=${positionCrowding.toFixed(2)}, perf=${perfLevMult.toFixed(2)})`,
        );
      }

      return leverage;
    } catch (err) {
      logWarn('[EntryWorker] Dynamic leverage calculation failed, using base leverage', err);
      return baseLeverage;
    }
  }

  /**
   * Dynamic position sizing based on signal quality and system state.
   * Returns position size as % of balance.
   * - HIGH confidence: full size
   * - MEDIUM confidence: 60% size
   * - LOW confidence: 35% size
   * - Bonus +10% if invalidation level is clearly defined
   * - Penalty -20% if 3+ positions already open
   */

  /**
   * Phase 3 Dynamic Risk: Update symbol risk map from trade history.
   * Cached with TTL to avoid recomputing every cycle.
   */
  private async updateRiskMap(): Promise<void> {
    const now = Date.now();
    const forceRefresh = this._recentEntriesInCycle >= EntryWorker.FORCE_RISK_REFRESH_AFTER_ENTRIES;

    if (!forceRefresh && now - this._lastRiskMapUpdate < EntryWorker.RISK_MAP_TTL_MS && this._riskMap.size > 0) {
      return; // Cache still valid
    }

    if (!this.tradeRepo) {
      this._riskMap = new Map();
      this._lastRiskMapUpdate = now;
      this._recentEntriesInCycle = 0;
      return;
    }

    try {
      const since = new Date();
      since.setDate(since.getDate() - 30);
      const trades = await this.tradeRepo.getTradeHistory(this.userId);
      const closedTrades = trades
        .filter((t: any) => t.exitReason && t.exitReason !== 'OPEN' && t.exitReason !== 'MISSING_ON_EXCHANGE' && t.closedAt && new Date(t.closedAt) >= since)
        .map((t: any) => ({
          symbol: t.symbol,
          pnlPct: typeof t.pnlPct === 'string' ? parseFloat(t.pnlPct) : (t.pnlPct ?? 0),
          pnlUsdt: typeof t.pnlUsdt === 'string' ? parseFloat(t.pnlUsdt) : (t.pnlUsdt ?? 0),
          closedAt: new Date(t.closedAt!),
          side: t.side ?? 'LONG',
        }));

      if (closedTrades.length > 0) {
        const perfMap = computeSymbolPerformance(closedTrades);
        this._riskMap = await classifyAllSymbols([...perfMap.keys()], perfMap);
        if (forceRefresh) {
          logInfo(`[EntryWorker] SymbolRisk: FORCED refresh after ${this._recentEntriesInCycle} entries — computed ${this._riskMap.size} symbol tiers from ${closedTrades.length} trades`);
        } else {
          logInfo(`[EntryWorker] SymbolRisk: computed ${this._riskMap.size} symbol tiers from ${closedTrades.length} trades`);
        }

        // DEBUG: Log FREEZE and LOW tier symbols for monitoring
        const freezeSymbols: string[] = [];
        const lowSymbols: string[] = [];
        for (const [sym, data] of this._riskMap) {
          if (data.tier.name === 'FREEZE') freezeSymbols.push(sym);
          else if (data.tier.name === 'LOW') lowSymbols.push(sym);
        }
        if (freezeSymbols.length > 0) {
          logInfo(`[EntryWorker] SymbolRisk FREEZE list (${freezeSymbols.length}): ${freezeSymbols.slice(0, 20).join(', ')}${freezeSymbols.length > 20 ? '...' : ''}`);
        }
        if (lowSymbols.length > 0) {
          logInfo(`[EntryWorker] SymbolRisk LOW list (${lowSymbols.length}): ${lowSymbols.slice(0, 20).join(', ')}${lowSymbols.length > 20 ? '...' : ''}`);
        }
      } else {
        this._riskMap = new Map();
      }
      this._lastRiskMapUpdate = now;
      this._recentEntriesInCycle = 0; // Reset counter after refresh
    } catch (err) {
      logWarn('[EntryWorker] SymbolRisk: failed to compute risk map', err);
      this._riskMap = new Map();
      this._lastRiskMapUpdate = now;
      this._recentEntriesInCycle = 0;
    }
  }

  /**
   * Get risk multiplier for a symbol. Returns 1.0 if no data (safe default).
   */
  private getRiskMultiplier(symbol: string): number {
    return getMultiplierForSymbol(symbol, this._riskMap);
  }

  /**
   * Phase 2: Score-driven dynamic position sizing via positionSizer.
   * Replaces old confidence-based calculation.
   */
  private async calculatePositionSize(
    prediction: PendingPredictionRow,
    _maxPct: number, // kept for backward compat, now from positionSizer
    edgeRetentionOverride?: number, // Fresh edge from current edge evaluation
  ): Promise<number> {
    // Phase 3 Dynamic Risk: ensure risk map is fresh
    await this.updateRiskMap();

    const balance = await this.getBalance();
    const gateScore = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;
    // Use fresh edge from current evaluation if provided, fall back to DB value
    const edgeRetention = edgeRetentionOverride ?? (prediction.edge_retention != null ? Number(prediction.edge_retention) : 1.0);
    // Get ATR from market data if available
    let atrPct = 2.0; // default
    try {
      if (this.marketDataStore) {
        const candles = await this.marketDataStore.get('ohlcv', prediction.symbol, { timeframe: '1h', limit: 14 });
        if (candles && candles.length > 0) {
          // Calculate ATR% from recent candles
          const atrValues = candles.slice(-14).map(c => {
            const high = c.high ?? c.close;
            const low = c.low ?? c.close;
            return ((high - low) / c.close) * 100;
          });
          atrPct = atrValues.reduce((a, b) => a + b, 0) / atrValues.length;
        }
      }
    } catch { /* use default */ }

    const result = calculatePositionSizePct({
      gateScore,
      balance,
      edgeRetention,
      atrPct,
    });

    // Phase 3 Dynamic Risk: apply symbol risk multiplier
    const riskMultiplier = this.getRiskMultiplier(prediction.symbol);
    let adjustedSizePct = result.sizePct * riskMultiplier;

    // Performance-based size multiplier (rolling win rate + PnL)
    // Replaces perf tier with data-driven rolling score
    const perfSizeMult = rollingPerformanceTracker.getSizeMultiplier(prediction.symbol, prediction.direction);
    if (perfSizeMult !== 1.0) {
      adjustedSizePct *= perfSizeMult;
    }

    // Fix 2: Trade Frequency Adjuster — reduce size during overtrading/heavy losses
    const freqResult = await getTradeFrequencyMultiplier();
    if (freqResult.multiplier !== 1.0) {
      logInfo(`[EntryWorker] ${prediction.symbol}: Trade frequency multiplier=${freqResult.multiplier} — ${freqResult.reason}`);
      adjustedSizePct *= freqResult.multiplier;
    }

    // PHASE 4: Time-based position size guard — reduce exposure during volatile hours
    // 18h-21h VN: US market open, high volatility → size × 0.5
    // 10h-12h VN: Asia close overlap → size × 0.7
    // 3h-8h VN: Quiet hours, trend stable → size × 1.1
    const nowVN = new Date(new Date().toLocaleString('en-US', { timeZone: 'Asia/Ho_Chi_Minh' }));
    const hourVN = nowVN.getHours();
    let timeMultiplier = 1.0;
    if (hourVN >= 18 && hourVN < 21) {
      timeMultiplier = 0.5;
    } else if (hourVN >= 10 && hourVN < 12) {
      timeMultiplier = 0.7;
    } else if (hourVN >= 3 && hourVN < 8) {
      timeMultiplier = 1.1;
    } else if (hourVN >= 0 && hourVN < 3) {
      timeMultiplier = 0.8;
    }
    if (timeMultiplier !== 1.0) {
      adjustedSizePct *= timeMultiplier;
    }

    logInfo(
      `[EntryWorker] Position size: ${prediction.symbol} score=${gateScore?.toFixed(1) ?? 'N/A'} edge=${edgeRetention.toFixed(2)} atr=${atrPct.toFixed(1)}% risk=${riskMultiplier}x perf=${perfSizeMult}x time=${hourVN}VN→${timeMultiplier}x → ` +
      `${adjustedSizePct.toFixed(2)}% ($${(adjustedSizePct * balance / 100).toFixed(2)}) [base×${result.balanceAdj} score×${result.scoreMultiplier} edge×${result.edgeRetention} vol×${result.marketAdj} risk×${riskMultiplier} perf×${perfSizeMult} time×${timeMultiplier}]`,
    );
    return adjustedSizePct;
  }

  /** Fetch ATR% for a symbol from market data store.
   *
   * Uses 14-period ATR% from 1h candles. Returns 0 if data unavailable.
   */
  private async getAtrPercent(symbol: string): Promise<number> {
    try {
      if (this.marketDataStore) {
        const candles = await this.marketDataStore.get('ohlcv', symbol, { timeframe: '1h', limit: 14 });
        if (candles && candles.length >= 14) {
          const atrValues = candles.slice(-14).map(c => {
            const high = c.high ?? c.close;
            const low = c.low ?? c.close;
            return ((high - low) / c.close) * 100;
          });
          return atrValues.reduce((a, b) => a + b, 0) / atrValues.length;
        }
      }
    } catch {
      /* use default 0 — SL cap won't apply */
    }
    return 0;
  }


  /** Get account balance */
  private async getBalance(): Promise<number> {
    try {
      const balance = await this.adapter.fetchBalance();
      // AccountBalance has total/free/used/currency fields
      const total = balance.free ?? balance.total ?? 1000;

      // Balance persistence — save to DB every cycle
      if (this.exchangeBalanceRepo) {
        try {
          await this.exchangeBalanceRepo.upsert({
            id: `balance-${this.userId}-binance-usdt`,
            userId: this.userId,
            exchange: 'binance',
            asset: 'USDT',
            free: String(balance.free ?? 0),
            locked: String(balance.used ?? 0),
            total: String(balance.total ?? 0),
          });
        } catch (err) {
          logWarn('[EntryWorker] Failed to save balance to DB', err);
        }
      }

      // FIX 2026-06-09: Record balance snapshot for daily PnL calculation
      logInfo(`[EntryWorker] getBalance() - balanceSnapshotWorker is ${this.balanceSnapshotWorker ? 'SET' : 'NULL'}, balance.total=${balance.total}, balance.free=${balance.free}`);
      if (this.balanceSnapshotWorker) {
        this.balanceSnapshotWorker.recordSnapshot(
          balance.total ?? balance.free ?? 0,
          balance.free ?? 0,
        ).then((ok) => {
          if (ok) logInfo('[EntryWorker] Balance snapshot recorded OK');
          else logInfo('[EntryWorker] Balance snapshot skipped (interval)');
        }).catch((err) => {
          logError('[EntryWorker] Balance snapshot failed', err);
        });
      }

      return total;
    } catch (err) {
      logWarn('[EntryWorker] Failed to fetch balance, using default', err);
      return 1000;
    }
  }

  /** Save balance to DB every cycle — used by monitoring */
  private async saveBalanceToDB(): Promise<void> {
    if (!this.exchangeBalanceRepo) {
      logWarn('[EntryWorker] exchangeBalanceRepo is NULL — cannot save balance');
      return;
    }
    try {
      const balance = await this.adapter.fetchBalance();
      const currentTotal = balance.total ?? 0;
      logInfo(`[EntryWorker] Balance fetched: total=${balance.total}, free=${balance.free}, used=${balance.used}`);

      // ── Balance delta detection: compare with previous cycle ──
      if (this.prevBalanceTotal !== null && this.prevBalanceTotal > 0) {
        const delta = currentTotal - this.prevBalanceTotal;
        const deltaPct = (delta / this.prevBalanceTotal) * 100;
        const absDeltaPct = Math.abs(deltaPct);

        if (absDeltaPct >= this.balanceChangeThresholdPct) {
          const direction = delta < 0 ? 'DROP' : 'INCREASE';
          logWarn(
            `[EntryWorker] ⚠️ Balance ${direction} detected: $${this.prevBalanceTotal.toFixed(4)} → $${currentTotal.toFixed(4)} (delta=$${delta.toFixed(4)}, ${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(2)}%) — exceeds threshold ${this.balanceChangeThresholdPct}%`,
          );
          // TODO: Wire AlertManager.onBalanceDrop when deltaPct < 0 for Discord alert
        } else {
          logInfo(`[Balance] Delta: $${delta.toFixed(4)} (${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(2)}%) — within threshold ${this.balanceChangeThresholdPct}%`);
        }
      }
      this.prevBalanceTotal = currentTotal;

      const data = {
        userId: this.userId,
        exchange: 'binance',
        asset: 'USDT',
        free: String(balance.free ?? 0),
        locked: String(balance.used ?? 0),
        total: String(balance.total ?? 0),
      };
      // Current balance (upsert — keeps 1 row for dashboard/API)
      await this.exchangeBalanceRepo.upsert({
        id: `balance-${this.userId}-binance-usdt`,
        ...data,
      });
      logInfo('[EntryWorker] Balance upsert OK');
      // History row (for monitoring comparison — new row each cycle)
      await this.exchangeBalanceRepo.insertHistory(data);
      logInfo('[EntryWorker] Balance history insert OK');
      // FIX 2026-06-09: Record balance snapshot for daily PnL calculation
      if (this.balanceSnapshotWorker) {
        this.balanceSnapshotWorker.recordSnapshot(currentTotal, balance.free ?? 0).catch(() => {});
      }
    } catch (err) {
      logWarn('[EntryWorker] Failed to save balance to DB', err);
    }
  }

  /** Cancel prediction */
  private async cancelPrediction(
    predictionId: string,
    reason: 'expired' | 'invalidated' | 'price_never_entered_zone' | 'hybrid_gate_rejected' | 'edge_too_small' | 'edge_below_floor' | 'chasing_detected' | 'invalid_sl' | 'sl_too_far' | 'sl_too_tight' | 'circuit_breaker_symbol_blocked' | 'circuit_breaker_test_trade' | 'counter_trend' | 'gate_10_blocked',
    _expectedVersion?: number,
  ): Promise<void> {
    try {
      const latestPrediction = await this.predictionRepo.findById(predictionId);

      await this.predictionRepo.updateStatus(predictionId, 'CANCELLED', reason);
      logInfo(`[EntryWorker] Prediction ${predictionId} cancelled (${reason})`);

      // Track symbol cooldown for cancelled predictions
      const symbol = latestPrediction?.symbol;
      if (symbol) {
        this.cooldownRegistry?.recordCancel(symbol, predictionId);
      }
    } catch (err) {
      if (isOptimisticLockError(err)) {
        logWarn(`[EntryWorker] Optimistic lock conflict when cancelling ${predictionId} — already cancelled or updated`);
      } else {
        logError(`[EntryWorker] Failed to cancel prediction ${predictionId}`, err);
        throw err;
      }
    }
  }

  /** Entry score logging — stubbed (table not in V3 docs, replaced by structured logging) */
  private logEntryScore(
    _predictionId: string,
    _symbol: string,
    _scoreResult: EntryScoreResult,
    _dynamicThreshold: number,
  ): void {
    // TODO: V3 — replace with structured logging or learningRepository.createInsight
  }

  /** Edge flow logging — stubbed (table not in V3 docs, replaced by structured logging) */
  private async logEdgeFlow(
    _predictionId: string,
    _positionId: string | null,
    _layer: string,
    _edgeResult: EdgeResult,
  ): Promise<void> {
    // TODO: V3 — replace with structured logging or learning feedback tracking
  }

  /**
   * Pre-flight edge check — real-time validation before order placement.
   * Checks: price delta from prediction, BTC sudden move, invalidation proximity.
   * Uses edgeCalculator buildExecutorFactors → computeEdge.
   */
  private async preFlightEdgeCheck(
    prediction: PendingPredictionRow,
    decision: { symbol: string; action: string; entry: number; leverage: number; stopLoss: number; takeProfit: number },
    entryEdgeResult: EdgeResult,
  ): Promise<EdgeResult> {
    const baseEdge = entryEdgeResult.computedEdge; // Use current edge as base for pre-flight

    // NOTE: priceDelta check intentionally removed.
    // The original code compared decision.entry vs prediction.target_price (TP),
    // which always produced large deltas (TP is 2-10% from entry by design).
    // Entry zone proximity is already validated upstream, so this check was redundant
    // and incorrectly penalizing all predictions with a 0.60 multiplier.

    // Check BTC sudden move (15m)
    let btcMove15m = 0;
    try {
      const btcCandles = await this.fetchCandles('BTCUSDT', '15m', 2);
      if (btcCandles.length >= 2) {
        const prevClose = btcCandles[btcCandles.length - 2].close;
        const currClose = btcCandles[btcCandles.length - 1].close;
        btcMove15m = Math.abs(currClose - prevClose) / prevClose;
      }
    } catch {
      // Unable to fetch — assume stable (no penalty)
    }

    // Calculate invalidation proximity
    let invalidationProximity = 1.0;
    if (prediction.invalidation_level) {
      if (prediction.direction === 'LONG') {
        const distance = (decision.entry - prediction.invalidation_level) / decision.entry;
        invalidationProximity = Math.max(0, Math.min(1, distance));
      } else {
        const distance = (prediction.invalidation_level - decision.entry) / decision.entry;
        invalidationProximity = Math.max(0, Math.min(1, distance));
      }
    }

    // Pre-flight chỉ tập trung realtime factors — BTC RSI đã check ở evaluateEdgeAtEntry
    const executorFactors: Array<{ name: string; value: number; reason: string }> = [
      // BTC sudden move
      btcMove15m < 0.01
        ? { name: 'btc_sudden_move', value: 1.0, reason: 'BTC stable (<1% in 15m)' }
        : btcMove15m < 0.02
          ? { name: 'btc_sudden_move', value: 0.80, reason: `BTC moved ${(btcMove15m * 100).toFixed(2)}% in 15m` }
          : { name: 'btc_sudden_move', value: 0.50, reason: `BTC sudden move ${(btcMove15m * 100).toFixed(2)}% in 15m` },

      // Invalidation proximity (real-time check)
      invalidationProximity < 0.01
        ? { name: 'invalidation_proximity', value: 0.10, reason: 'Critical — <1% to invalidation' }
        : invalidationProximity < 0.03
          ? { name: 'invalidation_proximity', value: 0.70, reason: 'Dangerous — 1-3% to invalidation' }
          : { name: 'invalidation_proximity', value: 1.0, reason: 'Safe from invalidation' },
    ];

    const regimeType = this._cycleRegime?.type;
    const minEdge = calculateMinEdge(regimeType);
    const edgeResult = computeEdge({ baseEdge, minEdge }, executorFactors);

    logInfo(
      `[PreFlight] ${prediction.symbol}: baseEdge=${baseEdge.toFixed(3)}, preFlightEdge=${edgeResult.computedEdge.toFixed(3)}, decision=${edgeResult.decision}`,
    );

    return edgeResult;
  }

  /** Fetch candles from exchange — uses cache if available */
  private async fetchCandles(symbol: string, timeframe: string, limit: number = 100): Promise<CandleData[]> {
    try {
      if (this.marketDataStore) {
        return await this.marketDataStore.get('ohlcv', symbol, { timeframe, limit, ttlMs: 60_000 });
      }
      return await this.adapter.fetchOHLCV(symbol, timeframe, undefined, limit);
    } catch (err) {
      logWarn(`[EntryWorker] Failed to fetch candles for ${symbol}`, err);
      return [];
    }
  }

  /** Get market trend context (BTC trend + Fear & Greed + Regime + Direction probability) */
  private async getMarketTrendContext(): Promise<{ btcTrend: string; fearGreed: number; regime?: import('../market/marketRegimeDetector').MarketRegime; directionProb?: { probBullish: number; probBearish: number } }> {
    try {
      // Fetch BTC candles for trend detection
      const btcCandles = await this.fetchCandles('BTCUSDT', '4h', 50);
      if (btcCandles.length < 20) {
        return { btcTrend: 'UNKNOWN', fearGreed: 50 };
      }

      // Simple trend detection: compare current price vs 20-period ago
      const currentPrice = btcCandles[btcCandles.length - 1].close;
      const price20ago = btcCandles[btcCandles.length - 20].close;
      const priceChange = (currentPrice - price20ago) / price20ago;

      let btcTrend: string;
      if (priceChange > 0.05) {
        btcTrend = 'BULLISH';
      } else if (priceChange < -0.05) {
        btcTrend = 'BEARISH';
      } else {
        btcTrend = 'SIDEWAYS';
      }

      // Fetch Fear & Greed Index — 3-source fallback chain
      // Primary: alternative.me (most reliable for crypto)
      // Fallback 1: CNN CNBC fear greed index
      // Fallback 2: default 30 (conservative — assume fear in bear market)
      let fearGreed = 30; // default: conservative (fear) instead of neutral 50
      let fgSource = 'default(30)';

      try {
        // Primary: alternative.me F&G API
        const altResponse = await fetch('https://api.alternative.me/fng/?limit=1', {
          signal: AbortSignal.timeout(8000),
        });
        if (altResponse.ok) {
          const json = await altResponse.json() as { data: Array<{ value: string }> };
          if (json.data && json.data.length > 0) {
            fearGreed = parseInt(json.data[0].value, 10);
            fgSource = 'alternative.me';
          }
        }
      } catch {
        // Fallback 1: CNN CNBC
        try {
          const cnbcResponse = await fetch('https://production.datw.vnbc.io/fear-and-greed/v1/index', {
            signal: AbortSignal.timeout(5000),
          });
          if (cnbcResponse.ok) {
            const json = await cnbcResponse.json() as { data: { data: Array<{ score: number }> } };
            if (json.data?.data?.length > 0) {
              fearGreed = Math.round(json.data.data[0].score);
              fgSource = 'cnbc';
            }
          }
        } catch {
          logWarn(`[MarketTrend] Fear & Greed fetch failed (all sources), using default=30 (fear)`);
        }
      }

      // Get market regime from RegimeDetector
      const regime = await this.regimeDetector?.getRegime();

      // Calculate direction probability using noisy-OR
      let directionProb: { probBullish: number; probBearish: number } | undefined;
      try {
        const detector = new (await import('../market/marketDirection')).MarketDirectionDetector();
        const result = detector.calculateDirection({
          btcTrend,
          btcChange4h: priceChange * 100,
          btcRsi: 50, // Would need RSI calc — use default
          btcOrderbookImbalance: 0, // Would need orderbook fetch
          fundingRate: 0,
        });
        directionProb = { probBullish: result.probBullish, probBearish: result.probBearish };
      } catch { /* ignore */ }

      logInfo(`[MarketTrend] BTC=${btcTrend} (${(priceChange * 100).toFixed(2)}%), F&G=${fearGreed} (${fgSource}), Regime=${regime?.type || 'N/A'}${directionProb ? `, P(bull)=${directionProb.probBullish.toFixed(2)}, P(bear)=${directionProb.probBearish.toFixed(2)}` : ''}`);
      return { btcTrend, fearGreed, regime, directionProb };
    } catch (err) {
      logWarn('[EntryWorker] Failed to get market trend context', err);
      return { btcTrend: 'UNKNOWN', fearGreed: 30, regime: undefined };
    }
  }

  // ─── STATE EXPORT/RESTORE FOR SNAPSHOT ─────────────────────────────────────

  /**
   * Export entry queue state cho snapshot
   */
  async exportState(): Promise<any[]> {
    try {
      const all = await this.predictionRepo.getPendingPredictions(this.userId);
      const active = all.filter(p => p.status === 'PENDING');

      return active.map(p => ({
        predictionId: p.id,
        symbol: p.symbol,
        status: 'PENDING' as const,
        queuedAt: p.createdAt,
        enteredAt: undefined,
      }));
    } catch (err) {
      logWarn('[EntryWorker] Failed to export state', err);
      return [];
    }
  }

  /**
   * Restore entry queue từ snapshot
   */
  async restoreState(items: any[]): Promise<void> {
    logInfo(`[EntryWorker] Restore ${items.length} queue items từ snapshot`);
    // items đã được restore vào DB bởi PredictionStore.restorePrediction
    // EntryWorker sẽ tự động fetch lại từ DB ở cycle sau
  }

  /**
   * Get pending count
   */
  async getPendingCount(): Promise<number> {
    try {
      const all = await this.predictionRepo.getPendingPredictions(this.userId);
      return all.filter(p => p.status === 'PENDING').length;
    } catch {
      return 0;
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // ENTRY ZONE RECALCULATION FROM S/R
  // ═══════════════════════════════════════════════════════════════════════════

  /**
   * Recalculate entry_zone từ S/R thật (detectSupportResistance với 100 candles).
   *
   * Logic:
   * - Nếu prediction chưa có entry_zone → tính từ S/R
   * - Nếu entry_zone quá generic (span > 3% giá) → override bằng S/R
   * - Nếu entry_zone hợp lý → giữ nguyên
   *
   * LONG: entry_zone = [support, support + 0.5% buffer]
   * SHORT: entry_zone = [resistance - 0.5% buffer, resistance]
   */
  private async recalcEntryZoneFromSR(
    prediction: PendingPredictionRow,
    currentPrice: number,
  ): Promise<void> {
    const hasZone = prediction.entry_zone_high != null && prediction.entry_zone_low != null;
    if (hasZone) {
      const zoneSpan = (prediction.entry_zone_high! - prediction.entry_zone_low!) / currentPrice;
      if (zoneSpan <= 0.03) return;
    }

    try {
      const candles = await this.fetchCandles(prediction.symbol, prediction.timeframe || '1h', 100);
      if (candles.length < 50) return;

      const srLevels = detectSR(candles);
      const gateScore = prediction.gate_score != null ? Number(prediction.gate_score) : undefined;
      const zoneResult = getEntryZoneMultiplier(gateScore);

      if (prediction.created_at && prediction.thesis_ttl) {
        const ttlMs = parseTtlToMs(prediction.thesis_ttl);
        const remainingMs = ttlMs - (Date.now() - new Date(prediction.created_at + 'Z').getTime());
        if (remainingMs < 300000) return;
      }

      const result = recalcEntryZoneFromSR({
        direction: prediction.direction as 'LONG' | 'SHORT',
        currentPrice,
        entryZoneLow: prediction.entry_zone_low,
        entryZoneHigh: prediction.entry_zone_high,
        srLevels,
        zoneMultiplier: zoneResult.multiplier,
      });

      if (result.recalculated && result.entryZoneLow != null && result.entryZoneHigh != null) {
        prediction.entry_zone_low = result.entryZoneLow;
        prediction.entry_zone_high = result.entryZoneHigh;
      }
    } catch (err) {
      logWarn('[EntryZone] Failed to recalculate', err);
    }
  }}
