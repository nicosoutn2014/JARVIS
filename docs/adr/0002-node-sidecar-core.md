# ADR 0002 — Node.js sidecar as Jarvis Core; packaging deferred

**Status:** accepted · **Date:** 2026-07-30

## Context

The harness (orchestrator, permission engine, tool registry, memory, audio
pipeline) needs a runtime with a mature ecosystem for LLM/STT/SQLite
integration and fast iteration. The team's stack is TypeScript.

## Decision

1. Implement Jarvis Core as a standalone Node.js (≥24) process in
   `services/core`, speaking HTTP/WebSocket on `127.0.0.1` only.
2. **During development, the core is NOT a packaged Tauri sidecar.** It runs as
   a separate process (`pnpm dev:core`), alongside `pnpm tauri dev`.
3. Packaging the distributable app (embedding a Node runtime as a Tauri
   sidecar binary, or compiling the core to a single executable) is **deferred
   until there is something worth distributing**. No architectural choice may
   assume a specific packaging mechanism.

## Consequences

- Fast dev loop; no Rust rebuilds when core logic changes.
- The core must treat the UI as just another client — this keeps the future
  LAN/mobile client (Fase 11) on the same code path.
- A future ADR will pick the packaging mechanism with real data (binary size,
  startup time, signing/notarization constraints).
- Selective migration of hot paths to Rust is allowed only after profiling
  shows the need.
