# Local voice input (Fase 6 / Prompt 7)

Hands-free wake → listen → transcribe → think → speak → follow-up.
Capture is in the webview (`getUserMedia`); wake word, VAD, and STT run in the
core against a PCM WebSocket stream ([ADR 0005](../adr/0005-mic-capture-via-webview.md)).

## Quick start (real engines)

```bash
./scripts/setup-voice.sh          # whisper-cpp + ggml-base + sherpa KWS + env.sh
./init_jarvis --browser           # sources ~/Library/Application Support/Jarvis/voice/env.sh
```

Also running on this machine:

| Service | Check |
| ------- | ----- |
| Ollama + `qwen3:8b` | `ollama list` / `curl http://127.0.0.1:11434/api/tags` |
| Kokoro on `:8880` | `curl http://127.0.0.1:8880/v1/models` |
| Mic permission | Browser or Tauri → System Settings → Microphone |

Then: **Mic on** (top bar) → say **“Hey Jarvis”** (or Simulate) → speak a
command → pause ~3.5 s (end of utterance). Capture must not monitor the mic to
speakers (`echoCancellation` would cancel the wake phrase). Engines should show
`wake sherpa-onnx-kws` — `mock-wake` only accepts Simulate.

## Package

`@jarvis/audio`

| Provider interface     | Default when models ready              | Fallback                         |
| ---------------------- | -------------------------------------- | -------------------------------- |
| `WakeWordProvider`     | `SherpaOnnxWakeWordProvider` (`sherpa-onnx-node`) | `MockWakeWordProvider` (inject) |
| `VadProvider`          | `EnergyVadProvider`                    | —                                |
| `SpeechToTextProvider` | `WhisperCppSpeechToTextProvider`       | `MockSpeechToTextProvider`       |

TTS: Kokoro on loopback ([tts-fase7.md](./tts-fase7.md) / ADR 0006), with system/mock fallback.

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
| POST   | `/v1/voice/wake`  | Inject wake (dev / Simulate button)   |
| WS     | `/v1/voice/audio` | int16le mono PCM uplink + JSON events |

## Environment

| Variable                   | Purpose                                      |
| -------------------------- | -------------------------------------------- |
| `JARVIS_VOICE_MODELS`      | Root for wake models (alias)                 |
| `JARVIS_WAKE_MODEL_DIR`    | sherpa-onnx KWS model directory              |
| `JARVIS_WAKE_KEYWORDS_FILE`| BPE keywords file (`jarvis_keywords.txt`)    |
| `JARVIS_WHISPER_BIN`       | Path to `whisper-cli`                        |
| `JARVIS_WHISPER_MODEL`     | ggml/gguf Whisper model path                 |
| `JARVIS_TTS`               | Force `mock` or `system` (default: kokoro)   |
| `JARVIS_VAD_END_SILENCE_MS`| Silence before cutting utterance (default 2500) |

`./scripts/setup-voice.sh` writes these into
`~/Library/Application Support/Jarvis/voice/env.sh`. `./init_jarvis` sources that
file when present.

### Approximate disk / RAM

| Component         | Disk (typical) | RAM (target) | Notes                                |
| ----------------- | -------------- | ------------ | ------------------------------------ |
| sherpa-onnx KWS   | ~5–40 MB       | < 100 MB     | int8 ONNX preferred                  |
| Energy VAD        | 0              | negligible   | ~2.5s end-silence before cut         |
| whisper.cpp base  | ~141 MB        | ~200–400 MB  | Multilingual (ES + EN)               |
| Combined target   | —              | **< 2 GB**   | Plan § hardware budget               |

## Desktop

- **Enable mic** asks for permission (WKWebView / browser) and opens the WS.
- Privacy indicator: “Mic live” only while streaming with granted permission.
- Provider line shows wake / STT / TTS health from `GET /v1/voice`.
- Jarvis rings use `data-voice=<state>`; they never invent activity.
- Device changes send `device_changed` so the core resets VAD.
- **Simulate “Hey Jarvis”** still works even when sherpa is active (dev inject).
- After `tts.completed`, the webview waits until the PCM queue drains, then sends
  `tts.playback.done` on the voice WS. Core stays in `speaking` until that (or a
  PCM-duration fallback), then opens follow-up with a short echo guard so the
  speaker does not re-trigger VAD / false “sleep”.

## TTS queue

Utterances (ACK cues, the answer, async job notices) are **enqueued** in
`TtsRuntime` and synthesized strictly in order. The next job starts when the
current one finishes synthesizing (no wait on `tts.playback.done` between
jobs — that gate was stalling the answer after short ACK cues). The desktop
PCM player appends when prior audio is still draining so ACK → answer does not
hard-cut. `clearPending()` drops queued progress cues before the real answer;
`stop()` aborts current + queue (cancel / sleep). Voice still waits on
`tts.playback.done` (or PCM-duration fallback) before leaving `speaking`.

## Barge-in

**Disabled for now.** Mic energy while `speaking` is ignored so speaker bleed /
sensitive capture cannot cut TTS mid-sentence. Revisit after a stabler capture
path. Client `tts.cancel` still stops playback and returns to follow-up.

## Follow-up

Default window is **45s** without repeating “Hey Jarvis”. Timeout or an explicit
sleep phrase returns to `sleeping`.
