# Engineering Standards — Signal Gate AI

> Technology decisions, coding conventions, testing rules

---

## Documents

| Topic | Path | Content |
|-------|------|---------|
| **Tech Stack** | [tech-stack.md](tech-stack.md) | Tech stack — DB, config, auth, security, dependencies |
| **Coding Conventions** | [coding-conventions.md](coding-conventions.md) | TypeScript style, error handling, testing, API, logging, repository, events, review checklist |
| **Lisa Code Review Checklist** | [lisa-code-review-checklist.md](lisa-code-review-checklist.md) | SG-specific mandatory checklist: data propagation, defense layers, schema audit, NULL safety |
| **Post-Coding Verification** | [post-coding-verification.md](post-coding-verification.md) | 4-step self-verification before commit |
| **Database Schema** | [`../database/index.md`](../database/index.md) | 33 tables, columns, relationships, migration plan |

---

## Tech Stack Decisions (Summary)

### Database: PostgreSQL + Drizzle ORM

- PostgreSQL: multi-tenant concurrent, row-level security, JSONB
- Drizzle ORM: lightweight, type-safe, SQL-like
- Không dùng Prisma: quá nặng cho trading system

### Config: YAML → DB JSONB + Zod validation

- Per-user config, hot-reload, versioned
- Zod runtime validation

### Auth: None → Telegram init_data → JWT

- `jose` library cho JWT
- initData HMAC-SHA256 validation

### Security: Plain text → AES-256-GCM encrypted

- API keys encrypted trong DB
- Encryption key từ environment variable

### Scheduling: setInterval → node-cron (hoặc BullMQ khi scale)

### Notifications: Discord → Telegram Bot API

### TypeScript: strict: false → strict: true
