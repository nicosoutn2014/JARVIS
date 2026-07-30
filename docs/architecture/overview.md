# Architecture overview

Full context lives in [the master plan](../jarvis-local-first-plan-v2.md).
This file tracks what actually exists in the repo.

## Current state (Fase 1 — Prompts 1–2)

```text
┌─────────────────────────────────────────────┐
│ apps/desktop — Tauri 2 + React + Vite       │
│   Project picker · streaming chat · tools   │
│   Jarvis visual fixed right, centered       │
└──────────────────┬──────────────────────────┘
                   │ HTTP / NDJSON (loopback)
┌──────────────────▼──────────────────────────┐
│ services/core                               │
│   /v1/project · /v1/tools/* · /v1/chat      │
│   /v1/model/health · orchestrator           │
│   Tools: list_files, read_file, search_text │
└──────┬───────────────┬──────────────┬───────┘
       │               │              │
┌──────▼──────┐ ┌──────▼──────┐ ┌─────▼────────────┐
│ contracts   │ │ project-    │ │ model-gateway    │
│ Zod schemas │ │ sandbox     │ │ Ollama + mock    │
└─────────────┘ └─────────────┘ └──────────────────┘
```

See also [ollama-gateway.md](ollama-gateway.md) for model profiles and
manual integration steps.

## Next

Fase 2 / Prompt 3 — permission engine and controlled writes.
