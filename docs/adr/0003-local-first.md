# ADR 0003 — Local-first design

**Status:** accepted · **Date:** 2026-07-30

## Context

Jarvis handles private code, personal notes (Obsidian brain), and voice audio.
The target machine (M1 Pro, 16 GB) can run capable local models via Ollama and
whisper.cpp, and a local Kokoro-compatible TTS service on loopback.

## Decision

Everything that can run locally, runs locally: wake word, VAD, STT, LLM
inference, **TTS**, memory, indexing, tool execution, audit logs. There is no
cloud voice egress in the default configuration (see ADR 0006).

## Consequences

- No cloud LLM dependency; the model catalog is configurable and benchmarked
  locally (see the master plan, section 13).
- The core binds to loopback only; LAN exposure (mobile client) arrives later
  behind explicit pairing + per-device tokens (Fase 11).
- TTS `baseUrl` must stay on loopback; non-loopback hosts are rejected.
- Resource budgeting is a first-class constraint: one resident generative LLM
  at a time, on-demand loading for everything else.
