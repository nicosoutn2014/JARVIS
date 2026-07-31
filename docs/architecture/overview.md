# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 7 — Prompt 8)

```text
┌──────────────────────────────────────────────────────────┐
│ apps/desktop                                             │
│   Chat · brain graph · mic → WS · Kokoro PCM playback    │
└────────────────────────────┬─────────────────────────────┘
                             │ HTTP / NDJSON / WS (loopback)
┌────────────────────────────▼─────────────────────────────┐
│ services/core                                            │
│   /v1/chat · /v1/tasks · /v1/brain/* · /v1/voice/*       │
│   /v1/tts/*  (Kokoro default, system/mock fallback)      │
│   harness: planner → executor → verifier                 │
└──┬───────┬──────────┬──────────┬──────────┬──────┬───────┘
contracts sandbox  model-gw  permissions brain  audio  tts
```

See [tts-fase7.md](tts-fase7.md),
[voice-fase6.md](voice-fase6.md),
[brain-graph-fase5.md](brain-graph-fase5.md),
[ADR 0005](../adr/0005-mic-capture-via-webview.md),
[ADR 0006](../adr/0006-kokoro-local-tts.md).

## Next

Prompt 9 (Fase 8) — persistent memory.
