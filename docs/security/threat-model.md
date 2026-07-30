# Jarvis threat model

Scope: local-first desktop copilot with tiered permissions. This document is
reviewed at the end of every phase; controls marked _(planned: Fase N)_ are not
yet implemented.

## Assets

- The user's source code and the active project's files.
- The Obsidian brain (personal notes).
- Secrets: tokens found inside projects (.env files); no cloud TTS API key in
  the default Kokoro path (ADR 0006).
- The machine itself (shell execution capability).
- Persistent memory and audit logs.
- LAN control channel (later: phone client).

## Trust boundaries

1. **User ↔ Jarvis:** only the user (via UI) can grant permissions. The LLM
   proposes; it never approves. Enforced by `PermissionReceiptSchema`
   (`approvedBy: 'user'` literal) and by keeping approval outside the model
   loop.
2. **Frontend ↔ Core:** the webview has no filesystem/shell capabilities
   (minimal Tauri capability file). All power lives in the core.
3. **Core ↔ Project:** one active project, treated as a logical sandbox.
4. **Core ↔ Internet:** none required for voice (Kokoro on loopback, ADR 0006);
   later research browsing via an isolated Playwright profile.

## Threats and mitigations

### T1 — Filesystem escape (path traversal, symlinks, absolute paths)

An agent or crafted input tries to read/write outside the active project via
`../`, symlinked directories, absolute paths, or mounts.

- Canonicalize every path (resolve symlinks) and verify containment against
  the canonical project root before any operation.
  **Implemented (Fase 1 / Prompt 1)** in `@jarvis/project-sandbox`; all
  read tools go through it. See [sandbox-fase1.md](sandbox-fase1.md).
- Contracts already reject `..` and non-relative brain paths at parse time.
- Adversarial tests cover traversal, symlink escape, absolute external paths,
  malformed/NUL paths, missing/binary/huge files.
- The brain indexer never follows symlinks out of the vault: a directory or file
  symlink pointing outside the project is skipped, so outside content reaches
  neither the graph nor full-text search.

**One deliberate write outside the project: the brain index.** It lives under
Jarvis's own data directory rather than in the user's tree, because auto-mount
would otherwise create a file inside a repository the user may have staged or
mounted read-only. This does not weaken T1, and the reason is the distinction
the sandbox is actually about:

- The path is computed by the core from the **canonical project root**
  (`brainIndexPathFor`). No model output, tool argument, or note content
  contributes to it.
- No tool can address it. The brain tools read rows from the opened index; there
  is no tool that takes an index path, and `brain_query`'s `includeBody` reads
  `body_text` from SQLite rather than from disk.
- What the sandbox constrains is where _the model_ can reach. The core writing
  its own derived cache to its own directory is not the model escaping — and
  keeping the cache out of the project removes a write the user never asked for.

### T2 — Command injection / dangerous execution

Model output smuggles shell metacharacters, or a permitted command spawns an
unpermitted one.

- No unrestricted shell is ever exposed to the LLM. `run_command` uses an
  allow/deny policy, cwd locked to the project, argument-vector execution (no
  shell interpolation), timeouts, output caps, and process-group termination.
  **Implemented (Fase 2 / Prompt 3)** in `@jarvis/permissions` +
  `services/core` tools. See [permissions-fase2.md](permissions-fase2.md).
- `sudo`, force push, recursive deletes, and destructive one-way commands are
  level-4: denied by default.

### T3 — Secret exposure

API keys or tokens leak into prompts, logs, memory, TTS output, or the repo.

- Secrets never live in source, env files committed to git (.gitignore blocks
  `.env*`), frontend state, or logs. Keychain remains available for any future
  optional cloud credentials.
- Tool contract includes a secret-redaction function; audit entries carry a
  `redacted` flag. Long-term memory must never store API keys or raw command
  output.
- Spoken output is redacted in `@jarvis/tts` before synthesis; audio stays on
  the machine (Kokoro / system / mock). Loopback-only `baseUrl` is enforced.

### T4 — LAN exposure

Another device on the network reaches the core's API.

- Today: the core binds to `127.0.0.1` explicitly — this is a hard rule until
  Fase 11.
- Fase 11: explicit interface binding, QR/short-code pairing, revocable
  per-device tokens, authenticated WebSocket, rate limiting, and tests for
  unauthenticated access/replay/revocation.

### T5 — Prompt injection (project files, brain notes, web pages)

Content the model reads instructs it to exfiltrate data or take actions.

- All retrieved content is data, not instructions; system prompts and
  retrieved content are structurally separated. _(Fase 1 onward)_
- Permissions are enforced by the harness, outside the model: no content can
  authorize a tool, raise a permission level, or approve a request.
- Browser content is additionally sandboxed (isolated profile, no personal
  sessions, page text cannot trigger tools without user approval).
  _(planned: Fase 10)_

### T6 — Destructive actions

Deleting files, overwriting work, breaking the repo.

- Tiered permissions (0–4) with per-level confirmation UX; diffs/dry-runs
  before writes; preference for reversible operations (patches).
  **Implemented (Fase 2 / Prompt 3)** — see [permissions-fase2.md](permissions-fase2.md).
- Append-only audit log of every side-effectful operation.
  **In-memory audit implemented (Fase 1+)**; persistence later.

### T7 — Voice-channel risks

False wake-word activations; raw audio retention.

- Wake word runs fully offline; no high-impact action can be triggered by the
  wake phrase alone. Raw microphone audio is processed in memory and never
  persisted by default. _(planned: Fase 6)_

## Non-goals of this phase (Fase 0)

No AI, no audio, no tool execution, no network beyond loopback health checks.
The attack surface today is: the repo itself, the dev toolchain, and the
loopback health endpoint.
