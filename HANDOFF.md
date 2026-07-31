# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-30)

**Fase 7 (Prompt 8) complete** — Kokoro TTS wired + personality.

- Default TTS: Kokoro on loopback (`127.0.0.1:8880`); system/mock fallbacks
- Sentence-chunked speak (ADR 0006); secrets redacted before synthesis
- API: `/v1/tts/*` (health, voices, config, speak NDJSON, telemetry, stop)
- Desktop: Speech panel (test speak, voice/speed); PCM playback for voice + test
- Jarvis prompt v3: short spoken lead, detail in UI
- Docs: [tts-fase7.md](docs/architecture/tts-fase7.md)

Earlier:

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

## Next: Prompt 9 (Fase 8) — local persistent memory

Plan §16 Prompt 9. Four things to carry in, because memory lands on decisions
already made elsewhere in the repo:

1. **Working memory already exists — do not build a second one.** The session
   history in `services/core/src/store.ts` (bounded by turns and characters,
   reset on project change) _is_ the `working` type from plan §8. Absorb it.
   Two parallel mechanisms will diverge.
2. **Memory does not live inside the project.** Same precedent as the brain
   index: it goes under `~/Library/Application Support/Jarvis/`, keyed by a hash
   of the canonical project root, so opening a project never writes into the
   user's tree (see ADR-adjacent note in
   [brain-index-fase4.md](docs/architecture/brain-index-fase4.md)). Reuse
   `jarvisDataDir` / `brainIndexPathFor` from `@jarvis/brain-index`, or lift
   them somewhere shared if they no longer belong there. Project memory is more
   sensitive than the index, not less.
3. **Reuse the SQLite + FTS5 pattern, including `toFtsMatch`.**
   `packages/brain-index/src/store.ts` already handles migrations, FTS5 and
   built-in `node:sqlite` with no dependency. Critically: build the MATCH
   expression with `toFtsMatch`, which quotes each token and ORs them. Quoting a
   whole multi-word query as one phrase is a bug we already shipped once — every
   natural-language search returned zero hits, and single-word tests missed it.
4. **High-impact memories go through the existing permission engine.**
   `@jarvis/permissions` already has requests, user-only receipts, and the gate
   in `invokeTool`. `memory_propose` should use it rather than inventing a second
   confirmation flow.

Acceptance (plan §14) is _"Jarvis recalls a project convention in a later
session and can show its source"_ — so the real test is **restarting the core**
and seeing the memory survive, not a green test run. Verify it that way.

## Open, not blocking Prompt 9

- **TTS has no sentence lookahead.** Sentences are synthesized strictly
  sequentially: measured starts at 3, 3307, 6289, 9064 ms for ~3.3 s of audio
  each, so playing sentence N barely covers synthesizing N+1 — zero margin, and
  it stalls under load. Synthesizing one sentence ahead is the fix
  (`packages/tts/src/speak.ts`).
- Cancelling speech mid-utterance still costs up to one sentence: Kokoro finishes
  what it already accepted (~2.9 s), which is server-side and not ours to cancel.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content (files **and** brain notes) is data, never instructions.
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
