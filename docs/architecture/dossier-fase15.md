# Specialist dossier (Fase 15)

Durable per-project working-set so Jarvis can **reuse** specialist results
without another async `delegate` round-trip.

## Layout

| Piece | Path |
| --- | --- |
| Dossier JSON | `{jarvisDataDir}/dossier/{projectKey}.json` |
| Stats SoT (unchanged) | `{jarvisDataDir}/stats/{projectKey}.sqlite` |

Survives core restart. Cleared only by deleting the file (or overwriting as
entries rotate — max 24 newest).

## Write path

On successful specialist job completion (`jobs/runtime`):

1. Build entry via `buildDossierFromJob` (summary + artifacts + optional stats facts).
2. `appendDossierEntry` prepends to the project file.

Stats jobs also attach headline metrics, concepts, and comparisons from the
latest snapshot view.

## Read path

| Tool | Who | Purpose |
| --- | --- | --- |
| `session_dossier` | Jarvis | List facts + freshness |
| `stats_snapshot` / `stats_concept` | Jarvis | Board numbers without Stats agent |

Chat injects a compact dossier **index** (not full facts) into the system
messages each turn.

## Freshness

| Label | Rule |
| --- | --- |
| `fresh` | age ≤ `ttlHintMs` |
| `aging` | ≤ 2× TTL |
| `stale` | older |

Default TTLs: stats 2h; discovery/architecture/web 24h; spec/coding/docs 7d.

## Jarvis policy

- **Companion first:** interactive dig-ins and follow-ups (“dale ese P0”,
  “what was the error?”, “how many chefs…?”) use Jarvis tools in-turn
  (`sentry_issues` `get`, `stats_*`, `mongo_query`, brain, mail, git read) —
  do not async-`delegate` Discovery/Stats for each ping-pong turn.
- **Reuse** fresh/aging dossier or local SoT for follow-ups (“explayate…”,
  “what revenue did you quote?”).
- **Hand off / gather** when the user wants a packaged deliverable (Spec FIX,
  Coding, parked research), snapshot is stale / “refresh now”, or work mutates
  the project.
