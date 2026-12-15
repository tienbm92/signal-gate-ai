/**
 * V2 Worker Scheduler — Overlap Protection + Watchdog Timer
 *
 * 3 Workers độc lập chạy song song với tần số khác nhau:
 * - Worker 1: Scanner + Lead Agent (15 phút/cycle)
 * - Worker 2: Follower + Entry (5 phút/cycle)
 * - Worker 3: Position Manager (1-5 phút/cycle)
 *
 * Related docs: docs/architecture/v2/v2-worker-concurrency.md
 *
 * FIX 2026-04-01: Thêm Watchdog Timer để tự động detect và recover khi worker bị stuck
 * (sau sự cố Event Loop stuck sau 7 giờ chạy)
 */

import { logInfo, logWarn, logError, logDebug } from '../observation/logger';
import { sleep } from '../utils/helpers';

export interface WorkerState {
  isRunning: boolean;
  lastCycleStart: Date;
  lastCycleEnd?: Date;
  cycleDuration: number;
  consecutiveFailures: number;
  lastActivityTime: number;  // WATCHDOG: Track last activity
}

export interface WorkerSchedulerOptions {
  cycleDuration: number;        // Expected cycle duration (ms)
  cycleInterval: number;        // Time between cycle starts (ms)
  maxConsecutiveFailures?: number;
  name: string;                 // Worker name for logging
  cycleTimeoutMinutes?: number; // WATCHDOG: Max time per cycle before force recover (default: 10)
}

export class WorkerScheduler {
  private state: WorkerState;
  private name: string;
  private cycleInterval: number;
  private maxConsecutiveFailures: number;
  private timer: NodeJS.Timeout | null = null;
  private isStopped = false;
  private workerFn?: () => Promise<void>;  // Worker function to execute each cycle
  private cycleTimeoutMs: number;  // WATCHDOG: Cycle timeout
  private watchdogTimer: NodeJS.Timeout | null = null;  // WATCHDOG: Check activity
  private isRunningLoop = false;  // WATCHDOG: Track loop state

  constructor(options: WorkerSchedulerOptions, workerFn?: () => Promise<void>) {
    this.name = options.name;
    this.cycleInterval = options.cycleInterval;
    this.maxConsecutiveFailures = options.maxConsecutiveFailures ?? 5;
    this.cycleTimeoutMs = (options.cycleTimeoutMinutes ?? 10) * 60 * 1000;  // Default 10 min
    this.workerFn = workerFn;

    this.state = {
      isRunning: false,
      lastCycleStart: new Date(0),
      cycleDuration: options.cycleDuration,
      consecutiveFailures: 0,
      lastActivityTime: Date.now(),
    };
  }

  get isRunning(): boolean {
    return this.state.isRunning;
  }

  get lastCycleStart(): Date {
    return this.state.lastCycleStart;
  }

  get consecutiveFailures(): number {
    return this.state.consecutiveFailures;
  }

  /** Bắt đầu worker scheduler với Watchdog Timer */
  start(): void {
    if (this.isRunningLoop) {
      logWarn(`[${this.name}] Already running — skipped`);
      return;
    }

    this.isStopped = false;
    this.isRunningLoop = true;
    this.state.lastActivityTime = Date.now();
    logInfo(`[${this.name}] Starting scheduler (interval=${this.cycleInterval / 1000}s, timeout=${this.cycleTimeoutMs / 60000}m)`);

    // Start watchdog timer
    this.startWatchdogTimer();

    // Start continuous loop
    this.continuousLoop();
  }

