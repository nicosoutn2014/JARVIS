# Local voice input (Fase 6 / Prompt 7)

Hands-free wake → listen → transcribe → think → speak → follow-up.
Capture is in the webview (`getUserMedia`); wake word, VAD, and STT run in the
core against a PCM WebSocket stream ([ADR 0005](../adr/0005-mic-capture-via-webview.md)).

## Package

`@jarvis/audio`

| Provider interface     | Default                         | Real engine adapter                         |
| ---------------------- | ------------------------------- | ------------------------------------------- |
| `WakeWordProvider`     | `MockWakeWordProvider` (inject) | `SherpaOnnxWakeWordProvider` (needs models) |
| `VadProvider`          | `EnergyVadProvider`             | swap-ready for Silero / sherpa VAD          |
| `SpeechToTextProvider` | `MockSpeechToTextProvider`      | `WhisperCppSpeechToTextProvider` (CLI)      |

TTS for this phase: `@jarvis/tts` **mock** (or `JARVIS_TTS=system` for macOS
`say`). Kokoro wiring is Prompt 8 / ADR 0006.

## States

`sleeping` → `awakening` → `listening` → `transcribing` → `thinking` →
`speaking` → `follow_up_window` → (`listening` without wake | timeout/`sleep` →
`sleeping`) | `error`

Whisper does **not** run while sleeping — only the wake-word spotter sees PCM
until VAD closes an utterance.

## What happens to the audio

Audio is never _retained_, but it is not true that it never touches disk, and the
difference is worth stating precisely:

- Captured PCM lives in memory and is discarded once an utterance is transcribed.
- `whisper.cpp` is a CLI that reads a file (`-f`), so each utterance is written
  as one WAV inside a private `mkdtemp` directory (mode 0700) and the directory
  is removed in a `finally`, on every path including timeout and cancellation.
  See `packages/audio/src/whisper-cpp.ts`.
- Nothing else writes audio. Timings and transcript text are logged; PCM is not.

`persistRawAudio` in the voice config is a `z.literal(false)` — it records the
intent and makes "true" unrepresentable, but no code branches on it. Do not read
it as the control that prevents retention; the guarantee comes from the discard
above, not from that flag.

## API

| Method | Path              | Purpose                               |
| ------ | ----------------- | ------------------------------------- |
| GET    | `/v1/voice`       | Status + provider health              |
| POST   | `/v1/voice/start` | Start wake-word loop                  |
| POST   | `/v1/voice/stop`  | Stop pipeline + release               |
| POST   | `/v1/voice/sleep` | Force sleeping                        |
| POST   | `/v1/voice/wake`  | Inject wake (mock / dev)              |
| WS     | `/v1/voice/audio` | int16le mono PCM uplink + JSON events |

## Model setup (optional real engines)

Environment:

| Variable                | Purpose                                 |
| ----------------------- | --------------------------------------- |
| `JARVIS_VOICE_MODELS`   | Root for wake models (alias)            |
| `JARVIS_WAKE_MODEL_DIR` | sherpa-onnx KWS model directory         |
| `JARVIS_WHISPER_BIN`    | Path to `whisper-cli` (default on PATH) |
| `JARVIS_WHISPER_MODEL`  | ggml/gguf Whisper model path            |
| `JARVIS_TTS`            | `mock` (default) or `system`            |

### Approximate disk / RAM (documented targets)

| Component         | Disk (typical) | RAM (target) | Notes                                |
| ----------------- | -------------- | ------------ | ------------------------------------ |
| sherpa-onnx KWS   | ~5–40 MB       | < 100 MB     | Keyword spotting only                |
| Energy VAD        | 0              | negligible   | No model                             |
| whisper.cpp tiny  | ~75 MB         | ~200–400 MB  | Use `tiny`/`base` for always-on Macs |
| whisper.cpp small | ~500 MB        | ~1 GB        | Better accuracy                      |
| Combined target   | —              | **< 2 GB**   | Plan § hardware budget               |

Setup sketch (Apple Silicon):

```bash
# whisper.cpp — build whisper-cli, download a ggml model, then:
export JARVIS_WHISPER_BIN=/path/to/whisper-cli
export JARVIS_WHISPER_MODEL=/path/to/ggml-base.bin

# sherpa-onnx KWS — download a Hey-Jarvis-compatible KWS archive, then:
export JARVIS_WAKE_MODEL_DIR=/path/to/kws-model
# Native binding not bundled yet; health stays false until an addon lands.
# Until then use “Simulate Hey Jarvis” or MockWakeWord inject.
```

Latency should be measured on the machine: wake detection, VAD close → STT,
and end-to-end to first spoken audio. Timings are emitted as `voice.timing`
events (never with raw PCM).

## Desktop

- **Enable mic** asks for permission (WKWebView / browser) and opens the WS.
- Privacy indicator: “Mic live” only while streaming with granted permission.
- Jarvis rings use `data-voice=<state>`; they never invent activity.
- Device changes send `device_changed` so the core resets VAD.
