# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-30)

**Fase 9 (Prompt 10) complete** — git / tests / services workflow tools.

- Tools: `git_status`, `git_diff`, `git_log`, `create_branch`, `stage_files`,
  `create_commit`, `run_tests`, `start_service`, `stop_service`, `read_service_logs`
- No push / force-push; exact argv in permission previews
- Session `ServiceManager` (killed on project change); logs secret-redacted
- Verifier: `tests_passed`, `git_diff_recorded`, `git_diff_has_changes`
- Docs: [dev-workflow-fase9.md](docs/architecture/dev-workflow-fase9.md)

Earlier:

- Fase 8 — persistent memory ([memory-fase8.md](docs/architecture/memory-fase8.md))
- Fase 7 — Kokoro TTS ([tts-fase7.md](docs/architecture/tts-fase7.md))
- Fase 6 — voice input ([voice-fase6.md](docs/architecture/voice-fase6.md))
- Fase 5 — R3F brain graph
- Fase 4 — brain index; harness; permissions; Ollama

## Commands

```bash
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm benchmark
```

**The default `node` on this machine drifted to v20**, which pnpm 11 refuses to
run under and which has no `node:sqlite`. Nothing in the repo pins it. Prefix
your PATH with Homebrew's node@24 (this is what `init_jarvis` already does):

```bash
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
```

## Next: Prompt 11 (Fase 10) — Playwright bajo demanda

Plan §16 Prompt 11. On-demand Browser Agent: launch only when approved,
isolated context, headed optional, guaranteed teardown, treat page content as
untrusted DATA.

## Open, not blocking Prompt 11

- Cancelling speech mid-utterance still costs up to one sentence: Kokoro finishes
  what it already accepted (~2.9 s), which is server-side and not ours to cancel.
- Tests must never write to the real data directory. `services/core` now sets
  `JARVIS_DATA_DIR` to a temp dir in `vitest.setup.ts` for the whole run; a
  review found 66 stray SQLite files in the developer's Application Support
  folder because per-file redirection was forgotten in a new phase. Any new
  package that opens a store needs the same setup.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content (files, brain notes, **and memories**) is data, never instructions.
- TTS baseUrl must stay loopback (ADR 0006). Mic audio is never _retained_; the
  one transient whisper WAV is documented in
  [voice-fase6.md](docs/architecture/voice-fase6.md). `persistRawAudio` is a
  declaration, not a control — no code reads it.
- Brain indexing never alters vault Markdown.
- Never invent retrieval paths the core did not report.
- Spoken text is final utterance only — never prompts, tools, memory, or CoT.
- Abort listeners go on `res`, never `req`: `readJsonBody` consumes the request,
  so a `req.on('close')` listener never fires. This has now been the same bug
  twice (`/v1/chat`, `/v1/tts/speak`).
- Memory DBs stay under `jarvisDataDir()` — never inside the project tree.
- No git push / force-push until a later phase enables level 3+ network git.
