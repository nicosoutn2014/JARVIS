# Brain graph (Fase 5 / Prompt 6)

3D visualization of the indexed brain as the default view when a project has a
brain. Driven by real index data and real retrieval events — never invented paths.

## Desktop

- React Three Fiber canvas in the main content column (`BrainGraphView`).
- Force layout in a Web Worker (`forceLayout.worker.ts`); positions cached in
  `localStorage` per project + brain path + graph signature.
- Adaptive quality (`quality.ts`) by node count and viewport width; respects
  `prefers-reduced-motion`.
- Controls: select, filter, neighbors, focus, reset camera, accessible list
  fallback.
- Jarvis visual stays sticky on the right (`layout-with-brain`).

## Build-up and highlighting

- Opening a project with a recognizable brain auto-mounts and indexes in the
  background. If a previous SQLite index already has notes, the graph appears
  immediately and refreshes as indexing finishes.
- First-time / empty warm cache: indexing pulse, then stagger-in animation when
  nodes arrive.
- While the user asks questions, `brain.node.read` events on `/v1/chat` and
  `/v1/tasks` light the notes that were actually consulted. Highlights clear on
  `done`. No path is animated unless the core reported it.

## API

| Method | Path              | Purpose                                     |
| ------ | ----------------- | ------------------------------------------- |
| GET    | `/v1/brain/graph` | Nodes + edges for the canvas (`listGraph`)  |
| GET    | `/v1/brain`       | `ready` / `indexing` / `none` / `ambiguous` |

Index location remains outside the project (see [brain-index-fase4.md](brain-index-fase4.md)).
