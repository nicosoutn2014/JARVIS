# Ollama gateway (Fase 1 / Prompt 2)

## What exists

- `@jarvis/model-gateway` — `ModelProvider` interface, `OllamaProvider`,
  `MockProvider`, configurable profiles (`jarvis-local` → `qwen3:8b`, `mock`).
- Core `POST /v1/chat` — NDJSON stream of `text.delta`, tool events, usage,
  `done`. Tool calls are executed only by the Jarvis orchestrator.
- `GET /v1/model/health` — provider reachability + whether the profile model
  is present locally.
- Desktop UI streams the answer and shows tool activity.

## Integration test (manual, not CI)

CI uses `MockProvider` (`JARVIS_MODEL_PROVIDER=mock` or injected runtime).
To exercise the real model:

```bash
# ensure Ollama is up and the model is local
ollama serve   # if not already running
ollama list    # should include qwen3:8b

pnpm --filter @jarvis/contracts --filter @jarvis/project-sandbox --filter @jarvis/model-gateway --filter @jarvis/core build
pnpm dev:core
# other terminal:
./init_jarvis --browser
```

1. Select a project (e.g. `~/Laburo/clicknchef-workspace`).
2. Ask: `¿Qué hace este proyecto?`
3. Confirm streaming text, tool activity (`list_files` / `read_file` /
   `search_text`), and that cited paths are under the project root.

## Latency notes (M1 Pro 16 GB, qwen3:8b)

Expect tens of seconds on a cold start (loading ~5.5 GB into memory). With the
model already warm:

- `think: false` (Jarvis default): short replies in ~5–15 s.
- `think: true` (Qwen3 default): often much slower — the model generates a
  long hidden reasoning trace before answering, and with tools it can exceed
  a minute across multiple rounds.

Jarvis sets `think: false` and `keep_alive: 30m` on the `jarvis-local` profile.
Re-enable thinking only if you need higher-quality reasoning and accept the cost.

## Env

| Variable                | Meaning                                            |
| ----------------------- | -------------------------------------------------- |
| `JARVIS_MODEL_PROVIDER` | `ollama` (default) or `mock`                       |
| `JARVIS_MODEL_PROFILE`  | profile id (`jarvis-local` / `mock`)               |
| `OLLAMA_HOST`           | Ollama base URL (default `http://127.0.0.1:11434`) |
| `JARVIS_CORE_PORT`      | Core port (default `4820`)                         |
