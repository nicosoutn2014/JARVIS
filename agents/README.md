# Agent prompts

One directory per agent. Prompts live here as files, versioned in git, rather
than as string literals in the code — so a prompt change shows up as a
reviewable diff and the version that produced a run can be recorded in the
audit log.

## File format

```markdown
---
id: jarvis
version: 1
updated: 2026-07-30
---

<prompt body>
```

`id` must match the directory name. Bump `version` on any behavioural change to
the body; the core records it on every chat so a regression can be traced to the
prompt that caused it.

## Loading

The core loads these at startup via `loadAgentPrompt(id)` in
`services/core/src/agents/load.ts`, which resolves the repo's `agents/`
directory by walking up from the module. A missing or malformed file is a
startup failure, not a silent fallback — an agent running without its prompt
would be an agent without its safety rules.

## Shared specialist contract

[`SPECIALIST.md`](./SPECIALIST.md) is injected into **every** specialist run
(alongside `agents/<id>/system.md`). It requires a final `SpecialistResult`
JSON (`status` / `summary` / `artifacts` / …).

- **Writers** (`spec`, `coding`, `documentation`): core also verifies on disk /
  mutations.
- **Informational** (`web`, `discovery`, `stats`, `architecture`): no FS
  post-check — JSON + successful tools are enough.

## Current agents

| id              | UI label       | Purpose                                                     |
| --------------- | -------------- | ----------------------------------------------------------- |
| `jarvis`        | Jarvis         | Orchestrator: async `delegate` + ACK, then job notify       |
| `coding`        | Developer      | Implement/modify code (`write_patch`, `run_command`, reads) |
| `architecture`  | Architecture   | Read-only structural analysis                               |
| `discovery`     | Discovery      | Brain / knowledge search                                    |
| `stats`         | Stats          | Local metrics (git, logs, brain ops notes)                  |
| `documentation` | Documentation  | Draft/update docs (`write_patch` + reads)                   |
| `spec`          | Spec           | SDD specs under `specs/` only (auto-approve those writes)   |
| `web`           | Web            | Public browser research only (no project tools; no outbound leak) |

Chat/voice call specialists through the jarvis-only `delegate` tool (async by
default — background job + ACK). See
[jobs-fase13.md](../docs/architecture/jobs-fase13.md) and
[subagents-fase12.md](../docs/architecture/subagents-fase12.md).

`jarvis` also ships `style-examples.md` (ES/EN fixtures). Personality
contracts are locked by `services/core/src/agents/style.test.ts` — see
[personality-fase7.md](../docs/architecture/personality-fase7.md).

See [harness-fase3.md](../docs/architecture/harness-fase3.md).
