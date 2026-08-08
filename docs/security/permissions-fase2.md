# Permissions (Fase 2 / Prompt 3)

## Guarantees

- Level **0** tools (`list_files`, `read_file`, `search_text`) run without a
  prompt.
- Level **1–2** tools (`write_patch`, allowlisted `run_command`) create a
  `PermissionRequest`, stream it to the UI, and **block** until the user
  resolves via `POST /v1/permissions/:id/resolve`.
- Receipts always have `approvedBy: 'user'`. The model cannot mint them.
- Level **3** is enabled for **`browser_session` only** (public http(s) research
  with on-demand Playwright). Other external actions (git push, deploy, …)
  remain denied until explicitly enabled.
- Level **4** patterns (sudo, force push, shell metacharacters, recursive
  `rm`, unknown binaries, …) are denied immediately — no prompt.
- `run_command` uses `spawn` with an argv vector (`shell: false`), cwd locked
  to the project root, timeout + process-group kill, output caps.
- `write_patch` prefers unique oldText→newText segments; dry-run preview is
  shown before approval; paths are re-checked at apply time (symlink TOCTOU).
  Creating a file refuses any existing path — a symlink included — and writes
  with `wx`, so a link inside the project can never be followed out of it.
- Blocked containment failures are audited under category `security`, including
  ones detected while building the approval preview.

## Nothing that executes arbitrary code is level 1

Level 1 means "reversible, safe to confirm in a batch". An action whose
preview cannot show the user what will actually run does not qualify, no
matter how ordinary its command line looks:

| Command                                                     | Tier | Why                                                                                |
| ----------------------------------------------------------- | ---- | ---------------------------------------------------------------------------------- |
| `pnpm test`, `tsc --noEmit`, `git status`, `node --version` | 1    | Fixed, inspectable behaviour                                                       |
| `node <script>`                                             | 2    | Arbitrary code with full process privileges; the sandbox does not contain it       |
| `pnpm/npm/yarn/bun run <script>`                            | 2    | Executes whatever package.json defines, through a shell                            |
| `pnpm install`, `git commit`                                | 2    | Significant local impact                                                           |
| `npx`, `pnpx`, `bunx`                                       | 4    | Resolves and executes possibly remote packages — a level-3 action, not enabled yet |

For interpreters and package scripts the approval preview embeds the **script
body** (or the `package.json` script line), so the user approves what will run
rather than a filename. Two level-1 approvals ("create x.js", "run node x.js")
must never be able to add up to arbitrary execution outside the project.

## Decisions

| Decision            | Meaning                                                |
| ------------------- | ------------------------------------------------------ |
| Approve once        | Execute this request only                              |
| Approve for session | Store a scope receipt until session end                |
| Reject / Cancel     | Tool returns `denied`; chat continues with that result |

Desktop puts **Approve for session** first for reversible level ≤ 1 requests.

## Ops dig-in auto-approve

Jarvis / Stats calling read-only `mongo_query`, `mongo_schema`, or
`cloudwatch_logs` skips the UI (`ops_dig_in_read`) — secrets/AWS are already
project-scoped. Other agents still prompt. Action summaries are short
(`Mongo find bookings · sort createdAt:-1 · limit 1`), not the tool description.

Session receipts widen a nested file to its parent directory
(`write:src/a.ts` → `write:src/**`). A file at the project root keeps its exact
scope, so a session approval never silently grants the whole project.

For **`browser_session`**, Approve for session widens one page to all public
URLs of that scheme (`browser:https://example.com/a` → `browser:https://**`)
so Web research does not re-prompt per page. Non-http(s) stays denied.

## Known limits

- Receipts and pending requests are **in-memory** (lost on core restart).
- Level 3 external actions: **`browser_session` only** (public research).
  Push / deploy / npx remain denied.
- Allowlist is intentionally small; extend via `@jarvis/permissions` policy.
