# Proposal — Ops dig-ins: generic tools + dynamic Result dock

| | |
| --- | --- |
| **Status** | done |
| **Created** | 2026-08-04 |
| **Related** | [jarvis-full-companion.md](./jarvis-full-companion.md), [ops-query-panels-fase16.md](../architecture/ops-query-panels-fase16.md) |

## Why

Companion dig-ins should answer novel project questions by composing tools
(schema discovery, Mongo, CloudWatch, Sentry, brain) — not by shipping
per-question query helpers or domain-specific UI.

## What shipped

- `mongo_schema` — list collections / sample field keys (read-only).
- `present_result` + `result.panel` events — dynamic Result dock
  (`table` | `chart` | `markdown` | `diagram` | `mockup`). Opt-in only when
  the user asked to see data. `save_result_panel` persists panels under
  `design-outputs/` (`.html` for mockups).
- `cloudwatch_logs` — generic `filter` + Logs Insights over configured log groups.
- Thin project orientation appendix for Jarvis (infra pointers); live schema +
  brain remain the source of truth for entities/fields.
- Result panel delivered on voice WS **and** chat NDJSON.

## Non-goals

- Hardcoded pipelines or UI widgets for specific product questions.
- Auto-rendering every tool JSON payload.
- Companion write tools (still Phase 2 of full-companion).
