# Production Readiness Checklist

> Created: 2026-06-08 | Last Updated: 2026-06-08

## Current Status: NOT READY

### Data Integrity
- [x] Fee tracking — All exit paths capture fees
- [x] Net PnL calculation — `net_pnl_usdt = pnl_usdt - fees`
- [x] Daily PnL — USDT accumulation method
- [ ] Historical fee backfill — 327 trades still missing fees
- [ ] Balance snapshot system — 0 rows in DB (not working)

### Code Quality
- [x] Unit tests — 19 tests passing (fee extraction, net PnL)
- [ ] controller.ts source file MISSING — only compiled JS exists
- [ ] All source files should be TypeScript, not compiled JS

### Operations
- [ ] User approval flow — not implemented
- [ ] Admin dashboard — not implemented
- [ ] Alert system — basic monitoring only
- [ ] Documentation — incomplete, some docs lost

### Security
- [x] Symbol validation — prevents ghost positions
- [x] Circuit breaker — symbol-level cooldowns
- [x] Daily loss guard — automatic pause on losses
- [ ] User authentication for admin endpoints
- [ ] Rate limiting on API endpoints

### Monitoring
- [x] Health endpoint — `/health` working
- [x] SOC monitoring — automated checks every 15 min
- [ ] Balance alerting — basic, needs improvement
- [ ] Performance dashboard — not implemented

## Priority Actions

1. Fix balance snapshot system (P0)
2. Backfill remaining 327 trades with fees (P0)
3. Recover or reconstruct controller.ts source (P1)
4. Implement admin dashboard (P2)
5. Add user approval flow (P2)
