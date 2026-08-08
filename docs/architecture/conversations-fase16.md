# Pinned conversations (Fase 16)

Save an in-progress Jarvis chat and resume it later with full working-memory
context.

## Persist

| Path | Role |
| --- | --- |
| `{jarvisDataDir}/conversations/{projectKey}.json` | Pinned snapshots per project (`lobby` when unmounted) |

Record: `id`, `title`, `pinned`, timestamps, `messages[]` (user/assistant text
only, max 40), optional `workingMemory` (hierarchical session WM — Jarvis +
specialist lanes), optional `resultPanels` (Result HUD tables/charts from the
session). Newest first; max 24 per project.

See [session-wm-fase17.md](./session-wm-fase17.md) and
[ops-query-panels-fase16.md](./ops-query-panels-fase16.md).

`title` is a short Recents-style summary (model; heuristic fallback) — not the
raw first user message — unless the client/tool passes an explicit title.

## API

| Method | Path | Role |
| --- | --- | --- |
| `POST` | `/v1/chat/sessions` | Snapshot current history + pin |
| `GET` | `/v1/chat/sessions` | List pinned summaries |
| `POST` | `/v1/chat/sessions/:id/resume` | `replaceChatHistory` + ready notice |
| `DELETE` | `/v1/chat/sessions/:id` | Unpin / remove |

Tool: `save_conversation` (Jarvis) — same persist path; emits `conversation.saved`.

## Resume UX

Desktop click → resume → history + session WM + result panels reload → model
narrates a short open (topic + checkpoint + next-step offer) → TTS speaks it →
that open is appended as an assistant turn. Result panels land **minimized** on
the orbit (click to expand). Fallback heuristic if the model fails. Next
chat/voice turn already has the full thread via `store.chatHistory()` and the
restored session working memory.

## Tool-budget soft-stop

When `runChat` hits `maxToolRounds` / agent `maxSteps`, core streams a
**Findings checkpoint** (compact tool results) as assistant text before the
`max_tool_rounds` error. That lands in working memory so “continue” starts a
fresh budget with the dig-in evidence still in the transcript.
