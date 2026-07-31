# UI design notes

## Jarvis visual identity (reference provided 2026-07-30)

The user supplied an animated reference (HUD-style loader GIF) for the Jarvis visual:

- Dark navy/near-black background with a subtle radial gradient.
- Concentric circular rings in cyan/teal, mixing solid arcs, dashed ticks, and
  segmented progress marks at different radii.
- Rings rotate at different speeds/directions (classic HUD feel).
- Soft outer glow on the brightest arcs; no heavy bloom.
- "J.A.R.V.I.S" wordmark centered, letter-spaced, small relative to the rings.

## Placement rules (from the master plan)

- The Jarvis visual sits **fixed on the right side, vertically centered**.
- Main content (conversation, activity, brain graph) occupies the left/center.
- The visual reflects real state (sleeping / listening / thinking / speaking /
  executing) — it must never fake activity.

## Implementation phasing

- **Fase 0–1:** static/lightweight CSS version of the ring (no canvas, no WebGL).
- **Fase 5+:** animated states, driven by real core events.
- **Fase 7:** speaking/awakening animations synced with TTS (wired — see
  [tts-fase7.md](tts-fase7.md)).
- Effects must be degradable (low-power mode, mobile client).

Palette starting point (sampled from the reference):

| Token         | Value     | Use                       |
| ------------- | --------- | ------------------------- |
| `--bg`        | `#0a1420` | App background            |
| `--bg-deep`   | `#060d16` | Vignette edges            |
| `--ring`      | `#35c6e8` | Primary arcs              |
| `--ring-soft` | `#1b6f8c` | Secondary/dimmed arcs     |
| `--ring-glow` | `#7ee7ff` | Glow highlights           |
| `--text`      | `#cfeefb` | Wordmark and primary text |
