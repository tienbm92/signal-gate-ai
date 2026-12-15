# Bug Fix Plan — Signal Gate AI Exit Management

> Created: 2026-05-13 | Branch: feature/v2-revamp

## Problem Statement
138 trades, 97% exit_reason = "EXTERNAL". Bot không tự quản lý exit — toàn do exchange OCO hoặc manual close.

## Root Cause Analysis

### Bug #1: Edge Monitor bypasses ExitManager (HIGH)
**File:** `backend/src/workers/positionWorkerV3.ts` — `applyReviewResults()`
**Issue:** Khi edge erosion (`computedEdge < MIN_EDGE`), code gọi `closePosition()` thay vì `exitManager.executeEarlyExit()`. Mất PnL calculation, trade record update, exit audit trail.

### Bug #2: TradeHistorySync overwrite exit_reason (HIGH)  
**File:** `backend/src/workers/tradeHistorySyncV3.ts`
**Issue:** Khi sync từ Binance, TradeHistorySync không check xem trade đã có exit_reason từ bot chưa → overwrite thành "EXTERNAL".

### Bug #3: ExitManager không được gọi đúng cách (MEDIUM)
**File:** `backend/src/workers/positionWorkerV3.ts`
**Issue:** Thesis monitoring gọi ExitManager nhưng các điều kiện quá strict (RSI divergence, volume decline, momentum loss) — hiếm khi trigger.

## Implementation Plan

### Fix #1: applyReviewResults → dùng ExitManagerV3
- Thay `closePosition()` bằng `exitManager.executeEarlyExit()`
- Pass thesis data từ prediction
- Exit reason = "EDGE_EROSION" (bot-managed)

### Fix #2: TradeHistorySync skip bot-managed exits
- Check nếu trade đã có exit_reason khác "EXTERNAL" → skip update
- Hoặc check exit_reason pattern (EDGE_EROSION, SCALE_OUT, EARLY_EXIT, DRAWDOWN_EXIT)

### Fix #3: Tighten thesis monitoring conditions
- Giảm threshold cho thesis weakening detection
- Thêm time-based exit (position quá lâu không profit)

## Priority
1. Fix #1 (Edge Monitor → ExitManager) — critical for proper exit tracking
2. Fix #2 (TradeHistorySync) — critical for accurate exit_reason
3. Fix #3 (Thesis monitoring) — improve exit trigger rate
