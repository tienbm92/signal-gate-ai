# GitHub Copilot Instructions — Signal Gate AI

> **Context**: Đọc `docs/index.md` trước khi làm bất kỳ task nào trong repo này.
> **Parent context**: `../ai-context-base/AI_CONTEXT.md`

## Project Overview

Signal Gate AI là VS Code Extension — multi-agent AI trading system cho crypto futures.
- Chat Participant: `@signal-gate`
- Commands: `/scan`, `/monitor`, `/status`, `/history`, `/rules`
- Build: `npx tsc -p ./` (TypeScript strict, ES2022, commonjs)
- Node.js: v24+ via nvm (`source $HOME/.nvm/nvm.sh`)

## Ngôn ngữ

- **Ưu tiên Tiếng Việt** cho communication, comments, docs, commit messages
- Code identifiers → English
- YAML descriptions → Tiếng Việt

## Architecture Rules

1. **Controller is the hub**: `src/controller.ts` là file DUY NHẤT import cross-module
2. **Type-first**: Define trong `src/types/` trước khi implement
3. **Config-driven**: YAML configs → `src/config/loader.ts` với safe defaults
4. **Agent scope**: Mỗi agent chỉ analyze 1 khía cạnh — scope hẹp = free model accurate
5. **Skill files**: Mỗi agent có skill file `skills/{agent}.md` — inject runtime vào prompt

## Trading Safety Rules (BẮT BUỘC)

```
1. Max leverage: 5x (KHÔNG BAO GIỜ vượt)
2. Stop-loss: BẮT BUỘC mọi trade
3. Max position: 5% portfolio/trade
4. Max daily loss: 3% → dừng ngay
5. Max concurrent positions: 3
6. Testnet TRƯỚC mainnet
7. User confirm TRƯỚC mọi lệnh
```

## Agent Development

- Specialists extend `BaseAgent` → override `getSystemPrompt()`
- Gate Agent, Orchestrator, Market Scout → standalone classes
- Skill files trong `skills/` → đọc runtime bằng `SkillLoader`
- Response format: `{ vote, confidence, analysis, data }`

## File Organization

```
src/
├── agents/         # AI agents (gate, lead, specialists, orchestrator, scout)
├── config/         # YAML loader
├── controller.ts   # Main hub
├── dataFilter/     # Scanner, indicators, market data
├── discussion/     # JSONL channel, voting engine
├── memory/         # SQLite DB, session logs, rules, skill loader
├── observation/    # Logger, Discord webhook
├── safety/         # Pre-flight, budget tracker
├── types/          # All interfaces
└── utils/          # Helpers
skills/             # Agent skill files (.md) — domain knowledge per role
config/             # YAML configs
docs/               # Project documentation
```

## Commit Convention

- `feat:` — new feature
- `fix:` — bug fix
- `docs:` — documentation
- `refactor:` — code restructure
- Messages ngắn gọn, đủ ý, Tiếng Việt OK
