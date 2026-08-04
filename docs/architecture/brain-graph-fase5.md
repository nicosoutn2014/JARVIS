# Brain graph (Fase 5 / Prompt 6)

2D circular (“galaxy”) visualization of the indexed brain as the default view
when a project has a brain. Driven by real index data and real retrieval
events — never invented paths.

## Desktop

- Canvas 2D via `react-force-graph-2d` + `d3-force` radial/collide
  (`GraphCanvas.tsx`) — silhouette stays round without a custom 3D layout.
- Idle spin in the plane (CSS rotate), paused on hover / drag / wheel; respects
  `prefers-reduced-motion` (`useIdleRotation`).
- Adaptive quality (`quality.ts`) by node count and viewport width (edge cap,
  labels).
- Controls: select, filter, neighbors, focus, reset view, accessible list
  fallback.
- Jarvis visual stays sticky on the right (`layout-with-brain`).

## Build-up and highlighting

- Opening a project with a recognizable brain auto-mounts and indexes in the
  background. If a previous SQLite index already has notes, the graph appears
  immediately and refreshes as indexing finishes.
- First-time / empty warm cache: indexing pulse, then nodes arrive as the vault
  indexes.
- While the user asks questions, `brain.node.read` events on `/v1/chat` and
  `/v1/tasks` enter **retrieve focus**: only consulted notes stay visible
  (larger, labels always on, zoomed to fit), and idle spin pauses so labels
  stay upright. Highlights clear on `done` → full graph + spin resume. No path
  is animated unless the core reported it.

## Idle rotation

The graph drifts slowly on its own (`useIdleRotation`) and holds still as soon as
the cursor is over it, resuming ~0.9s after the pointer leaves. Retrieve focus
also force-pauses rotation (`forcePause`).

It pauses on pointer-enter, not only on drag: a cursor over the graph usually
means the user is about to grab or click a node, and aiming at a moving target is
unpleasant. A drag can travel outside the canvas, so an active gesture pins the
pause independently of hover and both must finish before it resumes.

Under `prefers-reduced-motion` it never rotates — continuous ambient motion is
precisely what that setting asks us to skip. The decision lives in the pure
`shouldRotate`, which is unit-tested; the delay is glue, verified by driving the
UI.

## API

| Method | Path              | Purpose                                     |
| ------ | ----------------- | ------------------------------------------- |
| GET    | `/v1/brain/graph` | Nodes + edges for the canvas (`listGraph`)  |
| GET    | `/v1/brain`       | `ready` / `indexing` / `none` / `ambiguous` |

Index location remains outside the project (see [brain-index-fase4.md](brain-index-fase4.md)).
