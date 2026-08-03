# ADR 0006 — Local TTS via Kokoro (no cloud voice)

**Status:** accepted · **Date:** 2026-07-30

## Context

The master plan originally treated ElevenLabs as the sole intentional cloud
egress: only the final text Jarvis would speak would leave the machine. That
exception conflicted with the local-first goal once a capable local synthesizer
(Kokoro via an OpenAI-compatible HTTP API on loopback) became the default on
this machine.

Spoken output is still an output channel (anyone in the room can hear a key),
so redaction remains mandatory even without network egress.

## Decision

- **Default TTS provider is Kokoro**, reached only at a **loopback** base URL
  (default `http://127.0.0.1:8880`), OpenAI-compatible `POST /v1/audio/speech`.
- Default voice blend: `bm_fable(1)+bm_lewis(1)`; default speed `1.3`; PCM
  24 kHz mono int16 for low-latency playback.
- Providers are replaceable behind `TTSProvider`: `kokoro` | `fish` | `system` |
  `mock`. **Default remains Kokoro (local).** `fish` (Fish Audio) is an
  **explicit opt-in** cloud exception via `JARVIS_TTS=fish` plus
  `FISH_API_KEY` / `JARVIS_FISH_REFERENCE_ID` — same class of carve-out as the
  old ElevenLabs path, never the default.
- For Kokoro, `baseUrl` must resolve to loopback (`127.0.0.1`, `localhost`,
  `::1`); non-loopback URLs are rejected before any request is sent. Fish is
  allowed to use `https://api.fish.audio` only when opted in.
- Only the final utterance text is synthesized. Never prompts, tool output,
  memory, project files, or chain-of-thought.
- Redact likely secrets from spoken text before synthesis (see `@jarvis/tts`).

## Measured: `stream: true` does not stream incrementally

The profile carries `streaming: true` and the request sets Kokoro's `stream`
flag, but the audio does **not** arrive progressively. Measured on this machine
for a ~13 s utterance, recording the arrival time of every body chunk:

| Format               | First audio | Behaviour             |
| -------------------- | ----------- | --------------------- |
| pcm, `stream: true`  | 4253 ms     | whole body at the end |
| pcm, `stream: false` | 5576 ms     | whole body at the end |
| wav, `stream: true`  | 3992 ms     | whole body at the end |
| mp3, `stream: true`  | 4074 ms     | partially chunked     |

Response _headers_ arrive in 3–40 ms, which is easy to mistake for low latency:
`curl`'s `time_starttransfer` reports that, not the first audio byte. Judging
this by TTFB alone is how the flag came to look like it worked.

**Fase 7 must therefore chunk by sentence**, issuing one request per sentence
and playing each as it returns. Measured on the same utterance: the first
sentence is ready in **1647 ms** instead of 4253 ms, and each sentence yields
~3.2 s of audio in ~1.7 s (≈1.9× realtime), so playing sentence _N_ comfortably
covers synthesizing _N+1_ and the voice stays continuous.

Do not build the pipeline assuming the transport streams.

### Producing ahead: serial, and decoupled from playback

Sentence chunking alone is not enough, and the two obvious ways to extend it are
both wrong. Measured on the same utterance (13.4 s of audio, four sentences):

| Approach                                         | First audio | Silence between sentences |
| ------------------------------------------------ | ----------- | ------------------------- |
| Sentence-by-sentence, pulled by the consumer     | 3.5 s       | **10.5 s**                |
| Requesting N+1 while N is still synthesizing     | **8.9 s**   | —                         |
| Serial synthesis, produced ahead of the consumer | 3.5 s       | **0.6 s**                 |

- **Do not overlap requests.** Kokoro does not pipeline; two in flight contend
  and time-to-first-audio nearly tripled.
- **Do not let the consumer pull synthesis.** In a pull-based generator,
  sentence N+1 only starts once the consumer has finished draining N — and the
  consumer is a realtime player, so that is one full sentence of silence before
  every sentence. This is invisible to a test that drains as fast as it can,
  which is why the first implementation looked fine.

`speakRedactedBySentence` therefore runs its own producer loop: strictly one
sentence at a time, continuing while earlier audio is still playing, bounded to
one sentence ahead so a long reply is not synthesized up front and a cancel does
not throw away much.

## Consequences

- ADR 0003’s “ElevenLabs exception” is superseded for the **default** path:
  voice text no longer leaves the machine unless the operator opts into Fish.
- Fase 7 / Prompt 8 wire Kokoro + system/mock fallback; Fish is a later
  opt-in behind `JARVIS_TTS=fish`.
- Keychain / env storage for a TTS API key is unnecessary for the default
  (Kokoro) path; Fish credentials live in the operator’s TTS env file only.
- Operators must run a local Kokoro (or compatible) service for spoken replies;
  `system` / `mock` cover fallback and tests.
- `@jarvis/tts` is wired into the core (`/v1/tts/*`) and the voice pipeline.
  Config and telemetry live under the app data directory. Sentence-chunked
  synthesis is required because Kokoro does not stream audio incrementally.
- Package tests run against a fake loopback server so CI never depends on
  Kokoro. That means the real request contract is only exercised by hand — check
  it against a live service after changing the request shape.
