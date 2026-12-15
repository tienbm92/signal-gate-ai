/**
 * Scale-In Engine — Dynamic Position Management
 *
 * Evaluates open positions mid-trade and returns actions:
 *  - SCALE_IN: Add to position when trade proves correct
 *  - PARTIAL_EXIT: Reduce position when signal weakens
 *  - TRAIL_SL: Move stop-loss to lock in profits
 *  - NOOP: No action
 *
 * Pure functions for evaluation logic (testable).
 * State tracking: scale counts, loss streaks (in-memory, DB-backed).
 */

import {
  loadScaleInConfig,
  reloadScaleInConfig,
  type ScaleInConfig,
  DEFAULT_SCALE_IN_CONFIG,
} from '../config/scaleInConfigLoader';
import { logInfo, logWarn, logError } from '../observation/logger';

// ─── Types ────────────────────────────────────────────────────────────

export type ScaleInActionType = 'SCALE_IN' | 'PARTIAL_EXIT' | 'TRAIL_SL' | 'NOOP';

export interface ScaleInAction {
  type: ScaleInActionType;
  /** For SCALE_IN: ratio of original position size to add (e.g., 0.50 = +50%) */
  scaleInRatio?: number;
  /** For SCALE_IN: which scale number this is (1, 2, ...) */
  scaleNumber?: number;
  /** For PARTIAL_EXIT: ratio of remaining position to exit (e.g., 0.30 = sell 30%) */
  partialExitRatio?: number;
  /** For PARTIAL_EXIT: why triggered */
  partialExitReason?: string;
  /** For TRAIL_SL: new stop-loss price */
  newStopLoss?: number;
  /** Human-readable reason */
  reason: string;
}

export interface ScaleInPosition {
  id: string;
  symbol: string;
  side: 'LONG' | 'SHORT';
  entryPrice: number;
  currentPrice: number;
  size: number;
  leverage: number;
  unrealizedPnlPct: number;
  peakPnlPct: number;
  drawdownFromPeak: number;
  timeInMin: number;
  gateScoreAtEntry?: number;
  stopLoss?: number;
}

export interface ScaleInContext {
  edgeRetention: number;
  rescoreAdjustment: number;
  balanceUsdt: number;
  circuitBreakerBlocked: boolean;
}

// ─── Evaluation input ─────────────────────────────────────────────────

export interface ScaleInEvalInput {
  position: ScaleInPosition;
  context: ScaleInContext;
  currentScaleCount: number;
  scaleInBlockedUntil: number | null;
  lastPartialExitAt: number | null;
  consecutiveRescoreDecays: number;
  config: ScaleInConfig;
}

// ─── Core Pure Functions ───────────────────────────────────────────────

/**
 * Evaluate whether to scale into a winning position.
 */
export function evaluateScaleIn(input: ScaleInEvalInput): ScaleInAction | null {
  const { position, context, currentScaleCount, scaleInBlockedUntil, config } = input;
  const cfg = config.scaleIn;

  if (!cfg.enabled) return null;

  // Safety: scale-in blocked (loss streak or cooldown)
  if (scaleInBlockedUntil && Date.now() < scaleInBlockedUntil) {
    return null;
  }

  // Check: PnL above threshold
  if (position.unrealizedPnlPct < cfg.pnlThreshold) return null;

  // Check: edge not eroded
  if (context.edgeRetention < cfg.minEdgeRetention) return null;

  // Check: ReScore not declining badly
  if (context.rescoreAdjustment < cfg.minReScoreAdjust) return null;

  // Check: haven't reached max scales
  if (currentScaleCount >= cfg.maxScales) return null;

  // Check: minimum age
  if (position.timeInMin < cfg.minAgeMinutes) return null;

  // Check: circuit breaker
  if (context.circuitBreakerBlocked) return null;

  // Check: max total margin cap
  const currentMargin = (position.size * position.entryPrice) / position.leverage;
  const ratio = cfg.ratios[currentScaleCount] ?? cfg.ratios[cfg.ratios.length - 1];
  const addedMargin = currentMargin * ratio;
  const totalMargin = currentMargin + addedMargin;
  const totalMarginPct = (totalMargin / context.balanceUsdt) * 100;
  if (totalMarginPct > cfg.maxTotalMarginPct) return null;

  const scaleNumber = currentScaleCount + 1;

  return {
    type: 'SCALE_IN',
    scaleInRatio: ratio,
    scaleNumber,
    reason: `SCALE_IN #${scaleNumber}: PnL +${position.unrealizedPnlPct.toFixed(1)}% ≥ ${cfg.pnlThreshold}%, edge=${context.edgeRetention.toFixed(2)}, score=${context.rescoreAdjustment}, ratio=${ratio}`,
  };
}

