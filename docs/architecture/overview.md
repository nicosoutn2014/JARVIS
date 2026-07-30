# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 4 — Prompt 5)

```text
┌──────────────────────────────────────────────────────────┐
│ apps/desktop                                             │
│   Chat · Run task · activity · permissions · brain root  │
└────────────────────────────┬─────────────────────────────┘
                             │ HTTP / NDJSON (loopback)
┌────────────────────────────▼─────────────────────────────┐
│ services/core                                            │
│   /v1/chat · /v1/tasks · /v1/agents · /v1/permissions/*  │
│   /v1/brain/* · tools (FS, shell, brain_*)               │
│   harness: planner → executor → verifier                 │
└──┬───────┬──────────┬──────────┬──────────┬──────────────┘
   │       │          │          │          │
contracts sandbox  model-gw  permissions  brain-index
                              (+ tts pkg, unwired)
```

See [harness-fase3.md](harness-fase3.md),
[permissions-fase2.md](../security/permissions-fase2.md),
[ollama-gateway.md](ollama-gateway.md) and
[model-benchmark.md](model-benchmark.md).

## Working memory

`/v1/chat` carries the session's previous turns — user and assistant text only,
since tool results are evidence for one turn rather than memory, and re-feeding
a stale file listing would just burn context. History is bounded by turns and
characters so it stays inside `numCtx`, resets when a project is selected so one
project's conversation never reaches another, and is inspectable and clearable
through `GET` / `DELETE /v1/chat/history`. This is §8 _working_ memory;
persistence across sessions is still Fase 8.

## Cancellation

The client aborts its `fetch`; the core detects the closed response and
propagates the abort to the model call and to any running tool. A cancelled turn
is audited and is **not** written to history, so the next turn is never built on
half an answer.

## Agent prompts

System prompts live in `agents/<id>/system.md`, not in code — see
[agents/README.md](../../agents/README.md). The prompt `version` is recorded in
the audit entry for every chat, so behaviour can be traced back to the prompt
that produced it.

## Next

Prompt 6 (Fase 5) — 3D brain visualization (React Three Fiber).

Brain index: [brain-index-fase4.md](brain-index-fase4.md),
[wikilink-resolution.md](wikilink-resolution.md).
Harness: [harness-fase3.md](harness-fase3.md).
TTS unwired — [ADR 0006](../adr/0006-kokoro-local-tts.md).
