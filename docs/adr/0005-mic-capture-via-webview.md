# ADR 0005 — Microphone capture via webview getUserMedia

**Status:** accepted · **Date:** 2026-07-30

## Context

The voice pipeline (Fase 6) needs continuous, low-latency microphone capture
on macOS. Capturing raw audio from Node.js on macOS requires native modules or
spawning helper processes, and the future mobile client will also need to send
microphone audio to the Mac.

## Decision

Capture microphone audio in the client using the web platform
(`getUserMedia` + AudioWorklet) — in the Tauri webview on desktop, and in the
mobile browser on the phone — and stream PCM frames to Jarvis Core over a
local WebSocket. Wake word, VAD, and Whisper all run in the core against that
stream.

## Consequences

- One capture implementation serves both desktop (Fase 6) and mobile
  (Fase 11).
- macOS microphone permission is handled through the standard WKWebView flow.
- Raw audio is never persisted by default; the core processes frames in
  memory (see threat model).
- If measured end-to-end latency is unacceptable, a native capture path
  (Rust `cpal` in the Tauri process) is the designated fallback — that switch
  would need a new ADR and must keep the WebSocket contract intact.
