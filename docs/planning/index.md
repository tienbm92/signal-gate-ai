# Implementation Planning — Signal Gate AI

> 12 phases, sequential execution, quality-gated

---

## Documents

| Doc | Content |
|-----|---------|
| [master-plan.md](master-plan.md) | Tổng thể: dependency graph, phase summary, tech stack, risks |
| [phase-1-task-list.md](phase-1-task-list.md) | DDD Folder Structure + TypeScript Shell |
| [phase-2-task-list.md](phase-2-task-list.md) | Config Extraction (YAML → JSON + Zod) |
| [phase-3-task-list.md](phase-3-task-list.md) | Deterministic Scoring (L4 Decision + L7 Learning) |
| [phase-4-task-list.md](phase-4-task-list.md) | Market Domain (L1 MFR + L2 Direction + Shared Data Cache) |
| [phase-5-task-list.md](phase-5-task-list.md) | Signal Domain (L3 Gate) + Entry Domain (L5 Cascade) |
| [phase-6-task-list.md](phase-6-task-list.md) | Position Domain (L6 State Machine) — 80% PnL |
| [phase-7-task-list.md](phase-7-task-list.md) | PostgreSQL + Drizzle Schema + Repositories + Migration |
| [phase-8-task-list.md](phase-8-task-list.md) | Telegram Auth + Bot API + API Gateway |
| [phase-9-task-list.md](phase-9-task-list.md) | Multi-Exchange Adapter + Proxy Pool |
| [phase-10-task-list.md](phase-10-task-list.md) | Live Integration Test (testnet + seed user) |
| [phase-11-task-list.md](phase-11-task-list.md) | V3 Upgrade + Reconcile + SLGuardian + Multi-Exchange |
| [phase-12-task-list.md](phase-12-task-list.md) | **Balance Growth Optimization** — stop bleeding, improve R/R, grow balance |

---

## Post-Deployment Phases (Phases 1-10 Complete)

After Phases 1-10 delivered a live, production-running system, subsequent phases focus on **optimization, reliability, and balance growth**:

| Phase | Date | Focus |
|-------|------|-------|
| **11** | 2026-05-20 | V3 architecture upgrade — ReconcileWorkerV3, SLGuardianV3, ExitManagerV3 |
| **12** | 2026-06-02 | Balance growth optimization — fix R/R, stop overtrading, blacklist losers |

---

## Quick Reference

| Need | Read |
|------|------|
| Overall architecture | `docs/architecture/index.md` |
| Domain specs | `docs/architecture/domains/*.md` |
| Scoring layers | `docs/architecture/scoring-system/layer*.md` |
| Database schema | `docs/database/index.md` |
| Tech stack | `docs/standards/tech-stack.md` |
| Position detail | `docs/architecture/position/index.md` |
| Security | `docs/architecture/security/index.md` |
| Risk management | `docs/trading/risk-management.md` |
| Production config | `docs/operations/production-config.md` |
