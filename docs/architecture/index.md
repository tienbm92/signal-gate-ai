# Architecture — Signal Gate AI

> DDD Multi-Tenant

---

## Vision

Hệ thống trading **multi-tenant**, deploy từ xa, mỗi user có config chiến thuật riêng.

- **Auth:** Telegram Mini App
- **Exchange:** Multi-exchange (Binance, Bybit, OKX) với per-user proxy
- **Config:** Per-user, hot-reload, versioned
- **Monitoring:** Telegram bot (summary, alerts, quick commands)

---

## Architecture Overview

```
┌──────────────────────────────────────────────────────┐
│              Telegram Mini App / Bot                   │
│         Auth + Monitoring + Strategy Setup             │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│                   API Gateway                          │
│           Auth (Telegram + JWT) + Rate Limit           │
└──────────────────┬───────────────────────────────────┘
                   │
┌──────────────────▼───────────────────────────────────┐
│              Trading Engine (Core)                     │
│                                                        │
│  ┌─────────────────────────────────────────────────┐  │
│  │  Market Data Cache (shared per exchange)        │  │
│  │  Fetch ONCE → fan-out to all users              │  │
│  └──────────────────┬──────────────────────────────┘  │
│                   │ shared data                        │
│  ┌────────────────▼──────────────────────────────┐   │
│  │  Per-User Pipeline (isolated per user):       │   │
│  │                                                │   │
│  │  ┌──────────┐  ┌──────────┐                  │   │
│  │  │ Market   │  │ Signal   │                  │   │
│  │  │ Domain   │  │ Domain   │                  │   │
│  │  └────┬─────┘  └────┬─────┘                  │   │
│  │       │             │                          │   │
│  │  ┌────▼─────┐  ┌────▼─────┐                  │   │
│  │  │ Decision │  │ Entry    │                  │   │
│  │  │ Domain   │  │ Domain   │                  │   │
│  │  └────┬─────┘  └────┬─────┘                  │   │
│  │       │             │                          │   │
│  │  ┌────▼─────────────▼─────┐                  │   │
│  │  │  Position (80% PnL)    │                  │   │
│  │  │  ├─ exitThresholdResolver                  │   │
│  │  │  ├─ positionScoreReEvaluator               │   │
│  │  │  └─ scaleOut (score-driven 30/40/50%)     │   │
│  │  └────┬───────────────────┘                  │   │
│  │       │ On trade close                       │   │
│  │  ┌────▼───────────────────┐                  │   │
│  │  │  Learning Domain       │                  │   │
│  │  └────────────────────────┘                  │   │
│  └─────────────────────────────────────────────┘   │
└──────────────────┬───────────────────────────────────┘
                   │ Trade Intent
┌──────────────────▼───────────────────────────────────┐
│           Exchange Orchestrator + Proxy               │
│  Binance / Bybit / OKX Adapters                      │
└──────────────────────────────────────────────────────┘
```

---

## Documents

| Topic | Path | Content |
|-------|------|---------|
| **Scoring System** | [scoring-system/](scoring-system/) | 9-layer scoring — mỗi layer 1 doc riêng |
| **Domain Architecture** | [domains/](domains/) | DDD domains, interfaces, dependencies |
| **Multi-Tenant** | [multi-tenant/](multi-tenant/) | User management, config, auth, proxy |
| **Exchange Adapters** | [exchange/](exchange/) | Adapter interface, exchange implementations |
| **Position Management** | [position/](position/) | State machine, trailing, PnL zones |
| **Security** | [security/](security/) | API key encryption, audit, rate limit |
| **Design Patterns** | [design-patterns.md](design-patterns.md) | 16 patterns catalog — AI-First implementation guide |
| **Logging & Observability** | [logging.md](logging.md) | Winston transports, rotation, correlation IDs, crash handling |
| **Deployment** | [deployment.md](deployment.md) | PM2, start/stop/restart flow, log locations |
| **Alerting** | [alerting.md](alerting.md) | Discord webhooks, AlertManager, health checks |
| **Dynamic Position Sizing** | [../plans/dynamic-position-sizing.md](../plans/dynamic-position-sizing.md) | Score-driven position sizing plan |
| **Score-Driven Exits** | [../plans/score-driven-exits.md](../plans/score-driven-exits.md) | Score-driven exit thresholds plan |

---

## Scoring Layers (9 Layers)

| Layer | Name | Description |
|-------|------|-------------|
| L1 | Funding & Volume | Funding rate analysis, volume confirmation |
| L2 | Market Regime (MFR) | Regime detection, market context |
| L3 | Signal Quality | Signal type, strength, reliability |
| L4 | Entry Timing | Optimal entry zone, timing quality |
| L5 | Entry Confirmation | Multi-factor entry validation |
| **L6** | **Position Management** | **Score-driven thresholds, trust-based inversion, dynamic exits** |
| L7 | Pattern Recognition | Historical pattern matching, win/loss patterns |
| L8 | Outcome Tracking | Trade outcome analysis, feedback loop |
| L9 | Meta Learning | Cross-layer optimization, system-level adaptation |

> **L6 — Trust-Based Inversion** (deployed 2026-07-06): High-score positions close LESS on scale-out (30%) because the system trusts its conviction. Low-score positions close MORE (50%) to protect capital. This inverts the traditional "take profit fast" approach for high-quality entries.

---

## ⚠️ Startup Validation — BẮT BUỘC

**Mọi config file PHẢI được validate trước khi system start.** Không được phép start với defaults nguy hiểm (leverage unlimited, thresholds thấp).

### Config File Classification

| File | Required/Optional | Impact nếu missing | Safe Default |
|------|-------------------|-------------------|--------------|
| `.env` | **REQUIRED** | KHÔNG start — thiếu API keys, DB URL | N/A |
| `config/my-settings.yaml` | Optional | Warning + safe defaults | maxLeverage=10x, maxPositionSize=5% |
| `config/agents.yaml` | Optional | Warning + fallback agents | Use default LLM provider |
| `config/trading.yaml` | Optional | Warning + safe trading params | maxConcurrentPos=3, riskPerTrade=2% |
| `config/scanner.yaml` | Optional | Warning + default scan | scanInterval=300s, symbolPool=top-100 |
| `config/discord.yaml` | Optional | Warning — no alerts | Disable Discord webhook |
| `config/monitor.yaml` | Optional | Warning — default thresholds | Use SKILL.md thresholds |

### Startup Flow

```
1. Load .env → nếu fail → EXIT với message rõ ràng
2. Validate required config files → nếu thiếu → EXIT
3. Check optional config files → nếu thiếu → log warning + safe defaults
4. Log summary: "Config loaded: 3/7 files present, 4 using safe defaults"
5. Proceed to bootstrap (bootstrapV3.ts)
```

### Safe Defaults — KHÔNG được override

| Parameter | Safe Default | Lý do |
|-----------|-------------|-------|
| `maxLeverage` | 10x | Prevent excessive risk |
| `positionSizeBasePct` | 8% of balance (dynamic by score) | Score-driven: score 40=4.6%, score 90=10.3% |
| `maxPctPerPosition` | 20% of balance | Prevent over-concentration |
| `maxConcurrentPositions` | 3 | Limit exposure |
| `maxTotalExposurePct` | 50% of balance | Prevent margin risk |
| `riskPerTrade` | 2% (for balances <$50) | Reduced when balance is small |
| `entryThreshold` | 35 (gate score) | Conservative entry |
| `emergencyPnLThreshold` | Score-driven (-4% to -8%) | See score-driven-exits plan |
