# Session working memory (Fase 17)

Hierarchical working memory for **one open chat**, plus light ChatGPT-style
cross-session recall for Jarvis.

## Layers

| Layer | Scope | Storage | Who |
| --- | --- | --- | --- |
| **Session WM** | Current chat | RAM (`CoreStore`); pinned with conversations JSON | Jarvis = full picture; each specialist = own lane |
| **Light episodic** | Prior chats | Project memory SQLite (`kind: episodic`) | Jarvis only |
| **Project dossier** | Multi-session specialist facts | `{jarvisDataDir}/dossier/{projectKey}.json` | Jarvis via index + `session_dossier` |

Do not collapse these. Session WM is not the project dossier. Episodic recall is
not a replay of old lanes.

## Shape

```ts
SessionWorkingMemory {
  sessionId, updatedAt,
  jarvis: { entries[] },          // dig-ins + mirrored specialist results + notes
  agents: { [agentId]: { entries[] } }
}
```

Entry kinds: `dig_in` | `delegate_brief` | `delegate_result` | `note`.

Lanes are compacted (drop oldest; larger budget for `mongo_query`-like bodies).

## Write / read

| Event | Write |
| --- | --- |
| Jarvis dig-in turn ends | `dig_in` → Jarvis lane |
| `delegate` accepted | `delegate_brief` → agent lane + note on Jarvis |
| Job / sync delegate succeeds | `delegate_result` → agent lane + mirror on Jarvis |

| Reader | Inject |
| --- | --- |
| `runChat` (Jarvis) | Jarvis lane system block |
| `runAgentExecutor` | That agent’s lane only (never user↔Jarvis chat) |

## Lifecycle

- Cleared with chat history / project switch.
- Before clear or project change: flush a short episodic summary to project
  memory when the session had real work.
- Pinned conversations persist `workingMemory` and restore it on resume.
- New chat: recent episodic notes are boosted into Jarvis memory retrieve.

## Related

- [dossier-fase15.md](./dossier-fase15.md) — durable project dossier
- [memory-fase8.md](./memory-fase8.md) — SQLite memories + summarize
- [conversations-fase16.md](./conversations-fase16.md) — pinned chats
- [ops-query-panels-fase16.md](./ops-query-panels-fase16.md) — Result dock
