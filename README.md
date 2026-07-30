# Jarvis

Local-first desktop AI copilot for macOS (Apple Silicon). One active project
as a sandbox, tiered permissions, local LLMs via Ollama, local STT, and an
Obsidian-brain 3D graph. See [the master plan](docs/jarvis-local-first-plan-v2.md)
and [docs/architecture/overview.md](docs/architecture/overview.md).

**Status: Fase 2 (Prompt 3)** — permissions, `write_patch`, restricted
`run_command`, local Ollama chat. Next: Fase 3 agent harness.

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

One-shot (core + UI, Ctrl+C stops both):

```bash
./init_jarvis              # core + Tauri native window
./init_jarvis --browser    # core + Vite at http://127.0.0.1:5173
./init_jarvis --core       # core only
# or: pnpm init / pnpm init:browser / pnpm init:core
```

Manual (two terminals):

```bash
pnpm dev:core              # http://127.0.0.1:4820/health
pnpm tauri dev             # native window (first Rust compile is slow)
```

`pnpm dev:desktop` is the browser UI alone. The native directory picker only
works inside Tauri; in the browser use the absolute-path field.

## Verify

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm build
```

`pnpm build` builds contracts, project-sandbox, core, and the frontend bundle.
Native app bundling is intentionally deferred (ADR 0002).

## Repo layout

```text
apps/desktop              Tauri 2 + React shell
services/core             Node sidecar: harness API (loopback only)
packages/contracts        Zod schemas shared by every boundary
packages/project-sandbox  Path canonicalize + containment
packages/model-gateway    Ollama + mock ModelProvider
packages/permissions      Tiered permission engine + receipts
docs/adr                  Architecture decision records
docs/security             Threat model + sandbox/permissions docs
docs/prompts              Phase prompts for AI-assisted development
```

## Security ground rules

- The webview gets only a directory picker (`dialog:allow-open`) — no
  filesystem/shell capabilities for reading project files.
- The core binds to `127.0.0.1` only; all FS power lives there.
- Every tool path is canonicalized and containment-checked.
- Secrets never enter the repo; `.env*` is gitignored, real secrets will live
  in the macOS Keychain.
- Details: [docs/security/threat-model.md](docs/security/threat-model.md),
  [docs/security/sandbox-fase1.md](docs/security/sandbox-fase1.md).
