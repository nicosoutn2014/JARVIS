# ADR 0001 — Tauri 2 as the desktop shell

**Status:** accepted · **Date:** 2026-07-30

## Context

Jarvis needs a native macOS desktop app with a web-technology UI (React), low
memory overhead on a 16 GB M1 Pro, and a strict security boundary between the
UI and the machine.

## Decision

Use Tauri 2 with React + TypeScript + Vite. Electron is explicitly rejected.

## Consequences

- Tauri uses the system WebView (WKWebView) instead of bundling Chromium,
  saving hundreds of MB of RAM — critical given the resource budget.
- The frontend gets **no** filesystem/shell/network capabilities by default;
  everything goes through Jarvis Core. The capability file
  (`src-tauri/capabilities/default.json`) stays minimal on purpose.
- Requires a Rust toolchain for development (installed via rustup).
- Bundling (`tauri build`) is deferred; see ADR 0002.