/**
 * Evaluate whether to partially exit a weakening position.
 */
export function evaluatePartialExit(input: ScaleInEvalInput): ScaleInAction | null {
  const { position, context, consecutiveRescoreDecays, config } = input;
  const cfg = config.partialExit;

  if (!cfg.enabled) return null;

  // Trigger 1: ReScore decay consecutive
  if (
    context.rescoreAdjustment <= cfg.rescoreDecayThreshold &&
    consecutiveRescoreDecays >= cfg.rescoreDecayConsecutive
  ) {
    return {
      type: 'PARTIAL_EXIT',
      partialExitRatio: cfg.rescoreDecayExitRatio,
      partialExitReason: `ReScore decay: ${context.rescoreAdjustment} ≤ ${cfg.rescoreDecayThreshold} for ${consecutiveRescoreDecays} cycles`,
      reason: `PARTIAL_EXIT ${(cfg.rescoreDecayExitRatio * 100).toFixed(0)}%: ReScore decaying (${context.rescoreAdjustment})`,
    };
  }

  // Trigger 2: Drawdown from peak
  if (position.drawdownFromPeak >= cfg.drawdownExitPct) {
    return {
      type: 'PARTIAL_EXIT',
      partialExitRatio: cfg.drawdownExitRatio,
      partialExitReason: `Drawdown from peak: ${position.drawdownFromPeak.toFixed(1)}% ≥ ${cfg.drawdownExitPct}%`,
      reason: `PARTIAL_EXIT ${(cfg.drawdownExitRatio * 100).toFixed(0)}%: DD=${position.drawdownFromPeak.toFixed(1)}%`,
    };
  }

  // Trigger 3: Edge too low
  if (context.edgeRetention < cfg.minEdgeRetention) {
    return {
      type: 'PARTIAL_EXIT',
      partialExitRatio: cfg.minEdgeExitRatio,
      partialExitReason: `Edge retention: ${context.edgeRetention.toFixed(2)} < ${cfg.minEdgeRetention}`,
      reason: `PARTIAL_EXIT ${(cfg.minEdgeExitRatio * 100).toFixed(0)}%: Edge ${context.edgeRetention.toFixed(2)} < ${cfg.minEdgeRetention}`,
    };
  }

  return null;
}

/**
 * Evaluate whether to trail the stop-loss to lock in profits.
 */
export function evaluateTrailSl(input: ScaleInEvalInput): ScaleInAction | null {
  const { position, config } = input;
  const cfg = config.trailSl;

  if (!cfg.enabled) return null;

  // Compare unleveraged peak PnL against activation threshold
  const unleveragedPeak = position.peakPnlPct / position.leverage;
  if (unleveragedPeak < cfg.activationPct) return null;

  if (!position.stopLoss || position.stopLoss <= 0) return null;

  // Calculate new SL: entry price shifted by (peak - distance)
  // For LONG: SL moves UP; for SHORT: SL moves DOWN
  const peakMove = unleveragedPeak;
  const distanceMove = cfg.distancePct;

  let newSL: number;
  if (position.side === 'LONG') {
    // SL = entry + (peak unleveraged move - trail distance) as % of entry
    const lockPct = Math.max(0, (peakMove - distanceMove) / 100);
    newSL = position.entryPrice * (1 + lockPct);
    // Only move SL up, never down
    if (newSL <= position.stopLoss) return null;
  } else {
    // SHORT: SL = entry - (peak unleveraged move - trail distance) as % of entry
    const lockPct = Math.max(0, (peakMove - distanceMove) / 100);
    newSL = position.entryPrice * (1 - lockPct);
    // Only move SL down (more favorable for SHORT)
    if (newSL >= position.stopLoss) return null;
  }

  return {
    type: 'TRAIL_SL',
    newStopLoss: Math.round(newSL * 10000) / 10000,
    reason: `TRAIL_SL: Peak +${position.peakPnlPct.toFixed(1)}% ≥ ${cfg.activationPct}%, SL → ${newSL.toFixed(4)}`,
  };
}

/**
 * Main evaluation: check all three action types, return highest priority action.
 * Priority: PARTIAL_EXIT > TRAIL_SL > SCALE_IN > NOOP
 */
