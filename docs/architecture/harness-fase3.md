# Agent harness (Fase 3 / Prompt 4)

Flow: **User → Jarvis planner → Permission engine → Agent executor → Verifier**.

## Pieces

| Piece     | Location                                                        |
| --------- | --------------------------------------------------------------- |
| Contracts | `packages/contracts/src/agent.ts` (+ plan/verify events)        |
| Registry  | `services/core/src/harness/registry.ts`                         |
| Planner   | `services/core/src/harness/planner.ts` (LLM JSON or fixed mock) |
| Executor  | `services/core/src/harness/executor.ts`                         |
| Verifier  | `services/core/src/harness/verifier.ts`                         |
| API       | `POST /v1/tasks`, `GET /v1/agents`                              |
| Prompts   | `agents/<id>/system.md`                                         |

## Allowlists

Advertising fewer tools to the model is not enough. `invokeTool({ allowedTools })`
denies any tool outside the active agent's allowlist (security audit).

Specialists cannot recurse: there is no delegation tool; only the orchestrator
selects specialists (`coding`, `architecture`, `documentation`, `discovery`,
`stats`). Chat/voice enter this harness via jarvis-only `delegate` — see
[subagents-fase12.md](./subagents-fase12.md).

## Verification: the model never grades itself

A criterion is only `met` when it was checked against something outside the
model's output — the filesystem, or the tool calls the registry actually
recorded. Anything else is `unverifiable`, and the run's outcome is one of:

| Outcome      | Meaning                                                           |
| ------------ | ----------------------------------------------------------------- |
| `passed`     | every criterion objectively met, none unverifiable                |
| `failed`     | at least one objective criterion unmet (or cancelled / max steps) |
| `unverified` | nothing failed, but nothing was proven either                     |

Checkable forms: `file_exists:<path>`, `file_contains:<path>:<needle>`,
`tool_used:<tool>`, `no_tool_errors`, `tests_passed`, `git_diff_recorded`,
`git_diff_has_changes`, and a bare relative path with an extension.

`assistant_mentions:` is deliberately **not** objective: it confirms the agent
said something, which is not evidence the work happened. The planner prompt
requires at least one checkable criterion.

This matters because the earlier fallback matched criteria against the agent's
own prose, so an agent that ran zero tools and wrote "the tests pass" verified
clean. `unverified` is rendered in amber in the UI, never as success.

## Output budget

`list_files` defaults: `maxDepth=2`, `maxEntries=200`, `maxOutputBytes=64_000`.
Tool results fed back to the model are still truncated to `maxContextChars`.
