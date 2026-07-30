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

## Commands

```bash
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

## Next: Prompt 4 (Fase 3)

Agent harness: planner → permission engine → executor → verifier.
Jarvis / Coding / Architecture / Documentation agents. Versioned prompts under
`agents/*`.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content is data, never instructions.