  /** Dừng worker scheduler và watchdog */
  stop(): void {
    this.isStopped = true;
    this.isRunningLoop = false;
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
      this.watchdogTimer = null;
    }
    logInfo(`[${this.name}] Scheduler stopped`);
  }

  /** WATCHDOG: Check activity và auto-recover khi worker bị stuck */
  private startWatchdogTimer(): void {
    if (this.watchdogTimer) {
      clearInterval(this.watchdogTimer);
    }

    const CHECK_INTERVAL_MS = 10_000;  // Check mỗi 10s
    // FIX 2026-04-24: ScannerWorker cần 30-40 phút thực tế (21 symbols × 60-80s AI + filter)
    // Comment cũ nói 30 phút nhưng threshold chỉ 20 phút → false alarm watchdog
    const isScanner = this.name === 'ScannerWorker';
    const STUCK_THRESHOLD_MS = isScanner ? 45 * 60 * 1000 : Math.max(10 * 60 * 1000, this.cycleInterval * 2);

    this.watchdogTimer = setInterval(() => {
      if (!this.isRunningLoop || this.isStopped) {
        return;
      }

      // Chỉ check khi worker đang chạy cycle
      if (!this.state.isRunning) {
        return;
      }

      const elapsed = Date.now() - this.state.lastActivityTime;

      // Warning khi quá 50% threshold
      if (elapsed > STUCK_THRESHOLD_MS * 0.5 && elapsed <= STUCK_THRESHOLD_MS) {
        logWarn(`[${this.name}] ⚠️ Không có activity trong ${Math.round(elapsed / 1000)}s — cycle có thể bị treo`);
      }

      // Force recover khi quá threshold
      if (elapsed > STUCK_THRESHOLD_MS) {
        logError(`[${this.name}] 🛑 WATCHDOG: Cycle treo quá ${Math.round(elapsed / 1000)}s — force recover`);

        // FIX: Only increment consecutiveFailures once per stuck cycle (guard by isRunning flag)
        if (this.state.isRunning) {
          this.state.consecutiveFailures++;
        }

        this.state.isRunning = false;  // Force reset running flag
        this.state.lastActivityTime = Date.now();

        // Stop current timer and restart loop
        if (this.timer) {
          clearInterval(this.timer);
          this.timer = null;
        }

        // DỪNG gọi continuousLoop() — gọi lại tạo concurrent loops
        // Loop hiện tại sẽ detect isRunning=false và tiếp tục cycle mới
      }
    }, CHECK_INTERVAL_MS);

    logInfo(`[${this.name}] Watchdog started — check every ${CHECK_INTERVAL_MS / 1000}s, threshold=${STUCK_THRESHOLD_MS / 60000}m`);
  }

  /** Continuous loop: Chạy cycle → delay → cycle tiếp (giống ScanScheduler) */
  private async continuousLoop(): Promise<void> {
    while (this.isRunningLoop && !this.isStopped) {
      // Check circuit breaker
      if (this.state.consecutiveFailures >= this.maxConsecutiveFailures) {
        logError(`[${this.name}] 🛑 Circuit breaker: ${this.state.consecutiveFailures} consecutive failures — auto-stopping`);
        logError(`[${this.name}] Circuit breaker triggered at ${new Date().toISOString()} — this will stop the scheduler`);
        this.stop();
        break;
      }

      this.state.isRunning = true;
      this.state.lastCycleStart = new Date();
      this.state.lastActivityTime = Date.now();

      const cycleStartTime = Date.now();
      logInfo(`[${this.name}] === Cycle started ===`);

      try {
        // Execute worker function với timeout protection
        const cyclePromise = this.workerFn?.() || Promise.resolve();
        const timeoutPromise = new Promise<never>((_, reject) => {
          setTimeout(() => {
            reject(new Error(`Cycle timeout after ${this.cycleTimeoutMs / 60000}m`));
          }, this.cycleTimeoutMs);
        });

        await Promise.race([cyclePromise, timeoutPromise]);

        // Success
        this.state.consecutiveFailures = 0;
        logInfo(`[${this.name}] === Cycle completed successfully ===`);
      } catch (error) {
        this.state.consecutiveFailures++;
        const msg = error instanceof Error ? error.message : String(error);
        const stack = error instanceof Error ? error.stack : '';
        logError(`[${this.name}] Cycle failed (${this.state.consecutiveFailures}/${this.maxConsecutiveFailures}): ${msg}`);
        if (stack) logError(`[${this.name}] Stack: ${stack}`);
      } finally {
        this.state.isRunning = false;
        this.state.lastCycleEnd = new Date();
        this.state.lastActivityTime = Date.now();

        const duration = Date.now() - cycleStartTime;
        logInfo(`[${this.name}] Cycle duration: ${duration}ms`);

        // MEMORY FIX: Force GC after each cycle to prevent heap accumulation
        // Only runs if Node.js started with --expose-gc flag
        if (typeof global.gc === 'function') {
          try {
            global.gc();
            logDebug(`[${this.name}] Memory GC forced`);
          } catch {}
        }
      }

      // Delay trước cycle tiếp (với jitter)
      if (this.isRunningLoop && !this.isStopped) {
        const jitter = Math.round((Math.random() * 2 - 1) * 5000);  // ±5s jitter
        const delayMs = Math.max(10000, this.cycleInterval + jitter);  // Min 10s
        logInfo(`[${this.name}] ⏳ Delaying ${Math.round(delayMs / 1000)}s before next cycle`);
        await this.interruptibleDelay(delayMs);
        logInfo(`[${this.name}] ⏰ Delay complete, starting next cycle`);
      }
    }

    logInfo(`[${this.name}] Continuous loop exited at ${new Date().toISOString()} — isRunningLoop=${this.isRunningLoop}, isStopped=${this.isStopped}, consecutiveFailures=${this.state.consecutiveFailures}`);
  }

  /** Interruptible delay — có thể stop sớm */
  private async interruptibleDelay(ms: number): Promise<void> {
    const step = 1000;
    let remaining = ms;
    while (remaining > 0 && this.isRunningLoop && !this.isStopped) {
      await sleep(Math.min(step, remaining));
      remaining -= step;
    }
  }

  /** Execute cycle with custom worker function */
  async executeCycle(workerFn: () => Promise<void>): Promise<void> {
    // Overlap Protection
    if (this.state.isRunning) {
      logWarn(`[${this.name}] Previous cycle still running — skip`);
      return;
    }

    // Circuit Breaker
    if (this.state.consecutiveFailures >= this.maxConsecutiveFailures) {
      logError(`[${this.name}] Circuit breaker active — skipping cycle`);
      return;
    }

    this.state.isRunning = true;
    this.state.lastCycleStart = new Date();

    const cycleStartTime = Date.now();

    try {
      logInfo(`[${this.name}] === Cycle started ===`);
      await workerFn();
      this.state.consecutiveFailures = 0; // Reset on success
      logInfo(`[${this.name}] === Cycle completed successfully ===`);
    } catch (error) {
      this.state.consecutiveFailures++;
      const msg = error instanceof Error ? error.message : String(error);
      logError(`[${this.name}] Cycle failed (${this.state.consecutiveFailures}/${this.maxConsecutiveFailures}): ${msg}`);
      throw error;
    } finally {
      this.state.isRunning = false;
      this.state.lastCycleEnd = new Date();

      const duration = Date.now() - cycleStartTime;
      logInfo(`[${this.name}] Cycle duration: ${duration}ms`);
    }
  }

  /** Get remaining time until next cycle */
  getRemainingTime(): number {
    const elapsed = Date.now() - this.state.lastCycleStart.getTime();
    return Math.max(0, this.cycleInterval - elapsed);
  }

  /** Get worker status for monitoring */
  getStatus(): {
    name: string;
    isRunning: boolean;
    lastCycleStart: Date;
    lastCycleEnd?: Date;
    consecutiveFailures: number;
    remainingTime: number;
  } {
    return {
      name: this.name,
      isRunning: this.state.isRunning,
      lastCycleStart: this.state.lastCycleStart,
      lastCycleEnd: this.state.lastCycleEnd,
      consecutiveFailures: this.state.consecutiveFailures,
      remainingTime: this.getRemainingTime(),
    };
  }
}

