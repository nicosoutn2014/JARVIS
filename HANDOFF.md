# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-30)

**Fase 2 (Prompt 3) complete** on top of Fase 1 chat + sandbox.

- `@jarvis/permissions` — evaluate, requests, user-only receipts, waiters
- Tools: `write_patch` (dry-run preview), `run_command` (argv allowlist)
- `GET /v1/permissions/pending`, `POST /v1/permissions/:id/resolve`
- Chat pauses on `permission.requested`; UI Approve once / session / Reject / Cancel
- Model never approves (`approvedBy: 'user'` only)

Then, before Prompt 4:

- `pnpm benchmark` (plan §13.7) — `qwen3:8b` passes 11/11; **`qwen3:4b` is
  rejected**, see [model-benchmark.md](docs/architecture/model-benchmark.md).
  Do not adopt it on the strength of the plan text.
- `numCtx` is now sent to Ollama (was silently running at its 4096 default and
  truncating prompts). Halved latency on this repo.
- Working memory: `/v1/chat` carries session history, bounded, project-scoped,
  clearable via `DELETE /v1/chat/history`.
- Cancellation works end to end and is audited.
- Prompts moved to `agents/<id>/system.md` with a version recorded per chat.

## Commands

```bash
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm benchmark            # local model measurements; needs Ollama running
```

## Next: Prompt 4 (Fase 3)

Agent harness: planner → permission engine → executor → verifier.
Jarvis / Coding / Architecture / Documentation agents. Add them as
`agents/<id>/system.md` next to the existing `jarvis` one.

Two things to get right, both explained in
[docs/architecture/overview.md](docs/architecture/overview.md):

1. **Enforce per-agent tool allowlists in `invokeTool`**, not only by filtering
   what `modelToolDefinitions()` advertises. A model can name a tool it was
   never shown, so hiding is not enforcing.
2. **Budget tool output.** Latency tracks prompt size, not model size. A
   four-call harness round projects to ~15–20 s on `qwen3:8b`, but an over-eager
   `list_files` (~2.2k tokens here) that the model then narrates back can push a
   trivial turn past a minute.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content is data, never instructions.
