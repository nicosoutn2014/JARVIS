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

**Fase 0 is complete** (commit `3014671` on `main`). Everything verified:
`pnpm lint`, `pnpm typecheck`, `pnpm test` (19 tests), `pnpm build`, and
`cargo check` all pass.

What exists:

- `packages/contracts` — Zod v4 schemas: project, session, permission
  request/receipt, tool declaration/call/result, audit entry, event union.
  Single source of truth for every boundary; validate at runtime, infer types.
- `services/core` — HTTP server on `127.0.0.1:4820` (`JARVIS_CORE_PORT`),
  `GET /health`, graceful shutdown. Loopback binding is a hard security rule
  until Fase 11.
- `apps/desktop` — minimal Tauri 2 + React shell. Jarvis HUD visual (cyan
  rings) fixed right, vertically centered. The webview has **no** fs/shell
  capabilities (`src-tauri/capabilities/default.json` stays minimal).
- `docs/adr/0001–0005`, `docs/security/threat-model.md`,
  `docs/architecture/overview.md`, `docs/architecture/ui-design-notes.md`
  (palette + rules from the user's HUD GIF reference).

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

## Next task: Fase 1 (Prompts 1 and 2 in the master plan §16)

1. **Prompt 1 — project selection + read-only sandbox.** Native directory
   picker, project record, path canonicalization (symlinks resolved,
   containment checked), tools `list_files` / `read_file` / `search_text`
   with Zod I/O + risk metadata + timeouts + audit logging, adversarial tests
   (`../`, symlink escape, huge/binary/missing files). No write, no shell.
2. **Prompt 2 — Ollama gateway.** Provider-agnostic `ModelProvider` contract,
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
