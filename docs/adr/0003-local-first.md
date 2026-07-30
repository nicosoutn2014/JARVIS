# ADR 0003 — Local-first design

**Status:** accepted · **Date:** 2026-07-30

## Context

Jarvis handles private code, personal notes (Obsidian brain), and voice audio.
The target machine (M1 Pro, 16 GB) can run capable local models via Ollama and
whisper.cpp.

## Decision

Everything that can run locally, runs locally: wake word, VAD, STT, LLM
inference, memory, indexing, tool execution, audit logs. The **only** initial
exception is ElevenLabs TTS, which receives exclusively the final text Jarvis
will speak — never project files, memory, prompts, tool output, or reasoning.

## Consequences

- No cloud LLM dependency; the model catalog is configurable and benchmarked
  locally (see the master plan, section 13).
- The core binds to loopback only; LAN exposure (mobile client) arrives later
  behind explicit pairing + per-device tokens (Fase 11).
- Secrets (e.g. the ElevenLabs API key) live in the macOS Keychain, never in
  files, env checked into the repo, logs, or frontend state.
- Resource budgeting is a first-class constraint: one resident generative LLM
  at a time, on-demand loading for everything else.
