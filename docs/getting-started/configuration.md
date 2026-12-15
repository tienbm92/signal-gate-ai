# Configuration Guide — Signal Gate AI

> DDD Multi-Tenant (Design Phase)

---

## Config Files

Tất cả config nằm trong `config/`.

| File | Purpose |
|------|---------|
| `config/models.yaml` | Model routing, provider assignments, agent profiles |
| `config/agents.yaml` | Agent definitions, prompts |
| `config/secrets.yaml` | API keys, Discord webhooks (gitignored) |
| `config/protectiveConfig.ts` | SL Guardian config (breakeven, trailing, emergency) |

---

## Key Thresholds (Current Defaults)

### Gate (ScannerWorker)

| Parameter | Default | Description |
|-----------|---------|-------------|
| Gate minScore | 5 | Minimum score to qualify for Lead phase |
| MFR adjustment | ±2 | Dynamic adjustment based on market risk |

#### Entry (EntryWorker)

| Parameter | Value | Description |
|-----------|-------|-------------|
| Entry Score threshold | 35 | Technical entry score |
| S/R proximity | 15% | Price within 15% of S/R level |
| RSI threshold | 50 | Trend confirmation |
| Volume ratio threshold | 1.2x | |

#### Position (PositionWorker)

| Parameter | Value | Description |
|-----------|-------|-------------|
| Breakeven trigger | PnL > 0% | SL floor = entry + 0.1% |
| Emergency close | PnL < -3% | Close immediately |
| Max positions | 10 | Concurrent limit |

#### SL Guardian

| Parameter | Value | Description |
|-----------|-------|-------------|
| Trailing | MTF Chandelier | Dynamic theo PnL drawdown |
| Early profit (<2%) | MTF distance × 1.5 | Wide stop |
| Confirmed (2-5%) | MTF Chandelier | ADX/ATR adjusted |
| Big profit (>5%) | MTF distance × 0.7 | Tight stop |

---

## Config Hierarchy (Multi-Tenant)

```
Global Defaults (code)
    ↓
Strategy Presets (DB)
    ├── Conservative
    ├── Balanced
    ├── Aggressive
    └── Custom
        ↓
User Config (DB) — override preset
    ↓
Per-Exchange Config (DB) — exchange-specific overrides
```

### Per-User Config Structure

```json
{
  "userId": "user_abc",
  "version": 3,
  "strategy": "custom",
  "domains": {
    "market": {
      "mfr": {
        "thresholds": { "low": 0.25, "moderate": 0.45, "elevated": 0.65, "high": 0.75 },
        "evidence": {
          "regime_type": { "weight": 0.20, "enabled": true },
          "atr_spike": { "weight": 0.15, "enabled": true }
        }
      }
    },
    "signal": {
      "minScore": 5,
      "evidence": { "rsi": { "weight": 0.20 }, "macd": { "weight": 0.20 } }
    },
    "decision": {
      "alignment": { "oversold": { "bullish_threshold": 0.10 } },
      "confirmation": { "volume_min_ratio": 1.2, "mtf_min_adx": 20 }
    },
    "entry": {
      "tier1": { "min_score": 35, "sr_max_distance_pct": 15 },
      "tier2": { "max_concurrent_positions": 3 },
      "risk": { "max_leverage": 5, "max_position_size_usd": 1000 }
    },
    "position": {
      "states": { "emergency_close_pnl_pct": -3.0, "profit_zone_min_pct": 2.0 },
      "trailing": { "chandelier_atr_multiplier": 2.5 }
    },
    "learning": {
      "distillation": { "avoid": { "min_occurrences": 5, "max_win_rate": 0.3 } }
    }
  }
}
```

### Strategy Presets

| Preset | MFR Sensitivity | Min Score | Max Leverage | Max Positions | Trailing ATR |
|--------|----------------|-----------|-------------|---------------|-------------|
| Conservative | HIGH (0.65) | 7 | 3x | 2 | 3.0 (wide) |
| Balanced | MODERATE (0.55) | 5 | 5x | 3 | 2.5 |
| Aggressive | LOW (0.45) | 4 | 10x | 5 | 2.0 (tight) |

### Hot-Reload Flow

```
User changes config (Telegram or API)
    ↓
Validate (bounds, logical checks)
    ↓
Save as new version (NOT overwrite current)
    ↓
Apply at NEXT cycle boundary (NOT mid-cycle)
    ↓
Notify user: "Strategy updated at cycle #452"
```

### Per-Exchange Config

```json
{
  "userId": "user_abc",
  "exchanges": {
    "binance": {
      "enabled": true,
      "leverage": 5,
      "maxPositionSizeUsd": 1000,
      "proxyId": "proxy_001"
    },
    "bybit": {
      "enabled": false,
      "leverage": 3,
      "maxPositionSizeUsd": 500,
      "proxyId": null
    }
  }
}
```

---

## Tips

1. **Bắt đầu với testnet**: `testnet: true`
2. **Ít symbols**: 3-5 symbols để test
3. **Conservative**: Max leverage 3x, max positions 2-3
4. **Monitor logs**: `tail -f backend/logs/backend.log`
