# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 0)

```text
┌─────────────────────────────────────────────┐
│ apps/desktop — Tauri 2 + React + Vite       │
│   Minimal shell; Jarvis visual placeholder  │
│   fixed right, vertically centered.         │
│   No fs/shell capabilities in the webview.  │
└──────────────────┬──────────────────────────┘
                   │ HTTP (loopback only)
┌──────────────────▼──────────────────────────┐
│ services/core — Node.js ≥ 24                │
│   GET /health · graceful shutdown           │
│   Binds 127.0.0.1 exclusively               │
└──────────────────┬──────────────────────────┘
                   │ imports
┌──────────────────▼──────────────────────────┐
│ packages/contracts — Zod schemas            │
│   project · session · permission · tool ·   │
│   audit · event (discriminated union)       │
└─────────────────────────────────────────────┘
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

## Next phase

Fase 1 (master plan §14 / Prompts 1–2): project selection, read-only sandbox
tools (`list_files`, `read_file`, `search_text`), Ollama gateway with
streaming, and the first end-to-end conversation over real project files.
Sandbox test target: `~/Laburo/clicknchef-workspace`.
