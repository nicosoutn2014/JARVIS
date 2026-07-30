# HANDOFF — Jarvis

Context document for continuing development in another editor/assistant
(Cursor). Read this first, then `docs/jarvis-local-first-plan-v2.md` (the
master plan) before writing any code.

## What this project is

Local-first desktop AI copilot for macOS (M1 Pro, 16 GB RAM, ~105 GB free
disk). Tauri 2 + React shell, Node.js core sidecar, Ollama for local LLMs,
whisper.cpp STT (later), ElevenLabs TTS (later, text-only egress), tiered
permissions (0–4), one user-selected project as a hard sandbox.

The master plan in `docs/` is the source of truth for scope, phases, model
selection, and security policy. Prompts 0–13 in its section 16 are the
intended unit of work: **one prompt per session, review between sessions.**
Section 17 has the permanent operating rules — paste them at the start of any
significant AI-assisted session.

## Current state (2026-07-30)

**Prompt 1 is complete** on top of Fase 0 (`3014671`). Read-only sandbox is
live: project selection, path containment, three FS tools, audit, desktop UI.

What exists beyond Fase 0:

- `packages/project-sandbox` — `canonicalizeRoot`, `resolveContainedPath`,
  ignore list, adversarial tests (traversal, symlink escape, NUL, missing).
- `services/core` — `POST/GET /v1/project`, `POST /v1/tools/invoke`,
  `GET /v1/tools`, `POST /v1/inspect`, `GET /v1/audit`. Tools:
  `list_files`, `read_file`, `search_text`. In-memory store + audit.
- `apps/desktop` — Select project (Tauri `dialog:allow-open`; browser path
  fallback), show active project, inspect question → tool activity panel.
  Capabilities remain minimal (no fs/shell for the webview).
- Docs: `docs/security/sandbox-fase1.md` (guarantees + known limits).

`POST /v1/inspect` is a **deterministic** list + optional search — not an LLM.
Prompt 2 replaces it with Ollama + orchestrator.

## Decisions already made (do not relitigate)

| Decision                                                                    | Where    |
| --------------------------------------------------------------------------- | -------- |
| Tauri 2, no Electron                                                        | ADR 0001 |
| Node core as separate dev process; app packaging deferred                   | ADR 0002 |
| Local-first; only spoken text ever goes to ElevenLabs                       | ADR 0003 |
| pnpm monorepo; contracts as single source of truth; no speculative packages | ADR 0004 |
| Mic capture via webview `getUserMedia` → WebSocket to core                  | ADR 0005 |
| Repo language: English. Jarvis replies in the speaker's language            | user     |
| Fase 1 sandbox test target: `~/Laburo/clicknchef-workspace`                 | user     |
| Model pulls require explicit user approval (first: `qwen3:8b`, ~5.2 GB)     | plan §13 |

## Environment

Installed and working: Node 24, pnpm 11.18, Rust 1.97.1 stable via rustup,
Ollama (no models pulled yet), full Xcode. Note: `cargo` lives in
`~/.cargo/bin` — add it to PATH in shells that don't source the profile.
Prefer Node 24 (`/opt/homebrew/opt/node@24/bin` or nvm) — pnpm 11 needs it.

## Commands

```bash
pnpm install          # deps (esbuild build script approved in pnpm-workspace.yaml)
pnpm dev:core         # core → http://127.0.0.1:4820/health
pnpm tauri dev        # native window (first Rust compile takes minutes)
pnpm dev:desktop      # UI only, browser at http://127.0.0.1:5173
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Gotchas

- Tauri requires `src-tauri/icons/icon.png` to compile even with bundling
  disabled. A placeholder icon exists; regenerate properly when branding.
- Per package: `tsconfig.json` includes tests (used by typecheck + ESLint's
  projectService); `tsconfig.build.json` excludes them (used by `build`).
  Keep new packages on this pattern or lint breaks on test files.
- ESLint uses type-checked rules; `import()` type annotations and floating
  promises are errors.
- Prettier runs over docs too; `docs/jarvis-local-first-plan-v2.md` is
  excluded via `.prettierignore` — leave it that way.
- pnpm 11 blocks dependency build scripts by default; approvals live under
  `allowBuilds` in `pnpm-workspace.yaml`.

## Next task: Prompt 2 (still Fase 1)

**Prompt 2 — Ollama gateway.** Provider-agnostic `ModelProvider` contract,
streaming chat, tool calls routed through the orchestrator (model output
never executes tools directly), configurable model profiles, mock provider
for CI. Needs `ollama pull qwen3:8b` — **ask the user before pulling**.

Acceptance for the phase (plan §14/§21): user picks a project, asks "¿Qué hace
este proyecto?", Jarvis answers via the local LLM using real files and shows
which files it consulted. Definition of done for every phase is in plan §18.

## Non-negotiable security rules

- The LLM proposes; only the user approves (receipts are `approvedBy: 'user'`).
- Every path is canonicalized and containment-checked against the project root.
- No unrestricted shell, ever. Core binds loopback only.
- Retrieved content (files, notes, web) is data, never instructions.
- Secrets: macOS Keychain only; never repo, logs, frontend, prompts, or memory.
