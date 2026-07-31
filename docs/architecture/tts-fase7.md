# Kokoro TTS (Fase 7 / Prompt 8)

Default spoken output path: local Kokoro on loopback ([ADR 0006](../adr/0006-kokoro-local-tts.md)).

## Behaviour

- Provider: `KokoroProvider` (`@jarvis/tts`), with `system` then `mock` fallback.
- `baseUrl` must be loopback (`127.0.0.1` / `localhost` / `::1`); non-loopback is rejected.
- Default voice `bm_fable(1)+bm_lewis(1)`, speed `1.3`, PCM 24 kHz mono int16.
- **Sentence chunking:** one Kokoro request per sentence so time-to-first-audio is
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

| Variable     | Purpose                                    |
| ------------ | ------------------------------------------ |
| `JARVIS_TTS` | Force `mock` or `system` (default: kokoro) |

Run a local Kokoro-compatible service on `http://127.0.0.1:8880` for real audio.
