# Read-only project sandbox (Fase 1)

## Guarantees

- Every filesystem path used by tools is **canonicalized** (`realpath`) and
  checked for **containment** under the active project's root
  (`@jarvis/project-sandbox`).
- Path traversal (`../`), absolute paths outside the root, and **symlink
  escapes** are rejected. Failures that look like escapes are audited under
  category `security`.
- Tools available in Fase 1 are read-only: `list_files`, `read_file`,
  `search_text`. No write, no shell.
- The desktop webview may open a **native directory picker** only
  (`dialog:allow-open`). It never receives fs/shell capabilities; selected
  paths are sent as strings to the core over loopback HTTP.
- Heavy directories are skipped by default: `.git`, `node_modules`, `build`,
  `dist`, `target`, caches, etc.
- Tool output is size-capped; binary files are rejected by `read_file`.
- Every tool invocation emits `tool.called` / `tool.completed` events and an
  audit entry (in-memory).

## Known limitations

- Project, session, and audit state are **in-memory** (lost on core restart).
  Persistence arrives later.
- There is **no LLM** yet. `POST /v1/inspect` runs a deterministic list +
  optional text search so the UI can exercise tools. Prompt 2 replaces this
  with the Ollama gateway and orchestrator.
- `search_text` uses literal substring matching (not regex) and a simple glob.
- `list_files` and `search_text` never descend into symlinks (even ones that
  stay inside the project), so symlink cycles cannot stall the walk;
  `read_file` follows a symlink only when its realpath stays inside the root.
  Dangling symlinks surface as `not_found`.
- The core still binds **127.0.0.1 only**. No auth on the HTTP API (safe only
  because of the loopback bind — see threat model T4).
