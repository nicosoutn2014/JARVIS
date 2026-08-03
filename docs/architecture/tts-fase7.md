# Kokoro TTS (Fase 7 / Prompt 8)

Default spoken output path: local Kokoro on loopback ([ADR 0006](../adr/0006-kokoro-local-tts.md)).
Fish Audio is an **explicit opt-in** via `JARVIS_TTS=fish` (cloud exception).

## Behaviour

- Provider factory (`createTtsProvider`): `kokoro` (default), `fish`, `system`, `mock`.
- Kokoro `baseUrl` must be loopback (`127.0.0.1` / `localhost` / `::1`); non-loopback is rejected.
  Fish uses `https://api.fish.audio` and streams PCM 24 kHz in memory (no audio files on disk).
- Default Kokoro voice `bm_fable(1)+bm_lewis(1)`, speed `1.3`, PCM 24 kHz mono int16.
  Spanish Kokoro auto-picks `em_alex`; Fish keeps one configured `reference_id` for all languages.
- **Sentence chunking:** one request per sentence so time-to-first-audio is
  usable (Kokoro’s `stream: true` does not stream incrementally — see ADR 0006).
- Only final utterance text is synthesized; secrets are redacted first.
- Spoken channel uses a short lead sentence; the UI keeps the full written answer.
- Config + telemetry live under `{jarvisDataDir}/tts/` (never inside the project).
  Telemetry never stores spoken text.

## API

| Method | Path                | Purpose                                  |
| ------ | ------------------- | ---------------------------------------- |
| GET    | `/v1/tts`           | Config, health, voices, recent telemetry |
| GET    | `/v1/tts/health`    | Provider health                          |
| GET    | `/v1/tts/voices`    | Selectable voices                        |
| GET    | `/v1/tts/telemetry` | Local usage/error log                    |
| PUT    | `/v1/tts/config`    | Voice / speed / provider / baseUrl       |
| POST   | `/v1/tts/speak`     | NDJSON: `tts.started` / `tts.pcm` / `…`  |
| POST   | `/v1/tts/stop`      | Cancel in-flight synthesis               |

Voice replies also emit the same `tts.*` events on the mic WebSocket so the
desktop can play PCM while hands-free.

## Desktop

Panel **Speech (Kokoro)**: connection status, voice + speed, test speak, stop.
No API keys for the default path.

## Env

Loaded by `init_jarvis` from
`~/Library/Application Support/Jarvis/tts/env.sh` when present
(override path with `JARVIS_TTS_ENV`).

| Variable | Purpose |
| --- | --- |
| `JARVIS_TTS` | `kokoro` (default) \| `fish` \| `system` \| `mock` |
| `FISH_API_KEY` | Bearer token (required when `fish`) |
| `JARVIS_FISH_REFERENCE_ID` | Fish voice/model id (`reference_id`) |
| `JARVIS_FISH_MODEL` | default `s2.1-pro-free` |
| `JARVIS_FISH_BASE_URL` | default `https://api.fish.audio` |

Run a local Kokoro-compatible service on `http://127.0.0.1:8880` for real audio
(unless `JARVIS_TTS=fish`).
