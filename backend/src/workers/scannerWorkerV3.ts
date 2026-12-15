/**
 * ScannerWorker V3 — Wired to V3 repositories
 *
 * Business logic copied from scannerWorker.ts (V2 legacy, kept as reference).
 * Database/PredictionStore calls replaced with V3 repository methods.
 *
 * Responsibilities:
 * - Scan market for setup candidates
 * - Run Gate Agent + Lead Agent analysis
 * - Create AI predictions → save via PredictionRepository
 *
 * Frequency: 15 minutes/cycle
 */

import type { PositionRepository } from '../db/repositories/positionRepository';
import type { PredictionRepository } from '../db/repositories/predictionRepository';
import type { TradeRepository } from '../db/repositories/tradeRepository';
import { resolveByProfile } from '../config/modelConfig';
import type { ExchangeAdapter } from '../adapters/types';
import type { AppConfig } from '../types/config';
import { Scanner } from '../dataFilter/scanner';
import { SymbolFilter } from '../dataFilter/symbolFilter';
import { createSessionId } from '../utils/helpers';
import type { MarketBrief } from '../types/market';
import type { BtcReference } from '../types/data';
import { safeJsonParse, extractJsonFromText } from '../utils/helpers';
import { DiscordWebhook } from '../observation/discordWebhook';
import { performance } from 'perf_hooks';
import { MarketDirectionDetector, DirectionResult } from '../market/marketDirection';
import type { MarketDirection } from '../market/marketDirection';
import { V3ScannerDbAdapter } from '../db/v3ScannerDbAdapter';
import type { Database } from '../memory/database';
import { SymbolCooldownRegistry } from '../dataFilter/symbolCooldown';
import { classify, shouldSkipEntry, DEFAULT_RISK_CONFIG, type SymbolPerformance } from '../dataFilter/symbolRiskEngine';
import { computeSymbolPerformance, classifyAllSymbols, filterFreezeSymbols } from '../dataFilter/symbolRiskService';
import { getTimeBasedScanInterval } from '../dataFilter/timeBasedScan';
import { getScoreConfig } from '../config/scoreConfigLoader.js';
import { confidenceToBaseEdge } from '../edge/edgeCalculator';
import { getEntryConfig } from '../config/entryConfig';
import { logInfo, logWarn, logError, logDebug } from '../observation/logger';
import { ScannerOrchestrator } from './ScannerOrchestrator';
import { DecisionAuditCollector } from '../audit/decisionAuditCollector';
import { auditFileWriter } from '../audit/auditFileWriter';
import { auditService } from '../audit/auditService';
import { runScoringBridge } from '../audit/scoringBridge';
import { scoreSymbol } from '../domains/signal/scoringEngine';
import { defaultSignalConfig } from '../domains/signal/config';
import { calculateGateScoreWithBreakdown as calcGateScore, detectSignalType as detectSignal } from '../domains/signal/gateScoring';
import type { GateAuditData, DecisionAuditData, GateEvidenceBreakdown } from '../audit/types';
import type { DecisionAuditRepository } from '../db/repositories/decisionAuditRepository';

// ─── Refactored modules (extracted from this file) ─────────────────────────
import { calculateInvalidationPct as computeInvalidation, mapConfidence as classifyConfidence, chunkArray as splitChunks, quickRsi as computeQuickRsi, clampInvalidation } from '../domains/signal/scannerUtils';


// V3 Prediction input — maps to predictions table
interface V3PredictionInput {
  id: string;
  userId: string;
  exchange: string;
  cycleNumber: number;
  symbol: string;
  direction: 'LONG' | 'SHORT' | 'SKIP';
  confidence: string;
  entryZoneHigh: string;
  entryZoneLow: string;
  invalidationLevel: string;
  targetPrice: string;
  reasoning?: string;
  expiresAt?: string;
  thesisTtlMinutes?: number;
}

/**
 * Controller proxy interface
 */
export interface ControllerProxy {
  processSignalForWorker(
    brief: MarketBrief,
    sessionId: string,
  ): Promise<{
    shouldEnter: boolean;
    direction?: 'LONG' | 'SHORT' | 'SKIP';
    targetPrice?: number;
    invalidationLevel?: number;
    confidence?: 'HIGH' | 'MEDIUM' | 'LOW';
    reasoning?: string;
  } | null>;
}

export type GateSignalType = 'OVERSOLD' | 'OVERBOUGHT' | 'VOLUME_SPIKE' | 'BREAKOUT' | 'NONE';

export interface GateResult {
  symbol: string;
  score: number;
  signalType: GateSignalType;
  reason: string;
  brief?: MarketBrief;
}

export interface LeadResult {
  symbol: string;
  direction: 'LONG' | 'SHORT' | 'SKIP';
  confidence: 'HIGH' | 'MEDIUM' | 'LOW';
  numericConfidence?: number;
  targetPrice: number;
  invalidationLevel: number;
  reasoning: string;
  currentPrice?: number;
  thesisTtl?: string;
  entryZone?: { high: number; low: number };
  atrPercent?: number;  // ATR% for dynamic invalidation
  // L8: Gate data for outcome tracking
  gateScore?: number;
  signalType?: GateSignalType;
  evidenceScores?: { rsi: number; macd: number; volume: number; sr_proximity: number; pattern: number; tf_alignment: number };
}

/**
 * Qualified symbol after Gate phase (score >= 5)
 */
export interface QualifiedSymbol {
  symbol: string;
  brief: MarketBrief;
  score: number;
  reasoning: string;
  signalType?: GateSignalType;
}

export interface ScannerWorkerOptions {
  config: AppConfig;
  extensionPath: string;
}

export class ScannerWorkerV3 {
  private positionRepo: PositionRepository;
  private predictionRepo: PredictionRepository;
  private tradeRepo?: TradeRepository;
  private adapter: ExchangeAdapter;
  private config = getEntryConfig();
  private scanner: Scanner;
  private symbolFilter: SymbolFilter;
  private appConfig: AppConfig;
  private extensionPath: string;
  private controllerProxy?: ControllerProxy;
  private discordWebhook?: DiscordWebhook | null;
  private regimeDetector?: import('../market/marketRegimeDetector').MarketRegimeDetector;
  private directionDetector?: MarketDirectionDetector;
  private directionResult?: DirectionResult;
  private orchestrator: ScannerOrchestrator;
  private marketDirectionBias?: string;
  private cooldownRegistry?: SymbolCooldownRegistry;
  private learningEngine?: import('../evolution/learningEngine').LearningEngine;

  // L8 Outcome Tracking
  private outcomeTracker?: import('../learning/outcomeTracker').OutcomeTracker;

  setOutcomeTracker(tracker: import('../learning/outcomeTracker').OutcomeTracker): void {
    this.outcomeTracker = tracker;
  }

  setTradeRepo(repo: TradeRepository): void {
    this.tradeRepo = repo;
  }

  private aiRequestCount = { gate: 0, lead: 0, gateSuccess: 0, leadSuccess: 0 };
  private lastMfrResult: {
    totalRisk: number;
    label: string;
    adjustment: number;
    evidenceJson: string;
  } | null = null;

  private static readonly MEMORY_THRESHOLD_BYTES = 512 * 1024 * 1024;
  private _cycleCount = 0;

  // User ID for single-tenant mode
  private readonly userId: string;
  private readonly exchange: string;

  constructor(
    repos: {
      position: PositionRepository;
      prediction: PredictionRepository;
    },
    adapter: ExchangeAdapter,
    options: ScannerWorkerOptions,
    userId: string = 'default',
    exchange: string = 'binance',
  ) {
    this.positionRepo = repos.position;
    this.predictionRepo = repos.prediction;
    this.adapter = adapter;
    this.extensionPath = options.extensionPath;
    this.appConfig = options.config;
    this.userId = userId;
    this.exchange = exchange;
    this.scanner = new Scanner(options.config.scanner, adapter, new V3ScannerDbAdapter() as unknown as Database);
    this.symbolFilter = new SymbolFilter(adapter);

    // Initialize pipeline orchestrator
    this.orchestrator = new ScannerOrchestrator({
      scanMarket: this.scanMarket.bind(this),
      batchGateEvaluate: this.batchGateEvaluate.bind(this),
      batchLeadEvaluate: this.batchLeadEvaluate.bind(this),
    });
  }

  setControllerProxy(controller: ControllerProxy): void {
    this.controllerProxy = controller;
  }

  setDiscordWebhook(discord: DiscordWebhook): void {
    this.discordWebhook = discord;
  }

