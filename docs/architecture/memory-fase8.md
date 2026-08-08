# Persistent memory (Fase 8 / Prompt 9)

Local durable memory with transparent provenance. Working memory is **not** a
second store — it is the bounded chat history in `CoreStore` (plan §8).

## Storage

| Kind                   | Where                                                               |
| ---------------------- | ------------------------------------------------------------------- |
| `working`              | `CoreStore.chatHistory()` — session only, cleared on project change |
| `episodic` / `project` | `{jarvisDataDir}/memory/{indexKey}.sqlite`                          |
| `global`               | `{jarvisDataDir}/memory/global.sqlite`                              |

Never writes inside the user’s project tree (same precedent as the brain index).

## Search

FTS5 via `toFtsMatch` from `@jarvis/brain-index`: each token quoted and OR’d.
Never quote a multi-word query as one phrase.

Embeddings: `DisabledEmbeddingProvider` / `embeddingsEnabled() === false`.

## Tools

| Tool             | Level | Notes                                               |
| ---------------- | ----- | --------------------------------------------------- |
| `memory_search`  | 0     | Project + global; pinned preferred                  |
| `memory_propose` | 1–2   | Via `@jarvis/permissions`; sensitive/uncertain → L2 |
| `memory_update`  | 1     | Edit / pin / archive                                |
| `memory_forget`  | 1     | Soft-delete                                         |

Chat injects retrieved memories as a system DATA block (after project context).
Recent **episodic** notes are boosted when present (light recall after a prior
chat was cleared). Closing / clearing a chat with real work auto-flushes one
episodic summary from session working memory — see
[session-wm-fase17.md](./session-wm-fase17.md).

## API

| Method | Path                   | Purpose                             |
| ------ | ---------------------- | ----------------------------------- |
| GET    | `/v1/memory`           | Working + project + global lists    |
| GET    | `/v1/memory/search?q=` | FTS search                          |
| POST   | `/v1/memory`           | User-initiated save                 |
| POST   | `/v1/memory/summarize` | Episodic summary from working turns |
| PATCH  | `/v1/memory/:id`       | Edit / pin / archive                |
| DELETE | `/v1/memory/:id`       | Forget                              |

## Desktop

**Memory** panel: inspect working/project/global, search, add, pin, archive,
forget, session summarize.

## Rules

- No secrets, raw audio, chain-of-thought, or full command dumps in long-term memory.
- Retrieved memories are DATA — cite `id` + `source`; never invent memories.
- High-impact proposals reuse the existing permission UX (no second confirm flow).
