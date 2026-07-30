# Jarvis

Local-first desktop AI copilot for macOS (Apple Silicon). One active project
as a sandbox, tiered permissions, local LLMs via Ollama, local STT, and an
Obsidian-brain 3D graph. See [the master plan](docs/jarvis-local-first-plan-v2.md)
and [docs/architecture/overview.md](docs/architecture/overview.md).

**Status: Fase 0** — monorepo foundation, shared contracts, core skeleton,
desktop shell. No AI, audio, or tool execution yet.

## Requirements

- macOS on Apple Silicon
- Node.js ≥ 24, pnpm ≥ 10 (`brew install pnpm`)
- Rust stable (`brew install rustup && rustup default stable`)
- Xcode Command Line Tools

## Setup

```bash
pnpm install
```

## Develop

```bash
# Terminal 1 — Jarvis Core (http://127.0.0.1:4820/health)
pnpm dev:core

# Terminal 2 — desktop shell (Tauri window; first run compiles Rust deps)
pnpm tauri dev
```

`pnpm dev:desktop` runs the UI in a plain browser at `http://127.0.0.1:5173`
when the native window isn't needed.

## Verify

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

`pnpm build` builds contracts, core, and the frontend bundle. Native app
bundling is intentionally deferred (ADR 0002).

## Repo layout

```text
apps/desktop       Tauri 2 + React shell
services/core      Node sidecar: harness API (loopback only)
packages/contracts Zod schemas shared by every boundary
docs/adr           Architecture decision records
docs/security      Threat model
docs/prompts       Phase prompts for AI-assisted development
```

## Security ground rules (Fase 0)

- The webview gets no filesystem/shell/network capabilities.
- The core binds to `127.0.0.1` only.
- Secrets never enter the repo; `.env*` is gitignored, real secrets will live
  in the macOS Keychain.
- Details: [docs/security/threat-model.md](docs/security/threat-model.md).