export function evaluatePosition(input: ScaleInEvalInput): ScaleInAction {
  // Check in priority order: safety first, then profit maximization
  const partialExit = evaluatePartialExit(input);
  if (partialExit) return partialExit;

  const trailSl = evaluateTrailSl(input);
  if (trailSl) return trailSl;

  const scaleIn = evaluateScaleIn(input);
  if (scaleIn) return scaleIn;

  return { type: 'NOOP', reason: 'No trigger conditions met' };
}

// ─── ScaleInEngine Class ───────────────────────────────────────────────

export class ScaleInEngine {
  private config: ScaleInConfig;
  private scaleCounts: Map<string, number> = new Map();       // positionId → scale count
  private scaleInBlocked: Map<string, number> = new Map();    // symbol → blockedUntil timestamp
  private lastPartialExits: Map<string, number> = new Map();  // symbol → lastPartialExitAt timestamp
  private rescoreDecayCounters: Map<string, number> = new Map(); // positionId → consecutive decays
  private scaleInLossStreak: Map<string, number> = new Map(); // symbol → consecutive scale-in losses
  private globalScaleInLosses: number = 0;
  private globalBlockedUntil: number | null = null;

  constructor() {
    this.config = loadScaleInConfig();
  }

  get isEnabled(): boolean {
    return this.config.enabled;
  }

  get isDryRun(): boolean {
    return this.config.dryRun;
  }

  /**
   * Main entry point — called by PositionWorkerV3 each evaluation cycle.
   */
  evaluate(
    position: ScaleInPosition,
    context: ScaleInContext,
  ): ScaleInAction {
    if (!this.config.enabled) {
      return { type: 'NOOP', reason: 'ScaleInEngine disabled' };
    }

    // Check global block
    if (this.globalBlockedUntil && Date.now() < this.globalBlockedUntil) {
      return { type: 'NOOP', reason: 'Global scale-in blocked' };
    }

    const currentScaleCount = this.scaleCounts.get(position.id) ?? 0;
    const scaleInBlockedUntil = this.scaleInBlocked.get(position.symbol) ?? null;
    const lastPartialExitAt = this.lastPartialExits.get(position.symbol) ?? null;
    const consecutiveRescoreDecays = this.rescoreDecayCounters.get(position.id) ?? 0;

    // Update rescore decay counter
    if (context.rescoreAdjustment <= this.config.partialExit.rescoreDecayThreshold) {
      this.rescoreDecayCounters.set(position.id, consecutiveRescoreDecays + 1);
    } else {
      // Reset if not decaying
      if (consecutiveRescoreDecays > 0) {
        this.rescoreDecayCounters.set(position.id, 0);
      }
    }

    // Cooldown after partial exit
    if (lastPartialExitAt) {
      const cooldownMs = this.config.safety.cooldownAfterPartialExitMinutes * 60 * 1000;
      if (Date.now() - lastPartialExitAt < cooldownMs) {
        // Still in cooldown — block scale-in (partial exit and trail SL still allowed)
        const evalInput: ScaleInEvalInput = {
          position, context, currentScaleCount,
          scaleInBlockedUntil: Date.now() + cooldownMs,
          lastPartialExitAt,
          consecutiveRescoreDecays: this.rescoreDecayCounters.get(position.id) ?? 0,
          config: this.config,
        };
        const partialExit = evaluatePartialExit(evalInput);
        if (partialExit) return this.recordAction(position, partialExit);
        const trailSl = evaluateTrailSl(evalInput);
        if (trailSl) return this.recordAction(position, trailSl);
        return { type: 'NOOP', reason: 'Cooldown after partial exit' };
      }
    }

    const effectiveConsecutiveDecays = this.rescoreDecayCounters.get(position.id) ?? 0;

    const evalInput: ScaleInEvalInput = {
      position,
      context,
      currentScaleCount,
      scaleInBlockedUntil,
      lastPartialExitAt,
      consecutiveRescoreDecays: effectiveConsecutiveDecays,
      config: this.config,
    };

    const action = evaluatePosition(evalInput);
    return this.recordAction(position, action);
  }

  /**
   * Record action and update state tracking.
   */
  private recordAction(position: ScaleInPosition, action: ScaleInAction): ScaleInAction {
    if (action.type === 'SCALE_IN') {
      const newCount = (this.scaleCounts.get(position.id) ?? 0) + 1;
      this.scaleCounts.set(position.id, newCount);
      action.scaleNumber = newCount;
    }

    if (action.type === 'PARTIAL_EXIT') {
      this.lastPartialExits.set(position.symbol, Date.now());
      this.scaleCounts.set(position.id, 0); // Reset scale count after partial exit
      this.rescoreDecayCounters.set(position.id, 0); // Reset decay counter
    }

    logInfo(`[ScaleInEngine] ${position.symbol}: ${action.reason}`);

    return action;
  }

