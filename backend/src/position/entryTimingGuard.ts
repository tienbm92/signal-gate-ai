import { logInfo } from '../observation/logger';

/**
 * Entry Timing Guard - Prevents premature exits within 5 minutes of entry
 * 
 * Rationale:
 * - 46% of SL hits occur within first 5 minutes
 * - These premature exits often catch normal price noise
 * - Giving positions time to develop improves win rate
 * 
 * Emergency exits (stop_loss, emergency) are exempt to protect capital
 */

export interface TimingGuardResult {
  allowed: boolean;
  reason?: string;
  remainingMinutes?: number;
}

export class EntryTimingGuard {
  private readonly MIN_POSITION_AGE_MINUTES = 5;

  /**
   * Check if a position can be exited based on its age
   * 
   * @param createdAt - ISO timestamp when position was created
   * @param exitReason - Reason for exit (emergency, stop_loss, scale_out, early_exit, drawdown_exit)
   * @returns TimingGuardResult with allowed flag and optional reason/remaining time
   */
  canExit(createdAt: string, exitReason: string = 'scale_out'): TimingGuardResult {
    // Parse creation time
    const createdTime = new Date(createdAt);
    if (isNaN(createdTime.getTime())) {
      // Invalid date - allow exit (fail-safe)
      return { allowed: true };
    }

    // Calculate position age in minutes
    const ageMinutes = this.getPositionAge(createdAt);
    if (isNaN(ageMinutes)) {
      return { allowed: true };
    }

    // Emergency exits and stop_loss are always allowed
    if (exitReason === 'emergency' || exitReason === 'stop_loss') {
      return { allowed: true };
    }

    // Check if position is old enough
    if (ageMinutes >= this.MIN_POSITION_AGE_MINUTES) {
      return { allowed: true };
    }

    // Position too young - block exit
    const remainingMinutes = this.MIN_POSITION_AGE_MINUTES - ageMinutes;
    return {
      allowed: false,
      reason: `Position too young (${ageMinutes.toFixed(1)} minutes). Minimum age: ${this.MIN_POSITION_AGE_MINUTES} minutes. Remaining: ${remainingMinutes.toFixed(1)} minutes`,
      remainingMinutes,
    };
  }

  /**
   * Get position age in minutes
   * 
   * @param createdAt - ISO timestamp when position was created
   * @returns Age in minutes, or NaN if invalid date
   */
  getPositionAge(createdAt: string): number {
    const createdTime = new Date(createdAt);
    if (isNaN(createdTime.getTime())) {
      return NaN;
    }

    const now = new Date();
    const ageMs = now.getTime() - createdTime.getTime();
    return ageMs / (60 * 1000); // Convert to minutes
  }

  /**
   * Check if position meets minimum age requirement
   * 
   * @param createdAt - ISO timestamp when position was created
   * @returns true if position is at least MIN_POSITION_AGE_MINUTES old
   */
  meetsMinimumAge(createdAt: string): boolean {
    const age = this.getPositionAge(createdAt);
    return !isNaN(age) && age >= this.MIN_POSITION_AGE_MINUTES;
  }
}
