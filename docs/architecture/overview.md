# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 1 — Prompt 1)

```text
┌─────────────────────────────────────────────┐
│ apps/desktop — Tauri 2 + React + Vite       │
│   Project picker (dialog:allow-open only)   │
│   Inspect question + tool activity panel    │
│   Jarvis visual fixed right, centered       │
│   No fs/shell capabilities in the webview   │
└──────────────────┬──────────────────────────┘
                   │ HTTP (loopback only)
┌──────────────────▼──────────────────────────┐
│ services/core — Node.js ≥ 24                │
│   GET  /health                              │
│   POST/GET /v1/project                      │
│   POST /v1/tools/invoke · GET /v1/tools     │
│   POST /v1/inspect · GET /v1/audit          │
│   Tools: list_files, read_file, search_text │
│   Binds 127.0.0.1 exclusively               │
└──────────┬──────────────────┬───────────────┘
           │                  │
┌──────────▼──────────┐ ┌─────▼────────────────┐
│ packages/contracts  │ │ packages/             │
│ Zod schemas         │ │ project-sandbox       │
│                     │ │ canonicalize +        │
│                     │ │ containment           │
└─────────────────────┘ └──────────────────────┘
```

## Workspace conventions

- Every boundary crossing (UI↔core, core↔agent, core↔tool) validates payloads
  with `@jarvis/contracts` schemas at runtime.
- New packages are created when a phase needs them (`agents/*`, `tools/*`,
  `packages/permissions`, …), never speculatively.
- ADRs in `docs/adr` record every significant decision; the numbering is
  chronological.
- Dev processes: `pnpm dev:core` (sidecar) + `pnpm tauri dev` (shell). They
  are independent on purpose (ADR 0002).

## Security note

See [docs/security/sandbox-fase1.md](../security/sandbox-fase1.md) for
sandbox guarantees and known limitations.

## Next

Prompt 2 (still Fase 1): Ollama gateway, streaming chat, model profiles, mock
provider. Ask before `ollama pull qwen3:8b`. Sandbox test target:
`~/Laburo/clicknchef-workspace`.
