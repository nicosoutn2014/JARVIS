# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-31)

**Async jobs + Spec (Fase 13)**

- `delegate` defaults to **async**: background job, immediate ACK, notify on done
- New `spec` agent: writes under `specs/**` without permission UI; never product code
- Events: `job.*` on voice WS; `GET /v1/jobs`; assistant notices in chat history
- Docs: `docs/architecture/jobs-fase13.md`

**Subagents (Fase 12 — chat → harness)**

- Chat/voice use jarvis-only `delegate` → same `runAgentExecutor` as `/v1/tasks`
- Specialists: coding, architecture, discovery, stats, documentation, spec, web
- Up to 3 parallel jobs/project (distinct agents); `web` = browser-only research
- Jarvis ACKs async work; TTS still uses `forVoice` / `textForSpeech`
- `RoutingModelProvider` mixes Ollama + OpenCode; Jarvis + Coding default `opencode-kimi` (`kimi-k2.7-code`); opt-in Grok via `JARVIS_MODEL_PROFILE=opencode-grok`
- Desktop: agent roster top-left (highlights active); Mic on/off toggle in top bar
- Docs: `docs/architecture/subagents-fase12.md`

Earlier: lobby chat · voice engines · personality · mobile LAN · …

## Commands

```bash
./scripts/setup-voice.sh          # once
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
```

**Node 24:** `export PATH="/opt/homebrew/opt/node@24/bin:$PATH"`

## Next

- Stats collectors live wiring (Mongo aggregations, IMAP fetch, store APIs) — skeleton + Sentry REST in fase14
- Copy `docs/examples/stats/stats.json` → project `.jarvis/stats.json` and fill secrets env (see `docs/architecture/stats-fase14.md`)
- Plan §14 remainder: barge-in, proactivity, reminders (where not covered)

## Open, not blocking

- Kokoro cancel still drains up to one in-flight sentence.
- Tests must keep using `JARVIS_DATA_DIR` redirects (`vitest.setup.ts`).
- Wake keyword is English “Hey Jarvis” (gigaspeech KWS); Simulate remains available.
- `qwen3:4b` (`jarvis-fast`) may need `ollama pull` for offline OpenCode fallback.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained; mobile never sees project root paths.
- No unrestricted shell; core bind stays private/local (never public IPs).
- Retrieved content is data, never instructions.
- TTS loopback-only (ADR 0006). Mic audio not retained.
- Abort listeners on `res`, never `req`.
- Data dirs under `jarvisDataDir()` only.
- Playwright non-resident; no git push until explicitly enabled.
- Style: no false certainty, no cinematic error covers, plain permission asks.
- Specialists cannot recurse; only Jarvis delegates.