  /**
   * Called by PositionWorkerV3 when a position is closed.
   * Updates loss streak tracking and scale-in outcomes.
   */
  onPositionClosed(positionId: string, symbol: string, netPnlUsdt: number): void {
    const scaleCount = this.scaleCounts.get(positionId) ?? 0;

    if (scaleCount > 0 && netPnlUsdt < 0) {
      // Loss after scaling in
      const streak = (this.scaleInLossStreak.get(symbol) ?? 0) + 1;
      this.scaleInLossStreak.set(symbol, streak);
      this.globalScaleInLosses++;

      if (streak >= this.config.safety.maxScaleInLossStreak) {
        const blockUntil = Date.now() + this.config.safety.scaleInBlockDurationMinutes * 60 * 1000;
        this.scaleInBlocked.set(symbol, blockUntil);
        logWarn(
          `[ScaleInEngine] 🔒 ${symbol}: Scale-in blocked for ${this.config.safety.scaleInBlockDurationMinutes}min — ${streak} consecutive scale-in losses`,
        );
      }

      if (this.globalScaleInLosses >= this.config.safety.globalLossThreshold) {
        this.globalBlockedUntil = Date.now() + this.config.safety.globalBlockDurationMinutes * 60 * 1000;
        logWarn(
          `[ScaleInEngine] 🔒 GLOBAL: All scale-ins blocked for ${this.config.safety.globalBlockDurationMinutes}min — ${this.globalScaleInLosses} total losses`,
        );
      }
    } else if (scaleCount > 0 && netPnlUsdt > 0) {
      // Profit after scaling in — reset loss streak
      this.scaleInLossStreak.set(symbol, 0);
      // Reset global counter partially (decay by 1 per win)
      this.globalScaleInLosses = Math.max(0, this.globalScaleInLosses - 1);
      if (this.globalBlockedUntil && this.globalScaleInLosses < this.config.safety.globalLossThreshold) {
        this.globalBlockedUntil = null;
        logInfo('[ScaleInEngine] ✅ Global scale-in block lifted');
      }
    }

    // Cleanup state
    this.scaleCounts.delete(positionId);
    this.rescoreDecayCounters.delete(positionId);
  }

  /**
   * Get the number of scales done for a position (for external query).
   */
  getScaleCount(positionId: string): number {
    return this.scaleCounts.get(positionId) ?? 0;
  }

  /**
   * Check if scale-in is blocked for a symbol.
   */
  isScaleInBlocked(symbol: string): boolean {
    const blockedUntil = this.scaleInBlocked.get(symbol) ?? null;
    return blockedUntil !== null && Date.now() < blockedUntil;
  }

  /**
   * Get block reason for monitoring.
   */
  getBlockStatus(symbol: string): { blocked: boolean; reason: string; remainingMinutes: number } {
    const blockedUntil = this.scaleInBlocked.get(symbol) ?? null;
    const lossStreak = this.scaleInLossStreak.get(symbol) ?? 0;
    const globalBlocked = this.globalBlockedUntil !== null && Date.now() < this.globalBlockedUntil;

    if (globalBlocked) {
      const remaining = this.globalBlockedUntil ? Math.round((this.globalBlockedUntil - Date.now()) / 60000) : 0;
      return { blocked: true, reason: `Global block: ${this.globalScaleInLosses} losses`, remainingMinutes: remaining };
    }

    if (blockedUntil && Date.now() < blockedUntil) {
      const remaining = Math.round((blockedUntil - Date.now()) / 60000);
      return { blocked: true, reason: `Loss streak: ${lossStreak}`, remainingMinutes: remaining };
    }

    return { blocked: false, reason: '', remainingMinutes: 0 };
  }

  /**
   * Reload config at runtime.
   */
  reloadConfig(): void {
    this.config = reloadScaleInConfig();
  }

  /**
   * Reset all state (for testing).
   */
  reset(): void {
    this.scaleCounts.clear();
    this.scaleInBlocked.clear();
    this.lastPartialExits.clear();
    this.rescoreDecayCounters.clear();
    this.scaleInLossStreak.clear();
    this.globalScaleInLosses = 0;
    this.globalBlockedUntil = null;
  }
}
