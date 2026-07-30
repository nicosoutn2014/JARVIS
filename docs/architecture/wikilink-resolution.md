# Wikilink resolution

How `@jarvis/brain-index` maps a link target string to a note id.

## Supported link forms

| Form              | Example                               | Edge type                              |
| ----------------- | ------------------------------------- | -------------------------------------- |
| Wikilink          | `[[Architecture]]`                    | `wikilink`                             |
| Aliased wikilink  | `[[Coding Notes\|coding]]`            | `wikilink`                             |
| Heading / block   | `[[Home#Welcome]]`, `[[Note#^block]]` | `wikilink` (heading stored separately) |
| Embed             | `![[Diagram]]`                        | `embed`                                |
| Relative Markdown | `[x](folder/Deep.md#section)`         | `markdown`                             |

External `http(s):`, `mailto:`, and absolute `/…` Markdown hrefs are ignored
(no graph edge).

## Resolution order

Given target `T` from source note `S`:

1. **Exact path** — `T`, `T.md`, and `dirname(S)/T` (with/without `.md`).
2. **Case-insensitive path** — same candidates, ASCII/Unicode case fold via
   `toLowerCase()`.
3. **Exact title** — frontmatter `title`, else first `#` heading, else filename.
4. **Case-insensitive title**.
5. **Exact alias** — frontmatter `aliases` / `alias`.
6. **Case-insensitive alias**.
7. **Basename** — filename without `.md`, case-insensitive (last path segment).

**Bare names and collisions:** a target with no `/` and no `.md` suffix
(e.g. `[[Ambiguous]]`) is checked for multiple notes sharing that basename
**before** accepting a root-level `Ambiguous.md` path hit. Two files with the
same basename in different folders → `ambiguous`, never a silent pick.

## Ambiguity

If more than one note matches at the **first tier that produces any hits**, the
link is recorded as `broken=true`, `ambiguous=true`, `target=null`, with
`candidates` listing every matching note id. Indexing does **not** guess.

Duplicate titles across folders (e.g. `Ambiguous.md` and `dup/Ambiguous.md`)
are the common case.

## Broken links

Zero matches after all tiers → `broken=true`, `ambiguous=false`. No phantom
nodes are created for missing targets (Fase 5 graph can synthesize display
stubs later if needed).

## Cycles

Cycles are valid edges. `brain_path` uses undirected BFS with a depth cap; a
cycle does not loop forever.

## Non-goals (this phase)

- Embeddings / semantic edges
- Unresolved display-text-only Markdown links without a path-like href
- Mutating the vault
