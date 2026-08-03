# Mobile LAN client (Fase 11 / Prompt 12)

The Mac remains the **execution host**. The phone is a presentation/control
client on the local network.

## Enable LAN bind

Default core bind is loopback (`127.0.0.1`). To reach a phone on Wi‑Fi:

```bash
export PATH="/opt/homebrew/opt/node@24/bin:$PATH"
export JARVIS_CORE_HOST=lan          # or a specific private IP / 0.0.0.0
pnpm dev:core
# or: ./init_jarvis — sources ~/Library/Application Support/Jarvis/core/env.sh
```

`lan` (and `0.0.0.0`) bind **all interfaces** so the desktop at `127.0.0.1` and
phones on Wi‑Fi both work; the mobile QR advertises the first private IPv4.
Public addresses are refused. Persist with `core/env.sh` containing
`export JARVIS_CORE_HOST=lan` (init_jarvis loads it).

## Pairing

1. Desktop → **Devices (LAN)** → **New pairing code** (6 digits, 5 minutes, single use).
2. Scan the on-screen QR with the phone camera (payload
   `http://<mac-lan-ip>:4820/m#pair=<code>`), or open `/m` and type the code.
3. The phone receives a revocable bearer token (stored hashed under
   `{jarvisDataDir}/lan/devices.json`).

## Auth model

| Peer | Access |
| ---- | ------ |
| Loopback | Full desktop API (no token) |
| Private LAN, no token | `/health`, `/m/*`, `POST /v1/lan/pair` only |
| Private LAN + bearer | Chat, permissions, `/v1/mobile/*` (incl. project picker), voice WS `?token=` |
| Desktop-only paths | Always 403 off-loopback (pairing create, device revoke, full path browse, tool invoke, brain index) |

Mobile responses omit filesystem `rootPath` and brain note paths.

### Project from the phone

Paired devices can open a workspace without seeing Mac paths:

| Method | Path | Purpose |
| ------ | ---- | ------- |
| GET | `/v1/mobile/projects` | Recent projects (`key` + `displayName` only) |
| POST | `/v1/mobile/project` | `{ key }` from recents, or `{ name }` folder search |

The `/m` shell lists recents and has a name search. First-time folders that
were never opened on the Mac can still be found by name under the usual search
roots (`~/Laburo`, `~/Projects`, …).

## Firewall

- Allow **inbound TCP** on the core port (default **4820**) from your LAN only.
- Do not port-forward this port to the public Internet.
- Prefer client isolation off on the AP so phone ↔ Mac works.
- macOS: System Settings → Network → Firewall → allow Node / terminal if prompted.

## Rate limits

- Pairing redeem: 10 / minute / IP
- Authenticated API: 120 / minute / IP

## Voice from the phone

`ws://<mac>:4820/v1/voice/audio?token=<device-token>`

Loopback desktop clients still connect without a token.

## Files

| Piece | Location |
| ----- | -------- |
| Pairing / tokens | `@jarvis/lan` |
| Static shell | `services/core/public/mobile/` (also copied by `@jarvis/mobile-web` build) |
| Desktop UI | `apps/desktop` → Devices panel |
