# Alerting — Signal Gate AI

## AlertManager

`backend/src/observation/alertManager.ts` — system-level Discord alerts với dedup/cooldown.

## Alert Types

| Type | Trigger | Channel | Cooldown |
|------|---------|---------|----------|
| Process Crash | PID died silently (watchdog) | errors | 15 min |
| Balance Drop | > 5% drop in 1 hour | errors | 15 min per tier |
| Reconcile Force-Close | Position force-closed by reconcile | errors | 15 min per symbol/side |
| Entry Fail Streak | > 5 consecutive entry failures | errors | 15 min per streak size |
| Grace Period Exceeded | Position in grace too long | monitor | 15 min |
| System Ready | Bootstrap complete | monitor | N/A |

## Configuration

AlertManager được tạo trong `bootstrapV3.ts` với DiscordWebhook instance:

```typescript
const alertManager = new AlertManager(discord, {
    cooldownMs: 15 * 60 * 1000,      // 15 min default
    balanceDropPct: 5,               // 5% threshold
    entryFailStreak: 5,              // 5 failures before alert
});
```

## Discord Webhook Setup

Configure in `config/discord.yaml`:

```yaml
webhooks:
  errors: "YOUR_ERROR_CHANNEL_WEBHOOK_URL"
  monitor: "YOUR_MONITOR_CHANNEL_WEBHOOK_URL"
```

## Self-Health Check

Health check runs every 30s via `ProviderHealth.reportHealth()`. Unhealthy providers are logged and optionally sent to Discord.
