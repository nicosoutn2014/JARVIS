# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 2 — Prompt 3)

```text
┌─────────────────────────────────────────────┐
│ apps/desktop                                │
│   Chat · tool activity · permission panel   │
└──────────────────┬──────────────────────────┘
                   │ HTTP / NDJSON
┌──────────────────▼──────────────────────────┐
│ services/core                               │
│   /v1/chat · /v1/permissions/* · tools      │
│   write_patch · run_command (gated)         │
└───┬──────────┬──────────┬──────────┬────────┘
    │          │          │          │
 contracts  sandbox  model-gateway  permissions
```

See [permissions-fase2.md](../security/permissions-fase2.md) and
[ollama-gateway.md](ollama-gateway.md).

## Next

Prompt 4 (Fase 3) — agent harness, planner, coding/architecture/docs agents.
