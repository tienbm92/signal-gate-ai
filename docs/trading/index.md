# Trading Foundation — Index

> **Production-oriented** crypto futures trading patterns cho Signal Gate AI.

---

## Navigation

| Cần làm gì? | Đọc doc |
|-------------|---------|
| Setup môi trường trading (MCP, API keys) | [getting_started.md](getting_started.md) |
| Hiểu futures concepts (margin, leverage, liquidation) | [futures_basics.md](futures_basics.md) |
| Reference exchange APIs | [exchange_apis.md](exchange_apis.md) |
| Risk management rules cho AI trading | [risk_management.md](risk_management.md) |
| Trading strategies & patterns | [strategies.md](strategies.md) |
| AI agent memory research | [ai_agent_memory_research.md](ai_agent_memory_research.md) |

---

## Critical Rules

1. **Testnet first** — luôn test trên testnet trước
2. **Stop-loss bắt buộc** — mọi position phải có SL
3. **Max leverage 5x** — recommended 2-3x
4. **Max 5% portfolio/trade** — không all-in
5. **API keys không withdrawal** — IP whitelist bắt buộc
6. **Confirm trước trade** — AI phải confirm với user
7. **Daily loss limit 3%** — dừng trade nếu loss > 3%/ngày
8. **Không trade quanh news** — tránh 30 phút trước/sau major news

---

## Key External Resources

| Resource | URL | Vai trò |
|----------|-----|---------|
| ccxt | https://github.com/ccxt/ccxt | Unified API 100+ exchanges |
| ccxt-mcp | https://github.com/lazy-dinosaur/ccxt-mcp | MCP server for ccxt |
| Binance Futures API | https://binance-docs.github.io/apidocs/futures/en/ | Official Binance docs |
| ccxt docs | https://docs.ccxt.com/ | Unified API documentation |

---

## Conventions

- **API keys**: Environment variables hoặc `.env` (gitignore)
- **Symbol format**: UPPERCASE (`BTCUSDT`, `ETHUSDT`)
- **Amounts**: Decimal strings (`"0.001"` not `0.001`)
- **Timeframes**: 1m, 5m, 15m, 1h, 4h, 1D, 1W
- **Testing**: Testnet → paper trading → live

---

## Cross-References

- Project architecture: [../index.md](../index.md)
- Runtime Memory: [../../memory/global_index.md](../../memory/global_index.md)
