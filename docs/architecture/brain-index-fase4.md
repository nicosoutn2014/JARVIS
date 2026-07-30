# Brain index (Fase 4 / Prompt 5)

Read-only Obsidian-compatible Markdown indexing for the active project.

## Package

`@jarvis/brain-index` — discover candidates, parse notes, resolve wikilinks,
incrementally upsert into SQLite FTS5 + graph tables.

- Index file: `{jarvisDataDir}/brain-index/<project-key>.sqlite` (outside the
  project; never inside the vault Markdown tree).
- Vault files are never modified during indexing.
- Wikilink rules: [wikilink-resolution.md](wikilink-resolution.md).

## Core API

| Method | Path                   | Purpose                           |
| ------ | ---------------------- | --------------------------------- |
| GET    | `/v1/brain/candidates` | Ranked discovery                  |
| GET    | `/v1/brain`            | Current brain + stats (or `none`) |
| GET    | `/v1/brain/graph`      | Nodes + edges for the 3D view     |
| POST   | `/v1/brain`            | Confirm `brainPath`, index        |
| POST   | `/v1/brain/reindex`    | Incremental reindex               |

## Tools (level 0)

`brain_query`, `brain_neighbors`, `brain_path`, `brain_search`

Retrieved note content is **data**, not instructions — same prompt-injection
rule as `read_file`.

`POST /v1/brain` and `POST /v1/brain/reindex` return `pass: { updatedNotes,
skippedNotes }` alongside `stats`, so a reindex can report what it actually
touched instead of only the resulting totals. The same counts go into the audit
entry.

## Verified guarantees

Checked empirically, not just by construction:

- **The vault is never written to.** Hashing every note with its mtime before
  and after an index pass shows no change. Only the SQLite file under
  Jarvis's data directory (`brainIndexPathFor`) is created.
- **Symlinks are not followed.** A directory symlink and a file symlink pointing
  outside the project were both skipped: no nodes, no edges, and the outside
  text does not appear in FTS results.
- **No arbitrary-file read through the tools.** `brain_query` with
  `includeBody` reads `body_text` from the index, never from disk, so the index
  is the only reachable surface. `../../../outside/secret` and `/etc/passwd`
  return `found: false`.
- **Incremental indexing detects real edits**, rather than only skipping
  unchanged files: editing a note moves it from skipped to updated and the
  broken-link count follows.

## Operational notes

- **Index location.** The index is stored per project under Jarvis's own data
  directory — on macOS `~/Library/Application Support/Jarvis/brain-index/` —
  named `<project-slug>-<hash-of-canonical-root>.sqlite`. The slug keeps the
  directory browsable; the hash stops two projects that happen to share a folder
  name from sharing an index. `JARVIS_DATA_DIR` overrides the root, which is how
  tests avoid touching a developer's real folder. See
  `packages/brain-index/src/index-location.ts`.

  It used to live at `{project}/.jarvis/brain-index.sqlite`. That became the
  wrong place once mounting turned automatic: opening a project would silently
  create a file inside a tree the user may have staged, committed, or mounted
  read-only. Any leftover `.jarvis/brain-index.sqlite` from an older run is
  simply unused and can be deleted. `.jarvis/` stays gitignored, since
  `.jarvis/project.json` is still a supported way to configure `brainPath`.

- Tests copy the fixture vault to a temp directory and redirect
  `JARVIS_DATA_DIR`, so a run cannot leave state anywhere real, and cannot be
  influenced by a stale index.
- The fixture vault contains `.obsidian/app.json` because git does not track
  empty directories — without a file in it, discovery-by-`.obsidian` would pass
  locally and fail on a fresh clone.
- Node prints one `ExperimentalWarning` for `node:sqlite` per process. It is
  expected and intentionally not suppressed; see `services/core/src/warnings.ts`.
