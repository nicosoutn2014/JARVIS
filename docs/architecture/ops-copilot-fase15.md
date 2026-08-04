# Ops Copilot (fase 15)

Implements [ops-copilot-next.md](../proposals/ops-copilot-next.md): briefing ritual,
autonomous Tech Lead ledger (Sentry-first), support triage loop, and voice barge-in.

## Autonomy defaults

In `.jarvis/stats.json`:

```json
"autonomy": {
  "enabled": true,
  "dryRun": true,
  "sentryResolve": false,
  "escalateP0": false,
  "intervalMinutes": 60,
  "quietHours": { "start": 22, "end": 8 },
  "maxResolvesPerTick": 5,
  "maxP0EscalationsPerDay": 3,
  "unsolicitedBriefMaxPerHours": 4,
  "briefAt": "09:30"
}
```

Dry-run classifies and fills the ledger; it does **not** mutate Sentry or
delegate P0 Spec jobs until `dryRun: false` and the matching flags are on.

## Ledger

JSON at `{jarvisDataDir}/autonomy/{projectKey}.json`. Tools: `autonomy_ledger`,
`ops_brief` (consumes unbriefed entries + emits `autonomy.hud`).

When a Spec FIX lands for a Sentry P0, the ledger summary is rewritten to:

`FIX-045: resolves consumers app crash`

(Tech Lead lines keep the same prefix.) Desktop footer chip **Sentry autonomy**
(`GET /v1/background-jobs`) shows last/next tick; click opens highlights with
those FIX lines.

## Sentry

`stats/collectors/sentry-api.ts` — direct REST + `SENTRY_AUTH_TOKEN` (no MCP):
list / **get** (issue + latest event / top frames) / classify / resolve / reopen.
Tool: `sentry_issues` on Jarvis and Stats. Dig into a named shortId with
`action: get` in-turn — do **not** route that to Discovery (brain-only).
Follow-ups on the same issue stay companion (Jarvis tools) until the user asks
for a Spec/FIX handoff. Aggregate board counts still come from `collectSentry`.

## Mongo dig-ins (companion)

Board bookings/revenue still come from the fixed Mongo collector. Ad-hoc
questions (e.g. chef counts with a filter) use **`mongo_query`** on Jarvis and
Stats — read-only `count` / `find` / `aggregate` against the same
`CLICKNCHEF_MONGO_URI` (or `sources.mongo.env`). No MCP. See
[jarvis-full-companion.md](../proposals/jarvis-full-companion.md).

Issue queries always scope to **`environment:production`** (override via
`sources.sentry.environment` in `.jarvis/stats.json`). Development is ignored.

## P0 Tech Lead path

When `escalateP0` and not dry-run: Spec FIX job → Coding `validate_only` (no
`write_patch`) → ledger `tech_lead.decision`. Spec Context must include
`Author: JARVIS`.

## Briefing

`ops_brief` — board concepts + autonomy lines + mail offer. Trigger: **explicit
user ask only** (wake word alone does not brief). Anti-spam via
`lastUnsolicitedBriefAt` still applies if `unsolicited=true` is used.

## Mail triage

`mail_triage` session (max 5) + existing `mail_inbox` preview/draft/send.

## Barge-in

**Disabled** — mic energy while speaking is ignored (false cuts from speaker
bleed). Explicit `tts.cancel` still stops playback.
