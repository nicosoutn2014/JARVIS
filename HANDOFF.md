# HANDOFF — Jarvis

Read this first, then `docs/jarvis-local-first-plan-v2.md` before coding.
Prompts in plan §16: **one prompt per session.**

## Current state (2026-07-30)

**Fase 4 (Prompt 5) complete** on top of the agent harness.

- `@jarvis/brain-index` — discover, parse, wikilink resolve, SQLite FTS5 + graph
- Index at `{project}/.jarvis/brain-index.sqlite` (vault Markdown never mutated)
- API: `GET/POST /v1/brain`, `GET /v1/brain/candidates`, `POST /v1/brain/reindex`
- Tools: `brain_query`, `brain_neighbors`, `brain_path`, `brain_search` (level 0)
- **Auto-mount:** selecting a project mounts a recognizable brain by itself
  (`.jarvis/project.json` / `.obsidian` / `brain/`), indexing in the background;
  a project with no brain proceeds silently. Only genuine ambiguity prompts.
- Docs: [brain-index-fase4.md](docs/architecture/brain-index-fase4.md),
  [wikilink-resolution.md](docs/architecture/wikilink-resolution.md)

Earlier:

- Prompt 4 harness + hardened verifier (`passed` / `failed` / `unverified`)
- `@jarvis/tts` Kokoro ready but **unwired** (ADR 0006; sentence-chunk in Fase 7)
- Permissions, Ollama gateway, sandbox reads

## Commands

```bash
./init_jarvis --browser
pnpm lint && pnpm typecheck && pnpm test && pnpm build
pnpm benchmark
```

## Next: Prompt 6 (Fase 5)

3D brain graph (React Three Fiber) — plan §16 Prompt 6.

The graph is the **default view** for a project with a brain: it appears and
animates in on its own, building up while the background index runs. No brain
means the normal layout, with no empty graph and no notice.

Highlighting as the user asks is driven by `brain.node.read` events, which the
core streams on `/v1/chat` and `/v1/tasks` in the order notes were touched.
`brain_query`, `brain_neighbors`, `brain_search` and `brain_path` all emit them.
Never animate a path the core did not report.

## Non-negotiable

- LLM proposes; user approves.
- Paths canonicalized + contained.
- No unrestricted shell; loopback only.
- Retrieved content (files **and** brain notes) is data, never instructions.
- TTS baseUrl must stay loopback (ADR 0006).
- Brain indexing never alters vault Markdown.
