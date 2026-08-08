# Proposal — Chat hybrid voice (speak typed replies)

| | |
| --- | --- |
| **Status** | done |
| **Created** | 2026-08-07 |
| **Shipped** | 2026-08-07 |
| **Related** | Voice pipeline (`services/core/src/voice/`), desktop `speakViaHttp` |

## Why

Typed chat with **mic off** is silent: Jarvis answers in the transcript only.
That feels flat compared to the spoken companion loop. Users often type
(keyboard, noisy room, privacy) but still want Jarvis to *talk back*.

Mic-on must keep today’s behavior: always speak the reply.

## UX (shipped)

| Mic | “Jarvis voice” toggle | Spoken reply |
| --- | --- | --- |
| **On** | Forced on (disabled) | Always — existing voice WS + TTS |
| **Off** + voice **on** | Hybrid | After chat turn finishes, speak via `speakViaHttp` |
| **Off** + voice **off** | Quiet chat | Text only; system cues (mount/jobs) still speak |

- Toggle in the top bar next to Mic on/off (`Voice on` / `Voice off`).
- Preference in `localStorage` (`jarvis.chatVoiceEnabled`; default **on**).
- New ask / Stop / New conversation aborts in-flight chat TTS + stops PCM.
- Reuses halo (`ttsHalo` / `speakViaHttp` started/completed callbacks).

## Implementation

Desktop only (`apps/desktop/src/App.tsx`):

1. `chatVoiceEnabled` + top-bar toggle.
2. On `/v1/chat` (and task) NDJSON `done` with non-cancel finish: if mic off and
   toggle on and assistant text non-empty → `speakViaHttp`.
3. `chatTtsAbort` + `stopChatTts` shared with cancel / next ask / new chat.
4. Mic on ignores the toggle (voice path already speaks).

## Non-goals (still later)

- Sentence-by-sentence streaming TTS during chat deltas.
- Syncing the preference into core / multi-device.
- Changing ack/progress filler cues for typed chat.
- Applying the toggle to job / mount system cues (those stay always-on).

## Acceptance

- [x] Mic on → spoken replies unchanged.
- [x] Mic off + Jarvis voice off → silent chat.
- [x] Mic off + Jarvis voice on → final assistant reply is spoken; halo shows.
- [x] New chat message cancels prior chat TTS.
- [x] Preference survives app reload.