  setRegimeDetector(regimeDetector: import('../market/marketRegimeDetector').MarketRegimeDetector): void {
    this.regimeDetector = regimeDetector;
  }

  setCooldownRegistry(registry: SymbolCooldownRegistry): void {
    this.cooldownRegistry = registry;
  }

  setLearningEngine(learningEngine: import('../evolution/learningEngine').LearningEngine): void {
    this.learningEngine = learningEngine;
  }

  setDirectionDetector(directionDetector: MarketDirectionDetector): void {
    this.directionDetector = directionDetector;
  }

  setMarketDataStore(store: import('../market/marketDataStore').MarketDataStore): void {
    this.scanner.setMarketDataStore(store);
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Discord notifications (copied from V2)
  // ═══════════════════════════════════════════════════════════════════════════

  private async notifyGateResult(symbol: string, score: number, decision: string, reason: string): Promise<void> {
    if (!this.discordWebhook) return;
    try {
      const embed = {
        title: `Gate — ${symbol}`,
        description: `**Score**: ${score}/10 | **Decision**: ${decision}\n${reason.slice(0, 500)}`,
        color: score >= 8 ? 0xff0000 : (score >= 5 ? 0xffaa00 : 0x888888),
        footer: { text: 'ScannerWorkerV3 • Gate Phase' },
        timestamp: new Date().toISOString(),
      };
      await (this.discordWebhook as any).send((this.discordWebhook as any).signalsUrl || (this.discordWebhook as any).discussionUrl, { embeds: [embed] });
    } catch (err) {
      logError(`[ScannerWorkerV3] Discord Gate notification failed`, err);
    }
  }

  private async notifyLeadResult(symbol: string, direction: string, confidence: string, targetPrice: number, invalidation: number, reasoning: string): Promise<void> {
    if (!this.discordWebhook) return;
    try {
      const embed = {
        title: `Lead Agent — ${symbol}`,
        description: `**Direction**: ${direction} | **Confidence**: ${confidence}\n**Target**: ${targetPrice} | **Invalidation**: ${invalidation}\n\n${reasoning.slice(0, 500)}`,
        color: direction === 'LONG' ? 0x00ff00 : 0xff0000,
        footer: { text: 'ScannerWorkerV3 • Lead Phase' },
        timestamp: new Date().toISOString(),
      };
      await (this.discordWebhook as any).send((this.discordWebhook as any).signalsUrl || (this.discordWebhook as any).discussionUrl, { embeds: [embed] });
    } catch (err) {
      logError(`[ScannerWorkerV3] Discord Lead notification failed`, err);
    }
  }

  private async notifyPredictionCreated(symbol: string, predictionId: string, direction: string): Promise<void> {
    if (!this.discordWebhook) return;
    try {
      const embed = {
        title: `Prediction Created — ${symbol}`,
        description: `**ID**: ${predictionId}\n**Direction**: ${direction}`,
        color: 0x00ff00,
        footer: { text: 'ScannerWorkerV3' },
        timestamp: new Date().toISOString(),
      };
      await (this.discordWebhook as any).send((this.discordWebhook as any).signalsUrl || (this.discordWebhook as any).discussionUrl, { embeds: [embed] });
    } catch (err) {
      logError(`[ScannerWorkerV3] Discord prediction notification failed`, err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // V3 Prediction saving — replaces PredictionStore
  // ═══════════════════════════════════════════════════════════════════════════

  /** Create prediction ID */
  static createPredictionId(symbol: string, timestamp?: number): string {
    const ts = timestamp ?? Date.now();
    const cleanSymbol = symbol.replace(/[^a-zA-Z0-9]/g, '');
    return `pred-${cleanSymbol}-${ts}`;
  }

  /** Calculate expiry from timeframe */
  static calculateExpiry(timeframe: string): Date {
    const match = timeframe.match(/^(\d+)([smhdw])$/);
    let ms = 60 * 60 * 1000; // default 1h
    if (match) {
      const value = parseInt(match[1], 10);
      const unit = match[2];
      switch (unit) {
        case 's': ms = value * 1000; break;
        case 'm': ms = value * 60 * 1000; break;
        case 'h': ms = value * 60 * 60 * 1000; break;
        case 'd': ms = value * 24 * 60 * 60 * 1000; break;
        case 'w': ms = value * 7 * 24 * 60 * 60 * 1000; break;
      }
    }
    return new Date(Date.now() + ms);
  }

  /**
   * Save prediction via V3 PredictionRepository
   * Replaces PredictionStore.savePrediction()
   */
  private async savePredictionV3(
    symbol: string,
    direction: 'LONG' | 'SHORT' | 'SKIP',
    targetPrice: number,
    invalidationLevel: number,
    confidence: 'HIGH' | 'MEDIUM' | 'LOW',
    numericConfidence?: number,
    reasoning?: string,
    thesisTtl?: string,
    entryZoneHigh?: number | null,
    entryZoneLow?: number | null,
    timeframe: string = '1h',
    gateScore?: number,
  ): Promise<string | null> {
    // SKIP decisions are not stored
    if (direction === 'SKIP') {
      logInfo(`[ScannerWorkerV3] SKIP decision for ${symbol} — not storing`);
      return null;
    }

    try {
      const predictionId = ScannerWorkerV3.createPredictionId(symbol);
      const expiresAt = ScannerWorkerV3.calculateExpiry(timeframe);

      const confStr = String(numericConfidence ?? confidenceToBaseEdge(confidence));

      const input: V3PredictionInput = {
        id: predictionId,
        userId: this.userId,
        exchange: this.exchange,
        cycleNumber: this._cycleCount,
        symbol,
        direction,
        confidence: confStr,
        entryZoneHigh: String(entryZoneHigh ?? 0),
        entryZoneLow: String(entryZoneLow ?? 0),
        invalidationLevel: String(invalidationLevel),
        targetPrice: String(targetPrice),
        reasoning,
        expiresAt: expiresAt.toISOString(),
        thesisTtlMinutes: thesisTtl ? parseInt(thesisTtl, 10) : 60,
      };

      await this.predictionRepo.create({
        id: input.id,
        userId: input.userId,
        exchange: input.exchange,
        cycleNumber: input.cycleNumber,
        symbol: input.symbol,
        direction: input.direction,
        confidence: input.confidence,
        entryZoneHigh: input.entryZoneHigh,
        entryZoneLow: input.entryZoneLow,
        invalidationLevel: input.invalidationLevel,
        targetPrice: input.targetPrice,
        reasoning: input.reasoning,
        expiresAt: input.expiresAt,
        gateScore,
      });

      logInfo(`[ScannerWorkerV3] Prediction saved: ${symbol} ${direction} (id: ${predictionId})`);
      return predictionId;
    } catch (err) {
      logError(`[ScannerWorkerV3] Failed to save prediction for ${symbol}`, err);
      return null;
    }
  }

  /**
   * Cancel existing PENDING predictions for a symbol
   * Replaces PredictionStore.cancelPendingForSymbol()
   */
  private async cancelPendingForSymbol(symbol: string, reason: string): Promise<void> {
    try {
      // V3: Find pending predictions for this symbol+user and expire them
      const pendingPredictions = await this.predictionRepo.findByUserAndStatus(this.userId, 'PENDING');
      for (const pred of pendingPredictions) {
        if (pred.symbol === symbol) {
          await this.predictionRepo.updateStatus(pred.id, 'EXPIRED', reason);
          logInfo(`[ScannerWorkerV3] Cancelled pending prediction ${pred.id} for ${symbol}: ${reason}`);
        }
      }
    } catch (err) {
      logWarn(`[ScannerWorkerV3] Failed to cancel pending predictions for ${symbol}`, err);
    }
  }

  // ═══════════════════════════════════════════════════════════════════════════
  // Single AI prediction (via Controller pipeline) — V3 version
  // ═══════════════════════════════════════════════════════════════════════════

  async createAiPrediction(brief: MarketBrief): Promise<void> {
    const sessionId = createSessionId(brief.symbol);

    try {
      if (!this.controllerProxy) {
        logWarn('[ScannerWorkerV3] No Controller proxy set — skipping AI prediction');
        return;
      }

      const aiResult = await this.controllerProxy.processSignalForWorker(brief, sessionId);
      if (!aiResult?.shouldEnter || aiResult.direction === 'SKIP') {
        logInfo('[ScannerWorkerV3] ' + brief.symbol + ': AI recommends SKIP — no prediction');
        return;
      }

      const currentPrice = brief.recentCandles?.[brief.recentCandles.length - 1]?.close ?? 0;
      if (!currentPrice) return;

      // Invalidation adjustment — dynamic based on ATR volatility
      let invalidationLevel = aiResult.invalidationLevel;
      const MIN_INVALIDATION_PCT = 0.03;
      const atrPercent = brief.indicators?.atrPercent ?? 2.0;
      const volInvalidationPct = computeInvalidation(atrPercent);

      if (!invalidationLevel) {
        invalidationLevel = currentPrice * (aiResult.direction === 'LONG' ? (1 - volInvalidationPct) : (1 + volInvalidationPct));
      } else {
        const invDistance = Math.abs(invalidationLevel - currentPrice) / currentPrice;
        if (invDistance < MIN_INVALIDATION_PCT) {
          invalidationLevel = currentPrice * (aiResult.direction === 'LONG' ? (1 - MIN_INVALIDATION_PCT) : (1 + MIN_INVALIDATION_PCT));
        } else if (invDistance > 0.08) {
          invalidationLevel = currentPrice * (aiResult.direction === 'LONG' ? (1 - volInvalidationPct) : (1 + volInvalidationPct));
        }
      }

      // V3: Save via PredictionRepository
      const predictionId = await this.savePredictionV3(
        brief.symbol,
        aiResult.direction!,
        aiResult.targetPrice ?? currentPrice * (aiResult.direction === 'LONG' ? 1.04 : 0.96),
        invalidationLevel,
        aiResult.confidence ?? 'MEDIUM',
        undefined, // numericConfidence
        aiResult.reasoning,
        undefined, // thesisTtl
        undefined, // entryZoneHigh
        undefined, // entryZoneLow
        brief.timeframe || '1h',
        undefined, // gateScore — AI path doesn't compute gate score
      );

      if (predictionId) {
        logInfo('[ScannerWorkerV3] AI prediction saved for ' + brief.symbol + ': ' + aiResult.direction);
      }
    } catch (err) {
      logError('[ScannerWorkerV3] Failed to create AI prediction for ' + brief.symbol, err);
      await this.createPredictionFromTechnical(brief);
    }
  }

  /**
   * Fallback: create prediction from technical indicators (no AI)
   */
  private async createPredictionFromTechnical(brief: MarketBrief): Promise<void> {
    const sessionId = createSessionId(brief.symbol);

    try {
      const { indicators, triggersMatched } = brief;
      const currentPrice = brief.recentCandles?.[brief.recentCandles.length - 1]?.close ?? 0;
      if (!currentPrice) {
        logWarn('[ScannerWorkerV3] No price data for ' + brief.symbol + ' — skipping');
        return;
      }

      const rsi = indicators.rsi ?? 50;
      const adx = indicators.adx ?? 0;
      const volumeRatio = indicators.volumeRatio ?? 1;
      const triggersCount = triggersMatched?.length ?? 0;

      let direction: 'LONG' | 'SHORT' | 'SKIP' = 'SKIP';
      let confidence: 'HIGH' | 'MEDIUM' | 'LOW' = 'LOW';

      if (rsi < 40) {
        direction = 'LONG';
        confidence = (rsi < 35 || volumeRatio > 2.0 || triggersCount >= 3) ? 'HIGH' : (rsi < 40 || volumeRatio > 1.5 || triggersCount >= 2) ? 'MEDIUM' : 'LOW';
      } else if (rsi > 60) {
        // Reduced from 65 → 60 to capture more SHORT signals in sideways markets
        direction = 'SHORT';
        confidence = (rsi > 65 || volumeRatio > 2.0 || triggersCount >= 3) ? 'HIGH' : (rsi > 60 || volumeRatio > 1.5 || triggersCount >= 2) ? 'MEDIUM' : 'LOW';
      } else if (volumeRatio > 1.5 && triggersCount >= 2) {
        // Neutral RSI with volume/trigger spike → generate signal based on volume direction
        // Volume surge often precedes price movement; use ADX for directional bias
        if (adx > 25) {
          // Strong trend exists → follow trend direction
          direction = adx > 0 ? 'SHORT' : 'LONG';
          confidence = 'MEDIUM';
          logInfo('[ScannerWorkerV3] ' + brief.symbol + ': Neutral RSI (' + rsi + ') but strong ADX (' + adx + ') + volume spike → ' + direction);
        } else {
          // Weak trend + volume spike → wait for clearer signal
          logInfo('[ScannerWorkerV3] ' + brief.symbol + ': Volume/trigger spike but RSI neutral (' + rsi + '), ADX weak (' + adx + ') — skipping');
          direction = 'SKIP';
        }
      }

      if (direction === 'SKIP') {
        logInfo('[ScannerWorkerV3] ' + brief.symbol + ': Neutral setup — skipping');
        return;
      }

      const atrPercent = indicators.atrPercent ?? 2.0;
      const volInvalidationPct = computeInvalidation(atrPercent);

      const targetPrice = direction === 'LONG' ? currentPrice * 1.04 : currentPrice * 0.96;
      const invalidationLevel = direction === 'LONG' ? currentPrice * (1 - volInvalidationPct) : currentPrice * (1 + volInvalidationPct);

      const predictionId = await this.savePredictionV3(
        brief.symbol,
        direction,
        targetPrice,
        invalidationLevel,
        confidence,
        undefined,
        'Technical: RSI=' + rsi + ', ADX=' + adx + ', Vol=' + volumeRatio + 'x | Triggers: ' + (triggersMatched?.join(', ') || 'none'),
        undefined,
        undefined,
        undefined,
        '1h',
        undefined, // gateScore — technical path doesn't compute gate score
      );

      if (predictionId) {
        logInfo('[ScannerWorkerV3] Saved technical prediction for ' + brief.symbol + ': ' + direction + ' (RSI: ' + rsi + ')');
      }
    } catch (err) {
      logError('[ScannerWorkerV3] Failed to create prediction for ' + brief.symbol, err);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // runCycle — Main orchestration (copied from V2 scannerWorker.ts)
  // ═══════════════════════════════════════════════════════════════

  async runCycle(): Promise<void> {
    const cycleStart = Date.now();
    this._cycleCount++;
    logDebug('[ScannerWorkerV3] Starting cycle with BATCH mode...');

    try {
      // 1. FETCH CANDIDATES
      const candidates = await this.scanMarket();
      logDebug(`[ScannerWorkerV3] Fetched ${candidates.length} symbols`);

      if (candidates.length === 0) {
        logDebug('[ScannerWorkerV3] No candidates — skipping cycle');
        return;
      }

      // 2. PHASE 0 — MARKET DIRECTION SETTER
      const firstBrief = candidates[0];
      let fearGreed = 30;
      try {
        const altResponse = await fetch('https://api.alternative.me/fng/?limit=1', {
          signal: AbortSignal.timeout(8000),
        });
        if (altResponse.ok) {
          const json = await altResponse.json() as { data: Array<{ value: string }> };
          if (json.data && json.data.length > 0) {
            fearGreed = parseInt(json.data[0].value, 10);
          }
        }
      } catch { /* using default */ }

      const btcRef = await this.fetchBtcReference();

      // Direction detection — dùng injected detector hoặc tự tạo fallback
      if (!this.directionDetector) {
        this.directionDetector = new MarketDirectionDetector();
      }

      const btcCtx = {
        btcTrend: btcRef?.trend ?? firstBrief?.btcReference?.trend ?? 'NEUTRAL',
        btcChange4h: btcRef?.change4h ?? firstBrief?.btcReference?.change4h ?? 0,
        btcRsi: btcRef?.rsi ?? firstBrief?.btcReference?.rsi ?? 50,
        btcOrderbookImbalance: (btcRef as any)?.orderbookImbalance ?? 0,
        fundingRate: firstBrief?.marketContext?.fundingRate ?? 0,
      };

      const directionResult = this.directionDetector.calculateDirection(btcCtx);
      this.directionResult = directionResult;

      let marketDirection: MarketDirection | undefined;
      if (directionResult.label === 'BULLISH' && directionResult.netDirection > 0.15) {
        marketDirection = {
          bias: 'ONLY_LONG',
          confidence: directionResult.confidence > 0.6 ? 'HIGH' : directionResult.confidence > 0.3 ? 'MEDIUM' : 'LOW',
          keySignals: directionResult.bullishEvidence.filter(e => e.probability > 0.4).map(e => e.name),
          riskFactors: directionResult.bearishEvidence.filter(e => e.probability > 0.4).map(e => e.name),
          reasoning: `P(bull)=${directionResult.probBullish.toFixed(2)}, P(bear)=${directionResult.probBearish.toFixed(2)}, net=${directionResult.netDirection.toFixed(2)}`,
        };
      } else if (directionResult.label === 'BEARISH' && directionResult.netDirection < -0.15) {
        marketDirection = {
          bias: 'ONLY_SHORT',
          confidence: directionResult.confidence > 0.6 ? 'HIGH' : directionResult.confidence > 0.3 ? 'MEDIUM' : 'LOW',
          keySignals: directionResult.bearishEvidence.filter(e => e.probability > 0.4).map(e => e.name),
          riskFactors: directionResult.bullishEvidence.filter(e => e.probability > 0.4).map(e => e.name),
          reasoning: `P(bull)=${directionResult.probBullish.toFixed(2)}, P(bear)=${directionResult.probBearish.toFixed(2)}, net=${directionResult.netDirection.toFixed(2)}`,
        };
      } else {
        marketDirection = {
          bias: 'SIDEWAYS',
          confidence: 'MEDIUM',
          keySignals: directionResult.label === 'CONFLICT' ? ['Conflicting signals — volatile'] : ['No clear direction'],
          riskFactors: directionResult.label === 'CONFLICT' ? ['Market volatile, direction unclear'] : [],
          reasoning: `P(bull)=${directionResult.probBullish.toFixed(2)}, P(bear)=${directionResult.probBearish.toFixed(2)}, net=${directionResult.netDirection.toFixed(2)} [${directionResult.label}]`,
        };
      }
      this.marketDirectionBias = marketDirection.bias;

      logInfo(`[ScannerWorkerV3] ${this.directionDetector.formatResult(directionResult)}`);

      // 3. SPLIT INTO BATCHES (2 symbols/batch)
      const BATCH_SIZE = 2;
      const batches = splitChunks(candidates, BATCH_SIZE);
      logInfo(`[ScannerWorkerV3] Split into ${batches.length} batches (${BATCH_SIZE} symbols/batch)`);

      const allQualified: QualifiedSymbol[] = [];

      // 4. GATE PHASE — loop batches
      for (let i = 0; i < batches.length; i++) {
        const batch = batches[i];
        logInfo(`[ScannerWorkerV3] Gate batch ${i + 1}/${batches.length}...`);

        const gateResults = await this.batchGateEvaluate(batch, marketDirection?.bias);

        gateResults.forEach(r => {
          const status = r.score >= 5 && r.signalType !== 'NONE' && r.signalType !== undefined ? 'QUALIFIED' : 'REJECTED';
          logInfo(`[ScannerWorkerV3] ${status} ${r.symbol}: score=${r.score}/10, signal=${r.signalType} — ${r.reason.slice(0, 100)}`);
        });

        const qualified = gateResults
          .filter(r => r.score >= 5 && r.signalType !== 'NONE' && r.signalType !== undefined)
          .map(r => {
            const briefClone = r.brief ? JSON.parse(JSON.stringify(r.brief)) as MarketBrief : undefined;
            logInfo(`[ScannerWorkerV3] Qualified: ${r.symbol} score=${r.score}, signal=${r.signalType}, brief=${briefClone ? 'cloned' : 'MISSING'}`);
            return {
              symbol: r.symbol,
              brief: briefClone!,
              score: r.score,
              reasoning: r.reason,
              signalType: r.signalType,
            };
          })
          .filter(q => {
            if (!q.brief) {
              logWarn(`[ScannerWorkerV3] Filtered out ${q.symbol} due to missing brief`);
              return false;
            }
            return true;
          });

        allQualified.push(...qualified);
        logInfo(`[ScannerWorkerV3] allQualified now has ${allQualified.length} symbols`);
        logInfo(`[ScannerWorkerV3] Gate batch ${i + 1} done: ${qualified.length}/${batch.length} qualified`);

        // Clear briefs of rejected symbols only
        gateResults.forEach(r => {
          if (r.score < 5 || r.signalType === 'NONE' || r.signalType === undefined) {
            if (r.brief) {
              this.clearBrief(r.brief);
              r.brief = null as any;
            }
          }
        });

      }

      // 5. LEAD PHASE — loop qualified batches
      if (allQualified.length > 0) {
        // Convert QualifiedSymbol → GateResult for batchLeadEvaluate
        const qualifiedGateResults: GateResult[] = allQualified.map(q => ({
          symbol: q.symbol,
          score: q.score,
          signalType: q.signalType ?? 'NONE',
          reason: q.reasoning,
          brief: q.brief,
        }));

        const leadBatches = splitChunks(qualifiedGateResults, BATCH_SIZE);
        logInfo(`[ScannerWorkerV3] Lead phase: ${allQualified.length} symbols in ${leadBatches.length} batches`);

        for (let i = 0; i < leadBatches.length; i++) {
          const batch = leadBatches[i];
          logInfo(`[ScannerWorkerV3] Lead batch ${i + 1}/${leadBatches.length}...`);

          const leadResults = await this.batchLeadEvaluate(batch);

          const actionableResults = leadResults.filter(r => r.direction !== 'SKIP');
          const skipCount = leadResults.length - actionableResults.length;
          if (skipCount > 0) {
            const skipSymbols = leadResults.filter(r => r.direction === 'SKIP').map(r => r.symbol);
            logInfo(`[ScannerWorkerV3] ${skipCount} symbols skipped (AI chose SKIP): ${skipSymbols.join(', ')}`);
          }

          await this.savePredictionsV3(actionableResults);

          logInfo(`[ScannerWorkerV3] Lead batch ${i + 1} done: ${actionableResults.length} predictions saved, ${skipCount} skipped`);

          // Clear briefs after Lead batch
          batch.forEach(r => {
            if (r.brief) {
              this.clearBrief(r.brief);
              r.brief = null as any;
            }
          });

        }
      } else {
        logInfo('[ScannerWorkerV3] No qualified symbols — skipping Lead phase');
      }

      allQualified.length = 0;
      this.clearAllBriefs(candidates);
      logInfo('[ScannerWorkerV3] Cleared all MarketBrief objects');

      // Clear controller global state
      if (this.controllerProxy && typeof (this.controllerProxy as any).clearGlobalState === 'function') {
        (this.controllerProxy as any).clearGlobalState();
      }


      logInfo('[ScannerWorkerV3] Cycle completed, memory managed by runtime');

      const cycleDuration = Date.now() - cycleStart;
      logInfo(`[ScannerWorkerV3] === Cycle completed in ${cycleDuration}ms ===`);

    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      logError('[ScannerWorkerV3] Cycle failed', error);
      throw new Error(msg);
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // scanMarket — Fetch candidate symbols (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  private async scanMarket(): Promise<MarketBrief[]> {
    try {
      const discovery = this.appConfig.scanner.discovery;

      // Phase 3 Dynamic Risk: Fetch closed trades for symbol classification
      const performanceMap = await this.fetchSymbolPerformance();

      if (discovery.enabled) {
        logInfo('[ScannerWorkerV3] Using SymbolFilter to discover symbols...');
        const filterResult = await this.symbolFilter.filter(
          discovery.filter.primary,
          this.appConfig.scanner.timeframes.primary,
          discovery.baseSymbols,
        );

        let symbols = filterResult.symbols.slice(0, discovery.maxSymbols);

        // Phase 3 Dynamic Risk: Apply risk-based filtering (replaces hard blacklist)
        symbols = this.applyRiskFilter(symbols, performanceMap);

        logInfo('[ScannerWorkerV3] ' + symbols.length + ' symbols from SymbolFilter: ' + symbols.join(', '));

        const briefs: MarketBrief[] = [];
        for (const symbol of symbols) {
          try {
            const { brief } = await this.scanner.scanSymbol(symbol);
            if (brief) { briefs.push(brief); }
          } catch (err) {
            logWarn('[ScannerWorkerV3] Failed to scan ' + symbol, err);
          }
        }
        return briefs;
      }

      let symbols = this.appConfig.scanner.symbols;

      // Phase 3 Dynamic Risk: Apply risk-based filtering (replaces hard blacklist)
      symbols = this.applyRiskFilter(symbols, performanceMap);

      logInfo('[ScannerWorkerV3] Using static symbol list: ' + symbols.join(', '));
      const briefs: MarketBrief[] = [];
      for (const symbol of symbols) {
        try {
          const { brief } = await this.scanner.scanSymbol(symbol);
          if (brief) { briefs.push(brief); }
        } catch (err) {
          logWarn('[ScannerWorkerV3] Failed to scan ' + symbol, err);
        }
      }
      return briefs;
    } catch (err) {
      logWarn('[ScannerWorkerV3] Failed to scan market', err);
      return [];
    }
  }

  /**
   * Phase 3 Dynamic Risk: Fetch closed trades and compute per-symbol performance.
   * Returns empty map if trade repo not available (falls back to allowing all symbols).
   */
  private async fetchSymbolPerformance(): Promise<Map<string, SymbolPerformance>> {
    if (!this.tradeRepo) {
      logWarn('[ScannerWorkerV3] Trade repo not set — skipping symbol risk classification');
      return new Map();
    }

    try {
      // Fetch closed trades from last 30 days for performance analysis
      const since = new Date();
      since.setDate(since.getDate() - 30);
      const trades = await this.tradeRepo.getTradeHistory(this.userId);
      const closedTrades = trades
        .filter(t => t.closedAt && new Date(t.closedAt) >= since)
        .map(t => ({
          symbol: t.symbol,
          pnlPct: typeof t.pnlPct === 'string' ? parseFloat(t.pnlPct) : (t.pnlPct ?? 0),
          closedAt: new Date(t.closedAt!),
          side: t.side ?? 'LONG',
        }));

      if (closedTrades.length > 0) {
        const perfMap = computeSymbolPerformance(closedTrades);
        logInfo(`[ScannerWorkerV3] SymbolRisk: computed performance for ${perfMap.size} symbols from ${closedTrades.length} closed trades`);
        return perfMap;
      }

      logInfo('[ScannerWorkerV3] SymbolRisk: no closed trades in last 30 days — all symbols default to MID');
      return new Map();
    } catch (err) {
      logWarn('[ScannerWorkerV3] SymbolRisk: failed to fetch trade history, skipping classification', err);
      return new Map();
    }
  }

  /**
   * Phase 3 Dynamic Risk: Classify symbols and filter out FREEZE tier.
   * Returns filtered symbol list (FREEZE symbols removed).
   * Logs tier summary for monitoring.
   */
  private applyRiskFilter(
    symbols: string[],
    performanceMap: Map<string, SymbolPerformance>,
  ): string[] {
    if (performanceMap.size === 0) {
      // No trade data → all symbols default to MID (pass through)
      logInfo('[ScannerWorkerV3] SymbolRisk: no performance data — all symbols MID tier (pass through)');
      return symbols;
    }

    const riskMap = classifyAllSymbols(symbols, performanceMap);
    const { symbols: filtered, frozenSymbols, tierSummary } = filterFreezeSymbols(symbols, riskMap);

    if (frozenSymbols.length > 0) {
      logInfo(`[ScannerWorkerV3] SymbolRisk: FREEZE filtered ${frozenSymbols.length} symbols (${frozenSymbols.join(', ')}) | ${tierSummary}`);
    } else {
      logInfo(`[ScannerWorkerV3] SymbolRisk: ${tierSummary} — no symbols frozen`);
    }

    return filtered;
  }

  // ═══════════════════════════════════════════════════════════════
  // fetchBtcReference — BTC data for direction detection (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  private async fetchBtcReference(): Promise<BtcReference | null> {
    const btcSymbol = 'BTC/USDT:USDT';
    try {
      const candles4h = await this.adapter.fetchOHLCV(btcSymbol, '4h', undefined, 50);
      if (candles4h.length < 20) return null;

      const closes = candles4h.map(c => c.close);
      const lastPrice = closes[closes.length - 1];
      const price4hAgo = closes[closes.length - 2];

      const rsi = computeQuickRsi(closes, 14);

      await this.sleep(300);
      const candles1h = await this.adapter.fetchOHLCV(btcSymbol, '1h', undefined, 30);
      const closes1h = candles1h.map(c => c.close);
      const change1h = closes1h.length >= 2
        ? ((closes1h[closes1h.length - 1] - closes1h[closes1h.length - 2]) / closes1h[closes1h.length - 2]) * 100
        : 0;
      const change4h = ((lastPrice - price4hAgo) / price4hAgo) * 100;
      const price24hAgo = closes1h.length >= 25
        ? closes1h[closes1h.length - 25]
        : closes[0];
      const change24h = ((lastPrice - price24hAgo) / price24hAgo) * 100;

      const shortTermBullish = change4h > 0;
      const mediumTermBullish = change24h > 0;
      const trend = (shortTermBullish && mediumTermBullish) ? 'BULLISH' as const
        : (!shortTermBullish && !mediumTermBullish) ? 'BEARISH' as const
        : 'NEUTRAL' as const;

      logInfo(`[ScannerWorkerV3] BTC ref: $${lastPrice.toFixed(0)} | RSI=${rsi.toFixed(0)} | trend=${trend} | 1h=${change1h.toFixed(2)}% | 4h=${change4h.toFixed(2)}% | 24h=${change24h.toFixed(2)}%`);

      return {
        price: lastPrice,
        change1h,
        change4h,
        change24h,
        rsi,
        trend,
        fetchedAt: Date.now(),
      };
    } catch (err) {
      logWarn(`[ScannerWorkerV3] BTC reference fetch failed: ${(err as Error).message}`);
      return null;
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // quickRsi — Pure function (copied from V2)
  // ═══════════════════════════════════════════════════════════════


  // ═══════════════════════════════════════════════════════════════
  // sleep — Utility (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  private sleep(ms: number): Promise<void> {
    return new Promise(resolve => setTimeout(resolve, ms));
  }

  // ═══════════════════════════════════════════════════════════════
  // BATCH GATE EVALUATION (copied from V2 with minor adjustments)
  // ═══════════════════════════════════════════════════════════════

  async batchGateEvaluate(briefs: MarketBrief[], marketBias?: 'ONLY_LONG' | 'ONLY_SHORT' | 'SIDEWAYS'): Promise<GateResult[]> {
    const BATCH_SIZE = 6;
    logInfo('[ScannerWorkerV3] BatchGate: ' + briefs.length + ' symbols...');

    if (briefs.length === 0) return [];

    let fearGreed = 50;
    try {
      const altResponse = await fetch('https://api.alternative.me/fng/?limit=1', {
        signal: AbortSignal.timeout(8000),
      });
      if (altResponse.ok) {
        const json = await altResponse.json() as { data: Array<{ value: string }> };
        if (json.data && json.data.length > 0) {
          fearGreed = parseInt(json.data[0].value, 10);
        }
      }
    } catch {
      // Using default=50
    }

    const batches: MarketBrief[][] = [];
    for (let i = 0; i < briefs.length; i += BATCH_SIZE) {
      batches.push(briefs.slice(i, i + BATCH_SIZE));
    }

    const allResults: GateResult[] = [];
    for (const batch of batches) {
      const batchResults = await this.fallbackGateBatch(batch, marketBias, fearGreed);
      allResults.push(...batchResults);
    }

    logInfo('[ScannerWorkerV3] BatchGate total: ' + allResults.length + ' symbols');
    return allResults;
  }

  private async fallbackGateBatch(briefs: MarketBrief[], marketBias?: 'ONLY_LONG' | 'ONLY_SHORT' | 'SIDEWAYS', fearGreed?: number): Promise<GateResult[]> {
    const regime = await this.regimeDetector?.getRegime();
    const thresholds = this.regimeDetector?.getThresholds(regime?.type);
    // 2026-08-04: Floor raised 5→7 (quality filter — gate scores 5-6 are noise)
    // Score 7 = edge 0.15, passes SIDEWAYS MIN_EDGE. Below 7 = too weak.
    let minScore = Math.max(7, thresholds?.score ?? 7);

    const btcRegime = briefs[0]?.marketRegime?.regime;
    const btcRefTrend = briefs[0]?.btcReference?.trend;
    const btcTrend = btcRegime || btcRefTrend || 'UNKNOWN';

    const biasInfo = marketBias ? ` | Direction: ${marketBias}` : '';
    logInfo(`[ScannerWorkerV3] Market Regime: ${regime?.type || 'UNKNOWN'} | BTC Trend: ${btcTrend}${biasInfo} | Min Score: ${minScore}`);

    const effectiveBias = marketBias ?? this.marketDirectionBias;

    // MFR adjustment
    let mfrAdjustment = 0;
    let mfrTotalRisk = 0;
    let mfrLabel = '';
    let mfrEvidenceJson = '';
    if (this.regimeDetector) {
      const btcCandles = await this.fetchBtcCandlesForMfr();
      const mfrResult = this.regimeDetector.calculateMarketRisk(
        btcCandles,
        briefs[0]?.marketContext,
        fearGreed,
        effectiveBias,
      );
      mfrAdjustment = mfrResult.thresholdAdjustment;
      mfrTotalRisk = mfrResult.totalRisk;
      mfrLabel = mfrResult.label;
      mfrEvidenceJson = JSON.stringify(mfrResult.evidenceResults.map(ev => ({
        id: ev.id, name: ev.name, probability: ev.probability, weight: ev.weight, triggered: ev.probability > 0.5,
      })));
      logInfo(`[ScannerWorkerV3] MFR: ${mfrResult.label} (P=${mfrResult.totalRisk.toFixed(3)}) → adjustment ${mfrAdjustment >= 0 ? '+' : ''}${mfrAdjustment}`);
    }

    const results: GateResult[] = [];
    const auditCollector = auditService.getCollector();

    for (const brief of briefs) {
      // Use symbol-level regime from scanner (not market-level from regimeDetector).
      // Market regime (e.g. STRONG_TREND) ≠ symbol regime (e.g. SIDEWAYS).
      // Symbol-level regime correctly identifies SIDEWAYS altcoins even when BTC trends.
      const symbolRegime = brief.marketRegime?.regime;
      const effectiveRegime = symbolRegime === 'SIDEWAYS' ? 'SIDEWAYS' : regime?.type;
      const { score, evidenceBreakdown } = calcGateScore(brief, btcTrend, fearGreed, effectiveRegime);
      const adjustedScore = score + mfrAdjustment;
      const passed = adjustedScore >= minScore;
      const signalType = passed ? detectSignal(brief) : 'NONE';

      // Scoring Bridge: Compare simplified vs scoring engine
      if (brief) {
        try {
          const mfrForBridge: import('../domains/market/types').MFRResult = {
            totalRisk: mfrTotalRisk,
            label: (mfrLabel || 'MODERATE') as any,
            adjustment: mfrAdjustment,
            evidence: [],
          };
          const engineComparison = runScoringBridge(
            brief.symbol,
            brief,
            mfrForBridge,
            adjustedScore,
            defaultSignalConfig
          );
          if (engineComparison) {
            auditCollector.pushEngineComparison(brief.symbol, this._cycleCount, engineComparison);
            const delta = engineComparison.engineScore - engineComparison.simplifiedScore;
            if (Math.abs(delta) > 1) {
              logInfo(`[ScannerWorkerV3] Scoring Bridge: ${brief.symbol} simplified=${engineComparison.simplifiedScore.toFixed(2)} engine=${engineComparison.engineScore.toFixed(2)} delta=${delta.toFixed(2)}`);
            }
          }
        } catch (err) {
          logDebug(`[ScannerWorkerV3] Scoring Bridge failed for ${brief.symbol}:`, err);
        }
      }

      // Build gate audit data for all symbols
      const gateAuditData: GateAuditData = {
        rawScore: score,
        mfrLabel: mfrLabel || 'MODERATE',
        mfrAdjustment,
        finalScore: adjustedScore,
        threshold: minScore,
        passed,
        signalType,
        marketDirectionBias: effectiveBias ?? 'SIDEWAYS',
        evidenceBreakdown,
      };
      auditCollector.pushGateData(brief.symbol, this._cycleCount, gateAuditData);

      if (passed) {
        results.push({
          symbol: brief.symbol,
          score: adjustedScore,
          signalType,
          reason: `Gate passed: score=${adjustedScore.toFixed(1)} >= ${minScore}`,
          brief,
        });

        // Store MFR data for later
        this.lastMfrResult = { totalRisk: mfrTotalRisk, label: mfrLabel, adjustment: mfrAdjustment, evidenceJson: mfrEvidenceJson };

        await this.notifyGateResult(brief.symbol, adjustedScore, 'PASS', `Score: ${adjustedScore.toFixed(1)}`);
      } else {
        // Audit: symbol skipped at gate
        const skippedRecord = auditCollector.finalizeSkipped(
          brief.symbol,
          this._cycleCount,
          `gate_failed: score=${adjustedScore.toFixed(1)} < ${minScore}`,
        );
        if (skippedRecord) {
          auditService.persist(skippedRecord);
        }

        results.push({
          symbol: brief.symbol,
          score: adjustedScore,
          signalType: 'NONE',
          reason: `Below threshold: ${adjustedScore.toFixed(1)} < ${minScore}`,
        });
      }
    }

    return results;
  }

  // ═══════════════════════════════════════════════════════════════
  // BATCH LEAD ANALYSIS (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  async batchLeadEvaluate(qualifiedSymbols: GateResult[]): Promise<LeadResult[]> {
    const BATCH_SIZE = 3;

    logInfo('[ScannerWorkerV3] BatchLead: ' + qualifiedSymbols.length + ' qualified symbols...');
    if (qualifiedSymbols.length === 0) return [];

    const passedSymbols = qualifiedSymbols.filter(r => r.brief);
    const batches = splitChunks(passedSymbols, BATCH_SIZE);

    const allResults: LeadResult[] = [];

    for (let i = 0; i < batches.length; i++) {
      const batch = batches[i];
      logInfo(`[ScannerWorkerV3] BatchLead: Processing batch ${i + 1}/${batches.length}...`);

      const batchResults = await this.fallbackLeadBatch(batch);
      allResults.push(...batchResults);

    }

    logInfo('[ScannerWorkerV3] BatchLead total: ' + allResults.length + ' results');
    return allResults;
  }

  private async fallbackLeadBatch(batch: GateResult[]): Promise<LeadResult[]> {
    const results: LeadResult[] = [];
    const netDir = this.directionResult?.netDirection ?? 0;
    const mfrLabel = this.lastMfrResult?.label ?? 'MODERATE';

    for (const gateResult of batch) {
      const brief = gateResult.brief;
      if (!brief) continue;

      try {
        const currentPrice = brief.recentCandles?.[brief.recentCandles.length - 1]?.close ?? 0;
        if (!currentPrice) continue;

        const decision = this.runDecisionTree(gateResult, currentPrice, netDir, mfrLabel);
        if (decision === null || decision.direction === 'SKIP') continue;

        results.push(decision);
        logInfo(
          `[ScannerWorkerV3] ${brief.symbol}: ${decision.direction} conf=${decision.numericConfidence.toFixed(2)} — ${decision.reasoning}`,
        );
      } catch (err) {
        logError(`[ScannerWorkerV3] Lead analysis failed for ${gateResult.symbol}`, err);
      }
    }

    return results;
  }

  // ═══════════════════════════════════════════════════════════════
  // Deterministic Decision Tree — Layer 4 spec
  // ═══════════════════════════════════════════════════════════════

  private runDecisionTree(
    gate: GateResult,
    price: number,
    netDirection: number,
    mfrLabel: string,
  ): LeadResult | null {
    const { signalType, score } = gate;
    const brief = gate.brief!;
    const ind = brief.indicators;
    const auditCollector = auditService.getCollector();

    // ─── Step 1: Signal-Direction Alignment (Evidence 1) ───
    const alignment = this.checkAlignment(signalType, netDirection);
    if (alignment === 'SKIP' || alignment === 'CONFLICT') {
      logInfo(
        `[ScannerWorkerV3] ${brief.symbol}: SKIP — alignment=${alignment} (signal=${signalType}, netDir=${netDirection.toFixed(2)})`,
      );
      // Audit: decision tree skip
      auditCollector.pushDecisionData(brief.symbol, this._cycleCount, {
        alignment,
        netDirection,
        regimeResult: 'SKIP',
        confirmations: { volume: false, mtf: false, sr: false, total: 0 },
        confidence: 0,
        skipped: true,
        skipReason: `alignment_${alignment.toLowerCase()}`,
      });
      const skippedRecord = auditCollector.finalizeSkipped(
        brief.symbol,
        this._cycleCount,
        `decision_skipped: alignment=${alignment}`,
      );
      if (skippedRecord) {
        auditService.persist(skippedRecord);
      }
      return null;
    }

    // ─── Step 2: Regime Risk Gate (Evidence 2) ───
    // REJECT if: MFR=HIGH AND alignment=WEAK
    if (mfrLabel === 'HIGH' && alignment === 'WEAK') {
      logInfo(`[ScannerWorkerV3] ${brief.symbol}: SKIP — HIGH risk + WEAK signal`);
      // Audit: regime risk gate skip
      auditCollector.pushDecisionData(brief.symbol, this._cycleCount, {
        alignment,
        netDirection,
        regimeResult: 'SKIP',
        confirmations: { volume: false, mtf: false, sr: false, total: 0 },
        confidence: 0,
        skipped: true,
        skipReason: 'high_risk_weak_signal',
      });
      const skippedRecord = auditCollector.finalizeSkipped(
        brief.symbol,
        this._cycleCount,
        `decision_skipped: HIGH risk + WEAK signal`,
      );
      if (skippedRecord) {
        auditService.persist(skippedRecord);
      }
      return null;
    }

    // ─── Step 3: Count Confirmations (Evidence 3 + 4 + 5) ───
    const volRatio = ind?.volumeRatio ?? 1;
    const adx = ind?.adx ?? 0;
    const volOk = volRatio > 1.2; // Evidence 3: Volume Confirmation

    // Evidence 4: MTF Consensus — check multi-TF snapshots or fallback to ADX
    const mtfAligned = this.checkMtfConsensus(brief, adx);

    // Evidence 5: S/R Proximity
    const ema50 = ind?.ema50 ?? 0;
    const ema200 = ind?.ema200 ?? 0;
    const srOk = this.checkSrProximity(price, ema50, ema200);

    const confirms = [volOk, mtfAligned, srOk].filter(Boolean).length;
    const isStrong = alignment !== 'WEAK' && score >= 7;

    // ─── Step 4: Confidence Calculation ───
    let confidence: number;
    if (confirms >= 2 && isStrong) {
      confidence = 0.6 + confirms * 0.1; // 0.8-0.9
    } else if (confirms >= 1 && mfrLabel !== 'HIGH' && score >= 5) {
      confidence = 0.45;
    } else {
      logInfo(
        `[ScannerWorkerV3] ${brief.symbol}: SKIP — confirms=${confirms} strong=${isStrong} mfr=${mfrLabel} score=${score}`,
      );
      // Audit: insufficient confirmations
      auditCollector.pushDecisionData(brief.symbol, this._cycleCount, {
        alignment,
        netDirection,
        regimeResult: 'SKIP',
        confirmations: { volume: volOk, mtf: mtfAligned, sr: srOk, total: confirms },
        confidence: 0,
        skipped: true,
        skipReason: `insufficient_confirmations:confirms=${confirms},strong=${isStrong}`,
      });
      const skippedRecord = auditCollector.finalizeSkipped(
        brief.symbol,
        this._cycleCount,
        `decision_skipped: confirms=${confirms}, strong=${isStrong}`,
      );
      if (skippedRecord) {
        auditService.persist(skippedRecord);
      }
      return null;
    }

    confidence = Math.min(confidence, 0.95);

    // Audit: decision tree passed
    auditCollector.pushDecisionData(brief.symbol, this._cycleCount, {
      alignment,
      netDirection,
      regimeResult: 'PROCEED',
      confirmations: { volume: volOk, mtf: mtfAligned, sr: srOk, total: confirms },
      confidence,
      skipped: false,
    });

    // ─── Step 5: Prediction Builder ───
    const direction = alignment === 'WEAK' ? this.inferDirection(signalType, netDirection) : alignment;
    const atr1h = this.estimateAtr(brief, price);
    const entryZone = direction === 'LONG'
      ? { high: price, low: price - atr1h * 1.5 }
      : { high: price + atr1h * 1.5, low: price };
    const invalidationLevel = direction === 'LONG'
      ? price - atr1h * 2
      : price + atr1h * 2;

    // G3 FIX: Cap target price at reasonable % range to avoid absurd TP for high-ATR coins
    // ATR-based: price ± atr1h * 3, but capped at ±15% max for SHORT, +20% max for LONG
    const rawTarget = direction === 'LONG'
      ? price + atr1h * 3
      : price - atr1h * 3;
    const maxLongPct = 0.20;  // +20% max for LONG
    const maxShortPct = 0.15; // -15% max for SHORT (SHORT has less upside room)
    const cappedTarget = direction === 'LONG'
      ? Math.min(rawTarget, price * (1 + maxLongPct))
      : Math.max(rawTarget, price * (1 - maxShortPct));
    const targetPrice = cappedTarget;

    const confirmLabels = [
      `vol:${volOk ? 'Y' : 'N'}`,
      `mtf:${mtfAligned ? 'Y' : 'N'}`,
      `sr:${srOk ? 'Y' : 'N'}`,
    ].join(' ');

    return {
      symbol: brief.symbol,
      direction,
      confidence: classifyConfidence(confidence),
      numericConfidence: confidence,
      targetPrice,
      invalidationLevel,
      reasoning: `${signalType} + ${confirms}/3 confirms (${confirmLabels}) — ${mfrLabel} risk, score=${score}`,
      currentPrice: price,
      thesisTtl: brief.timeframe === '15m' ? '60' : brief.timeframe === '4h' ? '240' : '120',
      entryZone,
      atrPercent: brief.indicators?.atrPercent,
      // L8
      gateScore: score,
      signalType,
      evidenceScores: this.computeEvidenceScores(brief),
    };
  }

  /** Step 1: Signal-Direction Alignment table */
  private checkAlignment(
    signalType: GateSignalType,
    netDir: number,
  ): 'LONG' | 'SHORT' | 'WEAK' | 'CONFLICT' | 'SKIP' {
    switch (signalType) {
      case 'OVERSOLD':
        if (netDir > 0.1) return 'LONG';
        if (netDir < -0.3) return 'CONFLICT';
        return 'WEAK';
      case 'OVERBOUGHT':
        if (netDir < -0.1) return 'SHORT';
        if (netDir > 0.3) return 'CONFLICT';
        return 'WEAK';
      case 'VOLUME_SPIKE':
        if (netDir > 0.15) return 'LONG';
        if (netDir < -0.15) return 'SHORT';
        return 'WEAK';
      case 'BREAKOUT':
        if (netDir > 0.1) return 'LONG';
        if (netDir < -0.1) return 'SHORT';
        return 'WEAK';
      default:
        return 'SKIP';
    }
  }

  /**
   * Infer direction when alignment is WEAK (used as fallback).
   * Signal type MUST override netDir for mean-reversion signals.
   * OVERBOUGHT → SHORT (expect pullback), OVERSOLD → LONG (expect bounce).
   */
  private inferDirection(signalType: GateSignalType, netDir: number): 'LONG' | 'SHORT' {
    // Mean-reversion signals override netDir
    if (signalType === 'OVERBOUGHT') return 'SHORT';
    if (signalType === 'OVERSOLD') return 'LONG';

    // Momentum signals follow netDir
    if (signalType === 'BREAKOUT') return netDir > 0 ? 'LONG' : 'SHORT';
    if (signalType === 'VOLUME_SPIKE') return netDir > 0 ? 'LONG' : 'SHORT';

    // Fallback (signalType === 'NONE'): default SHORT
    return 'SHORT';
  }

  /** Evidence 4: MTF Consensus — 1h+4h aligned + ADX > 20 */
  private checkMtfConsensus(brief: import('../types/market').MarketBrief, adx: number): boolean {
    if (brief.multiTf && brief.multiTf.length >= 2) {
      const h1 = brief.multiTf.find(t => t.timeframe === '1h');
      const h4 = brief.multiTf.find(t => t.timeframe === '4h');
      if (h1 && h4 && (h1.trend === h4.trend) && (h1.adx > 20 || h4.adx > 20)) {
        return true;
      }
    }
    // Fallback: single TF ADX check
    return adx > 20;
  }

  /** Evidence 5: S/R Proximity — price within ~1.5% of EMA50 or EMA200 */
  private checkSrProximity(price: number, ema50: number, ema200: number): boolean {
    if (ema50 === 0 && ema200 === 0) return false;
    const dist50 = ema50 > 0 ? Math.abs(price - ema50) / price : 999;
    const dist200 = ema200 > 0 ? Math.abs(price - ema200) / price : 999;
    return Math.min(dist50, dist200) <= 0.015; // Within 1.5%
  }

  /** Estimate ATR from available data */
  private estimateAtr(brief: import('../types/market').MarketBrief, price: number): number {
    if (price === 0) return 1;
    // Use ATR% from indicators if available
    if (brief.indicators?.atrPercent && brief.indicators.atrPercent > 0) {
      return price * (brief.indicators.atrPercent / 100);
    }
    // Fallback: approximate from recent candle range
    const candles = brief.recentCandles;
    if (candles && candles.length >= 3) {
      const last3 = candles.slice(-3);
      const avgRange = last3.reduce((sum, c) => sum + (c.high - c.low) / price, 0) / 3;
      return price * Math.max(avgRange, 0.005); // Min 0.5%
    }
    // Absolute fallback
    return price * 0.02; // 2% default
  }

  /**
   * Dynamic invalidation % based on ATR volatility.
   * Low vol (ATR% < 1%) → 3% (tight SL, less noise)
   * Normal vol (ATR% 1-3%) → 5% (standard)
   * High vol (ATR% > 3%) → 8% (wide SL to avoid whipsaw)
   */


  // ═══════════════════════════════════════════════════════════════
  // Save predictions (batch) — V3 version
  // ═══════════════════════════════════════════════════════════════

  private async savePredictionsV3(leadResults: LeadResult[]): Promise<void> {
    // Reload cooldowns from DB to sync with external inserts (e.g., cronjob auto-blacklist)
    await this.cooldownRegistry?.reload();

    for (const result of leadResults) {
      try {
        const currentPrice = result.currentPrice ?? 0;

        // Check cooldown
        if (this.cooldownRegistry?.isInCooldown(result.symbol)) {
          const record = this.cooldownRegistry.getRecord(result.symbol);
          logInfo(`[ScannerWorkerV3] ${result.symbol}: In cooldown (streak=${record?.cancelStreak ?? '?'}) — skipping`);
          continue;
        }

        // Cancel existing PENDING predictions for this symbol
        await this.cancelPendingForSymbol(result.symbol, 'replaced_by_new_cycle');

        // Invalidation adjustment — dynamic based on ATR volatility
        let invalidationLevel = result.invalidationLevel;
        const atrPercent = result.atrPercent ?? 2.0;

        if (currentPrice && invalidationLevel) {
          invalidationLevel = clampInvalidation(currentPrice, invalidationLevel, result.direction as 'LONG' | 'SHORT', atrPercent);
        }

        const baseEdge = result.numericConfidence ?? confidenceToBaseEdge(result.confidence);

        const predictionId = await this.savePredictionV3(
          result.symbol,
          result.direction,
          result.targetPrice,
          invalidationLevel,
          result.confidence,
          result.numericConfidence,
          result.reasoning,
          result.thesisTtl ?? '60',
          result.entryZone?.high ?? null,
          result.entryZone?.low ?? null,
          '1h',
          result.gateScore, // Phase 2: store gate score in prediction for trade logging
        );

        if (predictionId) {
          logInfo(`[ScannerWorkerV3] Saved prediction for ${result.symbol}`);

          // L8: Capture signal context (best-effort, does not block flow)
          if (this.outcomeTracker && result.gateScore !== undefined && result.evidenceScores) {
            const captureResult = await this.outcomeTracker.captureSignalContext({
              symbol: result.symbol,
              userId: this.userId,
              exchange: this.exchange,
              cycleNumber: this._cycleCount,
              gateScore: result.gateScore,
              signalType: result.signalType ?? 'NONE',
              evidenceScores: result.evidenceScores,
              mfrLabel: this.lastMfrResult?.label ?? 'MODERATE',
              marketDirection: this.marketDirectionBias ?? 'NEUTRAL',
              decisionDirection: result.direction,
              decisionConfidence: result.numericConfidence ?? 0.5,
              timestamp: new Date().toISOString(),
            });
            if (!captureResult.ok) {
              const err = captureResult as { ok: false; error: { code: string; message: string } };
              logWarn('[ScannerWorkerV3] Signal context capture failed', {
                symbol: result.symbol,
                error: err.error.code,
              });
            }
          }

          await this.notifyLeadResult(
            result.symbol,
            result.direction,
            result.confidence,
            result.targetPrice,
            result.invalidationLevel,
            result.reasoning,
          );
        }
      } catch (err) {
        logWarn(`[ScannerWorkerV3] Failed to save prediction for ${result.symbol}`, err);
      }
    }
  }

  // ═══════════════════════════════════════════════════════════════
  // Utility methods (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  private calculateGateScore(brief: MarketBrief, btcTrend: string, _marketBias: string | undefined, fearGreed: number): number {
    return calcGateScore(brief, btcTrend, fearGreed).score;
  }

  private async fetchBtcCandlesForMfr(): Promise<any[]> {
    // TODO: Adapter needs kline/candle support — currently only has ticker
    // For now, return empty array (MFR will use defaults)
    return [];
  }



  // ═══════════════════════════════════════════════════════════════
  // Memory cleanup (copied from V2)
  // ═══════════════════════════════════════════════════════════════

  private clearBrief(brief: MarketBrief): void {
    if (!brief) return;
    if (brief.recentCandles) { brief.recentCandles.length = 0; brief.recentCandles = null as any; }
    if (brief.multiTf) { brief.multiTf.length = 0; brief.multiTf = null as any; }
    if ((brief as any).marketContext) { (brief as any).marketContext = null; }
    if ((brief as any).indicators) { (brief as any).indicators = null; }
    if (brief.openPositions) { brief.openPositions.length = 0; brief.openPositions = null as any; }
    if ((brief as any).btcReference) { (brief as any).btcReference = null; }
    if ((brief as any).entryTfCandles) { (brief as any).entryTfCandles = null; }
    if (brief.globalNews) { brief.globalNews.length = 0; brief.globalNews = null as any; }
    if (brief.symbolNews) { brief.symbolNews.length = 0; brief.symbolNews = null as any; }
    if (brief.triggersMatched) { brief.triggersMatched.length = 0; brief.triggersMatched = null as any; }
    if ((brief as any).newsAnalysis) { (brief as any).newsAnalysis = null; }
    if (brief.performanceContext) { brief.performanceContext = undefined; }
    if (brief.fearGreedIndex !== undefined) { brief.fearGreedIndex = undefined; brief.fearGreedLabel = undefined; }
    if ((brief as any).marketRegime) { (brief as any).marketRegime = null; }
    if ((brief as any).suggestedDirection) { (brief as any).suggestedDirection = undefined; }
  }

  private clearAllBriefs(briefs: MarketBrief[]): void {
    briefs.forEach(brief => this.clearBrief(brief));
    briefs.length = 0;
  }

  // ═══════════════════════════════════════════════════════════════
  // State export/restore
  // ═══════════════════════════════════════════════════════════════

  async exportState(): Promise<any> {
    return {
      currentCycle: 'scanner-cycle-' + Date.now(),
      phase: 'COMPLETE' as any,
      qualifiedSymbols: [],
      gateResults: [],
      leadResults: [],
    };
  }

  async restoreState(state: any): Promise<void> {
    logInfo('[ScannerWorkerV3] Skip restore — will re-run cycle');
  }

  // ═══════════════════════════════════════════════════════════════
  // L8: Compute evidence scores from MarketBrief
  // ═══════════════════════════════════════════════════════════════

  private computeEvidenceScores(brief: MarketBrief): { rsi: number; macd: number; volume: number; sr_proximity: number; pattern: number; tf_alignment: number } {
    const ind = brief?.indicators;

    // RSI score
    const rsi = ind?.rsi ?? 50;
    const rsiScore = rsi < 30 || rsi > 70 ? 1.0 : rsi < 40 || rsi > 65 ? 0.7 : rsi < 45 || rsi > 55 ? 0.3 : 0.1;

    // MACD score — normalized histogram
    const macdHist = Math.abs(ind?.macd?.histogram ?? 0);
    const macdScore = Math.min(1, macdHist / 0.01);

    // Volume score
    const volRatio = ind?.volumeRatio ?? 1;
    const volumeScore = Math.min(1, (volRatio - 1) / 2);

    // S/R proximity — BB position as proxy
    const bbUpper = ind?.bbUpper ?? 0;
    const bbLower = ind?.bbLower ?? 0;
    const currentPrice = brief?.recentCandles?.[0]?.close ?? 0;
    let srProximity = 0.5;
    if (bbUpper > 0 && bbLower > 0 && currentPrice > 0) {
      const range = bbUpper - bbLower;
      if (range > 0) {
        const pos = (currentPrice - bbLower) / range;
        srProximity = pos < 0.1 || pos > 0.9 ? 1.0 : 0.5;
      }
    }

    // Pattern score — triggers matched
    const triggers = brief?.triggersMatched?.length ?? 0;
    const patternScore = Math.min(1, triggers / 3);

    // TF alignment — EMA trend
    const ema50 = ind?.ema50 ?? 0;
    const ema200 = ind?.ema200 ?? 0;
    const tfScore = ema50 > 0 && ema200 > 0 ? (ema50 > ema200 ? 0.8 : 0.3) : 0.5;

    return {
      rsi: Math.round(rsiScore * 100) / 100,
      macd: Math.round(macdScore * 100) / 100,
      volume: Math.round(volumeScore * 100) / 100,
      sr_proximity: Math.round(srProximity * 100) / 100,
      pattern: Math.round(patternScore * 100) / 100,
      tf_alignment: Math.round(tfScore * 100) / 100,
    };
  }
}
