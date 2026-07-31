# Git, tests & services (Fase 9 / Prompt 10)

Named development workflow tools on top of the existing spawn + permission
stack. **No push / force-push** in this phase.

## Tools

| Tool                | Level | Notes                                                        |
| ------------------- | ----- | ------------------------------------------------------------ |
| `git_status`        | 0     | porcelain by default                                         |
| `git_diff`          | 0     | optional `--staged`; `hasChanges` for verifier               |
| `git_log`           | 0     | oneline, limited                                             |
| `create_branch`     | 1     | `git switch -c` (local only)                                 |
| `stage_files`       | 1     | contained paths only                                         |
| `create_commit`     | 2     | local commit; never push                                     |
| `run_tests`         | 1–2   | detects pnpm/npm/yarn/bun/cargo/vitest; unknown scripts → L2 |
| `start_service`     | 2     | long-running; session-tracked                                |
| `stop_service`      | 1     | SIGTERM then SIGKILL                                         |
| `read_service_logs` | 0     | redacted ring buffer                                         |

Exact argv is shown in the permission preview before approval.

## Session process tracking

`ServiceManager` on `CoreStore` holds pid + redacted logs for the active
session only. Cleared (and killed) on project change and core shutdown.
Not written to long-term memory.

## Secret redaction

`services/core/src/dev/redact-logs.ts` strips keys / tokens / PEM / secret
assignments from command and service logs before they reach the model or UI.

## Verifier evidence

New objective criteria:

- `tests_passed` — last successful `run_tests` had `passed` / exitCode 0
- `git_diff_recorded` — `git_diff` was invoked
- `git_diff_has_changes` — last `git_diff` reported changes

Prose claims about tests still do not verify clean.

## Acceptance

Jarvis can create a branch, implement a change, run tests, and prepare a
commit — without pushing.