/**
 * V2 Worker Manager —统一管理 3 workers
 */
export class V2WorkerManager {
  public scannerWorker: WorkerScheduler;
  public entryWorker: WorkerScheduler;
  public positionWorker: WorkerScheduler;

  private scanCycleFn?: () => Promise<void>;
  private entryCycleFn?: () => Promise<void>;
  private positionCycleFn?: () => Promise<void>;

  constructor(
    scanCycleFn?: () => Promise<void>,
    entryCycleFn?: () => Promise<void>,
    positionCycleFn?: () => Promise<void>,
  ) {
    // Store cycle functions (not needed anymore since we pass them to WorkerScheduler)
    this.scanCycleFn = scanCycleFn;
    this.entryCycleFn = entryCycleFn;
    this.positionCycleFn = positionCycleFn;

    // Worker 1: Scanner + Lead Agent (15 phút/cycle)
    // FIX #1: Pass workerFn to WorkerScheduler constructor để runCycle() tự gọi
    // FIX 2026-04-01: Tăng timeout từ 10 → 20 phút vì SymbolFilter mất ~4 phút scan 282 symbols
    // FIX 2026-04-01 #2: Tăng timeout từ 20 → 25 phút vì AI calls mất 60-80s/symbol × 21 symbols = ~28 phút
    this.scannerWorker = new WorkerScheduler({
      name: 'ScannerWorker',
      cycleDuration: 5 * 60 * 1000, // Expected 5 min
      cycleInterval: 15 * 60 * 1000, // 15 min
      maxConsecutiveFailures: 3,
      cycleTimeoutMinutes: 30,  // FIX: 30 min (AI calls chậm: 60-80s/symbol × 21 symbols)
    }, scanCycleFn);  // Pass worker function

    // Worker 2: Follower + Entry (5 phút/cycle)
    this.entryWorker = new WorkerScheduler({
      name: 'EntryWorker',
      cycleDuration: 2 * 60 * 1000, // Expected 2 min
      cycleInterval: 5 * 60 * 1000, // 5 min
      maxConsecutiveFailures: 5,
    }, entryCycleFn);  // Pass worker function

    // Worker 3: Position Manager (1 phút/cycle — tăng tần suất để phản ứng drawdown nhanh hơn)
    this.positionWorker = new WorkerScheduler({
      name: 'PositionWorker',
      cycleDuration: 1 * 60 * 1000, // Expected 1 min
      cycleInterval: 1 * 60 * 1000, // 1 min
      maxConsecutiveFailures: 10,
    }, positionCycleFn);  // Pass worker function

    // FIX 2026-04-01: Bỏ executeCycle() trong constructor — gây race condition với start()
    // continuousLoop() sẽ chạy cycle đầu tiên ngay khi start() được gọi
  }

