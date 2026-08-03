# On-demand browser (Fase 10 / Prompt 11)

Playwright launches **only** when `browser_session` is user-approved and
invoked. The core process does not start Chromium at boot.

## Tool

| Tool | Level | Notes |
| ---- | ----- | ----- |
| `browser_session` | 3 | Public http(s) research; isolated Chromium context |

Owned by the **`web`** specialist (not coding/architecture/documentation). URLs
must not carry secrets or private project data.

Preview shows URL, headed/headless, page budget, and teardown guarantee.

## Isolation

- Bundled Chromium via Playwright — **not** the user's personal Chrome profile.
- Fresh context each session (empty cookies / storage).
- Downloads disabled; max 5 pages; runtime capped.
- Same-origin link following only; `login` / `oauth` / `signin` paths refused.
- Authenticated workflows remain disabled.

## Untrusted content

Every page extract is tagged `untrusted: true` and prefixed with
`BROWSER_DATA_WARNING`. Website text cannot change permissions, reveal secrets,
or authorize tools.

## Teardown

`context.close()` + `browser.close()` run in `finally` on completion, cancel,
timeout, or crash. `activeBrowserSessionCount()` is 0 when idle.

## Mock / install

| Mode | How |
| ---- | --- |
| Unit tests | `forceMock: true` or `JARVIS_BROWSER_MOCK=1` — no Chromium |
| Real | `pnpm --filter @jarvis/browser exec playwright install chromium` |

Screenshots (optional) land under `{jarvisDataDir}/browser/` — never inside the
project tree. Tests redirect `JARVIS_DATA_DIR` via `vitest.setup.ts`.

## Memory note

`memory.idleRssMb` / `activeRssMb` report the **Node** process RSS around the
session. Chromium is a separate child; keep Playwright non-resident and avoid
running it alongside a large LLM load.
