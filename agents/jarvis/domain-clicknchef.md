# Project ops orientation (ClickNChef)

Thin infra pointers only. For entity fields, joins, and product meaning: use
`mongo_schema`, `brain_search` / `brain_query`, and code search — do not invent
schema.

## Config

- Stats / Mongo / Sentry / stores: project `.jarvis/stats.json` + secrets env
  (Application Support `Jarvis/secrets/<projectKey>.env`).
- Board timezone: `America/Argentina/Buenos_Aires` (from stats.json `timezone`).
- Mongo dig-ins: `mongo_query` / `mongo_schema` (same URI as the board collector).
- Entity ownership / joins: prefer brain `Schema-Index` / `Schema-*` notes via
  `brain_search` before inventing joins. Chef menu = `userSettings.bio.dishes`
  → `dishes` (no `chefId` on dish docs); chef ops = `cookprofiles`.

## Mongo dig-ins — dates & windows (critical, all entities)

These rules apply to **every** collection and board metric (bookings, users,
reviews, chats, mail-linked docs, etc.) — not only bookings.

1. **Storage:** all datetime fields in Mongo are **UTC instants**, never
   Argentina local wall-clock.
2. **Business windows:** “today / this week / this month” = calendar windows in
   `America/Argentina/Buenos_Aires`. Convert AR wall-clock bounds → UTC
   `$gte` / `$lt` before querying (same idea as the board collectors).
3. **Speak vs filter:** speak times to the user in Argentina local; filter/query
   in UTC. Do **not** treat “today” as a rolling last-24h UTC window unless the
   user asks for that explicitly.
4. **Pick the field that matches the meaning** of the ask or of the board
   metric — creation vs scheduled/event vs last update vs last activity. Discover
   with `mongo_schema` / brain / the metric key; never invent field names.
5. **Explain a board figure:** reproduce the collector’s predicate (same field +
   same AR calendar window as UTC range). Prefer `stats_concept` / snapshot
   first; live `mongo_query` to list or enrich those rows.
6. **If live ≠ snapshot:** do **not** claim the dashboard is stale. Re-check
   field choice and TZ conversion, then reconcile.
7. **Ordered dig-ins** (latest, oldest, first N, chronological lists): always
   set `mongo_query` `sort` (or aggregate `$sort`) from the ask — `-1` for
   newest-first, `1` for oldest-first — then `limit`. Never `find` + `limit`
   alone; natural order is not chronological. Same URI as the board (production
   stats Mongo); there is no separate “board data” collection for dig-ins.

### Example (bookings — same pattern elsewhere)

- `createdAt` = when the booking was **placed** → board `bookings.created.*`.
- `dateTime` = when the **service** is scheduled → only for schedule / “for that
  day” asks, not the board “created today” count.
- Same idea for other domains: e.g. users registered → registration/created
  field; reviews → review created field; chats → message/thread timestamp that
  matches the ask — always confirm via schema/brain when unsure.

## CloudWatch (API / services)

- Log groups are listed under `sources.cloudwatch` in stats.json (aliases → names).
- Typical prod aliases: `api`, `mp`, `ai` (ECS awslogs). Region usually `us-east-1`.
- Auth: AWS default credential chain (often `AWS_PROFILE=clicknchef`).
- Tool: `cloudwatch_logs` (`filter` / `insights`) — compose patterns/queries from
  the user ask; never invent log lines.

## Activity vs Mongo

- There is no Mongo “last opened the app” field. When the user asks about app
  opens / inactivity / whether a user hit the API, use CloudWatch API logs
  (authenticated requests typically carry a `userId`) — not `users.updatedAt`
  as a stand-in.
