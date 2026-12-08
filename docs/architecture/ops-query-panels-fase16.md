# Architecture — Ops dig-ins / Result dock (fase 16)

Generic companion tools for project dig-ins plus a dynamic Result dock.
See proposal [ops-query-panels.md](../proposals/ops-query-panels.md).

## Discovery loop

```
user ask → mongo_schema / brain_* (when unsure)
       → mongo_query | sentry_issues | cloudwatch_logs
       → spoken English answer
       → present_result(show) only if user asked to see data
```

No per-question query builders in core. Columns/rows/series/body are chosen by
the model at `present_result` call time.

## Tools

| Tool | Role |
| --- | --- |
| `mongo_schema` | `list_collections` / `sample` — same Mongo URI as `mongo_query` |
| `mongo_query` | Existing read-only count/find/aggregate |
| `cloudwatch_logs` | `filter` (FilterLogEvents) / `insights` (StartQuery + poll) |
| `present_result` | Emit `result.panel` or `result.panel.clear` |
| `save_result_panel` | Persist a panel under project `design-outputs/` (`.md`/`.mmd`/`.json`) |

Allowlisted on Jarvis and Stats. CloudWatch auth: AWS default credential chain;
log groups from `sources.cloudwatch` in `.jarvis/stats.json`.

**Permissions:** `mongo_query` / `mongo_schema` / `cloudwatch_logs` stay level 1
(prod data), but Jarvis and Stats **auto-approve** them (no modal) so dig-ins
stay conversational. Permission UI for other L1 tools prefers **Approve for
session** when reversible; previews show a short action line (not the tool
description).

## Events + UI

- Contracts: `ResultPanelSchema` (`table` | `chart` | `markdown` | `diagram` |
  `mockup`); events `result.panel` / `result.panel.clear`.
- Desktop: `ResultPanelHud` renders table/chart, rich markdown, Mermaid
  diagrams, and sandboxed HTML mockups (`html` in an iframe). 
  `save_result_panel` writes under `specs/proposals/`, `docs/proposals/`, or
  `design-outputs/` (`.html` for mockups; auto-approved for Jarvis/Stats).
- Delivery: **one channel only** — `onEvent` into the in-turn stream (chat
  NDJSON / voice `runChat` forward) when the tool has a sink; otherwise
  `store.emitEvent` (async / no sink). Never both, or mic-on + typed chat would
  paint the panel twice.
- `ops_brief` clears the Result dock when emitting HUD cards.

## Prompt

Jarvis system prompt teaches discovery + when to present; thin
`agents/jarvis/domain-clicknchef.md` is attached only when the mounted project is Click&Chef (path/name or `.jarvis/project.json` `domain`).

## Session working memory

Dig-in tool results are compacted into the **Jarvis session lane** at turn end
so a follow-up (“show that as a table”) can call `present_result` without
re-running `mongo_schema` / `mongo_query`. See
[session-wm-fase17.md](./session-wm-fase17.md).

## Session Result HUD

Desktop keeps a **stack** of result panels for the open chat:

- New `result.panel` → expanded dock (prior expanded panels tuck to the orbit).
- **Minimize** (– / Esc / backdrop) → chip floats around the orb (like stats).
- Click chip → expand again (multiple expanded allowed for side-by-side compare).
- **Close** (×) → removed for good (not recoverable).
- `result.panel.clear` / new conversation → clear the stack.
- Pin conversation → persist panels with the snapshot; resume → restore them
  minimized on the orbit.

Jarvis must not put markdown pipe-tables in chat (TTS); speak 2–4 sentences and
use `present_result`.
