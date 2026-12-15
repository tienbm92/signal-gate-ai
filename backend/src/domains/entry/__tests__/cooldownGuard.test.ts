/**
 * Unit tests for cooldownGuard — pre-entry safety checks
 */

import {
  checkTradFi,
  checkExpiry,
  checkInvalidation,
  checkEntryZone,
  checkChasing,
} from '../cooldownGuard';

// ─── checkTradFi ────────────────────────────────────────────────────────

describe('checkTradFi', () => {
  it('should block TradFi symbols', () => {
    const result = checkTradFi('MSTRUSDT');
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('tradfi_blocked');
  });

  it('should allow crypto symbols', () => {
    const result = checkTradFi('BTCUSDT');
    expect(result.blocked).toBe(false);
  });

  it('should be case-insensitive', () => {
    const result = checkTradFi('mstrusdt');
    expect(result.blocked).toBe(true);
  });
});

// ─── checkExpiry ────────────────────────────────────────────────────────

describe('checkExpiry', () => {
  const parseTtlToMs = (ttl: string): number => {
    const num = parseInt(ttl);
    if (ttl.includes('h')) return num * 3600000;
    if (ttl.includes('m')) return num * 60000;
    return num * 60000; // default minutes
  };

  it('should return expired when TTL exceeded', () => {
    const createdAt = new Date(Date.now() - 3600000).toISOString().replace('Z', ''); // 1h ago
    const result = checkExpiry(createdAt, '30m', parseTtlToMs);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('expired');
  });

  it('should allow when within TTL', () => {
    const createdAt = new Date(Date.now() - 60000).toISOString().replace('Z', ''); // 1min ago
    const result = checkExpiry(createdAt, '30m', parseTtlToMs);
    expect(result.blocked).toBe(false);
  });

  it('should extend TTL for SIDEWAYS regime', () => {
    const createdAt = new Date(Date.now() - 90 * 60000).toISOString().replace('Z', ''); // 90min ago
    const result = checkExpiry(createdAt, '30m', parseTtlToMs, 'SIDEWAYS');
    expect(result.blocked).toBe(false); // extended to 120min
  });

  it('should use 30min default when no thesis_ttl', () => {
    const createdAt = new Date(Date.now() - 45 * 60000).toISOString().replace('Z', ''); // 45min ago
    const result = checkExpiry(createdAt, null, parseTtlToMs);
    expect(result.blocked).toBe(true);
  });
});

// ─── checkInvalidation ──────────────────────────────────────────────────

describe('checkInvalidation', () => {
  it('should block stale LONG prediction', () => {
    // LONG: current=90, invalidation=100 → drift = (100-90)/100 = 10% > 5%
    const result = checkInvalidation('LONG', 90, 100);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('stale_invalidated');
  });

  it('should block stale SHORT prediction', () => {
    // SHORT: current=110, invalidation=100 → drift = (110-100)/100 = 10% > 5%
    const result = checkInvalidation('SHORT', 110, 100);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('stale_invalidated');
  });

  it('should allow when within bounds', () => {
    const result = checkInvalidation('LONG', 97, 100);
    expect(result.blocked).toBe(false);
  });

  it('should repair extreme drift for SHORT (current > 2× invalidation)', () => {
    // SHORT: current=110, invalidation=50 → drift = (110-50)/50 = 1.2 > 1.0
    const result = checkInvalidation('SHORT', 110, 50);
    expect(result.blocked).toBe(false);
    expect(result.repairedInvalidation).toBeCloseTo(121); // 110 * 1.10
  });

  it('should return not blocked when no invalidation', () => {
    const result = checkInvalidation('LONG', 100, null);
    expect(result.blocked).toBe(false);
  });
});

// ─── checkEntryZone ─────────────────────────────────────────────────────

describe('checkEntryZone', () => {
  it('should allow when price in zone', () => {
    const result = checkEntryZone(95, 100, 90, 60000);
    expect(result.blocked).toBe(false);
  });

  it('should allow when price near zone', () => {
    // nearZone = current >= 90 * 0.995 = 89.55
    const result = checkEntryZone(89.6, 100, 90, 60000);
    expect(result.blocked).toBe(false);
  });

  it('should block when not in zone and age < 30min', () => {
    const result = checkEntryZone(80, 100, 90, 5 * 60000);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('not_in_zone');
  });

  it('should block when not in zone and age > 30min', () => {
    const result = checkEntryZone(80, 100, 90, 40 * 60000);
    expect(result.blocked).toBe(true);
    expect(result.reason).toBe('not_in_zone');
  });

  it('should allow when no zone defined', () => {
    const result = checkEntryZone(95, null, null, 60000);
    expect(result.blocked).toBe(false);
  });
});

// ─── checkChasing ───────────────────────────────────────────────────────

describe('checkChasing', () => {
  it('should block chasing entry', () => {
    const result = checkChasing(102, 100);
    expect(result.blocked).toBe(true);
  });

  it('should allow within zone', () => {
    const result = checkChasing(100.5, 100);
    expect(result.blocked).toBe(false);
  });

  it('should allow when no zone defined', () => {
    const result = checkChasing(150, null);
    expect(result.blocked).toBe(false);
  });
});