  /** Start all workers với recurring cycles */
  startAll(): void {
    logInfo('[V2WorkerManager] Starting all workers...');

    // FIX #1: Chỉ gọi worker.start() — setInterval đã được tạo bên trong WorkerScheduler.start()
    // WorkerScheduler.runCycle() sẽ tự động gọi workerFn đã truyền vào constructor
    // Không gọi setInterval thủ công ở đây để tránh double interval (critical bug)

    // Start Scanner Worker (15 minutes)
    if (this.scanCycleFn) {
      this.scannerWorker.start();
    }

    // Start Entry Worker (5 minutes)
    if (this.entryCycleFn) {
      this.entryWorker.start();
    }

    // Start Position Worker (1 minute)
    if (this.positionCycleFn) {
      this.positionWorker.start();
    }

    logInfo('[V2WorkerManager] ✅ All workers started (single interval per worker)');
  }

  /** Stop all workers */
  stopAll(): void {
    logInfo('[V2WorkerManager] Stopping all workers...');
    this.scannerWorker.stop();
    this.entryWorker.stop();
    this.positionWorker.stop();
  }

  /** Get all workers status */
  getStatus(): {
    scanner: ReturnType<WorkerScheduler['getStatus']>;
    entry: ReturnType<WorkerScheduler['getStatus']>;
    position: ReturnType<WorkerScheduler['getStatus']>;
  } {
    return {
      scanner: this.scannerWorker.getStatus(),
      entry: this.entryWorker.getStatus(),
      position: this.positionWorker.getStatus(),
    };
  }
}
