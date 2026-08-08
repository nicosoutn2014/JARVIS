# Stats collectors + HUD (Fase 14)

Background collectors sample project ops metrics into SQLite. When the user asks
for stats, Jarvis delegates to the `stats` specialist; the desktop shows floating
HUD cards in parallel with the spoken brief.

## Layout

| Piece | Path |
| --- | --- |
| Snapshots DB | `{jarvisDataDir}/stats/{projectKey}.sqlite` |
| Secrets env | `{jarvisDataDir}/secrets/{projectKey}.env` |
| Project catalog | `{project}/.jarvis/stats.json` (non-secret) |
| macOS jarvisDataDir | `~/Library/Application Support/Jarvis` |

## Scheduler

- On project mount: collect once (async).
- Then every **2 hours** while the project stays mounted.
- Silent — no TTS unless the user asks for a brief.

## Board windows (not since_brief)

Canonical metrics use **calendar** windows in the project timezone
(default `America/Argentina/Buenos_Aires`, set via `.jarvis/stats.json` → `timezone`).
Mongo datetimes are stored as **UTC instants**; collectors convert AR calendar
bounds to UTC `$gte`/`$lt`. Dig-ins for **any** entity must: use that TZ
conversion, pick the datetime field that matches the ask/metric meaning
(created vs scheduled/event vs updated), and reproduce the collector predicate
when explaining a board figure. Example: `bookings.created.*` → `createdAt`,
not `dateTime`.

| Window | Meaning |
| --- | --- |
| `day` / `prior_day` | Today / yesterday in board TZ |
| `week` / `prior_week` | Mon–Sun week containing today / previous week |
| `month` / `prior_month` | Calendar month / previous calendar month |

Versus (deltas) are built in `buildComparisons` from `prior_*` keys on the latest
snapshot, with fallback to `StatsStore.snapshotNearest` — **never** a new collect
at ask time.

| Meta key | Meaning |
| --- | --- |
| `last_collected_at` | Last collector run |
| `last_briefed_at` | Last spoken brief (HUD only — does **not** move metric windows) |

## Concepts (brief vs expand)

Snapshot view includes `concepts[]` (bookings, revenue, payments, reliability,
support, stores) with a headline key + detail keys. Spoken brief uses headlines
+ comparisons; `stats_concept` expands one family without collecting.

## Where to put API keys

Create (or edit) this file — **never commit it**:

```text
~/Library/Application Support/Jarvis/secrets/<projectKey>.env
```

`<projectKey>` is the brain-index key for the project root (same slug used under
`memory/` and `stats/`). After mounting clicknchef once, look for a new
`stats/*.sqlite` filename under Application Support — the stem is your key.
You can also copy the example:

```bash
mkdir -p "$HOME/Library/Application Support/Jarvis/secrets"
cp docs/examples/stats/secrets.EXAMPLE.env \
  "$HOME/Library/Application Support/Jarvis/secrets/<projectKey>.env"
```

### Keys used by collectors

| Env var | Source | How to get it |
| --- | --- | --- |
| `CLICKNCHEF_MONGO_URI` | Mongo (bookings/revenue) | Prod connection string (prefer read-only) from Atlas |
| `SENTRY_AUTH_TOKEN` | Sentry issues | Sentry → Settings → Auth Tokens (project read) |
| `STATS_IMAP_HOST` / `PORT` / `USER` / `PASS` (+ `_2` or `ACCOUNTS` JSON) | Inbox | IMAP SSL (e.g. Ferozo `:993`); multiple mailboxes |
| `GOOGLE_PLAY_JSON` | Play reviews (+ optional vitals) | Path to Play Console service-account JSON **or** raw JSON |
| `ASC_KEY_ID` / `ASC_ISSUER_ID` / `ASC_PRIVATE_KEY` | App Store Connect reviews | App Store Connect → Users → Keys (`.p8` path or PEM) |
| `ASC_VENDOR_NUMBER` | App Store download units | Payments and Financial Reports → Vendor # (needs Finance-capable key) |

Play installs also come from the **public listing** (`1K+` / embedded count). Until
`ASC_VENDOR_NUMBER` is set, App Store can use `sources.app_store.downloadsEstimate`
in `.jarvis/stats.json`.

**Mongo (live):** bookings created/completed/cancelled, payment_failed, revenue,
conversion %, AOV — for day/prior_day/week/prior_week/month/prior_month.

**Stores (live):** Play + ASC reviews → `app.reviews.day` / `.week`. Downloads lifetime
from listing / estimates when available.

**IMAP (live):** `mail.received.day` / `.prior_day` (+ per-mailbox), `mail.unread.point`.

**Sentry (live):** `sentry.errors.new.day` + open unresolved count.

Also set org/project/package ids in `{project}/.jarvis/stats.json` (safe to commit).

## API

- `GET /v1/stats` — catalog + latest snapshot (includes concepts/comparisons)
- `POST /v1/stats/collect` — run collectors now
- `POST /v1/stats/brief` — mark briefed + emit HUD cards (no window advance)
- `GET /v1/background-jobs` — scheduled work status (stats collectors today)

## Events

- `stats.collect.started` / `stats.collected`
- `stats.brief` / `stats.card` / `stats.hud.clear`

Desktop shows a bottom-centered strip for background jobs (`BackgroundJobsStrip`).

HUD cards (`buildStatsCards`) are capped (~5), prioritize alerts (Sentry / failed
payments / mail), hide stub zeros (downloads=0, quiet completed/reviews), and
skip inbox topic lists.

Labeled charts (when data exists):
- `bookings.created.week_days` → Mon–Sun bars (`L M X J V S D`) for the board calendar week
- `app.downloads.total` history → up to 12 monthly points (last value per month; labels `1`…`12`)
- Download week/month deltas are derived from lifetime total history in SQLite
  (`app.downloads.delta.week|month` + prior_*) for versus lines

Cards with charts use `density: 'chart'` (slightly larger, still capped). Desktop
`StatsHud` places cards on an ellipse around the stage/orb center (spawn from
center), avoiding the top-left agent roster.

Conversational HUD (`stats_hud` tool):
- `brief` — clear + default cards
- `concept` / `show` — **additive** packs or metric-key cards (server hydrates values)
- `focus` — enlarge + center one card, dim backdrop + orbit
- `clear` — empty HUD

Revenue brief cards fall back to `prior_month` when day/week/month are zero.

## Tools

- `stats_snapshot` / `stats_concept` / `stats_collect` (stats agent)
- `stats_mark_briefed` / `stats_hud` (Jarvis + stats — HUD)
- `mail_inbox` (Jarvis + stats — IMAP `search` / `read` / `preview`; `preview`
  shows up to 4 cinematic inbound cards; `draft` stages a reply + UI; `send`
  only after conversational confirm; `discard`)
- SMTP: `STATS_SMTP_HOST` / `PORT` / `SECURE` (defaults: IMAP host, 587, STARTTLS);
  auth uses the same IMAP mailbox user/pass. For Ferozo keep the `*.ferozo.com`
  hostname (TLS cert is `*.ferozo.com` — `mail.tudominio.com` fails Node cert check).
- After SMTP accept, core IMAP-APPENDs a copy to the `\Sent` folder so Apple Mail
  / webmail show it under Enviados (SMTP alone never does).
- Send tool result includes `sent.{to,from,messageId,smtpAccepted,savedToSent}` —
  Jarvis must only claim success when `ok: true`.
- Signatures: support/soporte From → `agents/assets/support_email_signature.png`
  (HTML cid + preview); other mailboxes → text `Saludos!\nEquipo de Click&Chef`
