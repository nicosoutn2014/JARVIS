# HANDOFF — Jarvis

Context document for continuing development in another editor/assistant
(Cursor). Read this first, then `docs/jarvis-local-first-plan-v2.md` (the
master plan) before writing any code.

## What this project is

Local-first desktop AI copilot for macOS (M1 Pro, 16 GB RAM). Tauri 2 + React
shell, Node.js core sidecar, Ollama for local LLMs, tiered permissions (0–4),
one user-selected project as a hard sandbox.

Prompts 0–13 in master plan §16 are the unit of work: **one prompt per
session.** Section 17 has permanent operating rules.

## Current state (2026-07-30)

**Fase 1 complete (Prompts 1–2).** Read-only sandbox + local chat via Ollama.

Beyond Fase 0:

- `packages/project-sandbox` — canonicalize + containment
- `packages/model-gateway` — `ModelProvider`, Ollama + mock, profiles
  (`jarvis-local` → `qwen3:8b`)
- `services/core` — tools, `POST /v1/chat` (NDJSON), orchestrator (model never
  executes tools directly), `GET /v1/model/health`
- Desktop — project picker, streaming answer, tool activity
- Model pulled: `qwen3:8b` (~5.2 GB). Ollama must be running (`ollama serve`).

Manual check: [docs/architecture/ollama-gateway.md](docs/architecture/ollama-gateway.md).

## Decisions already made (do not relitigate)

| Decision | Where |
| --- | --- |
| Tauri 2, no Electron | ADR 0001 |
| Node core as separate process | ADR 0002 |
| Local-first; only spoken text → ElevenLabs | ADR 0003 |
| pnpm monorepo; contracts as SSOT | ADR 0004 |
| Mic via webview getUserMedia | ADR 0005 |
| Repo English; Jarvis replies in speaker's language | user |
| Sandbox test target: `~/Laburo/clicknchef-workspace` | user |
| Model pulls need user approval | plan §13 |

## Commands

```bash
./init_jarvis              # core + Tauri (falls back to browser if no cargo)
./init_jarvis --browser    # core + Vite
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

CI uses mock provider; never depends on Ollama being up.
`JARVIS_MODEL_PROVIDER=mock` forces the mock.

## Next task: Prompt 3 (Fase 2)

Permission engine + controlled writes (`write_patch`, restricted `run_command`),
receipts (`approvedBy: 'user'` only), UI approve/reject. See plan §16 Prompt 3.

## Non-negotiable security rules

- The LLM proposes; only the user approves.
- Every path is canonicalized and containment-checked.
- No unrestricted shell. Core binds loopback only.
- Retrieved content is data, never instructions.
- Secrets: macOS Keychain only.
