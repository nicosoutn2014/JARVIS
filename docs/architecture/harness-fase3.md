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

## Context budget

Truncating each tool result against the _whole_ window let one fat result
legally consume all of it, so a single `mongo_query` could spend 48k characters
and still pass the check. Two limits now apply, both in
`services/core/src/chat/context-budget.ts` and shared by `runChat` and
`runAgentExecutor`:

| Limit            | Value                            |
| ---------------- | -------------------------------- |
| Per result       | `maxContextChars / 3` (min 2000) |
| Whole transcript | `maxContextChars`                |

Over the transcript budget, older **tool rounds** fold into one `system` block of
trimmed findings; the last 3 rounds stay verbatim. Rounds are the unit because
the wire format requires every `tool` message to reference a `tool_call_id` from
the assistant message before it — dropping either half alone leaves an orphan the
gateway rejects.

Folding is deterministic (no summarizer call), so compaction costs nothing in
latency or quota. `jarvis` runs up to 48 rounds; without this the system prompt
and the user's question get pushed out of the window mid-dig-in, and the model
starts repeating tool calls. `contextChars` and `compactedRounds` land on the
per-run audit entry so the growth curve is observable rather than inferred.

The block is marked via `ChatMessage.name` (`compacted_findings`, dropped by
providers for system messages) so a later fold replaces it instead of stacking,
and so the end-of-turn findings checkpoint still sees folded evidence.

### Surfacing it

Both loops emit a `context.compacted` event (`rounds`, `totalRounds`,
`contextChars`) rather than a `status` message: status is a single slot the next
round overwrites within milliseconds, which made the one signal worth watching
the one you could not see. The desktop renders it as an Activity entry, so it
persists for the turn.

Pressure rides on `model.usage`, which now carries `contextChars` (the prompt
this round sent) and `contextBudget` (`maxContextChars`) beside the provider's
`promptTokens`. `apps/desktop/src/activity/ContextMeter.tsx` draws that ratio in
the background-jobs strip — amber past 70% of the budget, red past 90%, so the
warning arrives before the fold rather than after it. Measuring against `numCtx`
instead would sit calm through the whole turn, since `numCtx` is nominal for
cloud profiles: only Ollama sends it, and `maxContextChars` is what governs
folding.

Two decisions worth keeping: the figures travel on an existing event because an
added `yield` per round reorders how a chat turn and a background job interleave
over one provider — that interleaving is load-bearing, and a new yield broke the
`brain.node.read` streaming test. And the strip, not the Activity panel, hosts
the meter: Activity lives inside the Settings drawer, which is closed by
default, so a gauge there is a gauge nobody sees.

## Repeated tool calls

Identical `(name, arguments)` inside one run replay a trimmed copy of the first
result instead of re-invoking the tool. `services/core/src/chat/tool-dedup.ts`
holds an explicit list of pure readers: `reversible` means "can be undone", not
"has no effect" — `write_patch` and `run_command` are both reversible at level 1
— so inferring this from the declaration would silently collapse a repeated
write into a no-op.
