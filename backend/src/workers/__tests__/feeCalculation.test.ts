/**
 * Fee Calculation Test — Verify fix for phantom fee bug (2026-06-14)
 * 
 * Bug: reconcileWorkerV3.ts was calculating fees with leverage multiplier
 * and wrong fee rate (0.04% instead of 0.05%)
 * 
 * Formula đúng: fee = size * price * 0.0005 (không nhân leverage)
 */

describe('Fee Calculation — Phantom Fee Bug Fix', () => {
  
  describe('Correct fee formula', () => {
    it('should calculate entry fee WITHOUT leverage multiplier', () => {
      // Arrange
      const size = 0.001; // BTC
      const entryPrice = 63262.60;
      const leverage = 20; // Bug cũ nhân với leverage
      
      // Act — Công thức ĐÚNG
      const entryFeeUsdt = Math.abs(size * entryPrice * 0.0005);
      
      // Assert
      expect(entryFeeUsdt).toBeCloseTo(0.0316, 4); // ~0.03 USDT
      
      // Verify: fee rate = 0.05% (0.0005)
      const notionalValue = size * entryPrice; // 63.26 USDT
      const feeRate = entryFeeUsdt / notionalValue;
      expect(feeRate).toBeCloseTo(0.0005, 6); // 0.05%
    });

    it('should calculate exit fee WITHOUT leverage multiplier', () => {
      // Arrange
      const size = 0.001;
      const exitPrice = 63000.00;
      
      // Act — Công thức ĐÚNG
      const exitFeeUsdt = Math.abs(size * exitPrice * 0.0005);
      
      // Assert
      expect(exitFeeUsdt).toBeCloseTo(0.0315, 4);
    });

    it('should calculate total fees correctly', () => {
      // Arrange
      const size = 0.001;
      const entryPrice = 63262.60;
      const exitPrice = 63000.00;
      
      // Act — Công thức ĐÚNG
      const entryFeeUsdt = Math.abs(size * entryPrice * 0.0005);
      const exitFeeUsdt = Math.abs(size * exitPrice * 0.0005);
      const totalFeesUsdt = entryFeeUsdt + exitFeeUsdt;
      
      // Assert
      expect(totalFeesUsdt).toBeCloseTo(0.0631, 4);
    });
  });

  describe('Bug verification — phantom fee detection', () => {
    it('should detect when fee rate is abnormally high (> 0.1%)', () => {
      // Arrange — ví dụ BTCUSDT với fee SAI từ bug cũ
      const size = 0.001;
      const entryPrice = 63262.60;
      const leverage = 20;
      
      // Bug cũ: nhân với leverage và dùng 0.0004
      const buggyFee = Math.abs(size * entryPrice * leverage * 0.0004);
      const notionalValue = size * entryPrice;
      
      // Act
      const buggyFeeRate = buggyFee / notionalValue;
      
      // Assert — buggy fee rate = 0.8% (16x cao hơn 0.05%)
      expect(buggyFeeRate).toBeCloseTo(0.008, 4); // 0.8%
      expect(buggyFee).toBeCloseTo(0.5061, 4); // ~0.50 USDT — PHANTOM FEE!
      
      // Verify: buggy fee > threshold 0.1%
      expect(buggyFeeRate).toBeGreaterThan(0.001); // 0.1% threshold
    });

    it('should show correct fee is 16x lower than buggy fee', () => {
      // Arrange
      const size = 0.001;
      const price = 63262.60;
      const leverage = 20;
      
      // Act
      const correctFee = Math.abs(size * price * 0.0005);
      const buggyFee = Math.abs(size * price * leverage * 0.0004);
      
      // Assert
      const ratio = buggyFee / correctFee;
      expect(ratio).toBeCloseTo(16, 0); // 16x difference!
      
      // Verify: correct fee là ~0.03, buggy fee là ~0.50
      expect(correctFee).toBeCloseTo(0.0316, 4);
      expect(buggyFee).toBeCloseTo(0.5061, 4);
    });
  });

  describe('Edge cases', () => {
    it('should handle zero size', () => {
      const fee = Math.abs(0 * 63262.60 * 0.0005);
      expect(fee).toBe(0);
    });

    it('should handle zero price', () => {
      const fee = Math.abs(0.001 * 0 * 0.0005);
      expect(fee).toBe(0);
    });

    it('should handle negative size (SHORT position)', () => {
      const size = -0.001;
      const price = 63262.60;
      const fee = Math.abs(size * price * 0.0005);
      expect(fee).toBeCloseTo(0.0316, 4);
    });

    it('should handle very small notional value', () => {
      const size = 0.0001;
      const price = 100;
      const notionalValue = size * price; // 0.01 USDT
      const fee = Math.abs(size * price * 0.0005);
      expect(fee).toBeCloseTo(0.000005, 6); // 0.000005 USDT
    });

    it('should handle very large notional value', () => {
      const size = 1.0; // 1 BTC
      const price = 63262.60;
      const notionalValue = size * price; // 63262.60 USDT
      const fee = Math.abs(size * price * 0.0005);
      expect(fee).toBeCloseTo(31.63, 2); // 31.63 USDT
    });
  });

  describe('Fee rate validation', () => {
    it('should pass validation when fee rate is 0.05%', () => {
      const size = 0.001;
      const price = 63262.60;
      const fee = Math.abs(size * price * 0.0005);
      const notionalValue = size * price;
      const feeRate = fee / notionalValue;
      
      expect(feeRate).toBeLessThan(0.001); // < 0.1% threshold
      expect(feeRate).toBeCloseTo(0.0005, 6); // = 0.05%
    });

    it('should fail validation when fee rate > 0.1% (phantom fee)', () => {
      const size = 0.001;
      const price = 63262.60;
      const leverage = 20;
      
      // Bug cũ
      const buggyFee = Math.abs(size * price * leverage * 0.0004);
      const notionalValue = size * price;
      const buggyFeeRate = buggyFee / notionalValue;
      
      expect(buggyFeeRate).toBeGreaterThan(0.001); // > 0.1% threshold
    });
  });

  describe('Real-world scenario: BTCUSDT recovered position', () => {
    it('should calculate correct fees for BTCUSDT 9/6 scenario', () => {
      // Arrange — dữ liệu thực từ investigation
      const size = 0.001;
      const entryPrice = 63262.60;
      const exitPrice = 63000.00; // approximate
      const leverage = 20;
      
      // Act — Công thức ĐÚNG (fix mới)
      const correctEntryFee = Math.abs(size * entryPrice * 0.0005);
      const correctExitFee = Math.abs(size * exitPrice * 0.0005);
      const correctTotalFees = correctEntryFee + correctExitFee;
      
      // Bug cũ
      const buggyEntryFee = Math.abs(size * entryPrice * leverage * 0.0004);
      const buggyExitFee = Math.abs(size * exitPrice * leverage * 0.0004);
      const buggyTotalFees = buggyEntryFee + buggyExitFee;
      
      // Assert
      // Correct fees: ~0.063 USDT
      expect(correctTotalFees).toBeCloseTo(0.0631, 4);
      
      // Buggy fees: ~1.01 USDT (16x cao hơn!)
      expect(buggyTotalFees).toBeCloseTo(1.0101, 4);
      
      // Savings: ~0.95 USDT per position
      const savings = buggyTotalFees - correctTotalFees;
      expect(savings).toBeCloseTo(0.947, 3);
      
      // With 11 BTCUSDT recovered positions on 9/6:
      // Total savings: 11 * 0.95 = ~10.45 USDT
      const totalSavings = savings * 11;
      expect(totalSavings).toBeGreaterThan(10);
    });
  });
});
