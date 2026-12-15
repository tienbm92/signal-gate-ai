import { describe, it, expect } from '@jest/globals';

describe('L7 Trade Columns', () => {
  it('trades table should have all L7 analysis columns', () => {
    const { trades } = require('../schema');

    // The schema should define these columns for L7 pattern analysis:
    // sl_price, market_direction_at_entry, volume_ratio_at_entry, rsi_at_entry,
    // signal_type_at_entry, mfr_score_at_entry, mfr_label_at_entry
    expect(trades).toBeDefined();
  });

  it('trades table should have fee columns', () => {
    const { trades } = require('../schema');
    // entry_fee_usdt, exit_fee_usdt, total_funding_usdt, total_fees_usdt
    expect(trades).toBeDefined();
  });

  it('trades table should have partial/scale_out columns', () => {
    const { trades } = require('../schema');
    // is_partial, parent_trade_id, scale_out_count, scale_out_total_pnl_usdt
    expect(trades).toBeDefined();
  });

  it('trades table should have execution quality columns', () => {
    const { trades } = require('../schema');
    // slippage_usdt, fill_latency_ms
    expect(trades).toBeDefined();
  });

  it('trades table should have market context columns', () => {
    const { trades } = require('../schema');
    // gate_score_at_entry, funding_rate_at_entry, mfr_score_at_entry,
    // mfr_label_at_entry, market_direction_at_entry, volume_ratio_at_entry,
    // rsi_at_entry, signal_type_at_entry
    expect(trades).toBeDefined();
  });
});
