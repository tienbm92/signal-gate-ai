# Config Module — config/

> YAML config loading, parsing, merge logic, trade mode presets.
> **Config-driven**: Settings trong YAML → code đọc → không hardcode.

---

## Files

| File | Lines | Mô tả |
|------|:-----:|--------|
| `loader.ts` | 435 | Load + parse ALL YAML configs + merge my-settings overrides |
| `tradeModePresets.ts` | 141 | 4 trade mode presets: low, middle, high, veryHigh |

---

## Config Loader (`loader.ts`)

### Load Flow

```
loadAllConfigs(configDir)
    │
    ├── 1. Load base YAML files (git-tracked defaults)
    │   ├── agents.yaml → parseSystem, parseLLM, parseAgents, parseDiscussion
    │   ├── scanner.yaml → parseScanner
    │   ├── trading.yaml → parseTrading
    │   ├── discord.yaml → parseDiscord
    │   └── monitor.yaml → parseMonitor
    │
    ├── 2. Load secrets.yaml (gitignored, private credentials)
    │   └── API keys, Discord webhooks, LLM keys
    │
    ├── 3. Load my-settings.yaml (gitignored, user logic overrides)
    │   └── Symbol list, timeframes, trade mode
    │
    └── 4. Build AppConfig with hardcoded defaults
    │
    └── 5. applyMySettings(config, mySettings) → MERGE overrides
        └── my-settings.yaml fields overwrite base config
```

### Override Precedence (highest wins)

```
1. Hardcoded defaults in loader.ts     ← lowest
2. Base YAML files (agents, scanner, trading, discord, monitor)
3. Trade mode preset (if trade_mode set in my-settings)
4. Manual overrides in my-settings.yaml  ← highest
```

> **Quan trọng**: Trade mode preset áp dụng TRƯỚC manual overrides.
> Nếu user set `trade_mode: high` VÀ `timeframes.primary: 4h` → kết quả là `4h` (manual wins).

### applyMySettings() — Override Fields

| My-Settings Key | Config Target | Ghi chú |
|-----------------|--------------|---------|
| `trade_mode` | Toàn bộ timeframes + cycleDelay | Áp dụng preset trước |
| `symbols` | `scanner.symbols` | Override symbol list |
| `timeframes.*` | `scanner.timeframes.*` | Manual TF override (đè preset) |
| `execution_mode` | `trading.execution.mode` | manual / semi-auto / full-auto |
| `safety.*` | `trading.execution.safety.*` | Individual safety overrides |
| `discord.*` | `discord.*` | Enable + webhook URLs |
| `scan_interval_seconds` | `trading.scanner.cycleDelaySeconds` | Cycle delay override |
| `min_triggers_for_signal` | `scanner.minTriggersForSignal` | Trigger threshold |
| `discovery.*` | `scanner.discovery.*` | Discovery mode config |
| `allow_auto_mainnet` | `trading.execution.allowAutoMainnet` | ⚠️ Phải explicit enable |
| `agent_models` | `agentModelOverrides` + `agents[key].modelFamily` | Model family per agent |
| `data_layer.cache_ttl.*` | `dataLayer.cacheTtl.*` | Cache TTL overrides |
| `data_layer.screener.*` | `dataLayer.screener.*` | Symbol screener config |
| `crypto_panic_key` | `cryptoPanicKey` | CryptoPanic API key |
| `telegram.*` | `telegram.*` | Channels auto-enable khi có |

### ⚠️ Khi thêm config field mới

1. Define type trong `types/config.ts` → thêm vào `AppConfig` hoặc sub-interface
2. Set default trong `loadAllConfigs()` hoặc `parseXxx()` function
3. Thêm override logic vào `applyMySettings()` (nếu user có thể override)
4. Update `config/my-settings.example.yaml` với comment mô tả
5. Update docs: `getting-started/configuration.md` + `modules/config.md`

---

## Trade Mode Presets (`tradeModePresets.ts`)

4 presets ảnh hưởng timeframe, cycle delay, và symbol filter.

### Full Preset Table

| Field | `low` | `middle` ★ | `high` | `veryHigh` ⚠️ |
|-------|-------|-----------|--------|-------------|
| **Primary TF** | 4h | 4h | 15m | 15m |
| **Confirm TF** | 1d | 1d | 4h | 1h |
| **Entry TF** | — | 15m | — | — |
| **Multi-TF** | [15m, 1h] | [15m, 1h] | [1h, 1d] | [4h, 1d] |
| **Cycle Delay** | 120s | 60s | 30s | 15s |
| **Min Volume** | 30M | 20M | 20M | 20M |
| **Max Funding** | 2% | 2% | 2% | 3% |
| **Min ATR%** | 3% | 3% | 1.5% | 1% |
| **RSI Range** | 15-85 | 10-90 | 10-90 | 5-95 |
| **Top N** | 15 | 20 | 15 | 10 |
| **Trades/ngày** | 1-2 | 1-3 | 3-8 | 10-30 |
| **Risk** | 🟢 Thấp | 🟢 Thấp | 🟡 TB | 🔴 Cao |
| **Recommend** | Mới bắt đầu | ★ Default | Có KN | ⚠️ Testnet only |

### Usage

```typescript
import { getTradePreset } from './config/tradeModePresets';
const preset = getTradePreset('middle'); // fallback to 'middle' nếu invalid
```

> **`middle` là recommended default** — scan 4h analysis, dùng 15m refine entry timing.

---

## Default Safety Config

```typescript
const DEFAULT_SAFETY: SafetyConfig = {
    maxOpenPositions: 3,
    maxPositionPct: 5,
    maxLeverage: 5,
    stopLossRequired: true,
    dailyLossLimitPct: 3,
    maxTradesPerDay: 10,
    testnetFirst: true,
};
```

→ Config files chi tiết: [../getting-started/configuration.md](../getting-started/configuration.md)
→ Types reference: [types.md](types.md)
