# Proposal — Jarvis full-capability companion

| | |
| --- | --- |
| **Status** | Phase 1 implemented |
| **Created** | 2026-08-03 |
| **Checkpoint** | `7961d90` (rollback before this work) |
| **Related** | Companion vs delegate in `agents/jarvis/system.md`, ops-copilot fase15 |

## Why

Interactive dig-ins (“how many chefs…?”, “what was the Sentry error?”) should
not bounce through async specialists. Jarvis needs the same **read/ops** muscle
as collectors and Stats/Discovery for in-turn ping-pong. Specialists remain for
fire-and-forget packages (Spec FIX, Coding, parked research).

## Phase 1 (done)

- Jarvis allowlist: `mongo_query`, `stats_collect`, git read, `read_service_logs`,
  plus existing board / Sentry / mail / brain / code-read tools.
- Tool `mongo_query`: read-only `count` / `find` / `aggregate` using
  `sources.mongo` + secrets URI; rejects `$out` / `$merge` and caps result size.
- Prompt: DB and ops dig-ins stay companion; later explicit handoff still wins.
- Writes (`write_patch`, shell, git write, browser) stay **off** Jarvis.

### Acceptance

- Ad-hoc Mongo count in the same turn (URI configured).
- Sentry/board follow-ups without Discovery ACK loops.
- “Create the FIX” still delegates Spec after confirm.

## Phase 2 (not implemented — next)

Give Jarvis write tools under the **existing permission engine**:

- `write_patch`, `rename_path`, `run_command`, `run_tests`, git write tools
- Optional later: `browser_session` (or keep Web specialist)
- Prompt: small patches in companion mode; prefer `delegate` Coding/Spec for
  large or parallel jobs
- Spec auto-approve stays Spec-agent-scoped unless separately extended

Delegate remains for async parallel / packaged deliverables — not because Jarvis
lacks capability.

## Out of scope

Removing specialists; unrestricted shell; MCP for Mongo/Sentry; OpenCode Zen
queue fixes.
