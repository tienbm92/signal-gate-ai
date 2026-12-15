# Gemini CLI — Setup & Usage Guide

> **File này dùng cho Gemini CLI persistence context.**
> Khi Gemini CLI khởi động, nó sẽ đọc file này để hiểu context và rules của dự án.

---

## 📦 Setup

### 1. Install Gemini CLI

```bash
npm install -g @google/gemini-cli
```

### 2. Authentication (Pro Account)

```bash
gcloud auth application-default login
```

- CLI sẽ tự động nhận diện tài khoản Google One AI Pro
- Quota: ~1.000-2.000 requests/day
- Models available: `gemini-2.0-pro-exp`, `gemini-1.5-pro`, `gemini-2.0-flash`, `gemini-1.5-flash`

### 3. Run ACP Mode

```bash
gemini --experimental-acp --yolo
```

- `--experimental-acp`: Bật Agent Client Protocol (ACP) stdio
- `--yolo`: Auto-approve mọi actions (không confirm)
- Approval modes: `default`, `auto_edit`, `yolo`, `plan`

---

## 🧭 Context & Routing

### Project Context

Khi làm việc với Signal Gate AI, **LUÔN** đọc các files sau đầu tiên:

1. `~/Tienbm92/IOS-APP/ai-context-base/AI_CONTEXT.md` — Master routing tree
2. `~/Tienbm92/IOS-APP/signal-gate-ai/docs/index.md` — Project-specific index
3. `~/Tienbm92/IOS-APP/signal-gate-ai/config/models.yaml` — Model/Provider config

### Coding Conventions

- **Language**: Tiếng Việt (comments, logs, error messages)
- **TypeScript**: Strict mode, no `any` type
- **Build**: `npx tsc --noEmit` phải 0 errors trước commit
- **Commit messages**: Ngắn gọn, đủ ý, bằng Tiếng Việt

---

## 🤖 Agent Profiles (Signal Gate AI)

| Profile | Agent(s) | Model | Provider | Frequency |
|---------|----------|-------|----------|-----------|
| `gate_manager` | `gate` | `gemini-2.0-flash` | `gemini_acp` | HIGH (200-500/day) |
| `macro_analyst` | `macro` | `gemini-2.0-flash` | `gemini_acp` | MID (80-100/day) |
| `sentiment_analyst` | `sentiment` | `gemini-2.0-flash` | `gemini_acp` | MID (80-100/day) |
| `lead_analyst` | `lead` | `qwen3-max-2026-01-23` | `kilo_acp` | LOW (100-200/mo) |
| `orchestrator` | `orchestrator` | `qwen3.5-plus` | `kilo_acp` | LOW (30-60/mo) |
| `trend_analyst` | `trend` | `glm-5` | `kilo_acp` | MID (100-150/mo) |
| `data_heavy_analyst` | `volume-oi`, `news` | `kilo/corethink:free` | `kilo_acp` | MID (40-80/mo) |
| `fast_scout` | `momentum`, `orderbook` | `kilo/stepfun/step-3.5-flash:free` | `kilo_acp` | HIGH (100-300/day) |
| `evolution_engine` | `evolution` | `qwen3-coder-next` | `kilo_acp` | LOW (30/mo) |

---

## 🔧 Troubleshooting

### Gemini CLI không tìm thấy

```bash
# Check installation
which gemini

# Reinstall
npm install -g @google/gemini-cli
```

### ADC Credentials không tìm thấy

```bash
# Login lại
gcloud auth application-default login

# Check file tồn tại
ls ~/.config/gcloud/application_default_credentials.json
```

### ACP Mode không hoạt động

```bash
# Test ACP command
gemini --experimental-acp --yolo --allow-all-tools

# Check Gemini CLI version
gemini --version
```

### Quota issues

- Pro account: ~1.000-2.000 req/day
- Nếu vượt quota: upgrade lên Enterprise hoặc giảm frequency

---

## 📚 Resources

- **GitHub**: https://github.com/google-gemini/gemini-cli
- **Docs**: https://github.com/google-gemini/gemini-cli/docs
- **ADC Setup**: https://cloud.google.com/docs/authentication/external/set-up-adc
- **Google One AI Pro**: https://one.google.com/ai
