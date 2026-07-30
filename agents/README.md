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

## Current agents

| id       | Purpose                                                  |
| -------- | -------------------------------------------------------- |
| `jarvis` | The only agent that talks to the user (master plan §5.1) |

Fase 3 adds `coding`, `architecture` and `documentation` alongside this one.
