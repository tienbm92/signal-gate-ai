# Observation Module — observation/

> Logging (file + console) + Discord webhook notifications.
> Mọi module import `logInfo/logWarn/logError` từ đây. Discord là output channel cho user.

---

## Files

| File | Lines | Mô tả |
|------|:-----:|--------|
| `logger.ts` | ~82 | Console + file appender → `logs/backend.log` (5MB rotation) |
| `discordWebhook.ts` | 520 | Discord webhook: 4 channels, Forum threads, rate limit queue |

---

## Logger (`logger.ts`)

### Design

**Dual output** — mọi log ghi đồng thời vào 2 nơi:

```
logInfo("message")
    │
    ├── console.log (stdout — hiển thị khi chạy terminal)
    │
    └── fs.appendFileSync → logs/backend.log
        └── Rotate tự động: khi file > 5MB → rename → .bak
```

### Dependencies

Chỉ dùng Node.js built-in: `fs`, `path` — không cần external packages.

### Exported Functions

| Function | Mô tả |
|----------|--------|
| `getLogDir()` | → `string` — path tới `{cwd}/logs/`, tự tạo dir nếu chưa có |
| `logInfo(msg, ...args)` | INFO level — console + `logs/backend.log` |
| `logWarn(msg, ...args)` | WARN level |
| `logError(msg, ...args)` | ERROR level |
| `logDebug(msg, ...args)` | DEBUG level |

### Log Format

```
[2026-02-12 14:30:00] [INFO] [Scanner] Fetched 150 candles for BTCUSDT
[2026-02-12 14:30:01] [WARN] [Budget] Daily limit reached. 50/50
[2026-02-12 14:30:02] [ERROR] [Executor] SL placement failed: INSUFFICIENT_MARGIN
```

### Log Location

```
{project_root}/logs/
├── backend.log           # Current (rotate khi >5MB)
├── backend.log.bak       # Bản backup trước khi rotate
├── llm_debug.jsonl       # Full prompt+response (DEBUG_LLM=true)
└── prompt_validation.jsonl  # Zod schema failures (luôn bật)
```

---

## Discord Webhook (`discordWebhook.ts`)

### 4 Channels

| Channel | Webhook Key | Content | Fallback |
|---------|-------------|---------|----------|
| `#signals` | `webhooks.signals` | Gate scores, trade decisions | — (required) |
| `#discussion` | `webhooks.discussion` | Agent opinions, voting, session markers | → `#signals` |
| `#monitor` | `webhooks.monitor` | Position PnL alerts | → `#signals` |
| `#errors` | `webhooks.errors` | Pipeline errors, API failures | disabled |

### Discord Webhook Methods

| Method | Mô tả |
|--------|--------|
| `postTradeSignal(decision, execStatus)` | Trade signal → `#signals` |
| `postAIConversation(messages)` | AI conversation log → `#discussion` |
| `postError(title, error)` | Error details → `#errors` |
| `postMonitorAlert(alerts)` | Position alerts → `#monitor` |
| `postSkillEvolution(files, message)` | Skill evolution notification → `#discussion` |
| `postLeaderboard(message)` | Agent credit leaderboard → `#discussion` |

→ Setup guide (user-facing): [../integrations/discord.md](../integrations/discord.md)
