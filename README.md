# Signal Gate AI — Autonomous Trading Agent System

Hệ thống AI agent tự động phân tích tín hiệu trading crypto, ra quyết định giao dịch dựa trên multi-agent discussion.

## Quick Links

- [Gemini ACP Setup Guide](docs/GEMINI_ACP_SETUP.md) — Installation, authentication, troubleshooting
- [Agent Configuration](config/agents.yaml) — System prompts, discussion flow
- [Trading Rules](config/trading.yaml) — Execution mode, safety limits

## Architecture Overview

```
┌─────────────────────────────────────────────────────────────────┐
│                    SIGNAL GATE AI SYSTEM                        │
├─────────────────────────────────────────────────────────────────┤
│  PROVIDER LAYER                                                 │
│  ┌─────────────┐  ┌─────────────┐  ┌─────────────┐             │
│  │ Kilo ACP    │  │ Gemini ACP  │  │ Alibaba     │             │
│  │ FREE + BYOK │  │ Pro 1k/day  │  │ BYOK        │             │
│  └─────────────┘  └─────────────┘  └─────────────┘             │
├─────────────────────────────────────────────────────────────────┤
│  AGENT LAYER                                                    │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐         │
│  │ Gate         │  │ Lead         │  │ Trend        │         │
│  │ Scoring      │  │ Strategy     │  │ Technical    │         │
│  └──────────────┘  └──────────────┘  └──────────────┘         │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐         │
│  │ Macro        │  │ Sentiment    │  │ Evolution    │         │
│  │ BTC/DXY      │  │ Funding      │  │ Learning     │         │
│  └──────────────┘  └──────────────┘  └──────────────┘         │
│                  ┌──────────────┐                               │
│                  │ Orchestrator │                               │
│                  │ Final Decision                               │
│                  └──────────────┘                               │
└─────────────────────────────────────────────────────────────────┘
```

## Agents & Responsibilities

| Agent | Responsibility | Model | Provider |
|-------|---------------|-------|----------|
| **Gate Manager** | Score signal 1-10, routing BASIC/PREMIUM | step-3.5-flash:free | kilo_acp |
| **Lead Analyst** | Strategic thinking, deep analysis | qwen3-max-2026-01-23 | kilo_acp |
| **Trend Analyst** | EMA/ADX/pivot pattern detection | gemini-2.0-flash | gemini_acp |
| **Macro Analyst** | BTC dominance, DXY correlation | gemini-2.0-flash | gemini_acp |
| **Sentiment Analyst** | Funding rate, fear/greed | corethink:free | kilo_acp |
| **Data Heavy Analyst** | Volume/OI batch, NLP news | corethink:free | kilo_acp |
| **Fast Scout** | Momentum, orderbook scan | step-3.5-flash:free | kilo_acp |
| **Orchestrator** | Final synthesis, trade decision | corethink:free | kilo_acp |
| **Evolution Engine** | Post-mortem, learning | corethink:free | kilo_acp |

## Provider Strategy

### Kilo ACP (Primary)
- **FREE**: Unlimited — step-3.5-flash, corethink, trinity-large
- **BYOK**: 90k req/month — qwen3-max, qwen3.5-plus, glm-5, kimi-k2.5
- Install: `npm install -g @kilocode/cli`

### Gemini ACP (Secondary)
- **Quota**: 1.000-2.000 req/day (Google One AI Pro)
- **Models**: gemini-2.0-pro-exp, gemini-1.5-pro, gemini-2.0-flash
- Install: `npm install -g @google/gemini-cli`
- Auth: `gcloud auth application-default login`

## Quick Start

```bash
cd backend
npm install
npm run start:dev
curl http://localhost:3101/health
```

## Production Deployment

```bash
# Build
npm run build

# Start
npm run start

# Monitor
tail -f logs/*.log
```

## Troubleshooting

### Circuit Breaker Auto-Stop
```bash
# Check health
curl http://localhost:3101/health

# Restart scheduler
/send command: /scan
```

### Gemini ACP Initialize Failure
See [GEMINI_ACP_SETUP.md](docs/GEMINI_ACP_SETUP.md)

---

> Status: archived experiment (no longer maintained). Not financial advice. Use at your own risk.
