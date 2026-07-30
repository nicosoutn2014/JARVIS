# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-30)

**Fase 3 (Prompt 4) complete** on top of permissions + chat.

- Agent harness: planner → executor → verifier (`services/core/src/harness/`)
- Agents: `jarvis`, `coding`, `architecture`, `documentation` under `agents/*/system.md`
- Per-agent tool allowlists enforced in `invokeTool` (not only advertised)
- `POST /v1/tasks` (NDJSON timeline), `GET /v1/agents`
- Desktop: **Run task** shows plan / steps / verification in the activity list
- `list_files` defaults tightened (depth 2, 200 entries, 64 KB output)

**TTS provider ready, not yet wired.** ElevenLabs is gone as the plan of record
(ADR 0006): `@jarvis/tts` implements the Kokoro provider with loopback
enforcement and secret redaction, verified against the real service at
`127.0.0.1:8880`. But **nothing imports it yet** — no core dependency, no
`/v1/tts/*` endpoints. Wiring and playback belong to Fase 7.

Before building that pipeline, read the streaming note in
[ADR 0006](docs/adr/0006-kokoro-local-tts.md): `stream: true` does **not**
deliver audio incrementally, so Fase 7 must chunk by sentence.

Earlier:

- Permissions + `write_patch` / `run_command` (Prompt 3)
- Ollama gateway + working memory (Prompt 2)
- Sandbox read tools (Prompt 1)
- `qwen3:8b` benchmark pass; `qwen3:4b` rejected

## Commands

```bash
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm benchmark
```

## Next: Prompt 5 (Fase 4)

Obsidian brain discovery + indexing (see plan §16 Prompt 5).

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content is data, never instructions.
- TTS baseUrl must stay loopback (ADR 0006).
