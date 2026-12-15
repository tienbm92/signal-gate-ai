import { EntryTimingGuard } from '../entryTimingGuard';

describe('EntryTimingGuard', () => {
  const guard = new EntryTimingGuard();

  describe('canExit', () => {
    it('should allow exit if position age >= 5 minutes', () => {
      const createdAt = new Date(Date.now() - 6 * 60 * 1000).toISOString(); // 6 minutes ago
      const result = guard.canExit(createdAt);
      expect(result.allowed).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('should block exit if position age < 5 minutes', () => {
      const createdAt = new Date(Date.now() - 3 * 60 * 1000).toISOString(); // 3 minutes ago
      const result = guard.canExit(createdAt);
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Position too young');
      expect(result.reason).toContain('3.0 minutes');
      expect(result.remainingMinutes).toBeDefined();
      expect(result.remainingMinutes).toBeGreaterThan(0);
    });

    it('should allow exit for emergency reasons regardless of age', () => {
      const createdAt = new Date(Date.now() - 1 * 60 * 1000).toISOString(); // 1 minute ago
      const result = guard.canExit(createdAt, 'emergency');
      expect(result.allowed).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('should allow exit for stop_loss regardless of age', () => {
      const createdAt = new Date(Date.now() - 2 * 60 * 1000).toISOString(); // 2 minutes ago
      const result = guard.canExit(createdAt, 'stop_loss');
      expect(result.allowed).toBe(true);
      expect(result.reason).toBeUndefined();
    });

    it('should block scale_out if position too young', () => {
      const createdAt = new Date(Date.now() - 4 * 60 * 1000).toISOString(); // 4 minutes ago
      const result = guard.canExit(createdAt, 'scale_out');
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Position too young');
    });

    it('should block early_exit if position too young', () => {
      const createdAt = new Date(Date.now() - 2 * 60 * 1000).toISOString(); // 2 minutes ago
      const result = guard.canExit(createdAt, 'early_exit');
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Position too young');
    });

    it('should block drawdown_exit if position too young', () => {
      const createdAt = new Date(Date.now() - 1 * 60 * 1000).toISOString(); // 1 minute ago
      const result = guard.canExit(createdAt, 'drawdown_exit');
      expect(result.allowed).toBe(false);
      expect(result.reason).toContain('Position too young');
    });

    it('should handle exact 5 minute boundary', () => {
      const createdAt = new Date(Date.now() - 5 * 60 * 1000).toISOString(); // exactly 5 minutes ago
      const result = guard.canExit(createdAt);
      expect(result.allowed).toBe(true);
    });

    it('should handle position created just now', () => {
      const createdAt = new Date().toISOString(); // just created
      const result = guard.canExit(createdAt);
      expect(result.allowed).toBe(false);
      expect(result.remainingMinutes).toBeCloseTo(5, 0);
    });

    it('should handle invalid createdAt date', () => {
      const result = guard.canExit('invalid-date');
      expect(result.allowed).toBe(true); // Allow if can't parse date (fail-safe)
    });
  });

  describe('getPositionAge', () => {
    it('should return correct age in minutes', () => {
      const createdAt = new Date(Date.now() - 10 * 60 * 1000).toISOString(); // 10 minutes ago
      const age = guard.getPositionAge(createdAt);
      expect(age).toBeCloseTo(10, 0);
    });

    it('should return 0 for position created now', () => {
      const createdAt = new Date().toISOString();
      const age = guard.getPositionAge(createdAt);
      expect(age).toBeCloseTo(0, 0);
    });

    it('should return NaN for invalid date', () => {
      const age = guard.getPositionAge('invalid-date');
      expect(age).toBeNaN();
    });
  });

  describe('integration scenarios', () => {
    it('should prevent premature exit after entry', () => {
      // Simulate: position created 2 minutes ago, trying to exit via scale_out
      const createdAt = new Date(Date.now() - 2 * 60 * 1000).toISOString();
      const result = guard.canExit(createdAt, 'scale_out');
      
      expect(result.allowed).toBe(false);
      expect(result.remainingMinutes).toBeGreaterThan(0);
    });

    it('should allow emergency exit even for new positions', () => {
      // Simulate: position created 1 minute ago, emergency exit needed
      const createdAt = new Date(Date.now() - 1 * 60 * 1000).toISOString();
      const result = guard.canExit(createdAt, 'emergency');
      
      expect(result.allowed).toBe(true);
    });

    it('should allow stop_loss for new positions', () => {
      // Simulate: position created 30 seconds ago, stop_loss hit
      const createdAt = new Date(Date.now() - 30 * 1000).toISOString(); // 30 seconds ago
      const result = guard.canExit(createdAt, 'stop_loss');
      
      expect(result.allowed).toBe(true);
    });

    it('should allow exit for old positions', () => {
      // Simulate: position created 1 hour ago, any exit reason
      const createdAt = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      
      const scaleOutResult = guard.canExit(createdAt, 'scale_out');
      const earlyExitResult = guard.canExit(createdAt, 'early_exit');
      const drawdownResult = guard.canExit(createdAt, 'drawdown_exit');
      
      expect(scaleOutResult.allowed).toBe(true);
      expect(earlyExitResult.allowed).toBe(true);
      expect(drawdownResult.allowed).toBe(true);
    });
  });
});
